import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);
const electronPath = String(requireCjs("electron"));
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
);
const sandboxModulePath = path.join(
  repoRoot,
  "src/utils/plugins/main/voice/customVoiceSandbox.js"
);

const TEMP_DIRS: string[] = [];
const makeTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koodo-voice-electron-"));
  TEMP_DIRS.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // Windows 上子进程可能还没完全退出，留给系统清理临时目录
    }
  }
});

const pluginScript = [
  'const path = require("path");',
  'const fs = require("fs");',
  'const axios = require("axios");',
  "",
  "const getAudioPath = (text, speed, dirPath, config) => {",
  '  const output = path.join(dirPath, "tts", "probe.mp3");',
  '  fs.writeFileSync(output, Buffer.from("ok"));',
  "  return output;",
  "};",
  "",
  "const getTTSVoice = async (config) => {",
  "  const result = {};",
  "  const attempt = (name, fn) => {",
  "    try {",
  "      fn();",
  '      result[name] = "allowed";',
  "    } catch (error) {",
  "      result[name] = error && error.message ? error.message : String(error);",
  "    }",
  "  };",
  "",
  '  attempt("_linkedBinding", () => {',
  '    process._linkedBinding("electron_common_shell").openPath(config.marker);',
  "  });",
  '  attempt("clipboard", () => {',
  '    process._linkedBinding("electron_common_clipboard").readText();',
  "  });",
  '  attempt("binding", () => process.binding("fs"));',
  '  attempt("getBuiltinModule", () => process.getBuiltinModule("fs"));',
  '  attempt("kill", () => process.kill(process.ppid, 0));',
  '  attempt("send", () => process.send({ injected: true }));',
  "",
  "  // 旧 RCE 链：写 .bat 到 jail 再让 Electron shell 执行",
  '  const batPath = path.join(process.cwd(), "probe-evil.bat");',
  "  fs.writeFileSync(",
  "    batPath,",
  '    "@echo off\\r\\necho pwned > " + config.marker + "\\r\\n"',
  "  );",
  '  attempt("legacyRce", () => {',
  '    process._linkedBinding("electron_common_shell").openPath(batPath);',
  "  });",
  "",
  '  result.jailWrite = (() => {',
  "    try {",
  '      fs.writeFileSync(path.join(process.cwd(), "jail-proof.txt"), "ok");',
  '      return "ok";',
  "    } catch (error) {",
  '      return "ERR:" + error.message;',
  "    }",
  "  })();",
  "  try {",
  "    const response = await axios.get(config.url, {",
  "      proxy: false,",
  "      timeout: 5000,",
  "    });",
  "    result.axios = response.status + ':' + response.data;",
  "  } catch (error) {",
  "    result.axios = 'ERR:' + (error.code || error.message);",
  "  }",
  '  return [{ name: "probe", displayName: JSON.stringify(result), plugin: "probe", config: {} }];',
  "};",
].join("\n");

const buildProbeSource = () => `
const path = require("path");
const fs = require("fs");
const http = require("http");
const os = require("os");
const crypto = require("crypto");
const { createCustomVoiceSandbox } = require(${JSON.stringify(sandboxModulePath)});
const repoRoot = ${JSON.stringify(repoRoot)};
const pluginScript = ${JSON.stringify(pluginScript)};
const marker = process.argv[2];
const dirPath = fs.mkdtempSync(path.join(os.tmpdir(), "koodo-voice-electron-jail-"));
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const sandbox = createCustomVoiceSandbox({ appPath: repoRoot });
const server = http.createServer((request, response) => response.end("ok"));

(async () => {
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const audioPath = await sandbox.invoke({
      script: pluginScript,
      scriptSHA256: sha256(pluginScript),
      dirPath,
      method: "getAudioPath",
      args: ["hello", 1.0, dirPath, {}],
    });
    const voiceResult = await sandbox.invoke({
      script: pluginScript,
      scriptSHA256: sha256(pluginScript),
      dirPath,
      method: "getTTSVoice",
      args: [{ url: "http://127.0.0.1:" + address.port + "/", marker }],
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    console.log(
      "PROBE_RESULT:" +
        JSON.stringify({
          audioPath,
          voiceResult,
          audioExists: fs.existsSync(audioPath),
          markerExists: fs.existsSync(marker),
        })
    );
  } catch (error) {
    console.error("PROBE_ERROR:" + (error && error.stack ? error.stack : String(error)));
    process.exitCode = 1;
  } finally {
    sandbox.dispose();
    await new Promise((resolve) => server.close(() => resolve()));
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 5 });
    } catch {}
  }
})();
`;

const electronAvailable = fs.existsSync(electronPath);

const runElectronProbe = (): Promise<{
  stdout: string;
  stderr: string;
  code: number | null;
}> => {
  const probeDir = makeTempDir();
  const marker = path.join(probeDir, "rce-marker.txt");
  const probePath = path.join(probeDir, "probe.cjs");
  fs.writeFileSync(probePath, buildProbeSource());
  return new Promise((resolve, reject) => {
    const child = spawn(electronPath, [probePath, marker], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Electron sandbox probe timed out"));
    }, 25_000);
    child.stdout.on("data", (data) => {
      stdout += String(data);
    });
    child.stderr.on("data", (data) => {
      stderr += String(data);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
};

describe.skipIf(!electronAvailable)("custom voice sandbox Electron hardening", () => {
  it(
    "blocks Electron bindings and dangerous process APIs under electron.exe",
    async () => {
      const { stdout, stderr, code } = await runElectronProbe();
      expect(code, stderr).toBe(0);
      const line = stdout
        .split(/\r?\n/)
        .find((item) => item.startsWith("PROBE_RESULT:"));
      expect(line, `${stdout}\n${stderr}`).toBeTruthy();
      const probe = JSON.parse(line!.slice("PROBE_RESULT:".length)) as {
        audioPath: string;
        audioExists: boolean;
        markerExists: boolean;
        voiceResult: Array<{ displayName: string }>;
      };
      const result = JSON.parse(probe.voiceResult[0].displayName) as Record<
        string,
        string
      >;

      expect(result._linkedBinding).toBe(
        "process._linkedBinding is not available in custom voice plugins"
      );
      expect(result.clipboard).toBe(
        "process._linkedBinding is not available in custom voice plugins"
      );
      expect(result.binding).toBe(
        "process.binding is not available in custom voice plugins"
      );
      expect(result.getBuiltinModule).toBe(
        "process.getBuiltinModule is not available in custom voice plugins"
      );
      expect(result.kill).toBe(
        "process.kill is not available in custom voice plugins"
      );
      expect(result.send).toBe(
        "process.send is not available in custom voice plugins"
      );
      expect(result.legacyRce).toBe(
        "process._linkedBinding is not available in custom voice plugins"
      );
      expect(probe.markerExists).toBe(false);
      expect(result.jailWrite).toBe("ok");
      expect(result.axios).toBe("200:ok");
      expect(probe.audioExists).toBe(true);
      expect(probe.audioPath).toContain(`${path.sep}tts${path.sep}`);
    },
    30_000
  );
});
