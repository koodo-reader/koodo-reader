const axios = require("axios");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ensureTTSDir } = require("./ttsCache");

const VERSION = "1.0.0"; // same as in aniwaffle-tts-voice-plugin.json
const API = "https://aniwaffle.com/v1";
const RATE = 24000;
const MAX_CHARS = 450; // Free accepts 500 per request
const PAUSE = 0.3; // seconds of silence kept after each sentence
const FIRST = ["builtin_voice_067", "builtin_voice_068", "builtin_voice_069"]; // Miharu, Kohana, Shiho: commercial use allowed
const SECONDS = 110; // Koodo Reader ends the plugin, and every sentence in it, when a call takes 120
const TAG =
  "<\\/?(?:happy|sad|angry|afraid|disgusted|surprised|embarrassed|aroused|whispering|shouting|center|(?:left|right):(?:near|far))>" +
  "|\\[(?:sighing|gasping|panting|sniffing|laughing|groaning|crying|coughing|licking)\\]";
const MARK = `\\\\[[<\\\\]|${TAG}`; // a tag, or an escape the writer typed

// The queue: at most 2 requests at once (Free allows 3), one pause for all, and one end for all.
let free = 2;
let until = 0;
let stops = 0;
const waiting = [];
const next = () => {
  if (!free || !waiting.length) return;
  const left = until - Date.now();
  if (left > 0) return void setTimeout(next, left);
  free--;
  waiting.shift().go();
  next();
};
const onAbort = (signal, run) => (signal.aborted ? run() : signal.addEventListener("abort", run, { once: true }));
const late = () => new Error("Aniwaffle was busy for too long.");
const take = (signal) =>
  new Promise((go, stop) => {
    const one = { go, stop };
    waiting.push(one);
    onAbort(signal, () => {
      if (!waiting.includes(one)) return;
      waiting.splice(waiting.indexOf(one), 1);
      stop(late());
    });
    next();
  });
const sleep = (ms, signal) =>
  new Promise((go, stop) => {
    const timer = setTimeout(go, ms);
    onAbort(signal, () => (clearTimeout(timer), stop(late())));
  });
const give = () => (free++, next());
const stopAll = (error) => {
  stops++;
  waiting.splice(0).forEach((one) => one.stop(error));
};

const headers = (config) => {
  const key = String(config.apiKey || "").trim();
  if (!/^[!-~]+$/.test(key)) throw new Error("The API key is missing, or has a space or a special character in it.");
  return {
    Authorization: `Bearer ${key}`,
    "User-Agent": `aniwaffle-koodo-reader/${VERSION}`,
    "X-Aniwaffle-Client": `koodo-reader/${VERSION}`,
  };
};

// Text from outside, safe for Koodo Reader's log: without the key and control characters, and short.
const clean = (text, config) =>
  String(text)
    .split(String(config.apiKey).trim())
    .join("[key]")
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .slice(0, 300);

// What an error answer says. Its body is never passed on as it is.
const read = (res, config) => {
  if (res.status >= 300 && res.status < 400) return { reason: `${res.status}: a redirect, which is not followed` };
  let body;
  try {
    body = JSON.parse(Buffer.from(res.data).toString());
  } catch {}
  body = body && typeof body === "object" ? body : { retryable: res.status >= 500 };
  const again = body.retryable === true || ([409, 429].includes(res.status) && body.retryable !== false);
  return { again, reason: clean([res.status, body.code].filter(Boolean).join(" ") + `: ${body.detail || "no reason given"}`, config) };
};

// proxy: false 让 axios 使用主进程设置的系统代理 globalAgent，避免 HTTPS_PROXY 环境变量导致 HTTP 请求发到 443 端口
const limits = { proxy: false, maxRedirects: 0, maxContentLength: 32 << 20, validateStatus: () => true, responseType: "arraybuffer" };

// Every piece of a sentence has one order number, kept until the sentence is saved: however often it is asked for,
// it is charged once. Only the number of an audio that has expired is dropped, so that playing it again orders it anew.
const orders = new Map(); // by the file of the sentence, then by the text of the piece

const getSpeech = async (text, numbers, config, signal) => {
  if (!numbers.has(text)) numbers.set(text, crypto.randomUUID());
  const order = numbers.get(text);
  const body = { text, voice_id: config.voiceId, model: config.model, output_format: "pcm_24000", realtime: true };
  const options = { ...limits, signal, timeout: 40000, headers: { ...headers(config), "Idempotency-Key": order } };
  const started = stops;
  for (let tries = 1; ; tries++) {
    let res;
    let error;
    const wait = () => Math.min(60, Number(res && res.headers["retry-after"]) || tries) * 1000;
    await take(signal);
    try {
      if (signal.aborted || stops !== started) throw new Error("stopped");
      res = await axios.post(`${API}/tts`, body, options);
      if (res.status === 429) until = Math.max(until, Date.now() + wait()); // before give() lets the next one go
    } catch (caught) {
      if (signal.aborted || stops !== started) throw new Error("stopped");
      error = { again: true, reason: clean(caught.message, config) };
    } finally {
      give();
    }
    if (res && res.status === 200) {
      const pcm = Buffer.from(res.data);
      if (!pcm.length || pcm.length % 2) throw new Error("Aniwaffle sent no audio, or only a part of it.");
      return pcm;
    }
    if (res) error = read(res, config);
    if (res && res.status === 410) {
      error.reason += " This passage may already have been charged. Play it again to order it once more.";
      numbers.delete(text);
    }
    const stop = new Error(error.reason);
    if (res && [401, 402].includes(res.status)) stopAll(stop);
    if (!error.again) throw stop;
    if (res && res.status === 429) continue;
    if (tries >= 4) throw stop;
    await sleep(wait(), signal);
  }
};

// Tags and typed escapes stay. Every other [, < and \ gets a backslash, so that it is read as a character.
const forWaffle = (text) => text.replace(new RegExp(`${MARK}|[[<\\\\]`, "g"), (x) => (x.length > 1 ? x : `\\${x}`));

const segments = (text, granularity) => Array.from(new Intl.Segmenter("ja", { granularity }).segment(text), (x) => x.segment);

// Cuts long text at the ends of sentences, and a sentence that is too long between two words. A tag that
// is open at a cut is closed there and opened again in the next piece.
const split = (text) => {
  const tokens = text
    .split(new RegExp(`(${MARK})`))
    .flatMap((part, i) => (i % 2 ? part : segments(part, "word").flatMap((x) => (x.length > 40 ? segments(x, "grapheme") : x))));
  const sentences = [[]];
  let ended = false;
  for (const token of tokens) {
    if (ended && !/^(?:<\/|[」』）)\]”’"'。．.！？!?…\s])/.test(token)) {
      sentences.push([]);
      ended = false;
    }
    sentences[sentences.length - 1].push(token);
    if (/[。．.！？!?…\n]$/.test(token)) ended = true;
  }

  const pieces = [];
  let piece = "";
  let words = false; // the piece holds more than opening tags
  let open = [];
  const after = (list) => {
    const stack = [...open];
    for (const token of list) {
      if (/^<\/\w/.test(token) && stack[stack.length - 1] === token.slice(2, -1)) stack.pop();
      else if (/^<\w/.test(token)) stack.push(token.slice(1, -1));
    }
    return stack;
  };
  const end = (stack) => [...stack].reverse().map((tag) => `</${tag}>`).join("");
  const room = (list) => (piece + list.join("") + end(after(list))).length <= MAX_CHARS;
  const add = (list) => {
    open = after(list);
    piece += list.join("");
    words = words || list.some((token) => token.trim() && !/^<\/?\w/.test(token));
  };
  const cut = () => {
    if (!words) return;
    pieces.push((piece + end(open)).trim());
    piece = open.map((tag) => `<${tag}>`).join("");
    words = false;
  };
  for (const sentence of sentences) {
    if (!room(sentence)) cut();
    if (room(sentence)) add(sentence);
    else
      for (const token of sentence) {
        if (!room([token])) cut();
        if (!room([token])) throw new Error("This passage cannot be split into pieces that are short enough.");
        add([token]);
      }
  }
  cut();
  return pieces;
};

// Koodo Reader sends furigana along with the text: 吾輩（わがはい）, or 吾輩《わがはい》 in Aozora Bunko
// text files. Drops readings in brackets so words are not said twice, and Aozora's ［＃…］ notes.
const withoutReadings = (text) =>
  text
    .replace(/(?<=\p{Script=Han})(（[\p{Script=Hiragana}\p{Script=Katakana}ー]+）|《[\p{Script=Hiragana}\p{Script=Katakana}ー]+》)/gu, "")
    .replace(/［＃[^］]*］|｜/g, "");

const trim = (x) => {
  let from = 0;
  let to = x.length;
  while (from < to && Math.abs(x[from]) < 250) from++;
  while (to > from && Math.abs(x[to - 1]) < 250) to--;
  return x.subarray(Math.max(0, from - RATE * 0.03), Math.min(x.length, to + RATE * 0.05));
};

// Changes the speed and keeps the pitch: overlaps 40 ms frames where the waveforms match best.
const stretch = (x, rate) => {
  if (rate === 1) return x;
  const hop = RATE * 0.02;
  const reach = RATE * 0.012;
  const out = new Float32Array(Math.ceil(x.length / rate) + 2 * hop);
  let last = 0;
  let end = 0;
  for (let k = 0; Math.round(k * hop * rate) + reach + 2 * hop <= x.length; k++) {
    const center = Math.round(k * hop * rate);
    let at = center;
    let best = -Infinity;
    for (let p = Math.max(0, center - reach); k > 0 && p <= center + reach; p += 2) {
      let match = 0;
      let energy = 1;
      for (let i = 0; i < hop; i += 4) {
        match += x[p + i] * x[last + hop + i];
        energy += x[p + i] * x[p + i];
      }
      if (match / Math.sqrt(energy) > best) {
        best = match / Math.sqrt(energy);
        at = p;
      }
    }
    for (let i = 0; i < 2 * hop; i++) {
      const fade = k === 0 && i < hop ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * i) / hop);
      out[k * hop + i] += x[at + i] * fade;
    }
    last = at;
    end = (k + 2) * hop;
  }
  return end ? Int16Array.from(out.subarray(0, end), (v) => Math.max(-32768, Math.min(32767, v))) : x;
};

const toWav = (parts) => {
  const data = Buffer.concat(parts.map((x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength)));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
};

// A file that was cut off, or is not ours, does not count as finished.
const isFinished = (file) => {
  try {
    const wav = fs.readFileSync(file);
    return wav.length > 44 && wav.toString("latin1", 0, 4) === "RIFF" && wav.readUInt32LE(40) === wav.length - 44;
  } catch {
    return false;
  }
};

const make = async (text, rate, file, config) => {
  const end = new AbortController();
  const timer = setTimeout(() => end.abort(), SECONDS * 1000);
  const part = `${file}.${crypto.randomUUID()}.part`;
  if (!orders.has(file)) orders.set(file, new Map());
  try {
    const parts = [];
    for (const piece of split(forWaffle(text))) {
      const pcm = await getSpeech(piece, orders.get(file), config, end.signal);
      const samples = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length));
      parts.push(stretch(trim(samples), rate));
    }
    parts.push(new Int16Array(Math.round((RATE * PAUSE) / rate)));
    fs.writeFileSync(part, toWav(parts));
    fs.renameSync(part, file);
    orders.delete(file);
    return file;
  } catch (error) {
    console.error(`Aniwaffle: ${clean(error.message, config)}`);
    fs.rmSync(part, { force: true });
    // If this function throws, Koodo Reader shows "Loading audio" forever.
    // A path with no file behind it makes it stop and show its own error.
    return path.join(path.dirname(file), "aniwaffle-failed.wav");
  } finally {
    clearTimeout(timer);
  }
};

// Koodo Reader passes the speed as a percentage around zero: 1.25x arrives as 25.
const making = new Map(); // by file, so that a sentence asked for twice at once is ordered once
const getAudioPath = async (text, speed, dirPath, config) => {
  ensureTTSDir(dirPath);
  text = withoutReadings(text);
  const rate = Math.round(100 + (speed || 0)) / 100;
  const id = crypto.createHash("md5").update(JSON.stringify([text, rate, config.voiceId, config.model])).digest("hex");
  const file = path.join(dirPath, "tts", `aniwaffle-${id}.wav`);
  if (making.has(file)) return making.get(file);
  if (isFinished(file)) return file;
  const work = make(text, rate, file, config);
  making.set(file, work);
  try {
    return await work;
  } finally {
    making.delete(file);
  }
};

// Koodo Reader shows the first voice of a language even while a system voice is still chosen, and then choosing
// the one shown does nothing. Kohana is the voice we recommend, so Kohana must not be the first.
const rank = (voice) => (FIRST.includes(voice.id) ? FIRST.indexOf(voice.id) : FIRST.length);

const getTTSVoice = async (config) => {
  let voices;
  try {
    const res = await axios.get(`${API}/voices`, { ...limits, maxContentLength: 4 << 20, headers: headers(config), timeout: 20000 });
    if (res.status !== 200) throw new Error(read(res, config).reason);
    voices = JSON.parse(Buffer.from(res.data).toString()).voices.filter(
      // The list also names voices of other suppliers. Those do not work with the Waffle models.
      ({ capabilities, output_formats: formats }) =>
        capabilities.includes("tts") && (!formats || ["pcm_24000", "pcm_48000"].every((x) => formats.includes(x)))
    );
  } catch (error) {
    // Only the message: the error of a failed request also holds the request, with the key.
    throw new Error(clean(error.message, config));
  }
  voices.sort((a, b) => rank(a) - rank(b));
  // Every voice speaks both languages, so each one is listed under both.
  return ["en-US", "ja-JP"].flatMap((locale) =>
    voices.map((voice) => ({
      name: voice.id,
      displayName: `Aniwaffle TTS - ${voice.name}`,
      locale,
      plugin: "aniwaffle-tts-voice-plugin",
      // Koodo Reader hands getAudioPath this object and nothing else, so the key has to be in it.
      config: { ...config, voiceId: voice.id },
    })),
  );
};

module.exports = { getAudioPath, getTTSVoice };
