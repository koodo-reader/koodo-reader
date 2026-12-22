// 自定义语音插件沙箱（主进程）
// 插件脚本不在主进程 eval，而是在独立的 ELECTRON_RUN_AS_NODE 子进程中执行：
// - Node Permission Model 把文件系统限制在 jail（dirPath/tts）
// - --no-addons 禁止加载原生模块
// - --no-experimental-sqlite 关闭 node:sqlite（它会绕过 permission model 的 fs 限制）
// - worker 内部再做 require 白名单（见 customVoiceWorker.js）
//
// 注意：这不是对抗恶意代码的硬安全边界。worker 内已锁定 process._linkedBinding /
// process.kill / process.send 等进程级 API（见 customVoiceWorker.js），但插件仍可
// 访问网络（含 localhost / Unix socket / 命名管道），也可能通过 Node/Electron 或
// Permission Model 的漏洞逃逸；真正的隔离需要独立运行时或 OS 级沙箱。
const { fork } = require("child_process");
const fs = require("fs");
const path = require("path");
const { fileURLToPath } = require("url");
const { ensureTTSDir } = require("./ttsCache");

const REQUEST_TIMEOUT_MS = 120 * 1000;
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_WORKERS = 3;
// 限制子进程堆内存与向主进程/日志的输出，避免插件拖垮整个应用
const WORKER_MAX_HEAP_MB = 256;
const MAX_RESULT_LENGTH = 1024 * 1024;
const MAX_LOG_CHUNK_LENGTH = 8 * 1024;
const MAX_LOG_TOTAL_LENGTH = 256 * 1024;
const MINIMAL_ENV_KEYS = [
  "SystemRoot",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  // 保留系统代理与自定义 CA，避免自定义插件原有的网络配置失效
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
];

const resolveRealPath = (target) => {
  try {
    return fs.realpathSync(target);
  } catch {
    return "";
  }
};

// 兼容 Windows 大小写与 symlink：能 realpath 就按真实路径比较
const isPathInside = (parent, target) => {
  const parentPath = resolveRealPath(parent) || path.resolve(parent);
  const targetPath = resolveRealPath(target) || path.resolve(target);
  const normalize = (value) =>
    process.platform === "win32" ? value.toLowerCase() : value;
  const relative = path.relative(normalize(parentPath), normalize(targetPath));
  return (
    relative === "" ||
    (!path.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`))
  );
};

const validateAudioResult = (result, jailDir) => {
  if (typeof result !== "string" || !result) {
    throw new Error("Invalid TTS audio path returned by custom voice plugin");
  }
  if (/^file:/i.test(result)) {
    let filePath = "";
    try {
      filePath = fileURLToPath(result);
    } catch {
      throw new Error("Invalid TTS audio path returned by custom voice plugin");
    }
    if (!isPathInside(jailDir, filePath)) {
      throw new Error(
        "Custom voice plugin returned an audio path outside the cache directory"
      );
    }
    return result;
  }
  if (path.isAbsolute(result)) {
    if (!isPathInside(jailDir, result)) {
      throw new Error(
        "Custom voice plugin returned an audio path outside the cache directory"
      );
    }
    return result;
  }
  // 相对路径和远程 URL 无法保证落在缓存目录内，统一拒绝
  throw new Error(
    "Custom voice plugin must return an audio file path inside the cache directory"
  );
};

const isResultTooLarge = (result) => {
  if (typeof result === "string") {
    return result.length > MAX_RESULT_LENGTH;
  }
  try {
    const serialized = JSON.stringify(result);
    return (
      typeof serialized !== "string" ||
      serialized.length > MAX_RESULT_LENGTH
    );
  } catch {
    return true;
  }
};

const buildSandboxEnv = () => {
  const env = {
    ELECTRON_RUN_AS_NODE: "1",
    // app.asar 内的文件无法在 Permission Model 下被 require（读 package.json 会被拒），
    // 因此 worker 和白名单依赖都由 electron-builder 解包到 app.asar.unpacked
    ELECTRON_NO_ASAR: "1",
  };
  for (const key of MINIMAL_ENV_KEYS) {
    if (typeof process.env[key] === "string") {
      env[key] = process.env[key];
    }
  }
  return env;
};

const createCustomVoiceSandbox = ({ appPath }) => {
  const workers = new Map();
  let nextRequestId = 1;
  // 生产环境 appPath 为 app.asar，worker 和依赖在 app.asar.unpacked 中
  const basePath = appPath.endsWith(".asar") ? `${appPath}.unpacked` : appPath;
  const workerPath = path.join(
    basePath,
    path.relative(appPath, path.join(__dirname, "customVoiceWorker.js"))
  );

  const getReadPaths = (jailDir) => {
    const paths = new Set();
    const addPath = (value) => {
      if (typeof value === "string" && value) {
        paths.add(path.resolve(value));
      }
    };
    // worker 本身，以及它 require 的 axios 等依赖
    addPath(path.dirname(workerPath));
    const moduleDir = path.join(basePath, "node_modules");
    // 开发环境 node_modules 可能是 junction，原路径和真实路径都要放行
    addPath(moduleDir);
    addPath(resolveRealPath(moduleDir));
    addPath(jailDir);
    addPath(resolveRealPath(jailDir));
    return [...paths];
  };

  const buildExecArgv = (jailDir) => [
    "--permission",
    "--no-addons",
    `--max-old-space-size=${WORKER_MAX_HEAP_MB}`,
    // node:sqlite 直接读写文件，不经过 permission model 的 fs 检查
    "--no-experimental-sqlite",
    ...getReadPaths(jailDir).map((dir) => `--allow-fs-read=${dir}`),
    `--allow-fs-write=${jailDir}`,
  ];

  const settlePending = (entry, error) => {
    for (const pending of entry.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    entry.pending.clear();
  };

  const stopWorker = (entry, error) => {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    if (entry.readyTimer) {
      clearTimeout(entry.readyTimer);
      entry.readyTimer = null;
    }
    entry.failed = error instanceof Error ? error : new Error(String(error));
    entry.rejectReady(entry.failed);
    settlePending(entry, entry.failed);
    if (workers.get(entry.key) === entry) {
      workers.delete(entry.key);
    }
    if (!entry.killed) {
      entry.killed = true;
      try {
        entry.child.kill();
      } catch {
        // 进程已退出
      }
    }
  };

  const scheduleIdleStop = (entry) => {
    if (entry.failed || entry.pending.size > 0 || entry.idleTimer) {
      return;
    }
    entry.idleTimer = setTimeout(() => {
      stopWorker(entry, new Error("Custom voice plugin process stopped"));
    }, IDLE_TIMEOUT_MS);
  };

  const spawnWorker = (key, script, jailDir) => {
    const child = fork(workerPath, [], {
      execPath: process.execPath,
      cwd: jailDir,
      env: buildSandboxEnv(),
      execArgv: buildExecArgv(jailDir),
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    const entry = {
      key,
      script,
      jailDir,
      child,
      pending: new Map(),
      active: 0,
      failed: null,
      killed: false,
      idleTimer: null,
      readyTimer: null,
      resolveReady: () => {},
      rejectReady: () => {},
    };
    entry.ready = new Promise((resolve, reject) => {
      entry.resolveReady = resolve;
      entry.rejectReady = reject;
    });
    entry.readyTimer = setTimeout(() => {
      stopWorker(
        entry,
        new Error("Custom voice plugin initialization timed out")
      );
    }, REQUEST_TIMEOUT_MS);

    // 插件输出限流：单块截断 + 单 worker 总量上限，避免刷爆日志文件
    let logBytes = 0;
    const forwardOutput = (stream, write) => {
      stream.on("data", (data) => {
        if (logBytes >= MAX_LOG_TOTAL_LENGTH) return;
        const text = String(data);
        const limit = Math.min(
          MAX_LOG_CHUNK_LENGTH,
          MAX_LOG_TOTAL_LENGTH - logBytes
        );
        const chunk = text.slice(0, limit);
        logBytes += chunk.length;
        write(`[custom-voice-plugin] ${chunk.trim()}`);
      });
    };
    forwardOutput(child.stdout, console.log);
    forwardOutput(child.stderr, console.error);

    child.on("message", (message) => {
      if (!message || typeof message !== "object") return;
      if (message.type === "ready") {
        if (entry.readyTimer) {
          clearTimeout(entry.readyTimer);
          entry.readyTimer = null;
        }
        entry.resolveReady();
        return;
      }
      if (message.type === "init-error") {
        stopWorker(
          entry,
          new Error(message.error || "Invalid custom voice plugin script")
        );
        return;
      }
      const pending = entry.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      entry.pending.delete(message.id);
      if (message.ok) {
        if (isResultTooLarge(message.result)) {
          const error = new Error("Custom voice plugin result is too large");
          pending.reject(error);
          stopWorker(entry, error);
          return;
        }
        pending.resolve(message.result);
      } else {
        pending.reject(new Error(message.error || "Custom voice plugin error"));
      }
      scheduleIdleStop(entry);
    });

    child.on("exit", () => {
      const error = new Error("Custom voice plugin process exited");
      if (entry.readyTimer) {
        clearTimeout(entry.readyTimer);
        entry.readyTimer = null;
      }
      if (entry.idleTimer) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = null;
      }
      entry.failed = error;
      entry.rejectReady(error);
      settlePending(entry, error);
      if (workers.get(entry.key) === entry) {
        workers.delete(entry.key);
      }
    });

    child.on("error", (error) => {
      stopWorker(entry, error);
    });

    workers.set(key, entry);
    try {
      child.send({ type: "init", script });
    } catch (error) {
      stopWorker(entry, error);
    }
    return entry;
  };

  const getWorker = (key, script, jailDir) => {
    const existing = workers.get(key);
    if (existing && !existing.failed && existing.script === script) {
      if (existing.idleTimer) {
        clearTimeout(existing.idleTimer);
        existing.idleTimer = null;
      }
      return existing;
    }
    if (existing) {
      stopWorker(existing, new Error("Custom voice plugin script changed"));
    }
    if (workers.size >= MAX_WORKERS) {
      // 只驱逐空闲的 worker：仍在等 ready 或仍在处理请求的进程不能杀，
      // 否则会连带 reject 它正在处理的调用
      const victim = [...workers.values()].find((entry) => entry.active === 0);
      if (!victim) {
        throw new Error("Too many active custom voice plugin processes");
      }
      stopWorker(victim, new Error("Custom voice plugin process evicted"));
    }
    return spawnWorker(key, script, jailDir);
  };

  const invoke = async ({
    script,
    scriptSHA256,
    dirPath: pluginDirPath,
    method,
    args,
  }) => {
    if (typeof script !== "string" || !script) {
      throw new Error("Invalid custom voice plugin script");
    }
    if (typeof scriptSHA256 !== "string" || !scriptSHA256) {
      throw new Error("Invalid custom voice plugin script");
    }
    if (typeof pluginDirPath !== "string" || !pluginDirPath) {
      throw new Error("Invalid custom voice plugin cache path");
    }
    if (method !== "getAudioPath" && method !== "getTTSVoice") {
      throw new Error("Invalid custom voice plugin request");
    }
    const jailDir = ensureTTSDir(pluginDirPath);
    const key = `${scriptSHA256.toLowerCase()}|${jailDir}`;
    const entry = getWorker(key, script, jailDir);
    entry.active += 1;
    try {
      await entry.ready;

      const id = nextRequestId++;
      const resultPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          entry.pending.delete(id);
          reject(new Error("Custom voice plugin request timed out"));
          stopWorker(entry, new Error("Custom voice plugin request timed out"));
        }, REQUEST_TIMEOUT_MS);
        entry.pending.set(id, { resolve, reject, timer });
      });
      const rejectPending = (error) => {
        const pending = entry.pending.get(id);
        if (!pending) return;
        clearTimeout(pending.timer);
        entry.pending.delete(id);
        pending.reject(error);
      };
      try {
        entry.child.send(
          { type: "invoke", id, method, args: Array.isArray(args) ? args : [] },
          (error) => {
            if (error) rejectPending(error);
          }
        );
      } catch (error) {
        rejectPending(error);
      }

      const result = await resultPromise;
      if (method === "getAudioPath") {
        return validateAudioResult(result, jailDir);
      }
      if (!Array.isArray(result)) {
        throw new Error("Custom voice plugin returned an invalid voice list");
      }
      return result;
    } finally {
      entry.active -= 1;
      scheduleIdleStop(entry);
    }
  };

  const dispose = () => {
    for (const entry of workers.values()) {
      stopWorker(entry, new Error("Custom voice plugin sandbox disposed"));
    }
    workers.clear();
  };

  return { invoke, dispose };
};

module.exports = { createCustomVoiceSandbox };
