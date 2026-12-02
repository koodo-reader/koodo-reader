const path = require("path");
const fs = require("fs");
const axios = require("axios");
const { getTTSAudioPath, ensureTTSDir } = require("./ttsCache");
const getAudioPath = async (text, speed, dirPath, config) => {
  const audioPath = getTTSAudioPath(
    "deepseek-tts-voice-plugin",
    text,
    speed,
    config,
    dirPath,
    ".wav"
  );
  // 命中内容哈希缓存则直接复用，不再请求 TTS 接口
  if (fs.existsSync(audioPath)) {
    return audioPath;
  }
  ensureTTSDir(dirPath);
  fs.writeFileSync(audioPath, await getTTSAudio(text, config));
  return audioPath;
};
const getTTSAudio = async (text, config) => {
  let apiKey = config.apiKey || "";
  if (!apiKey) {
    return Promise.reject("Missing API Key");
  }
  let voiceId = config.voiceId || "stella";
  let url = "https://api.deepseek.com/v1/tools/tts";
  // DeepSeek TTS 不支持语速参数，音频格式默认 wav
  let body = {
    text: text,
    voice_id: voiceId,
    format: "wav",
  };
  return new Promise((resolve, reject) => {
    axios
      .post(url, body, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        responseType: "arraybuffer",
      })
      .then((response) => {
        resolve(Buffer.from(response.data));
      })
      .catch((error) => {
        reject(error);
      });
  });
};
const getTTSVoice = async (config) => {
  const voices = [
    {
      voiceId: "stella",
      name: "海星 Stella",
      gender: "female",
      locale: "zh-CN",
    },
    {
      voiceId: "tide",
      name: "暗潮 Tide",
      gender: "male",
      locale: "zh-CN",
    },
  ];
  return Promise.resolve(
    voices.map((voice) => ({
      name: voice.voiceId,
      gender: voice.gender,
      locale: voice.locale,
      displayName: `DeepSeek TTS - ${voice.name} - ${
        voice.gender === "female" ? "Female" : "Male"
      }`,
      plugin: "deepseek-tts-voice-plugin",
      config: {
        ...config,
        voiceId: voice.voiceId,
      },
    }))
  );
};

module.exports = { getAudioPath, getTTSVoice };
