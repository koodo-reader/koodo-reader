// 自定义语音插件执行进程（子进程）
// 由 customVoiceSandbox.js 通过 ELECTRON_RUN_AS_NODE + Node Permission Model 启动，
// 文件读写范围由启动参数限制在 dirPath/tts，原生模块由 --no-addons 禁用。
// 这里再做一层模块白名单：插件代码只能 require 指定的包和内建模块。
const Module = require("module");
const path = require("path");

// 只允许插件直接 require 这些 npm 包。
// 新增包时需同步 package.json 的 asarUnpack（打包后不在 app.asar 内才能加载）。
const ALLOWED_PACKAGES = new Set([
  "axios",
  "qs",
  "crypto-js",
  "uuid",
  "form-data",
  "fs-extra",
]);

const ALLOWED_BUILTINS = new Set([
  "fs",
  "path",
  "crypto",
  "buffer",
  "stream",
  "zlib",
  "util",
  "url",
  "events",
  "querystring",
  "http",
  "https",
  "net",
  "tls",
  "dns",
  "assert",
  "string_decoder",
  "os",
]);

// 即使插件通过 Module 内部 API 绕过下面的 require 包装，这些模块也会被拒绝
const DENIED_BUILTINS = new Set([
  "child_process",
  "cluster",
  "worker_threads",
  "vm",
  "inspector",
  "v8",
  "repl",
  "dgram",
]);

const normalizeName = (request) =>
  request.startsWith("node:") ? request.slice(5) : request;

const getTopLevelName = (name) =>
  name.startsWith("@")
    ? name.split("/").slice(0, 2).join("/")
    : name.split("/")[0];

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (typeof request === "string" && request) {
    const name = normalizeName(request);
    if (DENIED_BUILTINS.has(getTopLevelName(name))) {
      throw new Error(
        `Module "${name}" is not allowed in custom voice plugins`
      );
    }
  }
  return originalLoad.apply(this, arguments);
};

const isAllowedRequire = (request) => {
  if (typeof request !== "string" || !request) return false;
  // 只允许包名，不允许相对/绝对路径
  if (request.startsWith(".") || path.isAbsolute(request)) return false;
  const name = normalizeName(request);
  const topLevel = getTopLevelName(name);
  return ALLOWED_BUILTINS.has(topLevel) || ALLOWED_PACKAGES.has(topLevel);
};

const sandboxRequire = (request) => {
  if (!isAllowedRequire(request)) {
    throw new Error(
      `Module "${request}" is not allowed in custom voice plugins`
    );
  }
  return require(request);
};

const createPlugin = (script) => {
  const module = { exports: {} };
  // 脚本既可以直接声明 getAudioPath / getTTSVoice，也可以挂到 global 上（现有文档写法）
  const factory = new Function(
    "require",
    "module",
    "exports",
    "console",
    `${script}
;return {
  getAudioPath: typeof getAudioPath === "function" ? getAudioPath : undefined,
  getTTSVoice: typeof getTTSVoice === "function" ? getTTSVoice : undefined,
};`
  );
  const captured =
    factory(sandboxRequire, module, module.exports, console) || {};
  return {
    getAudioPath:
      captured.getAudioPath ||
      module.exports.getAudioPath ||
      globalThis.getAudioPath,
    getTTSVoice:
      captured.getTTSVoice ||
      module.exports.getTTSVoice ||
      globalThis.getTTSVoice,
  };
};

const reply = (message) => {
  try {
    process.send(message);
  } catch {
    if (message && message.id !== undefined) {
      try {
        process.send({
          id: message.id,
          ok: false,
          error: "Custom voice plugin returned an unsupported value",
        });
      } catch {
        // 父进程已断开时忽略
      }
    }
  }
};

let plugin = null;

process.on("message", async (message) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "init") {
    try {
      if (typeof message.script !== "string" || !message.script) {
        throw new Error("Invalid custom voice plugin script");
      }
      plugin = createPlugin(message.script);
      if (typeof plugin.getAudioPath !== "function") {
        throw new Error("Invalid custom voice plugin script");
      }
      reply({ type: "ready" });
    } catch (error) {
      plugin = null;
      reply({
        type: "init-error",
        error: error && error.message ? error.message : String(error),
      });
    }
    return;
  }

  if (message.type === "invoke") {
    const { id, method, args } = message;
    try {
      if (!plugin) {
        throw new Error("Custom voice plugin is not ready");
      }
      const handler = plugin[method];
      if (typeof handler !== "function") {
        throw new Error(
          `Custom voice plugin does not support ${String(method)}`
        );
      }
      const result = await handler(...(Array.isArray(args) ? args : []));
      reply({ id, ok: true, result });
    } catch (error) {
      reply({
        id,
        ok: false,
        error: error && error.message ? error.message : String(error),
      });
    }
  }
});

// 主进程退出后自动结束，避免留下孤儿进程
process.on("disconnect", () => {
  process.exit(0);
});
