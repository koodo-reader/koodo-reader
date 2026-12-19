const fs = require("fs");
const axios = require("axios");
const { getTTSAudioPath, ensureTTSDir } = require("./ttsCache");
const PLUGIN_KEY = "volcengine-tts-3.0-voice-plugin";
const getAudioPath = async (text, speed, dirPath, config) => {
  const audioPath = getTTSAudioPath(
    PLUGIN_KEY,
    text,
    speed,
    config,
    dirPath,
    ".mp3"
  );
  // 命中内容哈希缓存则直接复用，不再请求 TTS 接口
  if (fs.existsSync(audioPath)) {
    return audioPath;
  }
  ensureTTSDir(dirPath);
  fs.writeFileSync(audioPath, await getTTSAudio(text, speed, config));
  return audioPath;
};
// 3.0 的语速是 0.5-2.0 倍率，speed 入参为百分比偏移（如 50 表示 1.5 倍）
const mapSpeedToVoiceSpeed = (speed) =>
  Math.min(2, Math.max(0.5, 1 + (Number(speed) || 0) / 100));
// 响应为 JSONL 事件流：audio 事件带 base64 音频，final 表示结束，error 带错误信息
const parseResponse = (responseText) => {
  const audioChunks = [];
  const lines = String(responseText).split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (obj.event === "error") {
      throw new Error((obj.error && obj.error.message) || "TTS error");
    }
    if (obj.event === "audio" && typeof obj.audio === "string") {
      audioChunks.push(Buffer.from(obj.audio, "base64"));
    }
  }
  return Buffer.concat(audioChunks);
};
const getTTSAudio = async (text, speed, config) => {
  const apiKey = config.apiKey || "";
  if (!apiKey) {
    return Promise.reject("Missing API Key");
  }
  const voiceName = config.voiceName || "multi_female_tuanzi_v3_uranus_bigtts";
  const url =
    "https://voice.cn-beijing.volces.com/api/v3/text-to-speech/" +
    encodeURIComponent(voiceName) +
    "/streaming";
  const payload = {
    text: text,
    model_id: config.modelId || "doubao-seed-tts-3.0",
    output_format: {
      format: "mp3",
      sample_rate: 24000,
    },
  };
  const voiceSpeed = mapSpeedToVoiceSpeed(speed);
  if (voiceSpeed !== 1) {
    payload.voice_settings = { speed: voiceSpeed };
  }
  const response = await axios.post(url, payload, {
    headers: {
      "X-Api-Key": apiKey,
      "Content-Type": "application/json",
    },
    responseType: "text",
    timeout: 60000,
  });
  const audioBuffer = parseResponse(response.data);
  if (!audioBuffer.length) {
    throw new Error("No audio data in response");
  }
  return audioBuffer;
};
const VOICES_3_0 = [
  {
    name: "multi_female_tuanzi_v3_uranus_bigtts",
    displayName: "团子 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_taocheng_v3_uranus_bigtts",
    displayName: "小天 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_male_m191_v3_uranus_bigtts",
    displayName: "云舟 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_zhixingnv_v3_uranus_bigtts",
    displayName: "知性女声 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_xinlingjitang_v3_uranus_bigtts",
    displayName: "心灵鸡汤 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_wenrouxiaoya_v3_uranus_bigtts",
    displayName: "温柔小雅 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_youyoujunzi_v3_uranus_bigtts",
    displayName: "悠悠君子 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_wenroushunv_v3_uranus_bigtts",
    displayName: "温柔淑女 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_yangguangqingnian_v3_uranus_bigtts",
    displayName: "阳光青年 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_kefunvsheng_v3_uranus_bigtts",
    displayName: "暖阳女声 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_huoliyingxiao_nv_v3_uranus_bigtts",
    displayName: "活力小满 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_wenroucuishou_lingling_v3_uranus_bigtts",
    displayName: "外呼凌凌 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_jietingkefu_wanjun_v3_uranus_bigtts",
    displayName: "客服婉君 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_yingxiaokefu_xiaonan_v3_uranus_bigtts",
    displayName: "营销小楠 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_yingyujiaoxue_v3_uranus_bigtts",
    displayName: "Tina老师 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_xiaoxue_v3_uranus_bigtts",
    displayName: "儿童绘本 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_xuanyijieshuo_v3_uranus_bigtts",
    displayName: "悬疑解说 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_shaoergushi_v3_uranus_bigtts",
    displayName: "少儿故事 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_shenyeboke_v3_uranus_bigtts",
    displayName: "深夜播客 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_male_qingcang_v3_uranus_bigtts",
    displayName: "擎苍 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_tvbnv_v3_uranus_bigtts",
    displayName: "TVB女声 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_yizhipiannan_v3_uranus_bigtts",
    displayName: "译制片男 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_qiaopinv_v3_uranus_bigtts",
    displayName: "俏皮女声 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_sunwukong_v3_uranus_bigtts",
    displayName: "猴哥 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_peiqi_v3_uranus_bigtts",
    displayName: "佩奇猪 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_ruyayichen_v3_uranus_bigtts",
    displayName: "儒雅逸辰 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_mizai_v3_uranus_bigtts",
    displayName: "黑猫侦探社咪仔 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_liangsangmengzai_v3_uranus_bigtts",
    displayName: "亮嗓萌仔 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_liuchangnv_v3_uranus_bigtts",
    displayName: "流畅女声 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_lanyinmianbao_v3_uranus_bigtts",
    displayName: "懒音绵宝 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_chunribu_v3_uranus_bigtts",
    displayName: "春日部姐姐 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_xiaohe_taiwan_v3_uranus_bigtts",
    displayName: "小何 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_kailangdidi_v3_uranus_bigtts",
    displayName: "开朗弟弟 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_changshadialectfemalevoicedb_1_v3_uranus_bigtts",
    displayName: "长沙小湘 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_cantonesemalevoicedb_3_v3_uranus_bigtts",
    displayName: "粤语小滨 3.0",
    gender: "male",
    locale: "zh-CN",
  },
  {
    name: "multi_female_henandialectfemalevoicedb_1_v3_uranus_bigtts",
    displayName: "豫州小妮 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_sichuandialectfemalevoicedb_3_v3_uranus_bigtts",
    displayName: "安逸川妹 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_female_cantonesefemalevoicedb_4_v3_uranus_bigtts",
    displayName: "粤语小洁 3.0",
    gender: "female",
    locale: "zh-CN",
  },
  {
    name: "multi_male_jamie_v3_uranus_bigtts",
    displayName: "Jamie 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_tim_v3_uranus_bigtts",
    displayName: "Tim 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_female_stokie_v3_uranus_bigtts",
    displayName: "Stokie 3.0",
    gender: "female",
    locale: "en-GB",
  },
  {
    name: "multi_male_benukaudiobook_v3_uranus_bigtts",
    displayName: "Tobias 3.0",
    gender: "male",
    locale: "en-GB",
  },
  {
    name: "multi_female_sarah_v3_uranus_bigtts",
    displayName: "Sarah 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_wenrouzhishijieshuonv_v3_uranus_bigtts",
    displayName: "Megan 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_scarlet_p1_v3_uranus_bigtts",
    displayName: "Scarlet 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_lana_del_rey_parky_s_p1_v3_uranus_bigtts",
    displayName: "Ivy 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_jenny_v3_uranus_bigtts",
    displayName: "Jenny 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_zendaya_p1_v3_uranus_bigtts",
    displayName: "Zendaya 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_myra_cmb_v3_uranus_bigtts",
    displayName: "Sunny 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_myra_v3_uranus_bigtts",
    displayName: "Myra 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_male_michael_kevin_v3_uranus_bigtts",
    displayName: "Michael_Kevin 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_michael_v3_uranus_bigtts",
    displayName: "Hank 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_female_mel_v3_uranus_bigtts",
    displayName: "Mel 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_male_kevin_v3_uranus_bigtts",
    displayName: "Kevin 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_josh_coery_v3_uranus_bigtts",
    displayName: "Josiah 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_m208_v3_uranus_bigtts",
    displayName: "Levi 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_audiobooknick_v3_uranus_bigtts",
    displayName: "Peter 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_mpho_v3_uranus_bigtts",
    displayName: "Owen 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_marcus_v3_uranus_bigtts",
    displayName: "Marcus 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_female_lisa_v3_uranus_bigtts",
    displayName: "Lisa 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_lisaamused_v3_uranus_bigtts",
    displayName: "Grace 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_dacey_v3_uranus_bigtts",
    displayName: "Dacey 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_male_emompho_v3_uranus_bigtts",
    displayName: "Mpho 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_female_emosarah_v3_uranus_bigtts",
    displayName: "Naomi 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_female_sharron_v3_uranus_bigtts",
    displayName: "Sharron 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_male_motivational-coach_v3_uranus_bigtts",
    displayName: "Rory 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_female_rachel_p1_v3_uranus_bigtts",
    displayName: "Rachel 3.0",
    gender: "female",
    locale: "en-US",
  },
  {
    name: "multi_male_michael-mouse_v3_uranus_bigtts",
    displayName: "Chip 3.0",
    gender: "male",
    locale: "en-US",
  },
  {
    name: "multi_male_joker_v3_uranus_bigtts",
    displayName: "Joker 3.0",
    gender: "male",
    locale: "en-US",
  },
];
const getTTSVoice = async (config) => {
  return Promise.resolve(
    VOICES_3_0.map((voice) => ({
      name: voice.name,
      gender: voice.gender,
      locale: voice.locale,
      displayName: `Volcengine TTS - ${voice.displayName} (${voice.locale})`,
      plugin: PLUGIN_KEY,
      config: {
        ...config,
        voiceName: voice.name,
      },
    }))
  );
};

module.exports = { getAudioPath, getTTSVoice };
