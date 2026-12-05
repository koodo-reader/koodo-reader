import { CommonTool } from "../../assets/lib/kookit-extra-browser.min";
import { runInSandbox, runOcrInSandbox } from "./pluginSandbox";
import type {
  CustomRendererPluginRecord,
  CustomVoicePluginRecord,
  DictionaryPlugin,
  OCRPlugin,
  RendererPluginType,
  TranslatePlugin,
} from "./types";

const isRendererPluginType = (type: unknown): type is RendererPluginType =>
  type === "translation" || type === "dictionary" || type === "ocr";

export const isCustomRendererPlugin = (
  plugin: unknown
): plugin is CustomRendererPluginRecord => {
  if (!plugin || typeof plugin !== "object") return false;
  const record = plugin as Record<string, unknown>;
  return (
    typeof record.key === "string" &&
    isRendererPluginType(record.type) &&
    typeof record.script === "string" &&
    typeof record.scriptSHA256 === "string"
  );
};

export const isCustomVoicePlugin = (
  plugin: unknown
): plugin is CustomVoicePluginRecord => {
  if (!plugin || typeof plugin !== "object") return false;
  const record = plugin as Record<string, unknown>;
  return (
    typeof record.key === "string" &&
    record.type === "voice" &&
    typeof record.script === "string" &&
    typeof record.scriptSHA256 === "string"
  );
};

export const verifyCustomRendererPlugin = async (plugin: unknown) => {
  if (!isCustomRendererPlugin(plugin)) return false;
  return (
    (await CommonTool.generateSHA256Hash(plugin.script)) ===
    plugin.scriptSHA256
  );
};

export const verifyCustomVoicePlugin = async (plugin: unknown) => {
  if (!isCustomVoicePlugin(plugin)) return false;
  return (
    (await CommonTool.generateSHA256Hash(plugin.script)) ===
    plugin.scriptSHA256.toLowerCase()
  );
};

export const executeCustomTranslation = (
  plugin: CustomRendererPluginRecord
): TranslatePlugin => {
  return (text, from, to, _axios, config) =>
    runInSandbox(plugin, text, from, to, config);
};

export const executeCustomDictionary = (
  plugin: CustomRendererPluginRecord
): DictionaryPlugin => {
  return (text, from, to, _axios, _t, config) =>
    runInSandbox(plugin, text, from, to, config);
};

export const executeCustomOcr = (
  plugin: CustomRendererPluginRecord
): OCRPlugin => {
  return (imageBase64, _axios, config) =>
    runOcrInSandbox(plugin, imageBase64, config);
};
