import Plugin from "../models/Plugin";
import { isElectron } from "react-device-detect";
import CryptoJS from "crypto-js";
import {
  CommonTool,
  ConfigService,
  KookitConfig,
  SyncUtil,
  CollectionUtil,
} from "../assets/lib/kookit-extra-browser.min";
import Book from "../models/Book";
import BookUtil from "./file/bookUtil";
import * as Kookit from "../assets/lib/kookit.min";
import DatabaseService from "./storage/databaseService";
import toast from "react-hot-toast";
import i18n from "../i18n";
import {
  encryptToken,
  getCloudSyncToken,
  refreshThirdToken,
} from "./request/thirdparty";
import {
  getCloudConfig,
  getCloudToken,
  removeCloudConfig,
} from "./file/common";
import SyncService from "./storage/syncService";
import localforage from "localforage";
import { driveList } from "../constants/driveList";
import { updateUserConfig } from "./request/user";
import { languageCNMap, languageENMap } from "../constants/ttsList";
import { BookHelper } from "../assets/lib/kookit.min";
import {
  getOcrPaddleLangList,
  ocrTesseractLangList,
} from "../constants/dropdownList";
import TokenService from "./storage/tokenService";
import { getBuiltinPluginDefinition } from "./plugins/catalog";
import DOMPurify, { type Config } from "dompurify";
declare var window: any;
export const supportedFormats = [
  ".epub",
  ".pdf",
  ".txt",
  ".mobi",
  ".azw3",
  ".azw",
  ".kdz",
  ".htm",
  ".html",
  ".xml",
  ".xhtml",
  ".mhtml",
  ".docx",
  ".doc",
  ".rtf",
  ".md",
  ".fb2",
  ".umd",
  ".chm",
  ".cbz",
  ".cbt",
  ".cbr",
  ".cb7",
  ".pptx",
  ".ppt",
  ".xps",
  ".oxps",
  ".djvu",
  ".djv",
  ".ofd",
  ".caj",
];
export interface HighlightValue {
  styleType: string;
  color: string;
}
export const calculateFileMD5 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    if (isElectron) {
      // Use the file path to compute md5 via streaming, avoid loading the
      // whole file into memory with FileReader.
      const filePath = (file as any).path;
      // Only use disk-path fast path when the file actually exists on disk
      // (file.path may also carry a virtual/cloud path).
      if (
        filePath &&
        window.electronAPI?.crypto?.fileMd5 &&
        window.electronAPI.fs.existsSync(filePath)
      ) {
        window.electronAPI.crypto
          .fileMd5(filePath)
          .then(resolve)
          .catch((error) => {
            // Path-only placeholders (new File([], name)) hold no bytes, so a
            // FileReader fallback would hash empty content and store a bogus
            // digest. Report the disk hashing error instead; files with real
            // in-memory bytes keep the fallback.
            if (file.slice().size === 0) {
              reject(error);
              return;
            }
            const reader = new FileReader();
            reader.onload = (event) => {
              const arrayBuffer = event.target?.result as ArrayBuffer;
              resolve(
                window.electronAPI?.crypto.md5(new Uint8Array(arrayBuffer)) ||
                  ""
              );
            };
            reader.onerror = (error) => reject(error);
            reader.readAsArrayBuffer(file);
          });
      } else {
        const reader = new FileReader();
        reader.onload = (event) => {
          const arrayBuffer = event.target?.result as ArrayBuffer;
          resolve(
            window.electronAPI?.crypto.md5(new Uint8Array(arrayBuffer)) || ""
          );
        };
        reader.onerror = (error) => reject(error);
        reader.readAsArrayBuffer(file);
      }
    } else {
      const reader = new FileReader();
      reader.onload = (event) => {
        const arrayBuffer = event.target?.result as ArrayBuffer;
        const wordArray = CryptoJS.lib.WordArray.create(
          new Uint8Array(arrayBuffer) as any
        );
        resolve(CryptoJS.MD5(wordArray).toString());
      };
      reader.onerror = (error) => reject(error);
      reader.readAsArrayBuffer(file);
    }
  });
};
export const vexPromptAsync = (message, placeholder = "", value = "") => {
  return new Promise((resolve) => {
    window.vex.dialog.buttons.YES.text = i18n.t("Confirm");
    window.vex.dialog.buttons.NO.text = i18n.t("Cancel");
    window.vex.dialog.prompt({
      message,
      placeholder,
      value,
      callback: function (input) {
        resolve(input);
      },
    });
  });
};
export const vexTextareaAsync = (message, value = "") => {
  return new Promise<string | false>((resolve) => {
    window.vex.dialog.buttons.YES.text = i18n.t("Confirm");
    window.vex.dialog.buttons.NO.text = i18n.t("Cancel");
    const textareaHtml = [
      `<div style="margin-bottom:10px">`,
      `<textarea name="vex-textarea" style="width:100%;height:200px;">${value}</textarea>`,
      `</div>`,
    ].join("");
    window.vex.dialog.open({
      unsafeMessage: message ? i18n.t(message).replace(/\n/g, "<br>") : "",
      input: textareaHtml,
      callback: function (data) {
        if (!data) {
          resolve(false);
        } else {
          resolve(data["vex-textarea"] ?? "");
        }
      },
    });
  });
};

export const vexComfirmAsync = (
  message: string,
  confirmText: string = "Confirm",
  cancelText: string = "Cancel",
  tutorialUrl?: string
) => {
  return new Promise((resolve) => {
    window.vex.dialog.buttons.YES.text = i18n.t(confirmText);
    window.vex.dialog.buttons.NO.text = i18n.t(cancelText);
    window.vex.dialog.open({
      unsafeMessage: i18n.t(message),
      contentClassName: "custom-confirm-width",
      buttons: [
        window.vex.dialog.buttons.YES,
        window.vex.dialog.buttons.NO,
        ...(tutorialUrl
          ? [
              {
                text: i18n.t("Tutorial"),
                type: "button",
                className: "vex-dialog-button-secondary",
                click: function () {
                  openExternalUrl(tutorialUrl);
                },
              },
            ]
          : []),
      ],
      callback: (value) => {
        if (value) {
          resolve(true);
        } else {
          resolve(false);
        }
      },
    });
  });
};
/**
 * Warn new web users that browser cache storage may be cleared by the system.
 * Resolves true when storing in the browser cache may proceed, false when the
 * user wants to go back to the storage location selection.
 */
export const confirmBrowserStorageWarningAsync = async (
  isChoosingBrowserStorage = false
): Promise<boolean> => {
  if (
    isElectron ||
    ConfigService.getItem("isNewUser") !== "yes" ||
    ConfigService.getItem("isStorageWarningShown") === "yes"
  ) {
    return true;
  }
  await sleep(1000);
  const message =
    "Your data is stored in the browser cache and may be cleared by the system at any time. To reduce the risk of data loss, please download the desktop app, or switch to a Chromium-based browser such as Chrome or Edge and save your data in a local folder.";
  if (isChoosingBrowserStorage) {
    const reconsider = await vexComfirmAsync(
      message,
      "Think about it",
      "Still insist"
    );
    if (reconsider) {
      // Keep the warning for the next attempt, the user has not decided yet.
      return false;
    }
  } else {
    // Downloading the desktop app opens the download page but keeps the
    // warning open; only clicking "I understand" acknowledges it.
    const acknowledged = await new Promise<boolean>((resolve) => {
      window.vex.dialog.open({
        unsafeMessage: i18n.t(message),
        contentClassName: "custom-confirm-width",
        buttons: [
          {
            text: i18n.t("Download desktop app"),
            type: "button",
            className: "vex-dialog-button-primary",
            click: function () {
              openExternalUrl(
                getWebsiteUrl() + getWebsiteLang() + "/download?version=stable"
              );
            },
          },
          {
            text: i18n.t("I understand"),
            type: "submit",
            className: "vex-dialog-button-secondary",
            click: function (this: { value?: boolean }) {
              this.value = true;
            },
          },
        ],
        callback: (value) => {
          resolve(Boolean(value));
        },
      });
    });
    if (!acknowledged) {
      return true;
    }
  }
  ConfigService.setItem("isStorageWarningShown", "yes");
  return true;
};
const NAMESPACE = "__KOODO_EXTENSION__";

export type KoodoExtensionInfo = {
  installed: boolean;
  /** Extension version from chrome.runtime.getManifest().version, when known. */
  version?: string;
};
export const confirmBrowserExtensionAsync = async (): Promise<boolean> => {
  const extensionInfo = await detectKoodoExtension();
  if (extensionInfo.installed) {
    return true;
  }
  const result = await vexComfirmAsync(
    "Due to browser security restrictions, you may not be able to use this data source properly. If you encounter any issues, you can resolve them by installing our browser extension.",
    "Confirm",
    "Install extension"
  );
  if (!result) {
    openExternalUrl(getWebsiteUrl() + getWebsiteLang() + "/use-extension");
    return false;
  }
  return true;
};
export function detectKoodoExtension(
  timeoutMs = 500
): Promise<KoodoExtensionInfo> {
  return new Promise((resolve) => {
    let id = 0;
    // Increment until unused so concurrent probes don't steal each other's RES.
    const probes = (window as { __koodoProbeId?: number }).__koodoProbeId ?? 0;
    id = probes + 1;
    (window as { __koodoProbeId?: number }).__koodoProbeId = id;

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };

    const finish = (info: KoodoExtensionInfo) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(info);
    };

    function onMessage(event: MessageEvent) {
      if (
        event.source !== window ||
        !event.data ||
        event.data.__ns !== NAMESPACE ||
        event.data.__type !== "RES" ||
        event.data.__id !== id
      )
        return;

      const payload = event.data.payload;
      if (payload && payload.type === "PONG") {
        finish({ installed: true, version: payload.version });
      }
    }

    window.addEventListener("message", onMessage);

    timer = setTimeout(() => finish({ installed: false }), timeoutMs);

    window.postMessage(
      { __ns: NAMESPACE, __type: "REQ", __id: id, payload: { type: "PING" } },
      "*"
    );
  });
}
export const vexOpenAsync = (
  config: Record<string, any>,
  message: string,
  labels?: Record<string, string>,
  tutorialUrl?: string
) => {
  return new Promise<Record<string, any> | false>((resolve) => {
    window.vex.dialog.buttons.YES.text = i18n.t("Confirm");
    window.vex.dialog.buttons.NO.text = i18n.t("Cancel");
    const escapeAttr = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    const keys = Object.keys(config).filter((k) => k && k.trim());
    const inputHtml = keys
      .map((key) => {
        const raw = config[key] ?? "";
        let placeholder = "";
        let value = "";
        let inputType = "text";
        if (typeof raw === "string") {
          placeholder = raw.indexOf("[") > -1 ? raw : "";
          value = raw.indexOf("[") === -1 ? raw : "";
        } else if (raw && typeof raw === "object") {
          placeholder = raw.placeholder || "";
          value = raw.value || "";
          inputType = raw.type || "text";
        }
        const displayLabel = labels?.[key] ?? key;
        return [
          `<div style="margin-bottom:10px">`,
          `<label style="display:block;margin-bottom:4px;font-weight:500">${displayLabel}</label>`,
          `<input name="${key}" type="${escapeAttr(
            inputType
          )}" placeholder="${escapeAttr(placeholder)}" value="${escapeAttr(
            value
          )}" style="width:100%" required />`,
          `</div>`,
        ].join("");
      })
      .join("");
    const buttons = [
      window.vex.dialog.buttons.YES,
      window.vex.dialog.buttons.NO,
      ...(tutorialUrl
        ? [
            {
              text: i18n.t("Tutorial"),
              type: "button",
              className: "vex-dialog-button-secondary",
              click: function () {
                openExternalUrl(tutorialUrl!);
              },
            },
          ]
        : []),
    ];
    window.vex.dialog.open({
      unsafeMessage: message ? i18n.t(message).replace(/\n/g, "<br>") : "",
      input: inputHtml,
      buttons,
      callback: function (data) {
        if (!data) {
          resolve(false);
        } else {
          const result: Record<string, any> = {};
          for (const key of keys) {
            result[key] = data[key] ?? "";
          }
          resolve(result);
        }
      },
    });
  });
};

export const vexPasswordInputAsync = (
  message: string,
  confirmMessage?: string,
  isNoOverlay?: boolean
) => {
  return new Promise<string | false>((resolve) => {
    window.vex.dialog.buttons.YES.text = i18n.t("Confirm");
    window.vex.dialog.buttons.NO.text = i18n.t("Cancel");
    const inputHtml = confirmMessage
      ? [
          `<div style="margin-bottom:10px">`,
          `<label style="display:block;margin-bottom:4px;font-weight:500">${i18n.t(message)}</label>`,
          `<input name="vex-pwd" type="password" style="width:100%" required />`,
          `</div>`,
          `<div style="margin-bottom:10px">`,
          `<label style="display:block;margin-bottom:4px;font-weight:500">${i18n.t(confirmMessage)}</label>`,
          `<input name="vex-pwd-confirm" type="password" style="width:100%" required />`,
          `</div>`,
        ].join("")
      : [
          `<div style="margin-bottom:10px">`,
          `<label style="display:block;margin-bottom:4px;font-weight:500">${i18n.t(message)}</label>`,
          `<input name="vex-pwd" type="password" style="width:100%" required />`,
          `</div>`,
        ].join("");
    window.vex.dialog.open({
      input: inputHtml,
      overlayClassName: isNoOverlay ? "no-overlay" : "",
      callback: function (data) {
        if (!data) {
          resolve(false);
          return;
        }
        const pwd: string = data["vex-pwd"] ?? "";
        if (!pwd) {
          resolve(false);
          return;
        }
        if (confirmMessage) {
          const confirm: string = data["vex-pwd-confirm"] ?? "";
          if (pwd !== confirm) {
            resolve(false);
            return;
          }
        }
        resolve(pwd);
      },
    });
  });
};

export const REPORT_REASONS = [
  "Inaccurate or misleading information",
  "Inappropriate or offensive content",
  "Irrelevant or off-topic response",
  "Privacy concern",
  "Other",
];

export const vexSelectAsync = (
  message: string,
  options: { value: string; label: string }[]
) => {
  return new Promise<string | false>((resolve) => {
    window.vex.dialog.buttons.YES.text = i18n.t("Confirm");
    window.vex.dialog.buttons.NO.text = i18n.t("Cancel");
    const optionsHtml = options
      .map((o) => `<option value="${o.value}">${i18n.t(o.label)}</option>`)
      .join("");
    const selectHtml = `<select name="vex-select" style="width:100%;padding:6px">${optionsHtml}</select>`;
    window.vex.dialog.open({
      unsafeMessage: i18n.t(message),
      input: selectHtml,
      callback: function (data) {
        if (!data) {
          resolve(false);
        } else {
          resolve(data["vex-select"] ?? false);
        }
      },
    });
  });
};

export const getFormatFromAudioPath = (audioPath: string) => {
  let format = "mp3";
  if (audioPath.indexOf(".wav") > -1) {
    format = "wav";
  } else if (audioPath.indexOf(".ogg") > -1) {
    format = "ogg";
  } else if (audioPath.indexOf(".flac") > -1) {
    format = "flac";
  } else if (audioPath.indexOf(".aac") > -1) {
    format = "aac";
  }
  return format;
};
/**
 * Returns the file name (no directory) without the last extension from a path or name.
 * Normalizes `/` and `\`, strips trailing separators, and leaves leading-dot names
 * (e.g. `.gitignore`) unchanged when there is no extension segment to remove.
 */
export const getFileNameWithoutExtension = (
  filePathOrName: string,
  fallback = ""
): string => {
  if (filePathOrName == null) {
    return fallback;
  }
  let normalized = String(filePathOrName).trim();
  if (!normalized) {
    return fallback;
  }

  normalized = normalized.replace(/[/\\]+$/, "");

  const lastSlash = Math.max(
    normalized.lastIndexOf("/"),
    normalized.lastIndexOf("\\")
  );
  const baseName =
    lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;

  if (!baseName) {
    return fallback;
  }
  if (baseName === "." || baseName === "..") {
    return baseName;
  }

  const lastDot = baseName.lastIndexOf(".");
  if (lastDot > 0) {
    return baseName.slice(0, lastDot);
  }
  return baseName;
};

export const sleep = (time: number) => {
  return new Promise((resolve) => setTimeout(resolve, time));
};

/** Default interval (ms) for window resize handlers. */
export const RESIZE_THROTTLE_MS = 300;

export function throttle<T extends (...args: any[]) => void>(
  func: T,
  wait: number = RESIZE_THROTTLE_MS
): (...args: Parameters<T>) => void {
  let lastCall = 0;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  return function (this: unknown, ...args: Parameters<T>) {
    const now = Date.now();
    const invoke = () => {
      lastCall = Date.now();
      func.apply(this, args);
    };

    if (now - lastCall >= wait) {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      invoke();
    } else if (!timeoutId) {
      timeoutId = setTimeout(
        () => {
          timeoutId = null;
          invoke();
        },
        wait - (now - lastCall)
      );
    }
  };
}

export const scrollContents = (chapterTitle: string, chapterHref: string) => {
  let contentBody = document.getElementsByClassName("navigation-body")[0];
  if (!contentBody) return;
  let contentList = contentBody.getElementsByClassName(
    "book-content-title-label"
  );
  let targetContent = Array.from(contentList).filter((item) => {
    item.setAttribute("style", "");
    let dataHref = (item as any).getAttribute("data-href");
    if (chapterHref) {
      return item.textContent === chapterTitle && dataHref === chapterHref;
    } else {
      return item.textContent === chapterTitle;
    }
  });
  if (targetContent.length > 0) {
    const target = targetContent[0] as HTMLElement;
    const targetTop =
      target.getBoundingClientRect().top -
      contentBody.getBoundingClientRect().top +
      contentBody.scrollTop;
    // 让目标章节落在可视区域 35% 处，即居中偏上
    contentBody.scrollTo({
      left: 0,
      top: Math.max(0, targetTop - contentBody.clientHeight * 0.35),
      behavior: "smooth",
    });
    target.setAttribute("style", "color:red; font-weight: bold");
  }
};
export const handleFullScreen = () => {
  if (isElectron) {
    if (ConfigService.getReaderConfig("isOpenInMain") === "yes") {
      window.electronAPI.invoke("enter-tab-fullscreen", "ping");
    } else {
      window.electronAPI.invoke("enter-fullscreen", "ping");
    }
  } else {
    const el = document.documentElement as any;
    const requestFS =
      el.requestFullscreen ||
      el.webkitRequestFullscreen ||
      el.mozRequestFullScreen ||
      el.msRequestFullscreen;
    requestFS && requestFS.call(el);
  }
};
export const handleExitFullScreen = () => {
  if (isElectron) {
    if (ConfigService.getReaderConfig("isOpenInMain") === "yes") {
      window.electronAPI.invoke("exit-tab-fullscreen", "ping");
    } else {
      window.electronAPI.invoke("exit-fullscreen", "ping");
    }
  } else {
    const doc = document as any;
    const exitFS =
      doc.exitFullscreen ||
      doc.webkitExitFullscreen ||
      doc.mozCancelFullScreen ||
      doc.msExitFullscreen;
    if (exitFS && doc.fullscreenElement) {
      exitFS.call(doc);
    }
  }
};
export const getStorageLocation = () => {
  if (isElectron) {
    return ConfigService.getItem("storageLocation")
      ? ConfigService.getItem("storageLocation")
      : window.electronAPI.sendSync("storage-location", "ping");
  } else {
    return ConfigService.getItem("storageLocation");
  }
};
export const getAllVoices = (pluginList: Plugin[]) => {
  let voiceList: any[] = [];
  for (
    let index = 0;
    index < pluginList.filter((item) => item.type === "voice").length;
    index++
  ) {
    const plugin = pluginList.filter((item) => item.type === "voice")[index];
    voiceList.push(...(plugin.voiceList as any[]));
  }
  return voiceList;
};
export const reloadManager = () => {
  if (isElectron) {
    window.electronAPI.invoke("reload-main", "ping");
  } else {
    window.location.reload();
  }
};
export const openExternalUrl = (
  url: string,
  isPlugin: boolean = false,
  type: string = "link"
) => {
  isElectron
    ? ConfigService.getReaderConfig("isUseBuiltIn") === "yes" || isPlugin
      ? window.electronAPI.invoke("open-url", { url, type })
      : window.electronAPI.shell.openExternal(url)
    : window.open(url);
};
export const openInBrowser = (url: string) => {
  isElectron ? window.electronAPI.shell.openExternal(url) : window.open(url);
};
const escapeExternalLinkText = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
let isConfirmingExternalUrl = false;
export const confirmOpenExternalUrl = async (url: string) => {
  if (isConfirmingExternalUrl) {
    return;
  }
  isConfirmingExternalUrl = true;
  try {
    const confirmed = await vexComfirmAsync(
      i18n.t("Do you want to open this link in browser") +
        "<br><span style='word-break:break-all'>" +
        escapeExternalLinkText(url) +
        "</span>"
    );
    if (confirmed) {
      openExternalUrl(url);
    }
  } finally {
    isConfirmingExternalUrl = false;
  }
};
export const initExternalLinkGuard = () => {
  const handleExternalLinkClick = (event: MouseEvent) => {
    if (event.type === "auxclick" && event.button !== 1) {
      return;
    }
    const anchor = (event.target as Element | null)?.closest?.("a[href]");
    if (!anchor) {
      return;
    }
    const href = anchor.getAttribute("href")?.trim();
    if (!href || href.startsWith("#")) {
      return;
    }
    let targetUrl: URL;
    try {
      targetUrl = new URL(href, window.location.href);
    } catch (_) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!/^(https?|mailto):$/i.test(targetUrl.protocol)) {
      return;
    }
    void confirmOpenExternalUrl(targetUrl.href);
  };
  document.addEventListener("click", handleExternalLinkClick, true);
  document.addEventListener("auxclick", handleExternalLinkClick, true);
};

/**
 * Element names a dictionary is allowed to invent. MDict entries are full of
 * custom tags (<dp>, <ranks>, <ri>, <t>, <itb>, ...) that carry the layout via
 * the dictionary's own stylesheet. They are inert, but DOMPurify's allowlist
 * drops them - and with the wrappers gone the stylesheet selectors no longer
 * match, so entries render as one plain run of text.
 *
 * Anything that can execute, load, submit or restyle the document is excluded.
 */
const DICT_EXTRA_TAG_DENYLIST = new Set([
  "script",
  "style",
  "link",
  "meta",
  "base",
  "title",
  "head",
  "html",
  "body",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "param",
  "form",
  "input",
  "button",
  "select",
  "option",
  "optgroup",
  "textarea",
  "keygen",
  "isindex",
  "template",
  "noscript",
  "slot",
  "svg",
  "math",
]);

const DICT_TAG_NAME = /^[a-z][a-z0-9-]*$/;
const DICT_ATTR_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Attributes a dictionary may add to its markup. DOMPurify already keeps the
 * presentational ones (align, width, bgcolor, nowrap, ...), but it drops
 * anything it does not recognise - and dictionaries use their own hooks such as
 * `sid`, `mid`, `addr` or `para`, which their stylesheets and scripts target.
 *
 * Navigation, submission and code attributes stay out of the allow list.
 */
const DICT_EXTRA_ATTR_DENYLIST = new Set([
  "style",
  "href",
  "src",
  "srcset",
  "target",
  "srcdoc",
  "action",
  "formaction",
  "method",
  "enctype",
  "http-equiv",
  "is",
  "xmlns",
]);

type DictMarkup = { tags: string[]; attrs: string[] };

/**
 * Tags and attributes used by a dictionary entry. Parsing goes through an inert
 * <template>, so nothing in the markup is executed, loaded or applied.
 */
const collectDictionaryMarkup = (html: string): DictMarkup => {
  const tags = new Set<string>();
  const attrs = new Set<string>();
  if (typeof document === "undefined") return { tags: [], attrs: [] };

  const template = document.createElement("template");
  template.innerHTML = html;
  for (const element of template.content.querySelectorAll("*")) {
    const tag = element.localName;
    if (DICT_TAG_NAME.test(tag) && !DICT_EXTRA_TAG_DENYLIST.has(tag)) {
      tags.add(tag);
    }
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase();
      if (!DICT_ATTR_NAME.test(name)) continue;
      if (name.startsWith("on")) continue;
      if (DICT_EXTRA_ATTR_DENYLIST.has(name)) continue;
      attrs.add(name);
    }
  }
  return { tags: [...tags], attrs: [...attrs] };
};

/**
 * Sanitize untrusted rich text that is rendered inside the application document.
 *
 * DOMPurify does not sanitize CSS: <style> elements and style attributes
 * survive by default and would apply to the whole app (hide or overlay the
 * UI, trigger url() requests). Strip both, keep semantic formatting.
 *
 * Do not use this for HTML written into an isolated book file or iframe,
 * where book styles must be preserved.
 */
export const sanitizeUnsafeHtml = (
  html: string,
  config?: Config,
  options?: {
    allowInlineStyle?: boolean;
    allowStyleTag?: boolean;
    allowUnknownTags?: boolean;
  }
): string => {
  const dictionaryMarkup = options?.allowUnknownTags
    ? collectDictionaryMarkup(html)
    : { tags: [], attrs: [] };
  const configuredTags = config?.ADD_TAGS;
  const configuredAttrs = config?.ADD_ATTR;
  return DOMPurify.sanitize(html, {
    ...config,
    ADD_TAGS: Array.isArray(configuredTags)
      ? [...configuredTags, ...dictionaryMarkup.tags]
      : configuredTags ?? dictionaryMarkup.tags,
    ADD_ATTR: Array.isArray(configuredAttrs)
      ? [...configuredAttrs, ...dictionaryMarkup.attrs]
      : configuredAttrs ?? dictionaryMarkup.attrs,
    // `allowStyleTag` is only for dictionary HTML: its stylesheet is scoped to
    // the entry container, so the rules cannot reach the rest of the app.
    FORBID_TAGS: [
      ...(options?.allowStyleTag ? [] : ["style"]),
      ...(config?.FORBID_TAGS ?? []),
    ],
    FORBID_ATTR: [
      ...(options?.allowInlineStyle ? [] : ["style"]),
      ...(config?.FORBID_ATTR ?? []),
    ],
  });
};

export const getPageWidth = (
  readerMode: string,
  scale: string,
  margin: number,
  isNavLocked: boolean,
  isSettingLocked: boolean,
  isFitPage: boolean = false
) => {
  // 页间距与 kookit 渲染引擎的 getSectionGap 保持一致：
  // 未设置时取 min(60, 宽度/12)，只能取偶数
  const getPageGapValue = (width: number) => {
    const saved = parseInt(ConfigService.getReaderConfig("pageGap") || "");
    let value = isNaN(saved) ? Math.min(60, Math.floor(width / 12)) : saved;
    value = value % 2 === 0 ? value : value - 1;
    return Math.max(value, 0);
  };
  const findValidMultiple = (limit: number) => {
    let multiple = limit - (limit % 2);

    while (multiple >= 0) {
      const gap = getPageGapValue(multiple);
      if (multiple - gap >= 4 && ((multiple - gap) / 2) % 2 === 0) {
        return multiple;
      }
      multiple -= 2;
    }

    return limit;
  };
  if (isFitPage && (readerMode === "scroll" || readerMode === "single")) {
    // 固定左右侧边栏时，页面只在剩余可用区域内铺满，避免被侧边栏遮挡
    const panelWidth = 300;
    let pageWidth =
      document.body.clientWidth -
      106 -
      (isNavLocked ? panelWidth : 0) -
      (isSettingLocked ? panelWidth : 0);
    let pageOffset = 50 + (isNavLocked ? panelWidth : 0) + "px";
    return {
      pageOffset,
      pageWidth: pageWidth + "px",
    };
  }

  //缩放过高时按窗口宽度封顶
  if (
    document.body.clientWidth * 0.6 * Math.abs(parseFloat(scale)) >
    document.body.clientWidth
  ) {
    let pageWidth = document.body.clientWidth - 106;
    let pageOffset = 50 + "px";
    return {
      pageOffset,
      pageWidth: pageWidth + "px",
    };
  }

  let pageOffset = "";
  let pageWidth = 0;
  if (readerMode === "scroll" || readerMode === "single") {
    //页面宽度以 scale=1 的默认宽度为基准等比例缩放，
    //使预设百分比与实际显示宽度成正比，避免低百分比时出现过窄页面
    //窄窗口下的单页（含双页自动切换场景）以与双页一致的可用全宽为基准，减小两侧空白
    const isNarrowSinglePage =
      readerMode === "single" &&
      document.body.clientWidth < AUTO_SINGLE_PAGE_MAX_WIDTH;
    const lockedPanelWidth =
      (isNavLocked ? 300 : 0) + (isSettingLocked ? 300 : 0);
    let baseWidth = isNarrowSinglePage
      ? document.body.clientWidth - 2 * margin - 80 - lockedPanelWidth
      : document.body.clientWidth * 0.6;
    //窄窗口的基准宽度已扣除固定侧边栏，缩放后不再重复扣减
    let preWidth =
      baseWidth * Math.abs(parseFloat(scale)) -
      (isNarrowSinglePage ? 0 : lockedPanelWidth);
    let width = findValidMultiple(preWidth);
    pageOffset = `calc(50vw + ${isNavLocked ? 150 : 0}px - ${
      isSettingLocked ? 150 : 0
    }px - ${width / 2}px)`;
    pageWidth = width;
  } else if (readerMode === "double") {
    let width = findValidMultiple(
      document.body.clientWidth -
        2 * margin -
        80 -
        (isNavLocked ? 300 : 0) -
        (isSettingLocked ? 300 : 0)
    );
    pageOffset = `calc(50vw + ${isNavLocked ? 150 : 0}px - ${
      isSettingLocked ? 150 : 0
    }px - ${width / 2}px)`;
    pageWidth = width;
  }
  if (pageWidth > document.body.clientWidth) {
    pageWidth = document.body.clientWidth - 106;
    pageOffset = 50 + "px";
  }
  return {
    pageOffset,
    pageWidth: pageWidth + "px",
  };
};
export const loadFontData = async () => {
  try {
    if (!window.queryLocalFonts) return [];
    const availableFonts = await window.queryLocalFonts();
    return availableFonts.map((font: any) => {
      return {
        label: font.fullName,
        value: `"${font.fullName}", "${font.postscriptName}", "${font.family}"`,
      };
    });
  } catch (error) {
    console.error(error);
  }
};

export function removeSearchParams() {
  const url = new URL(window.location.href.split("?")[0]);
  window.history.replaceState({}, document.title, url.toString());
}
export const preCacheAllBooks = async (bookList: Book[]) => {
  for (let index = 0; index < bookList.length; index++) {
    const selectedBook = bookList[index];
    if (selectedBook.format === "PDF" || isFixedLayoutBook(selectedBook)) {
      continue;
    }
    if (
      await BookUtil.isBookExist(
        "cache-" + selectedBook.key,
        "zip",
        selectedBook.path
      )
    ) {
      continue;
    }

    let result: any = await BookUtil.fetchBook(
      selectedBook.key,
      selectedBook.format.toLowerCase(),
      true,
      selectedBook.path
    );
    let rendition = BookHelper.getRendition(
      result,
      {
        format: selectedBook.format,
        readerMode: "",
        charset: selectedBook.charset,
        animation: ConfigService.getReaderConfig("animation") || "none",
        convertChinese: ConfigService.getReaderConfig("convertChinese"),
        bookLayout: ConfigService.getReaderConfig("bookLayout") || "",
        textRules: getTextRules(selectedBook.key),
        codeHighlight: ConfigService.getReaderConfig("codeHighlight") || "",
        fullTranslationMode: "no",
        textOrientation: ConfigService.getReaderConfig("textOrientation"),
        parserRegex: "",
        isDarkMode: "no",
        isMobile: "no",
        password: getPdfPassword(selectedBook),
        isScannedPDF: selectedBook?.description?.includes("scanned")
          ? "yes"
          : "no",
        isKeepPDFBackground: "no",
        pageGap: ConfigService.getReaderConfig("pageGap"),
      },
      Kookit
    );
    let cache = await rendition.preCache(result);
    if (cache !== "err" || cache) {
      await BookUtil.addBook("cache-" + selectedBook.key, "zip", cache);
      toast.dismiss("add-book");
    }
  }
};
export const generateSyncRecord = async () => {
  ConfigService.setAllSyncRecord({});
  for (let database of CommonTool.databaseList) {
    let itemList = await DatabaseService.getAllRecords(database);
    for (let item of itemList) {
      ConfigService.setSyncRecord(
        {
          type: "database",
          catergory: "sqlite",
          name: database,
          key: item.key,
        },
        { operation: "save", time: Date.now() }
      );
    }
  }
  for (let config of CommonTool.configList) {
    if (
      config === "themeColors" ||
      config === "recentBooks" ||
      config === "deletedBooks" ||
      config === "favoriteBooks" ||
      config === "noteTags"
    ) {
      if (ConfigService.getAllListConfig(config).length > 0) {
        ConfigService.setSyncRecord(
          {
            type: "config",
            catergory: "listConfig",
            name: "general",
            key: config,
          },
          {
            operation: "update",
            time: Date.now(),
          }
        );
      }
    }
    if (
      config === "readingTime" ||
      config === "recordLocation" ||
      config === "pdfCrop"
    ) {
      let configItems: string[] = Object.keys(
        ConfigService.getAllObjectConfig(config)
      );
      for (let index = 0; index < configItems.length; index++) {
        let itemName = configItems[index];
        ConfigService.setSyncRecord(
          {
            type: "config",
            catergory: "objectConfig",
            name: config,
            key: itemName,
          },
          {
            operation: "update",
            time: Date.now(),
          }
        );
      }
    }
    if (config === "shelfList") {
      let itemMap = ConfigService.getAllMapConfig(config);
      let itemNameList = Object.keys(itemMap);
      for (let index = 0; index < itemNameList.length; index++) {
        let itemName = itemNameList[index];
        if (itemName === "New") continue;
        ConfigService.setSyncRecord(
          {
            type: "config",
            catergory: "mapConfig",
            name: config,
            key: itemName,
          },
          {
            operation: "update",
            time: Date.now(),
          }
        );
      }
    }
  }
  let collectionItems: string[] = Object.keys(
    ConfigService.getAllObjectConfig("bookCollection")
  );
  for (let index = 0; index < collectionItems.length; index++) {
    ConfigService.setSyncRecord(
      {
        type: "config",
        catergory: "objectConfig",
        name: "bookCollection",
        key: collectionItems[index],
      },
      {
        operation: "update",
        time: Date.now(),
      }
    );
  }
};
export const handleContextMenu = (id: string, isInput: boolean = false) => {
  if (!isElectron) return;
  if (!window.electronAPI?.clipboard) return "";
  const clipboard = window.electronAPI.clipboard;
  const text = clipboard.readText();
  // fill the text into the box
  if (!isInput) {
    let textarea = document.getElementById(id) as HTMLTextAreaElement;
    textarea.value = text;
    textarea.textContent = text;
    triggerReactChange(id, text);
  } else {
    document.getElementById(id)?.setAttribute("value", text);
    triggerReactChange(id, text);
  }
};
function triggerReactChange(id: string, value: string) {
  const element: any = document.getElementById(id);
  if (!element) return;

  // 设置值
  element.value = value;

  // 创建合成事件对象
  const syntheticEvent = {
    target: {
      id: id,
      value: value,
    },
    currentTarget: {
      value: value,
    },
    preventDefault: () => {},
    stopPropagation: () => {},
  };

  // 获取 React 实例
  const reactPropKey = Object.keys(element).find((key) =>
    key.startsWith("__reactProps$")
  );
  const reactInstance = reactPropKey ? element[reactPropKey] : null;

  // 调用 onChange 处理函数
  if (reactInstance && reactInstance.onChange) {
    reactInstance.onChange(syntheticEvent);
  }
}
export const getFullTranslationTarget = (): string => {
  const langCode =
    ConfigService.getReaderConfig("fullTranslationTarget") ||
    ConfigService.getReaderConfig("lang") ||
    "zhCN";
  return KookitConfig.ConvertLangMap[langCode];
};
export const getDefaultTransTarget = (langList) => {
  //reverse key and value
  let langMap = {};
  for (let key in langList) {
    langMap[langList[key]] = key;
  }

  const lang = ConfigService.getReaderConfig("lang");
  const langKeys = Object.keys(langMap);
  let langTarget = langKeys.find((key) =>
    key.includes(KookitConfig.ConvertLangMap[lang])
  );
  return langMap[langTarget || "English"];
};
export const WEBSITE_URL = "https://koodoreader.com/";
export const CN_WEBSITE_URL = "https://koodoreader.com/";
export const WEB_APP_URL = "https://web.koodoreader.com/";
export const CN_WEB_APP_URL = "https://web.koodoreader.com/";
export const WEBSITE_LANGS = [
  "zh",
  "en",
  "ja",
  "ko",
  "fr",
  "de",
  "es",
  "pt",
  "ru",
];
export const getServerRegion = () => {
  const savedRegion = ConfigService.getItem("serverRegion");
  if (savedRegion) {
    return savedRegion === "china" ? "china" : "global";
  }
  // 本地推断是同步的，一旦推断出来就立刻落盘，让首次调用成为唯一的决策点。
  // 之前这里只推断不落盘，落盘发生在 handleFetchAuthed / handleFetchPlugins
  // 的 await 之后、且硬编码为 "global"：token 还在但 ConfigService 被清空时，
  // 按 locale 推断成 china 之后又被改写成 global，拿中国区签发的 refresh_token
  // 去请求全球区接口，直接 401 invalid refresh token。
  let isUseCN = false;
  if (navigator.language && navigator.language === "zh-CN") {
    isUseCN = true;
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (timeZone && ["Asia/Shanghai", "Asia/Urumqi"].includes(timeZone)) {
    isUseCN = true;
  }
  const region = isUseCN ? "china" : "global";
  ConfigService.setItem("serverRegion", region);
  return region;
};
export const getWebsiteUrl = () => {
  return getServerRegion() === "china" ? CN_WEBSITE_URL : WEBSITE_URL;
};
export const getWebAppUrl = () => {
  return getServerRegion() === "china" ? CN_WEB_APP_URL : WEB_APP_URL;
};
export const getWebsiteLang = () => {
  const lang = ConfigService.getReaderConfig("lang") || "en";
  return WEBSITE_LANGS.find((code) => lang.startsWith(code)) || "en";
};
export const formatTimestamp = (timestamp) => {
  if (!timestamp) return "";

  const date = new Date(timestamp);
  // return date.toLocaleDateString() + " " + date.toLocaleTimeString();
  return date.toLocaleDateString();
};
export const formatDateToDay = (value?: string): string => {
  if (!value) return "";
  const match = String(value).match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!match) return String(value);
  return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
};
export const checkMissingBook = async () => {
  if (!isElectron) return;
  var fs = window.electronAPI.fs;
  var path = window.electronAPI.path;
  let bookList = (await BookUtil.getBookList()) as Book[];
  let failedBooks: string[] = [];
  for (let index = 0; index < bookList.length; index++) {
    const book = bookList[index];
    let fileName = book.key + "." + book.format.toLowerCase();
    let expectedPath = path.join(getStorageLocation() || "", `book`, fileName);
    if (fs.existsSync(expectedPath)) {
      continue;
    }
    // create folder if not exists
    if (!fs.existsSync(path.join(getStorageLocation() || "", "book"))) {
      fs.mkdirSync(path.join(getStorageLocation() || "", "book"), {
        recursive: true,
      });
    }
    if (book.path && fs.existsSync(book.path)) {
      try {
        fs.copyFileSync(book.path, expectedPath);
      } catch (error) {
        // a single book copy failure should not interrupt the whole sync
        console.error(
          "Failed to restore book from original path:",
          book.name,
          error
        );
        failedBooks.push(book.name);
      }
    }
  }
  if (failedBooks.length > 0) {
    toast.error(
      i18n.t(
        "Failed to restore books from their original path, sync will continue"
      ) +
        ": " +
        failedBooks.slice(0, 3).join(", ") +
        (failedBooks.length > 3 ? "..." : ""),
      { duration: 6000 }
    );
  }
};
export const checkBrokenDatabase = async () => {
  let localSyncRecords = ConfigService.getAllSyncRecord();
  let localBooks = Object.keys(localSyncRecords).filter(
    (item) =>
      item.startsWith("database.sqlite.books") &&
      localSyncRecords[item].operation !== "delete"
  );
  let actualbooks = await DatabaseService.getAllRecordKeys("books");
  if (localBooks.length > 0 && actualbooks.length === 0) {
    return true;
  }
  return false;
};
export const testConnection = async (driveName: string, driveConfig: any) => {
  toast.loading(i18n.t("Testing connection..."), {
    id: "testing-connection-id",
  });
  if (isElectron) {
    const ipcRenderer = window.electronAPI;
    const fs = window.electronAPI.fs;
    if (!fs.existsSync(getStorageLocation() + "/config")) {
      fs.mkdirSync(getStorageLocation() + "/config", { recursive: true });
    }
    fs.writeFileSync(getStorageLocation() + "/config/test.txt", "Hello world!");
    let result = await ipcRenderer.invoke("cloud-upload", {
      ...driveConfig,
      fileName: "test.txt",
      service: driveName,
      type: "config",
      storagePath: getStorageLocation(),
      isUseCache: false,
    });
    if (fs.existsSync(getStorageLocation() + "/config/test.txt")) {
      fs.unlinkSync(getStorageLocation() + "/config/test.txt");
    }
    if (result) {
      toast.success(i18n.t("Connection successful"), {
        id: "testing-connection-id",
      });
      await ipcRenderer.invoke("cloud-delete", {
        ...driveConfig,
        fileName: "test.txt",
        service: driveName,
        type: "config",
        storagePath: getStorageLocation(),
        isUseCache: false,
      });
    } else {
      toast.error(i18n.t("Connection failed"), {
        id: "testing-connection-id",
      });
      if (
        driveName === "webdav" &&
        driveConfig &&
        driveConfig?.url &&
        driveConfig?.url?.includes("jianguoyun.com")
      ) {
        toast.error(
          i18n.t(
            "Please make sure the KoodoReader folder is created in the root directory of your Jianguoyun account, not in the My Jianguoyun folder."
          ),
          {
            id: "jianguoyun-folder-error",
            duration: 4000,
          }
        );
      }
    }

    return result;
  } else {
    let syncUtil = new SyncUtil(driveName, driveConfig);
    // 上传到云端
    let result = await syncUtil.uploadFile(
      "test.txt",
      "config",
      new Blob(["Hello world!"])
    );
    if (!result) {
      toast.error(i18n.t("Connection failed"), {
        id: "testing-connection-id",
      });
      return false;
    } else {
      toast.success(i18n.t("Connection successful"), {
        id: "testing-connection-id",
      });
    }

    // 删除云端文件
    return await syncUtil.deleteFile("test.txt", "config");
  }
};
export const testCORS = async (url: string) => {
  if (isElectron) return true;
  try {
    const response = await fetch(url, {
      method: "GET", // 或 'POST' 等
      mode: "cors", // 明确指定跨域模式
      signal: AbortSignal.timeout(8000), // 8 秒超时，避免不可达 URL 长时间挂起
      headers: {
        "Content-Type": "application/json", // 如果是POST，可添加
      },
      // body: JSON.stringify({ test: 'data' }) // 如果是POST
    });
    if (response.ok) {
      return true;
    } else {
      return true;
    }
  } catch (error) {
    console.error("CORS test failed for URL:", url, error);
    if (window.location.href.startsWith("https://")) {
      if (url.startsWith("http://")) {
        toast.error(
          i18n.t(
            "This data source cannot be accessed due to browser's security policy. Please switch to another data source or HTTPS-based service provider."
          ),
          {
            duration: 8000,
          }
        );
        return false;
      }
    } else {
      toast.error(
        i18n.t(
          "This data source cannot be accessed from browser due to CORS policy. Please switch to another data source or CORS-enabled service provider."
        ) +
          " " +
          i18n.t("You can also use the desktop app to avoid this issue.")
      );
    }

    console.error("CORS not supported:", error);
    return false;
  }
};
export const getPdfPassword = (book: Book) => {
  if (book.format !== "PDF" || !book?.description) return "";
  // 匹配形如 protected PDF: #password# 的内容
  const match = book.description.match(/protected PDF: #(.+?)#/);
  return match ? match[1] : "";
};
export const showDownloadProgress = (
  service: string,
  type: string,
  bookSize: number,
  toastId: string = "offline-book"
) => {
  if (bookSize === 0) {
    return setTimeout(() => {
      console.warn("Book size is 0, skipping download progress.");
    }, 1000);
  }
  let isFirst = true;
  let timer = setInterval(async () => {
    let downloadedSize = 0;
    if (isElectron) {
      if (type === "cloud") {
        let tokenConfig = await getCloudConfig(service);
        let config = {
          ...tokenConfig,
          service: service,
          storagePath: getStorageLocation(),
        };
        downloadedSize = await window.electronAPI.invoke(
          "cloud-progress",
          config
        );
      } else {
        let tokenConfig = await getCloudConfig(service);
        downloadedSize = await window.electronAPI.invoke("picker-progress", {
          ...tokenConfig,
          baseFolder: "",
          service: service,
          currentPath: "",
          storagePath: getStorageLocation(),
        });
      }
      if (isFirst && downloadedSize > 0) {
        downloadedSize = 0;
        isFirst = false;
      }
      let progress = downloadedSize / bookSize;
      toast.loading(
        i18n.t("Downloading") + " (" + parseInt(progress * 100 + "") + "%)",
        {
          id: toastId,
          position: "bottom-center",
        }
      );
    } else {
      if (type === "cloud") {
        let syncUtil = await SyncService.getSyncUtil();
        downloadedSize = await syncUtil.getDownloadedSize();
      } else {
        let pickerUtil = await SyncService.getPickerUtil(service);
        downloadedSize = await pickerUtil.getDownloadedSize();
      }
      if (isFirst && downloadedSize > 0) {
        downloadedSize = 0;
        isFirst = false;
      }
      let progress = downloadedSize / bookSize;
      toast.loading(
        i18n.t("Downloading") + " (" + parseInt(progress * 100 + "") + "%)",
        {
          id: toastId,
          position: "bottom-center",
        }
      );
    }
  }, 500);
  return timer;
};
export const showTaskProgress = async (
  _handleSyncStateChange: (isSync: boolean) => void
) => {
  let config = {};
  let timer: any;
  let service = ConfigService.getItem("defaultSyncOption");
  if (!service) {
    toast(
      i18n.t("Please add data source in the setting-Sync and backup first")
    );
    return null;
  }
  if (isElectron) {
    let tokenConfig = await getCloudConfig(service);
    config = {
      ...tokenConfig,
      service: service,
      storagePath: getStorageLocation(),
    };
    await window.electronAPI.invoke("cloud-reset", config);
  } else {
    let syncUtil = await SyncService.getSyncUtil();
    syncUtil.resetCounters();
  }
  timer = setInterval(async () => {
    if (isElectron) {
      let stats = await window.electronAPI.invoke("cloud-stats", config);
      if (
        stats.total > 0 &&
        ConfigService.getReaderConfig("hideSyncProgress") !== "yes"
      ) {
        toast.loading(
          i18n.t("Start Transferring Data") +
            " (" +
            stats.completed +
            "/" +
            stats.total +
            ")" +
            " (" +
            i18n.t(
              driveList.find(
                (item) =>
                  item.value === ConfigService.getItem("defaultSyncOption")
              )?.label || ""
            ) +
            ")",
          {
            id: "syncing",
            position: "bottom-center",
          }
        );
      }
    } else {
      let syncUtil = await SyncService.getSyncUtil();
      let stats = await syncUtil.getStats();
      if (
        stats.total > 0 &&
        ConfigService.getReaderConfig("hideSyncProgress") !== "yes"
      ) {
        toast.loading(
          i18n.t("Start Transferring Data") +
            " (" +
            stats.completed +
            "/" +
            stats.total +
            ")" +
            " (" +
            i18n.t(
              driveList.find(
                (item) =>
                  item.value === ConfigService.getItem("defaultSyncOption")
              )?.label || ""
            ) +
            ")",
          {
            id: "syncing",
            position: "bottom-center",
          }
        );
      }
    }
  }, 1000);
  return timer;
};
export const getTaskStats = async () => {
  let service = ConfigService.getItem("defaultSyncOption");
  if (!service) {
    toast(
      i18n.t("Please add data source in the setting-Sync and backup first")
    );
    return {};
  }
  if (isElectron) {
    let tokenConfig = await getCloudConfig(service);
    let config = {
      ...tokenConfig,
      service: service,
      storagePath: getStorageLocation(),
    };
    return await window.electronAPI.invoke("cloud-stats", config);
  } else {
    let syncUtil = await SyncService.getSyncUtil();
    return await syncUtil.getStats();
  }
};
export const compareVersions = (version1: string, version2: string) => {
  // Split strings by '.' and convert segments to numbers
  const parts1 = version1.split(".").map(Number);
  const parts2 = version2.split(".").map(Number);

  // Determine the maximum length to handle unequal segment counts
  const maxLength = Math.max(parts1.length, parts2.length);

  for (let i = 0; i < maxLength; i++) {
    // Use 0 for missing segments in shorter versions
    const part1 = parts1[i] || 0;
    const part2 = parts2[i] || 0;

    if (part1 > part2) {
      return 1; // version1 is greater
    }
    if (part1 < part2) {
      return -1; // version2 is greater
    }
  }

  return 0; // Versions are equal
};
export const clearAllData = async () => {
  let deviceUuid = "";
  if (!isElectron) {
    deviceUuid = ConfigService.getItem("fingerPrint") || "";
  }
  localStorage.clear();
  sessionStorage.clear();
  if (deviceUuid && !isElectron) {
    ConfigService.setItem("fingerPrint", deviceUuid);
  }
  //clear all indexed db data

  if (isElectron) {
    let storageLocation = getStorageLocation();
    const fs = window.electronAPI.fs;
    let databaseList = CommonTool.databaseList;
    for (let i = 0; i < databaseList.length; i++) {
      await window.electronAPI.invoke("close-database", {
        dbName: databaseList[i],
        storagePath: getStorageLocation(),
      });
    }
    if (fs.existsSync(storageLocation)) {
      fs.rmSync(storageLocation, { recursive: true, force: true });
    }
    const ipcRenderer = window.electronAPI;
    ipcRenderer.invoke("clear-all-data", {});
  }
  await localforage.clear();
};
export const resetKoodoSync = async () => {
  let encryptToken = await TokenService.getToken(
    ConfigService.getItem("defaultSyncOption") + "_token"
  );
  await updateUserConfig({
    is_enable_koodo_sync: "no",
    default_sync_option: ConfigService.getItem("defaultSyncOption"),
    default_sync_token: encryptToken || "",
  });
  setTimeout(() => {
    updateUserConfig({
      is_enable_koodo_sync: "yes",
      default_sync_option: ConfigService.getItem("defaultSyncOption"),
      default_sync_token: encryptToken || "",
    });
  }, 1000);
};
export const handleAutoCloudSync = async () => {
  let syncRes = await getCloudSyncToken();
  if (
    syncRes.code === 200 &&
    syncRes.data.default_sync_option &&
    syncRes.data.default_sync_option !== "icloud" &&
    syncRes.data.default_sync_option !== "folder" &&
    syncRes.data.default_sync_token
  ) {
    let supportedSources = driveList
      .filter((item) => {
        if (isElectron) {
          return item.support.includes("desktop");
        } else {
          return item.support.includes("browser");
        }
      })
      .map((item) => item.value);
    if (!supportedSources.includes(syncRes.data.default_sync_option)) {
      return false;
    }
    if (
      !isElectron &&
      (syncRes.data.default_sync_option === "webdav" ||
        syncRes.data.default_sync_option === "s3compatible")
    ) {
      return false;
    }
    ConfigService.setItem(
      "defaultSyncOption",
      syncRes.data.default_sync_option
    );
    ConfigService.setReaderConfig("isEnableKoodoSync", "yes");
    await TokenService.setToken(
      syncRes.data.default_sync_option + "_token",
      syncRes.data.default_sync_token
    );
    ConfigService.setListConfig(
      syncRes.data.default_sync_option,
      "dataSourceList"
    );
    return true;
  }
  return false;
};
export const detectLocalLanguage = (text: string): string => {
  const chinesePattern = /[\u4e00-\u9fff\u3000-\u303f\uf900-\ufaff]/g;
  const japanesePattern = /[\u3040-\u309f\u30a0-\u30ff]/g;
  const koreanPattern = /[\uac00-\ud7af\u1100-\u11ff]/g;

  const chineseCount = (text.match(chinesePattern) || []).length;
  const japaneseCount = (text.match(japanesePattern) || []).length;
  const koreanCount = (text.match(koreanPattern) || []).length;

  const cjkTotal = chineseCount + japaneseCount + koreanCount;
  if (cjkTotal / text.length <= 0.3) return "en";

  if (chineseCount >= japaneseCount && chineseCount >= koreanCount) return "zh";
  if (japaneseCount >= chineseCount && japaneseCount >= koreanCount)
    return "ja";
  return "ko";
};
export interface TextRule {
  id: string;
  type: "replace" | "delete";
  pattern: string;
  replacement?: string;
  matchType: "regex" | "plain";
  scope: "all" | "book";
  bookKey?: string;
  bookName?: string;
}

export const getTextRules = (bookKey?: string): TextRule[] => {
  const ruleList: string[] =
    ConfigService.getAllListConfig("textRuleList") || [];
  return ruleList
    .map((id) => ConfigService.getObjectConfig(id, "textRules", null))
    .filter((rule): rule is TextRule => {
      if (!rule) return false;
      if (rule.scope === "all") return true;
      return !!bookKey && rule.bookKey === bookKey;
    });
};

export const getParserRegex = (extension: string, bookKey?: string) => {
  let parserRegex = "";
  if (extension.toLowerCase().endsWith("txt")) {
    let defaultTxtParser = "Default parser";
    // Per-book parser overrides the global setting
    if (bookKey) {
      const rule = ConfigService.getObjectConfig(bookKey, "bookRules", {});
      if (rule?.defaultTxtParser) {
        defaultTxtParser = rule.defaultTxtParser;
      }
    }
    //历史bug，部分parser的取值为null
    let txtParsers: any[] = [
      ...Object.values(ConfigService.getAllObjectConfig("txtParsers")).filter(
        (parser) => parser
      ),
      ...KookitConfig.ContentRegxConfig,
    ];
    let txtParser = txtParsers.find(
      (parser) => parser && parser.value === defaultTxtParser
    );
    if (txtParser) {
      parserRegex = txtParser.regex;
    }
  }
  return parserRegex;
};
export const parseColorInput = (input: string): string | null => {
  const trimmed = input.trim();
  // Hex format: #rgb or #rrggbb
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return (
      "#" +
      trimmed
        .slice(1)
        .split("")
        .map((c) => c + c)
        .join("")
        .toLowerCase()
    );
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  // rgb/rgba format
  const match = trimmed.match(
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*[\d.]+\s*)?\)$/
  );
  if (match) {
    return (
      "#" +
      [match[1], match[2], match[3]]
        .map((v) =>
          Math.max(0, Math.min(255, parseInt(v, 10)))
            .toString(16)
            .padStart(2, "0")
        )
        .join("")
    );
  }
  return null;
};

export const normalizePickerColor = (
  color: string | undefined,
  fallback: string
): string => {
  if (!color) {
    return fallback;
  }

  if (color.startsWith("#")) {
    const hex = color.slice(1);
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return `#${hex.toLowerCase()}`;
    }
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return `#${hex
        .split("")
        .map((item) => item + item)
        .join("")
        .toLowerCase()}`;
    }
    return fallback;
  }

  const match = color.match(
    /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*[\d.]+\s*)?\)/
  );
  if (!match) {
    return fallback;
  }

  return `#${[match[1], match[2], match[3]]
    .map((item) => {
      const value = Math.max(0, Math.min(255, parseInt(item, 10)));
      return value.toString(16).padStart(2, "0");
    })
    .join("")}`;
};
export const splitSentences = (text: string, maxLength?: number) => {
  const lang = detectLocalLanguage(text);
  const resolvedMaxLength = maxLength ?? (lang === "en" ? 150 : 50);

  const segmenter = new (Intl as any).Segmenter(lang, {
    granularity: "sentence",
  });
  const segments = segmenter.segment(text);

  const sentences = Array.from(segments).map((s: any) => s.segment);
  const trimmed = sentences
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.trim() !== "");
  const splitLongSentence = (sentence: string): string[] => {
    if (sentence.length <= resolvedMaxLength) return [sentence];

    // Try splitting by common punctuation marks (Chinese and Western)
    // Avoid lookbehind (?<=) which is unsupported on low-version iOS Safari
    const rawParts = sentence.split(/([,，;；:：、…])/);
    const parts = [] as string[];
    for (let i = 0; i < rawParts.length; i += 2) {
      const merged = (rawParts[i] + (rawParts[i + 1] ?? "")).trim();
      if (merged.length > 0) {
        parts.push(merged);
      }
    }

    if (parts.length > 1) {
      // Greedily merge parts to minimize the number of resulting chunks
      const result: string[] = [];
      let current = "";
      for (const part of parts) {
        const candidate = current ? current + part : part;
        if (candidate.length <= resolvedMaxLength) {
          current = candidate;
        } else {
          if (current) result.push(current);
          // If a single part already exceeds maxLength, keep it as-is
          current = part;
        }
      }
      if (current) result.push(current);
      return result;
    }

    // No punctuation found, keep the sentence as-is
    return [sentence];
  };

  return trimmed
    .flatMap(splitLongSentence)
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));
};
export const trimSpecialCharacters = (text: string) => {
  return text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
};
export const checkReachPageEnd = (
  nodeIndex: number,
  nodeList: {
    text: string;
    voiceName: string;
    voiceEngine: string;
  }[],
  visibleTextList: string[],
  currentBook: Book
) => {
  if (visibleTextList.length === 0) return true;
  if (
    ConfigService.getAllListConfig("multiRoleVoiceBooks").includes(
      currentBook?.key
    )
  ) {
    if (
      visibleTextList[visibleTextList.length - 1].indexOf("“") > -1 ||
      visibleTextList[visibleTextList.length - 1].indexOf('"') > -1
    ) {
      return visibleTextList[visibleTextList.length - 1].endsWith(
        nodeList[nodeIndex].text
      );
    } else {
      return (
        visibleTextList[visibleTextList.length - 1] === nodeList[nodeIndex].text
      );
    }
  }
  let nodeTextList = nodeList.map((node) => node.text);
  let lastMatchIndex = findLastMatchIndex(nodeTextList, visibleTextList);
  return lastMatchIndex === nodeIndex;
};
export const findLastMatchIndex = (a: string[], b: string[]) => {
  let lastMatchIndex = -1;
  let aIndex = 0;

  for (let i = 0; i < b.length; i++) {
    // 从当前 aIndex 开始在 a 中查找 b[i]
    for (let j = aIndex; j < a.length; j++) {
      if (a[j].trim() === b[i].trim()) {
        lastMatchIndex = j;
        aIndex = j + 1;
        break;
      }
    }
    // 如果没找到，继续查找下一个 b 元素
  }

  return lastMatchIndex;
};
export const getICloudDrivePath = () => {
  if (!isElectron) return "";
  const fs = window.electronAPI.fs;
  const path = window.electronAPI.path;
  const os = window.electronAPI.os;

  let iCloudPath = "";

  // 自动检测iCloud Drive路径
  if (isElectron && window.electronAPI?.runtime?.platform === "darwin") {
    // macOS
    const possiblePath = path.join(
      os.homedir(),
      "Library",
      "Mobile Documents",
      "iCloud~com~koodoreader~expo",
      "Documents"
    );
    if (fs.existsSync(possiblePath)) {
      iCloudPath = possiblePath;
    }
  }

  // 如果自动检测失败，弹窗让用户手动选择
  if (!iCloudPath || !fs.existsSync(iCloudPath)) {
    return "";
  }

  // 验证路径是否有效
  if (iCloudPath && fs.existsSync(iCloudPath)) {
    return iCloudPath;
  }
  return "";
};
export const prepareThirdConfig = async (service: string, config: any) => {
  if (
    service === "adrive" ||
    service === "boxnet" ||
    service === "dropbox" ||
    service === "dubox" ||
    service === "google" ||
    service === "microsoft" ||
    service === "microsoft_exp" ||
    service === "google_exp" ||
    service === "yandex" ||
    service === "yiyiwu"
  ) {
    if (
      config.access_token &&
      config.expires_at > new Date().getTime() + 15 * 60 * 1000
    ) {
      return config;
    }

    // Get access token
    let refreshToken = config.refresh_token;
    let res = await refreshThirdToken(service, refreshToken);
    //网络问题不移除数据源
    if (res && res.code === 503) {
      return {};
    }
    if (!res.data || !res.data.access_token) {
      toast.error(
        i18n.t(
          "The authentication token for your data source is no longer valid, please reauthorize in the settings"
        ),
        {
          id: "syncing",
          duration: 6000,
        }
      );
      let targetDrive = service;
      await TokenService.setToken(targetDrive + "_token", "");
      SyncService.removeSyncUtil(targetDrive);
      removeCloudConfig(targetDrive);
      if (isElectron) {
        const ipcRenderer = window.electronAPI;
        await ipcRenderer.invoke("cloud-close", {
          service: targetDrive,
        });
      }
      ConfigService.deleteListConfig(targetDrive, "dataSourceList");
      if (targetDrive === ConfigService.getItem("defaultSyncOption")) {
        ConfigService.removeItem("defaultSyncOption");
      }
      reloadManager();
      return {};
    }
    if (
      service === "adrive" ||
      service === "boxnet" ||
      service === "dubox" ||
      service === "yiyiwu"
    ) {
      config.refresh_token = res.data.refresh_token;
      config.access_token = res.data.access_token;
      config.expires_at = new Date().getTime() + res.data.expires_in * 1000;
    } else {
      config.access_token = res.data.access_token;
      config.expires_at = new Date().getTime() + res.data.expires_in * 1000;
    }
    let response: any = await encryptToken(service, config);
    if (response.code === 200) {
      if (
        ConfigService.getReaderConfig("isEnableKoodoSync") === "yes" &&
        ConfigService.getItem("defaultSyncOption") === service
      ) {
        let syncToken = await TokenService.getToken(service + "_token");
        await updateUserConfig({
          is_enable_koodo_sync: "yes",
          default_sync_option: service,
          default_sync_token: syncToken || "",
        });
      }
    }
    SyncService.removeSyncUtil(service);
    removeCloudConfig(service);
    if (isElectron) {
      const ipcRenderer = window.electronAPI;
      await ipcRenderer.invoke("cloud-close", {
        service: service,
      });
    }

    return config;
  } else {
    return config;
  }
};
export const isTokenExpired = async (service: string): Promise<boolean> => {
  let config = await getCloudToken(service);
  if (!config) {
    return false;
  }

  if (
    service === "adrive" ||
    service === "boxnet" ||
    service === "dropbox" ||
    service === "dubox" ||
    service === "google" ||
    service === "microsoft" ||
    service === "microsoft_exp" ||
    service === "google_exp" ||
    service === "yandex" ||
    service === "yiyiwu"
  ) {
    if (
      config.access_token &&
      config.expires_at > new Date().getTime() + 15 * 60 * 1000
    ) {
      return false;
    }
    return true;
  } else {
    return false;
  }
};
export const langToName = (lang: string) => {
  let regionCode = lang.split("-")[1];
  let langCode = lang.split("-")[0];
  if (!languageENMap["languages"][langCode]) {
    return lang;
  }
  if ((ConfigService.getReaderConfig("lang") || "").startsWith("zh")) {
    return (
      languageCNMap["languages"][langCode] +
      (regionCode && languageCNMap["territories"][regionCode]
        ? " (" + languageCNMap["territories"][regionCode] + ")"
        : "")
    );
  } else {
    return (
      languageENMap["languages"][langCode] +
      (regionCode && languageENMap["territories"][regionCode]
        ? " (" + languageENMap["territories"][regionCode] + ")"
        : "")
    );
  }
};
export const getBookPartialMd5 = async (book: Book) => {
  if (isElectron) {
    const filePath = BookUtil.getBookPath(book);
    if (!filePath || !window.electronAPI?.crypto) return null;
    try {
      return await window.electronAPI.crypto.partialMd5(filePath);
    } catch (error) {
      return;
    }
  } else {
    function partialMD5(arrayBuffer) {
      if (!arrayBuffer) return;

      const step = 1024;
      const size = 1024;
      const fileSize = arrayBuffer.byteLength;
      const hash = CryptoJS.algo.MD5.create();

      for (let i = -1; i <= 10; i++) {
        const position = step << (2 * i);

        if (position >= fileSize) {
          break;
        }

        const endPosition = Math.min(position + size, fileSize);
        const chunk = arrayBuffer.slice(position, endPosition);

        if (chunk.byteLength > 0) {
          // 将 ArrayBuffer 转换为 WordArray
          const wordArray = CryptoJS.lib.WordArray.create(
            new Uint8Array(chunk)
          );
          hash.update(wordArray);
        } else {
          break;
        }
      }

      return hash.finalize().toString();
    }
    let bookBuffer = await BookUtil.fetchBook(
      book.key,
      book.format.toLowerCase(),
      true,
      book.path
    );
    const md5 = partialMD5(bookBuffer);
    return md5;
  }
};
// Old name → new hex color mapping for config migration
const LEGACY_COLOR_MAP: Record<string, string> = {
  blue: "#0179CA",
  green: "#008F91",
  red: "#F16464",
  purple: "#6867D1",
};

export function migrateConfig(): void {
  const current = ConfigService.getReaderConfig("themeColor");
  if (current && LEGACY_COLOR_MAP[current]) {
    ConfigService.setReaderConfig("themeColor", LEGACY_COLOR_MAP[current]);
  }
  const isUseLocal = ConfigService.getReaderConfig("isUseLocal");
  if (isUseLocal) {
    ConfigService.setItem("isUseLocal", isUseLocal);
    ConfigService.setReaderConfig("isUseLocal", "");
  }
}
export const BRUSH_COLORS = [
  "#E53131",
  "#F08C00",
  "#F5C400",
  "#1FA861",
  "#1B8CF0",
  "#6C5CE7",
  "#E54394",
  "#2C2C2C",
];

export const BRUSH_WIDTHS = [2, 4, 8, 14];
export const ERASER_WIDTH_MIN = 6;
export const ERASER_WIDTH_MAX = 60;
export const ERASER_WIDTH_STEP = 2;
export const ERASER_WIDTH_DEFAULT = 24;
export const HIGHLIGHTER_COLORS = [
  "#FFE54C",
  "#6FFB6B",
  "#FF8AD1",
  "#FFB05C",
  "#6CF2FF",
  "#C9A3FF",
  "#FF8A8A",
  "#7AB5FF",
];
export const HIGHLIGHTER_WIDTHS = [4, 8, 14, 20];
export const SHAPE_TYPES = ["rect", "circle", "ellipse", "line", "arrow"];
export const ANNOTATION_LINE_STYLES = ["solid", "dashed", "dotted"];
export const TEXT_SIZE_MIN = 12;
export const TEXT_SIZE_MAX = 72;
export const TEXT_SIZE_STEP = 1;
export const TEXT_COLORS = [
  "#E53131",
  "#F08C00",
  "#F5C400",
  "#1FA861",
  "#1B8CF0",
  "#6C5CE7",
  "#E54394",
  "#2C2C2C",
];
export const getDefaultOcrEngine = (currentBook: any) => {
  const isScanned = !!currentBook?.description?.includes("scanned");
  const engine = ConfigService.getReaderConfig(
    isScanned ? "scannedOcrEngine" : "textOcrEngine"
  );
  if (engine) return engine;
  if (isScanned) {
    return "paddle";
  } else {
    return "system-ocr";
  }
};
export const getOcrLangList = (engine: string, plugin?: Plugin) => {
  const pluginDefinition = getBuiltinPluginDefinition(engine);
  // 内置 OCR 插件以目录定义为准，自定义 OCR 插件则由调用方传入已安装的记录
  const langList =
    pluginDefinition?.type === "ocr"
      ? pluginDefinition.langList
      : plugin?.type === "ocr"
        ? plugin.langList
        : undefined;
  if (langList) {
    if (Array.isArray(langList)) {
      if (langList.length <= 1) {
        return [];
      }
      return langList.map((item) => ({
        label: item.nativeLang || item.lang,
        value: item.code,
        lang: item.code,
      }));
    }
    if (
      Object.keys(langList).length <= 1 &&
      !pluginDefinition?.defaultConfig.language
    ) {
      return [];
    }
    return Object.entries(langList).map(([value, label]) => ({
      label: String(label),
      value,
      lang: value,
    }));
  }
  let list: any[];
  if (engine === "tesseract") {
    list = ocrTesseractLangList;
  } else if (engine === "official-ai-ocr") {
    list = [
      {
        label: "General",
        value: "general",
        lang: "general",
      },
      {
        label: "Accurate",
        value: "accurate",
        lang: "accurate",
      },
    ];
  } else if (engine === "system-ocr") {
    list = [
      {
        label: "Auto",
        value: "auto",
        lang: "auto",
      },
    ];
  } else {
    list = getOcrPaddleLangList();
  }
  return list;
};
export const getDefaultOcrLang = (
  engine: string,
  currentBook: any,
  plugin?: Plugin
) => {
  const pluginDefinition = getBuiltinPluginDefinition(engine);
  if (pluginDefinition?.type === "ocr" || plugin?.type === "ocr") {
    const pluginLangList = getOcrLangList(engine, plugin);
    if (pluginLangList.length === 0) {
      return "";
    }
    const lang = ConfigService.getReaderConfig(
      currentBook?.description?.includes("scanned")
        ? "scannedOcrLang"
        : "textOcrLang"
    );
    if (lang && pluginLangList.some((item) => item.value === lang)) {
      return lang;
    }
    return "";
  }
  const lang = ConfigService.getReaderConfig(
    currentBook?.description?.includes("scanned")
      ? "scannedOcrLang"
      : "textOcrLang"
  );
  if (lang) return lang;
  if (engine === "tesseract") {
    return (
      ocrTesseractLangList.find(
        (item) => item.lang === ConfigService.getReaderConfig("lang")
      )?.value || "chi_sim"
    );
  } else if (engine === "official-ai-ocr") {
    return "general";
  } else if (engine === "system-ocr") {
    return "auto";
  } else if (engine === "paddle") {
    return "standard_v5_mobile";
  }
};
export const CONTEXT_MENU_WIDTH = 200;
export const CONTEXT_MENU_ITEM_HEIGHT = 33;
export const CONTEXT_MENU_PADDING = 5;
export const CONTEXT_MENU_MARGIN = 8;
export const SUBMENU_GAP = 195; // 子菜单相对主菜单的水平偏移（约等于主菜单宽度）

export interface Viewport {
  width: number;
  height: number;
}

export function estimateMenuHeight(itemCount: number): number {
  return itemCount * CONTEXT_MENU_ITEM_HEIGHT + CONTEXT_MENU_PADDING * 2;
}

// 将菜单左上角 (left, top) 校正到视口内，菜单宽 menuWidth 高 menuHeight。
export function clampMenuPosition(
  left: number,
  top: number,
  menuWidth: number,
  menuHeight: number,
  viewport?: Viewport
): { left: number; top: number } {
  const vw = viewport || {
    width: window.innerWidth,
    height: window.innerHeight,
  };
  const clampedLeft = Math.max(
    CONTEXT_MENU_MARGIN,
    Math.min(left, vw.width - menuWidth - CONTEXT_MENU_MARGIN)
  );
  const clampedTop = Math.max(
    CONTEXT_MENU_MARGIN,
    Math.min(top, vw.height - menuHeight - CONTEXT_MENU_MARGIN)
  );
  return { left: clampedLeft, top: clampedTop };
}

// 定位子菜单：默认与触发项顶部对齐并向下展开；下方空间不足时向上展开，
// 让子菜单底部与触发项底部对齐，避免两者之间留下空隙，
// 否则鼠标从触发项移入子菜单时会先离开菜单区域导致菜单被关闭。
export function getSubmenuPosition(
  left: number,
  triggerTop: number,
  triggerHeight: number,
  menuWidth: number,
  menuHeight: number,
  viewport?: Viewport
): { left: number; top: number } {
  const vh = (
    viewport || {
      width: window.innerWidth,
      height: window.innerHeight,
    }
  ).height;
  const top =
    triggerTop + menuHeight + CONTEXT_MENU_MARGIN > vh
      ? triggerTop + triggerHeight - menuHeight
      : triggerTop;
  return clampMenuPosition(left, top, menuWidth, menuHeight, viewport);
}

// 子菜单(宽 subWidth)从 anchorLeft 处向右(先叠 SUBMENU_GAP)展开是否会超右缘。
// 若超界应改为向左展开。
export function shouldSubmenuOpenLeft(
  anchorLeft: number,
  subWidth: number,
  viewport?: Viewport
): boolean {
  const vw = viewport || {
    width: window.innerWidth,
    height: window.innerHeight,
  };
  return anchorLeft + SUBMENU_GAP + subWidth + CONTEXT_MENU_MARGIN > vw.width;
}

export const AUTO_IMPORT_FOLDERS_KEY = "autoImportFolders";

export interface BookPathIndex {
  existingPaths: Set<string>;
  sizeSet: Set<number>;
}

export const getBookPathIndex = async (): Promise<BookPathIndex> => {
  const existingPaths = new Set<string>();
  const sizeSet = new Set<number>();
  const bookListResult = await window.electronAPI.invoke(
    "custom-database-command",
    {
      query: `SELECT path, size FROM books`,
      dbName: "books",
      storagePath: ConfigService.getItem("storageLocation"),
      executeType: "all",
    }
  );
  (bookListResult || []).forEach((item: any) => {
    if (item.path) existingPaths.add(item.path);
    if (item.size != null) sizeSet.add(item.size);
  });
  return { existingPaths, sizeSet };
};

export const collectSupportedFiles = (
  fs: any,
  path: any,
  dirPath: string
): string[] => {
  let files: string[] = [];
  try {
    const items = fs.readdirSync(dirPath);
    for (const item of items) {
      const fullPath = path.join(dirPath, item);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory && !stat.isFile) {
        files = files.concat(collectSupportedFiles(fs, path, fullPath));
      } else if (stat.isFile) {
        const ext = path.extname(item).toLowerCase();
        if (supportedFormats.includes(ext)) {
          files.push(fullPath);
        }
      }
    }
  } catch (error) {
    console.error(`Error reading directory ${dirPath}:`, error);
  }
  return files;
};

// Lightweight dedup: only read db size/path, no file read, no md5.
// A path match means already imported; a size match against any book in
// the library also counts as already imported, regardless of path.
export const scanFolderForNewBooks = async (
  folderPath: string,
  importFile: (file: any) => Promise<void>,
  index?: BookPathIndex
): Promise<number> => {
  const fs = window.electronAPI.fs;
  const path = window.electronAPI.path;
  const { existingPaths, sizeSet } = index || (await getBookPathIndex());
  const files = collectSupportedFiles(fs, path, folderPath);
  let imported = 0;
  for (const filePath of files) {
    const fileName = path.basename(filePath);
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile) continue;
      if (existingPaths.has(filePath)) continue;
      if (sizeSet.has(stat.size)) {
        continue;
      }
      const buffer = await fs.promises.readFile(filePath);
      const arraybuffer = new Uint8Array(buffer).buffer;
      const blob = new Blob([arraybuffer]);
      const file: any = new File([blob], fileName);
      file.path = filePath;
      await importFile(file);
      existingPaths.add(filePath);
      imported++;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      toast.error(
        i18n.t("Import failed") + ": " + fileName + " - " + errorMessage
      );
      console.error(`Error processing file ${filePath}:`, error);
    }
  }
  return imported;
};

export const getTarEntries = async (
  filePath: string
): Promise<{ entryPath: string; size: number; fileName: string }[]> => {
  if (!isElectron) {
    throw new Error("getTarEntries is only supported in Electron");
  }
  return await window.electronAPI.invoke("list-tar-file", { filePath });
};
export const getZipEntries = async (
  filePath: string
): Promise<{ entryPath: string; size: number; fileName: string }[]> => {
  if (!isElectron) {
    throw new Error("getZipEntries is only supported in Electron");
  }
  return await window.electronAPI.invoke("list-zip-file", { filePath });
};
export const clearComicTemp = () => {
  try {
    const fs = window.electronAPI.fs;
    const path = window.electronAPI.path;
    // 主进程解压漫画到 userData/uploads/comic（dirPath/comic），
    // 不是 dirname(storageLocation)/comic；自定义书库时后者可能在允许目录外。
    const dirPath = window.electronAPI.sendSync("user-data", "ping");
    const base = path.join(dirPath, "comic");
    if (fs.existsSync(base)) {
      fs.rmSync(base, { recursive: true, force: true });
    }
  } catch (e) {
    console.error("clear comic temp error", e);
  }
};
const readArchiveBuffer = async (
  channel: string,
  entryPath: string,
  filePath: string
): Promise<ArrayBuffer> => {
  const extracted: string[] = await window.electronAPI.invoke(channel, {
    filePath,
    entries: [entryPath],
  });
  const extractedPath =
    Array.isArray(extracted) && extracted.length > 0 ? extracted[0] : "";
  if (!extractedPath) {
    throw new Error("Failed to extract archive entry");
  }
  const fs = window.electronAPI.fs;
  const buf: Buffer = fs.readFileSync(extractedPath);
  const arrayBuffer = new ArrayBuffer(buf.byteLength);
  new Uint8Array(arrayBuffer).set(buf);
  return arrayBuffer;
};
export const getTarBuffer = async (
  entryPath: string,
  filePath: string
): Promise<ArrayBuffer> => {
  if (!isElectron) {
    throw new Error("getTarBuffer is only supported in Electron");
  }
  return readArchiveBuffer("untar-file", entryPath, filePath);
};
export const getZipBuffer = async (
  entryPath: string,
  filePath: string
): Promise<ArrayBuffer> => {
  if (!isElectron) {
    throw new Error("getZipBuffer is only supported in Electron");
  }
  return readArchiveBuffer("unzip-file", entryPath, filePath);
};
export const isReadingAidMode = (format: string, bookKey: string) => {
  let isReadingRawPDF =
    format === "PDF" &&
    !ConfigService.getAllListConfig("convertPDFBooks").includes(bookKey);
  return (
    (ConfigService.getAllListConfig("paragraphModeBooks").includes(bookKey) ||
      ConfigService.getAllListConfig("speedReadingBooks").includes(bookKey) ||
      ConfigService.getAllListConfig("readingRulerBooks").includes(bookKey)) &&
    !isReadingRawPDF
  );
};
export const getOfficialDictLang = () => {
  const lang = ConfigService.getReaderConfig("lang") || "";
  if (lang.startsWith("zh")) {
    return "chs";
  } else if (lang.startsWith("ja")) {
    return "jpn";
  } else if (lang.startsWith("ko")) {
    return "kor";
  } else if (lang.startsWith("fr")) {
    return "fra";
  } else if (lang.startsWith("de")) {
    return "deu";
  } else if (lang.startsWith("es")) {
    return "spa";
  } else if (lang.startsWith("pt")) {
    return "por";
  } else {
    return "eng";
  }
};
// OCR 配置指纹：把引擎/语言等 OCR 配置做到缓存 key 里，
// 切换 OCR 引擎或语言后旧缓存自动失效，不再命中旧结果
const sanitizeOcrConfigValue = (value: unknown): string => {
  const str = String(value ?? "").trim();
  return str ? str.replace(/[^A-Za-z0-9_-]/g, "-") : "default";
};

export const getOcrConfigKey = (ocrConfig?: {
  ocrEngine?: string;
  ocrLang?: string;
}): string => {
  if (ocrConfig && (ocrConfig.ocrEngine || ocrConfig.ocrLang)) {
    return (
      sanitizeOcrConfigValue(ocrConfig.ocrEngine) +
      "_" +
      sanitizeOcrConfigValue(ocrConfig.ocrLang)
    );
  }
  // 兜底：阅读器按当前 OCR 配置推导指纹
  return ["scannedOcrEngine", "scannedOcrLang", "textOcrEngine", "textOcrLang"]
    .map((key) => sanitizeOcrConfigValue(ConfigService.getReaderConfig(key)))
    .join("_");
};

export const getOcrCachePath = (
  bookKey: string,
  chapterDocIndex: string,
  ocrConfig?: { ocrEngine?: string; ocrLang?: string }
): string => {
  const electron = window.electronAPI;
  const dirPath = electron.sendSync("user-data", "ping");
  const ocrDir = electron.path.join(dirPath, "ocr");
  if (!electron.fs.existsSync(ocrDir)) {
    electron.fs.mkdirSync(ocrDir, { recursive: true });
  }
  return electron.path.join(
    ocrDir,
    bookKey + "_" + chapterDocIndex + "_" + getOcrConfigKey(ocrConfig) + ".json"
  );
};
export const clearOcrCache = (bookKey: string) => {
  if (!isElectron || !window.electronAPI || !window.electronAPI.fs) {
    return;
  }
  try {
    const electron = window.electronAPI;
    const dirPath = electron.sendSync("user-data", "ping");
    const ocrDir = electron.path.join(dirPath, "ocr");
    if (!electron.fs.existsSync(ocrDir)) {
      return;
    }
    const files = electron.fs.readdirSync(ocrDir);
    files.forEach((fileName: string) => {
      if (fileName.startsWith(bookKey + "_")) {
        electron.fs.unlinkSync(electron.path.join(ocrDir, fileName));
      }
    });
  } catch (error) {
    console.error("Failed to clear ocr cache:", error);
  }
};
// “从右往左翻页”按书保存：记录开启该模式的书籍，与段落模式等阅读辅助开关一致
export const isRevertDirectionBook = (bookKey?: string) => {
  return (
    !!bookKey &&
    ConfigService.getAllListConfig("revertDirectionBooks").includes(bookKey)
  );
};
export const isReadingRawPDF = (book: Book) => {
  return (
    book.format === "PDF" &&
    !ConfigService.getAllListConfig("convertPDFBooks").includes(book.key)
  );
};
// 固定版式的 EPUB/MOBI/AZW3/AZW 与图片型 UMD 共用同一套多 iframe 分页渲染
export const isFixedLayoutComic = (book: Book) => {
  return (
    (book.format === "EPUB" ||
      book.format === "MOBI" ||
      book.format === "AZW3" ||
      book.format === "AZW" ||
      book.format === "UMD") &&
    book.layout === "pre-paginated"
  );
};
// “从偶数页开始渲染”目前只支持原始 PDF、漫画（CB 系列）和固定版式 EPUB/MOBI，
// 其余分页格式（PPTX/XPS/DjVu/OFD）的页数据不在 chapterDocList 里，无法前置空白页
// 当前书籍尚未加载时（currentBook 为 {}）没有 format，直接视为不支持
export const isStartFromEvenSupported = (book: Book) => {
  if (!book || !book.format) {
    return false;
  }
  return (
    isReadingRawPDF(book) ||
    book.format.startsWith("CB") ||
    isFixedLayoutComic(book)
  );
};
// PDF（原始版式）、漫画（CB 系列）、PPTX/PPT、XPS、OXPS、DjVu、OFD 共用多 iframe 分页结构
export const isPaginatedBook = (book: Book) => {
  if (!book || !book.format) {
    return false;
  }
  return (
    isReadingRawPDF(book) ||
    book.format.startsWith("CB") ||
    book.format === "PPTX" ||
    book.format === "PPT" ||
    book.format === "XPS" ||
    book.format === "OXPS" ||
    book.format === "DJVU" ||
    book.format === "DJV" ||
    book.format === "OFD" ||
    isFixedLayoutComic(book)
  );
};
// 双页模式所需的最小窗口宽度，低于该值时未手动设置模式的书籍自动使用单页
export const AUTO_SINGLE_PAGE_MAX_WIDTH = 900;
// 返回 null 表示不接管阅读模式：分页格式（PDF/漫画等）、用户手动设置过、自动阅读开启
// 自动结果只用于运行时，不写回 readerMode 配置，窗口变宽后可以切回双页
export const getAutoReaderMode = (book: Book): "single" | "double" | null => {
  if (isPaginatedBook(book)) return null;
  if (ConfigService.getReaderConfig("readerMode")) return null;
  if (ConfigService.getAllListConfig("autoReadingBooks").includes(book.key))
    return null;
  return document.body.clientWidth < AUTO_SINGLE_PAGE_MAX_WIDTH
    ? "single"
    : "double";
};
// 阅读器浮层弹窗（笔记/翻译/词典/问 AI）
export const POPUP_BOX_MODES = ["note", "trans", "dict", "assistant"];

// 弹窗正在展示且未固定到右侧时，ESC 应优先关闭弹窗而不是退出阅读
export const isUndockedPopupBoxOpen = (
  viewArea: { isOpenMenu: boolean; menuMode: string },
  reader: { isDockedRight: boolean }
) => {
  return (
    !reader.isDockedRight &&
    viewArea.isOpenMenu &&
    POPUP_BOX_MODES.includes(viewArea.menuMode)
  );
};

// 阅读器顶栏设置弹窗内的原生 <select> 会弹出浏览器原生选项列表。列表是独立的
// 原生窗口，选项超出弹窗范围后鼠标移入选项，页面会收到由弹窗容器补发的
// mouseleave，导致弹窗在选择过程中被自动关闭。这里记录「原生下拉列表正在
// 交互」，期间忽略由 mouseleave 触发的关闭请求，选择完成后恢复自动关闭。
const NATIVE_SELECT_CHANGE_BUFFER = 300;
let isNativeSelectInteracting = false;
let nativeSelectChangeTimer: ReturnType<typeof setTimeout> | null = null;

export const resetNativeSelectGuard = () => {
  isNativeSelectInteracting = false;
  if (nativeSelectChangeTimer) {
    clearTimeout(nativeSelectChangeTimer);
    nativeSelectChangeTimer = null;
  }
};

// 原生下拉列表交互期间，弹窗不跟随 mouseleave 自动关闭
export const shouldKeepSettingDialogOpen = () => isNativeSelectInteracting;

// 在阅读器挂载时绑定：按下 <select> 开启保护，选择完成或点击其他位置后解除
export const bindNativeSelectGuard = () => {
  const handleMouseDown = (event: MouseEvent) => {
    resetNativeSelectGuard();
    isNativeSelectInteracting = !!(
      event.target as HTMLElement | null
    )?.closest?.("select");
  };
  // change 事件与随后补发的 mouseleave 之间没有固定顺序，留一段缓冲再恢复
  const handleChange = () => {
    if (nativeSelectChangeTimer) clearTimeout(nativeSelectChangeTimer);
    nativeSelectChangeTimer = setTimeout(
      resetNativeSelectGuard,
      NATIVE_SELECT_CHANGE_BUFFER
    );
  };
  document.addEventListener("mousedown", handleMouseDown, true);
  document.addEventListener("change", handleChange, true);
  return () => {
    document.removeEventListener("mousedown", handleMouseDown, true);
    document.removeEventListener("change", handleChange, true);
    resetNativeSelectGuard();
  };
};
// PPTX/PPT/XPS/OXPS/DjVu/OFD 复用漫画结构渲染，暂不支持笔记和高亮
export const isFixedLayoutBook = (book: Book) => {
  return (
    book.format === "PPTX" ||
    book.format === "PPT" ||
    book.format === "XPS" ||
    book.format === "OXPS" ||
    book.format === "DJVU" ||
    book.format === "DJV" ||
    book.format === "OFD" ||
    isFixedLayoutComic(book)
  );
};
export const getOcrCache = (
  bookKey: string,
  chapterDocIndex: string,
  ocrConfig: { ocrEngine?: string; ocrLang?: string }
) => {
  if (!isElectron || !window.electronAPI || !window.electronAPI.fs) {
    return null;
  }
  let cache = null;
  if (isElectron && window.electronAPI && window.electronAPI.fs) {
    try {
      const cachePath = getOcrCachePath(bookKey, chapterDocIndex, ocrConfig);
      const fs = window.electronAPI.fs;
      if (fs.existsSync(cachePath)) {
        cache = JSON.parse(fs.readFileSync(cachePath, "utf-8")) || {};
      }
    } catch (error) {
      console.error("Failed to load ocr cache:", error);
    }
  }
  return cache;
};

export const isRateLimitedResult = (text: string): boolean => {
  if (!text) {
    return false;
  }
  return (
    text.includes("You have reached the daily limit") ||
    text.includes("您已达到今日使用上限")
  );
};

export const saveOcrCache = (
  bookKey: string,
  chapterDocIndex: string,
  cache: { src?: string; text?: string },
  ocrConfig: { ocrEngine: string; ocrLang?: string }
) => {
  if (!isElectron || !window.electronAPI || !window.electronAPI.fs) {
    return;
  }
  if (isRateLimitedResult((cache && (cache.text || cache.src)) || "")) {
    return;
  }
  try {
    const cachePath = getOcrCachePath(bookKey, chapterDocIndex, ocrConfig);
    window.electronAPI.fs.writeFileSync(
      cachePath,
      JSON.stringify(cache),
      "utf-8"
    );
  } catch (error) {
    console.error("Failed to save ocr cache:", error);
  }
};
export const removeCollectionToTrash = (collectionKey: string) => {
  const collectionUtil = new CollectionUtil(ConfigService);
  const collection = collectionUtil.getCollection(collectionKey);
  if (collection) {
    collection.books.forEach((bookKey) => {
      if (collectionUtil.isCollection(bookKey)) {
        removeCollectionToTrash(bookKey);
        return;
      }
      ConfigService.setListConfig(bookKey, "deletedBooks");
      ConfigService.deleteListConfig(bookKey, "favoriteBooks");
    });
  }
  collectionUtil.dissolveCollection(collectionKey);
};
