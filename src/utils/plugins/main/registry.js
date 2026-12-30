const azureTTSVoice = require("./voice/azureTTSVoice");
const amazonPollyVoice = require("./voice/amazonPollyVoice");
const minimaxTTSVoice = require("./voice/minimaxTTSVoice");
const openaiTTSVoice = require("./voice/openaiTTSVoice");
const qwenTTSVoice = require("./voice/qwenTTSVoice");
const zhipuTTSVoice = require("./voice/zhipuTTSVoice");
const elevenlabsTTSVoice = require("./voice/elevenlabsTTSVoice");
const grokTTSVoice = require("./voice/grokTTSVoice");
const deepseekTTSVoice = require("./voice/deepseekTTSVoice");
const mimoTTSVoice = require("./voice/mimoTTSVoice");
const aniwaffleTTSVoice = require("./voice/aniwaffleTTSVoice");
const volcengineTTSVoice = require("./voice/volcengineTTSVoice");
const volcengineTTS3Voice = require("./voice/volcengineTTS3Voice");
const multiTTSVoice = require("./voice/multiTTSVoice");
const ttsServerVoice = require("./voice/ttsServerVoice");
const chatTTSUIVoice = require("./voice/chatTTSUIVoice");
const chatTTSVoice = require("./voice/chatTTSVoice");
const coquiTTSVoice = require("./voice/coquiTTSVoice");

// Windows 专属：通过 SAPI 5 读取 NaturalVoiceSAPIAdapter 暴露的音色
let naturalVoiceSapiAdapterVoice;
if (process.platform === "win32") {
  naturalVoiceSapiAdapterVoice = require("./voice/naturalVoiceSapiAdapterVoice");
}

const voicePlugins = {
  "azure-tts-voice-plugin": azureTTSVoice,
  "amazon-polly-voice-plugin": amazonPollyVoice,
  "minimax-tts-voice-plugin": minimaxTTSVoice,
  "openai-tts-voice-plugin": openaiTTSVoice,
  "qwen-tts-voice-plugin": qwenTTSVoice,
  "zhipu-tts-voice-plugin": zhipuTTSVoice,
  "elevenlabs-tts-voice-plugin": elevenlabsTTSVoice,
  "grok-tts-voice-plugin": grokTTSVoice,
  "deepseek-tts-voice-plugin": deepseekTTSVoice,
  "mimo-tts-voice-plugin": mimoTTSVoice,
  "aniwaffle-tts-voice-plugin": aniwaffleTTSVoice,
  "volcengine-tts-voice-plugin": volcengineTTSVoice,
  "volcengine-tts-3.0-voice-plugin": volcengineTTS3Voice,
  "multitts-voice-plugin": multiTTSVoice,
  "ttsserver-voice-plugin": ttsServerVoice,
  "chatttsui-voice-plugin": chatTTSUIVoice,
  "chattts-voice-plugin": chatTTSVoice,
  "coquitts-voice-plugin": coquiTTSVoice,
};

if (naturalVoiceSapiAdapterVoice) {
  voicePlugins[naturalVoiceSapiAdapterVoice.PLUGIN_KEY] =
    naturalVoiceSapiAdapterVoice;
}

const getVoicePlugin = (key) =>
  Object.prototype.hasOwnProperty.call(voicePlugins, key)
    ? voicePlugins[key]
    : undefined;
const isVoicePluginKey = (key) =>
  Object.prototype.hasOwnProperty.call(voicePlugins, key);

module.exports = { getVoicePlugin, isVoicePluginKey };
