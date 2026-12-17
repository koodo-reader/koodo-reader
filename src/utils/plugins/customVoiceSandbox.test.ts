import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

type InvokeRequest = {
  script: string;
  scriptSHA256: string;
  dirPath: string;
  method: "getAudioPath" | "getTTSVoice";
  args: unknown[];
};

type CustomVoiceSandbox = {
  invoke: (request: InvokeRequest) => Promise<unknown>;
  dispose: () => void;
};

const requireCjs = createRequire(import.meta.url);
const { createCustomVoiceSandbox } = requireCjs(
  "./main/voice/customVoiceSandbox.js"
) as {
  createCustomVoiceSandbox: (options: {
    appPath: string;
  }) => CustomVoiceSandbox;
};

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
);

const TEMP_DIRS: string[] = [];
const makeTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koodo-voice-sandbox-"));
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

const sha256 = (script: string) =>
  createHash("sha256").update(script).digest("hex");

const invoke = (
  sandbox: CustomVoiceSandbox,
  request: Omit<InvokeRequest, "scriptSHA256">
) => sandbox.invoke({ ...request, scriptSHA256: sha256(request.script) });

const probeScript = (body: string) => `
  const getAudioPath = () => "";
  const getTTSVoice = ${body};
`;

const voiceDisplayNames = (result: unknown) =>
  (result as Array<{ displayName: string }>).map((voice) => voice.displayName);

const createSandbox = () =>
  createCustomVoiceSandbox({ appPath: repoRoot });

describe("custom voice sandbox hardening", () => {
  it(
    "passes the sandbox flags to the worker",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      try {
        const script = probeScript(
          `() => [{ name: "probe", displayName: JSON.stringify(process.execArgv), plugin: "probe", config: {} }]`
        );
        const result = await invoke(sandbox, {
          script,
          dirPath,
          method: "getTTSVoice",
          args: [{}],
        });
        const execArgv = JSON.parse(voiceDisplayNames(result)[0]) as string[];
        expect(execArgv).toContain("--permission");
        expect(execArgv).toContain("--no-addons");
        expect(execArgv).toContain("--no-experimental-sqlite");
        expect(
          execArgv.some((arg) => arg.startsWith("--max-old-space-size="))
        ).toBe(true);
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );

  it(
    "disables node:sqlite inside the worker",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      try {
        const script = probeScript(`async () => {
          const out = {};
          try {
            require("node:sqlite");
            out.require = "loaded";
          } catch (error) {
            out.require = error.code || "blocked";
          }
          try {
            const sqlite = process.getBuiltinModule
              ? process.getBuiltinModule("node:sqlite")
              : null;
            out.builtin = sqlite && sqlite.DatabaseSync ? "available" : "unavailable";
          } catch (error) {
            out.builtin = error.code || "unavailable";
          }
          try {
            await import("node:sqlite");
            out.import = "loaded";
          } catch (error) {
            out.import = error.code || error.message;
          }
          return [{ name: "probe", displayName: JSON.stringify(out), plugin: "probe", config: {} }];
        }`);
        const result = await invoke(sandbox, {
          script,
          dirPath,
          method: "getTTSVoice",
          args: [{}],
        });
        const out = JSON.parse(voiceDisplayNames(result)[0]) as {
          require: string;
          builtin: string;
          import: string;
        };
        expect(out.require).toBe("blocked");
        expect(["unavailable", "ERR_UNKNOWN_BUILTIN_MODULE"]).toContain(
          out.builtin
        );
        expect(out.import).not.toBe("loaded");
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );

  it(
    "keeps fs access outside the tts jail denied",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      const outsideFile = path.join(makeTempDir(), "secret.txt");
      fs.writeFileSync(outsideFile, "secret");
      try {
        const script = probeScript(`(config) => {
          let result;
          try {
            require("fs").readFileSync(config.outsideFile);
            result = "allowed";
          } catch (error) {
            result = error.code || error.message;
          }
          return [{ name: "probe", displayName: result, plugin: "probe", config: {} }];
        }`);
        const result = await invoke(sandbox, {
          script,
          dirPath,
          method: "getTTSVoice",
          args: [{ outsideFile }],
        });
        expect(voiceDisplayNames(result)[0]).toBe("ERR_ACCESS_DENIED");
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );

  it(
    "removes direct network builtins as least privilege, not as a network boundary",
    async () => {
      const server = http.createServer((_request, response) =>
        response.end("ok")
      );
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve)
      );
      const address = server.address() as AddressInfo;
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      try {
        const script = probeScript(`async (config) => {
          const out = {};
          for (const name of ["http", "https", "net", "tls", "dns"]) {
            try {
              require(name);
              out[name] = "allowed";
            } catch (error) {
              out[name] = "blocked";
            }
          }
          try {
            out.builtinNet = typeof (await import("node:net")).connect;
          } catch (error) {
            out.builtinNet = "blocked";
          }
          try {
            const axios = require("axios");
            const response = await axios.get(config.url, {
              proxy: false,
              timeout: 5000,
            });
            out.axios = response.status + ":" + response.data;
          } catch (error) {
            out.axios = error.code || error.message;
          }
          return [{ name: "probe", displayName: JSON.stringify(out), plugin: "probe", config: {} }];
        }`);
        const result = await invoke(sandbox, {
          script,
          dirPath,
          method: "getTTSVoice",
          args: [{ url: `http://127.0.0.1:${address.port}/` }],
        });
        const out = JSON.parse(voiceDisplayNames(result)[0]) as Record<
          string,
          string
        >;
        expect(out.http).toBe("blocked");
        expect(out.https).toBe("blocked");
        expect(out.net).toBe("blocked");
        expect(out.tls).toBe("blocked");
        expect(out.dns).toBe("blocked");
        // 允许列表不是网络边界：动态 import 仍可拿到 builtin，axios 也照常联网
        expect(out.builtinNet).toBe("function");
        expect(out.axios).toBe("200:ok");
      } finally {
        sandbox.dispose();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    30_000
  );

  it(
    "exposes the supported packages and blocks the rest",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      try {
        const script = probeScript(`() => {
          const out = {};
          try { out.axios = typeof require("axios"); } catch (error) { out.axios = "blocked"; }
          try { out.qs = typeof require("qs"); } catch (error) { out.qs = "blocked"; }
          try { out.nodeCrypto = typeof require("crypto").createHash; } catch (error) { out.nodeCrypto = "blocked"; }
          try { out.uuid = typeof require("uuid").v4; } catch (error) { out.uuid = "blocked"; }
          try { out.formData = typeof require("form-data"); } catch (error) { out.formData = "blocked"; }
          for (const name of ["crypto-js", "fs-extra", "jszip", "adm-zip"]) {
            try {
              require(name);
              out[name] = "allowed";
            } catch (error) {
              out[name] = "blocked";
            }
          }
          return [{ name: "probe", displayName: JSON.stringify(out), plugin: "probe", config: {} }];
        }`);
        const result = await invoke(sandbox, {
          script,
          dirPath,
          method: "getTTSVoice",
          args: [{}],
        });
        const out = JSON.parse(voiceDisplayNames(result)[0]) as Record<
          string,
          string
        >;
        expect(out.axios).toBe("function");
        expect(out.qs).not.toBe("blocked");
        expect(out.nodeCrypto).toBe("function");
        expect(out.uuid).toBe("function");
        expect(out.formData).toBe("function");
        for (const name of ["crypto-js", "fs-extra", "jszip", "adm-zip"]) {
          expect(out[name]).toBe("blocked");
        }
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );

  it(
    "only accepts audio paths inside the tts jail",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      const outsideDir = makeTempDir();
      const script = `
        const getAudioPath = (text, speed, pluginDirPath, config) => config.value;
        const getTTSVoice = () => [];
      `;
      const call = (value: string) =>
        invoke(sandbox, {
          script,
          dirPath,
          method: "getAudioPath",
          args: ["", 0, dirPath, { value }],
        });
      try {
        const insidePath = path.join(dirPath, "tts", "ok.mp3");
        await expect(call(insidePath)).resolves.toBe(insidePath);
        await expect(
          call(pathToFileURL(insidePath).toString())
        ).resolves.toBe(pathToFileURL(insidePath).toString());
        await expect(
          call(path.join(outsideDir, "evil.mp3"))
        ).rejects.toThrow(/outside the cache directory/);
        await expect(call("relative.mp3")).rejects.toThrow(
          /must return an audio file path inside the cache directory/
        );
        await expect(call("https://example.com/a.mp3")).rejects.toThrow(
          /must return an audio file path inside the cache directory/
        );
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );

  it(
    "rejects oversized or non-array voice results",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      try {
        const oversized = probeScript(
          `() => [{ name: "probe", displayName: "A".repeat(${1024 * 1024 + 32}), plugin: "probe", config: {} }]`
        );
        await expect(
          invoke(sandbox, {
            script: oversized,
            dirPath,
            method: "getTTSVoice",
            args: [{}],
          })
        ).rejects.toThrow("result is too large");

        const notArray = probeScript(`() => ({ name: "probe" })`);
        await expect(
          invoke(sandbox, {
            script: notArray,
            dirPath,
            method: "getTTSVoice",
            args: [{}],
          })
        ).rejects.toThrow("invalid voice list");
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );

  it(
    "keeps child process spawning denied",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      try {
        const script = probeScript(`async () => {
          let result;
          try {
            const childProcess = await import("node:child_process");
            childProcess.spawnSync(process.execPath, ["-e", "1"]);
            result = "allowed";
          } catch (error) {
            result = error.code || error.message;
          }
          return [{ name: "probe", displayName: result, plugin: "probe", config: {} }];
        }`);
        const result = await invoke(sandbox, {
          script,
          dirPath,
          method: "getTTSVoice",
          args: [{}],
        });
        expect(voiceDisplayNames(result)[0]).toBe("ERR_ACCESS_DENIED");
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );

  it(
    "blocks dangerous process APIs for plugins",
    async () => {
      const sandbox = createSandbox();
      const dirPath = makeTempDir();
      try {
        const script = probeScript(`() => {
          const results = {};
          const calls = {
            _linkedBinding: () => process._linkedBinding("electron_common_shell"),
            binding: () => process.binding("fs"),
            getBuiltinModule: () => process.getBuiltinModule("fs"),
            dlopen: () => process.dlopen({ exports: {} }, "x.node"),
            kill: () => process.kill(process.ppid, 0),
            send: () => process.send({ injected: true }),
            exit: () => process.exit(1),
            abort: () => process.abort(),
          };
          for (const [name, call] of Object.entries(calls)) {
            try {
              call();
              results[name] = "allowed";
            } catch (error) {
              results[name] = error.message;
            }
          }
          return [{ name: "probe", displayName: JSON.stringify(results), plugin: "probe", config: {} }];
        }`);
        const result = await invoke(sandbox, {
          script,
          dirPath,
          method: "getTTSVoice",
          args: [{}],
        });
        const results = JSON.parse(voiceDisplayNames(result)[0]) as Record<
          string,
          string
        >;
        for (const name of Object.keys(results)) {
          expect(results[name]).toBe(
            `process.${name} is not available in custom voice plugins`
          );
        }
      } finally {
        sandbox.dispose();
      }
    },
    30_000
  );
});
