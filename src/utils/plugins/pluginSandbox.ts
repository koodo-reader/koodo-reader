import i18next from "i18next";
import axiosSource from "axios/dist/axios.min.js?raw";
import type { CustomRendererPluginRecord, RendererPluginType } from "./types";

const SANDBOX_READY_TIMEOUT = 10_000;
const SANDBOX_CALL_TIMEOUT = 30_000;
// OCR 识别（尤其是视觉大模型）单次请求远慢于文本翻译，给更长的等待时间
const SANDBOX_OCR_CALL_TIMEOUT = 120_000;
const SANDBOX_IDLE_TIMEOUT = 60_000;

/**
 * 运行在 sandbox="allow-scripts" iframe 内的最小 runner。
 * 该 iframe 是 opaque origin，只能通过 postMessage 与本模块通信，
 * 无法访问宿主 window / DOM / electronAPI。
 */
const RUNNER_SCRIPT = `
(function () {
  var nonce = "";
  var locale = {};
  var plugin = null;
  var invalidMessage = "";

  function post(message) {
    parent.postMessage(message, "*");
  }

  function errorText(error) {
    if (error && typeof error.message === "string" && error.message) {
      return error.message;
    }
    return String(error);
  }

  function translateKey(key) {
    if (typeof key !== "string") {
      return "";
    }
    if (Object.prototype.hasOwnProperty.call(locale, key)) {
      return String(locale[key]);
    }
    return key;
  }

  ["log", "warn", "error"].forEach(function (level) {
    var original = console[level];
    console[level] = function () {
      original.apply(console, arguments);
      var text = Array.prototype.map
        .call(arguments, function (item) {
          if (typeof item === "string") return item;
          try {
            return String(item);
          } catch (error) {
            return "[object]";
          }
        })
        .join(" ");
      try {
        post({ type: "log", nonce: nonce, text: text });
      } catch (error) {
        // ignore
      }
    };
  });

  function initPlugin(data) {
    invalidMessage =
      data.kind === "dictionary"
        ? "Invalid custom dictionary plugin"
        : data.kind === "ocr"
          ? "Invalid custom OCR plugin"
          : "Invalid custom translation plugin";
    locale = data.locale && typeof data.locale === "object" ? data.locale : {};
    try {
      (0, eval)(String(data.script || ""));
    } catch (error) {
      post({ type: "init-error", nonce: nonce, message: errorText(error) });
      return;
    }
    var fn = window[data.fnName];
    if (typeof fn !== "function") {
      post({ type: "init-error", nonce: nonce, message: invalidMessage });
      return;
    }
    plugin = { fn: fn, kind: data.kind };
    post({ type: "ready", nonce: nonce });
  }

  function callPlugin(data) {
    var id = data.id;
    if (!plugin) {
      post({
        type: "error",
        nonce: nonce,
        id: id,
        message: "Plugin sandbox is not ready",
      });
      return;
    }
    var args = Array.isArray(data.args) ? data.args : [];
    var callArgs =
      plugin.kind === "dictionary"
        ? [args[0], args[1], args[2], window.axios, translateKey, args[3]]
        : plugin.kind === "ocr"
          ? [args[0], window.axios, args[1]]
          : [args[0], args[1], args[2], window.axios, args[3]];
    var result;
    try {
      result = plugin.fn.apply(null, callArgs);
    } catch (error) {
      post({ type: "error", nonce: nonce, id: id, message: errorText(error) });
      return;
    }
    Promise.resolve(result).then(
      function (value) {
        post({
          type: "result",
          nonce: nonce,
          id: id,
          value: value === undefined || value === null ? "" : String(value),
        });
      },
      function (error) {
        post({ type: "error", nonce: nonce, id: id, message: errorText(error) });
      }
    );
  }

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object" || typeof data.nonce !== "string") {
      return;
    }
    if (!nonce) {
      if (data.type !== "init") return;
      nonce = data.nonce;
    } else if (data.nonce !== nonce) {
      return;
    }
    if (data.type === "init") {
      initPlugin(data);
    } else if (data.type === "call") {
      callPlugin(data);
    }
  });
})();
`;

export type SandboxInitMessage = {
  type: "init";
  nonce: string;
  fnName: string;
  kind: RendererPluginType;
  script: string;
  locale?: Record<string, string>;
};

type SandboxMessage = {
  type?: string;
  nonce?: string;
  id?: string;
  value?: unknown;
  message?: string;
  text?: string;
};

interface PendingCall {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface SandboxChannelOptions {
  post: (message: unknown) => void;
  subscribe: (handler: (data: unknown) => void) => () => void;
  onLog?: (text: string) => void;
  onTimeout?: () => void;
  readyTimeout?: number;
  callTimeout?: number;
}

export interface SandboxChannel {
  start: (init: SandboxInitMessage) => Promise<void>;
  call: (args: unknown[]) => Promise<string>;
  close: () => void;
}

export const isSandboxMessage = (
  data: unknown,
  nonce: string
): data is SandboxMessage => {
  if (!data || typeof data !== "object" || !nonce) return false;
  const message = data as SandboxMessage;
  return (
    typeof message.type === "string" &&
    typeof message.nonce === "string" &&
    message.nonce === nonce
  );
};

export const createSandboxChannel = (
  options: SandboxChannelOptions
): SandboxChannel => {
  const { post, subscribe, onLog, onTimeout } = options;
  const readyTimeout = options.readyTimeout ?? SANDBOX_READY_TIMEOUT;
  const callTimeout = options.callTimeout ?? SANDBOX_CALL_TIMEOUT;
  const pending = new Map<string, PendingCall>();
  let nonce = "";
  let closed = false;
  let nextId = 0;
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  let readySettled = false;
  let resolveReady: () => void = () => {};
  let rejectReady: (error: Error) => void = () => {};

  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const settleReady = (error?: Error) => {
    if (readySettled) return;
    readySettled = true;
    if (readyTimer) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
    if (error) {
      rejectReady(error);
    } else {
      resolveReady();
    }
  };

  const unsubscribe = subscribe((data) => {
    if (closed || !isSandboxMessage(data, nonce)) return;
    const message = data as SandboxMessage;
    if (message.type === "ready") {
      settleReady();
      return;
    }
    if (message.type === "init-error") {
      settleReady(new Error(message.message || "Plugin script failed"));
      return;
    }
    if (message.type === "log") {
      onLog?.(message.text || "");
      return;
    }
    if (typeof message.id !== "string") return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.type === "result") {
      entry.resolve(typeof message.value === "string" ? message.value : "");
      return;
    }
    if (message.type === "error") {
      entry.reject(new Error(message.message || "Plugin execution failed"));
    }
  });

  const close = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("Plugin sandbox was closed"));
    }
    pending.clear();
    settleReady(new Error("Plugin sandbox was closed"));
  };

  const start = (init: SandboxInitMessage) => {
    if (closed) return Promise.reject(new Error("Plugin sandbox was closed"));
    nonce = init.nonce;
    readyTimer = setTimeout(() => {
      settleReady(new Error("Plugin sandbox did not start in time"));
    }, readyTimeout);
    post({ ...init });
    return ready;
  };

  const call = (args: unknown[]) => {
    if (closed) return Promise.reject(new Error("Plugin sandbox was closed"));
    const id = String(nextId++);
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Plugin execution timed out"));
        onTimeout?.();
      }, callTimeout);
      pending.set(id, { resolve, reject, timer });
      post({ type: "call", nonce, id, args });
    });
  };

  return { start, call, close };
};

const createNonce = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const escapeInlineScript = (source: string) =>
  source.replace(/<\/script/gi, "<\\/script");

let bootstrapHtml: string | null = null;

const getBootstrapHtml = () => {
  if (!bootstrapHtml) {
    bootstrapHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>${escapeInlineScript(
      axiosSource
    )}</script><script>${escapeInlineScript(RUNNER_SCRIPT)}</script></body></html>`;
  }
  return bootstrapHtml;
};

const getLocaleMap = (): Record<string, string> => {
  const bundle = i18next.getResourceBundle(i18next.language, "translation");
  return bundle && typeof bundle === "object"
    ? (bundle as Record<string, string>)
    : {};
};

export interface SandboxRunner {
  call: (args: unknown[]) => Promise<string>;
  destroy: () => void;
}

const createSandboxRunner = async (
  plugin: CustomRendererPluginRecord,
  key: string,
  runners: Map<string, Promise<SandboxRunner>>
): Promise<SandboxRunner> => {
  const bootstrap = getBootstrapHtml();
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.display = "none";
  iframe.srcdoc = bootstrap;

  let destroyed = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let channel: SandboxChannel | null = null;

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    channel?.close();
    iframe.remove();
    runners.delete(key);
  };

  const loaded = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Plugin sandbox failed to load"));
    }, SANDBOX_READY_TIMEOUT);
    iframe.addEventListener(
      "load",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });

  document.body.appendChild(iframe);

  try {
    await loaded;

    channel = createSandboxChannel({
      post: (message) => iframe.contentWindow?.postMessage(message, "*"),
      subscribe: (handler) => {
        const listener = (event: MessageEvent) => {
          if (event.source !== iframe.contentWindow) return;
          handler(event.data);
        };
        window.addEventListener("message", listener);
        return () => window.removeEventListener("message", listener);
      },
      onLog: (text) => {
        console.log(`[${plugin.key}] ${text}`);
      },
      onTimeout: destroy,
      callTimeout:
        plugin.type === "ocr" ? SANDBOX_OCR_CALL_TIMEOUT : undefined,
    });

    await channel.start({
      type: "init",
      nonce: createNonce(),
      fnName:
        plugin.type === "dictionary"
          ? "getDictText"
          : plugin.type === "ocr"
            ? "getOcrText"
            : "translate",
      kind: plugin.type,
      script: plugin.script,
      locale: plugin.type === "dictionary" ? getLocaleMap() : undefined,
    });
  } catch (error) {
    destroy();
    throw error;
  }

  const runner: SandboxRunner = {
    call: async (args) => {
      if (destroyed || !channel) {
        throw new Error("Plugin sandbox was closed");
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      try {
        return await channel.call(args);
      } finally {
        if (!destroyed) {
          idleTimer = setTimeout(destroy, SANDBOX_IDLE_TIMEOUT);
        }
      }
    },
    destroy,
  };

  return runner;
};

const runners = new Map<string, Promise<SandboxRunner>>();

const getSandboxRunner = (plugin: CustomRendererPluginRecord) => {
  const key = `${plugin.key}|${plugin.scriptSHA256.toLowerCase()}`;
  const cached = runners.get(key);
  if (cached) return cached;
  const created = createSandboxRunner(plugin, key, runners);
  runners.set(key, created);
  created.catch(() => {
    if (runners.get(key) === created) {
      runners.delete(key);
    }
  });
  return created;
};

/**
 * 在隔离 iframe 中执行自定义翻译 / 词典插件脚本。
 * 插件能拿到的只有 text、from、to、config，以及沙箱内置的 axios 与 t。
 */
export const runInSandbox = async (
  plugin: CustomRendererPluginRecord,
  text: string,
  from: string,
  to: string,
  config: unknown
): Promise<string> => {
  const runner = await getSandboxRunner(plugin);
  return runner.call([text ?? "", from ?? "", to ?? "", config ?? {}]);
};

/**
 * 在隔离 iframe 中执行自定义 OCR 插件脚本。
 * 插件能拿到的只有 imageBase64、config，以及沙箱内置的 axios。
 */
export const runOcrInSandbox = async (
  plugin: CustomRendererPluginRecord,
  imageBase64: string,
  config: unknown
): Promise<string> => {
  const runner = await getSandboxRunner(plugin);
  return runner.call([imageBase64 ?? "", config ?? {}]);
};
