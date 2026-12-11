/**
 * Ogg Speex decoding for local dictionaries.
 *
 * MDict pronunciation dictionaries ship their clips as Ogg Speex (.spx), a
 * codec Chromium cannot decode. The clips are decoded here with the bundled
 * libspeex WebAssembly build and re-encoded as 16-bit PCM WAV, so the renderer
 * can play them through a plain <audio> element.
 */
const fs = require("fs");
const path = require("path");

const MODE_RATES = [8000, 16000, 32000];
const MAX_DECODED_SECONDS = 60;
const WASM_FILE = "speex.wasm";

let wasmExports = null;
let modulePromise = null;

const memory = () => new Uint8Array(wasmExports.memory.buffer);
const dataView = () => new DataView(wasmExports.memory.buffer);

const imports = {
  env: {
    emscripten_notify_memory_growth() {},
    __syscall_unlinkat() {
      return 0;
    },
    __syscall_renameat() {
      return 0;
    },
  },
  wasi_snapshot_preview1: {
    fd_write(_fd, iovs, iovsLength, written) {
      let total = 0;
      for (let i = 0; i < iovsLength; i++) {
        total += dataView().getUint32(iovs + i * 8 + 4, true);
      }
      dataView().setUint32(written, total, true);
      return 0;
    },
    fd_read() {
      return 0;
    },
    fd_seek() {
      return 0;
    },
    fd_close() {
      return 0;
    },
    fd_fdstat_get() {
      return 0;
    },
    clock_time_get(_clock, _precision, out) {
      dataView().setBigUint64(out, BigInt(Date.now() * 1000), true);
      return 0;
    },
    environ_sizes_get(countPointer, sizePointer) {
      dataView().setUint32(countPointer, 0, true);
      dataView().setUint32(sizePointer, 0, true);
      return 0;
    },
    environ_get() {
      return 0;
    },
    random_get() {
      return 0;
    },
    proc_exit(code) {
      throw new Error(`Speex WebAssembly exited with code ${code}`);
    },
  },
};

/**
 * The wasm lives in `public/lib/speex` during development and is copied to
 * `build/lib/speex` by Vite. Packaged builds read it from the asar archive.
 */
function resolveWasmPath() {
  const candidates = [];
  try {
    const { app } = require("electron");
    candidates.push(
      path.join(app.getAppPath(), "build", "lib", "speex", WASM_FILE)
    );
  } catch {
    // Not running inside Electron, e.g. unit tests.
  }
  candidates.push(
    path.join(__dirname, "..", "..", "..", "public", "lib", "speex", WASM_FILE)
  );
  return candidates.find((file) => fs.existsSync(file)) || "";
}

function loadModule() {
  if (!modulePromise) {
    modulePromise = (async () => {
      const wasmPath = resolveWasmPath();
      if (!wasmPath) throw new Error("Speex WebAssembly module is missing");
      const bytes = fs.readFileSync(wasmPath);
      const { instance } = await WebAssembly.instantiate(bytes, imports);
      wasmExports = instance.exports;
      if (typeof wasmExports._initialize === "function") {
        wasmExports._initialize();
      }
      return wasmExports;
    })().catch((error) => {
      modulePromise = null;
      throw error;
    });
  }
  return modulePromise;
}

/** Split an Ogg stream into packets, joining packets that span pages. */
function readOggPackets(buffer) {
  const packets = [];
  let pending = [];
  let position = 0;

  while (position + 27 <= buffer.length) {
    if (buffer.toString("ascii", position, position + 4) !== "OggS") break;
    const segmentCount = buffer[position + 26];
    const tableStart = position + 27;
    let cursor = tableStart + segmentCount;
    if (cursor > buffer.length) break;

    for (let i = 0; i < segmentCount; i++) {
      const size = buffer[tableStart + i];
      if (size > 0) pending.push(buffer.subarray(cursor, cursor + size));
      cursor += size;
      if (size < 255) {
        packets.push(Buffer.concat(pending));
        pending = [];
      }
    }
    position = cursor;
  }

  return packets;
}

/** The Speex header packet: sample rate, mode (nb/wb/uwb) and frame counts. */
function parseSpeexHeader(packet) {
  if (!packet || packet.length < 80) return null;
  if (packet.toString("ascii", 0, 8) !== "Speex   ") return null;
  const mode = packet.readInt32LE(40);
  const framesPerPacket = packet.readInt32LE(64);
  if (mode < 0 || mode > 2) return null;
  // Packets holding several frames cannot be split without frame lengths.
  if (framesPerPacket !== 1) return null;
  return {
    // Pronunciation dictionaries are usually converted from 44.1 kHz source
    // audio and record the source rate in the header while storing wideband
    // frames. Decoding those at the mode rate plays them ~1.37x too slow, so
    // prefer the header rate (this also matches ffmpeg's output).
    rate: packet.readInt32LE(36),
    mode,
  };
}

function buildWav(pcm, sampleRate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * Decode an Ogg Speex stream into a WAV buffer.
 * Returns null for anything that is not a single-frame Speex stream.
 */
async function decodeOggSpeexToWav(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 80) return null;

  const packets = readOggPackets(buffer);
  const header = parseSpeexHeader(packets[0]);
  if (!header) return null;

  const modeRate = MODE_RATES[header.mode];
  const sampleRate =
    header.rate > 0 && header.rate <= 192000 ? header.rate : modeRate;
  const maxSamples = sampleRate * MAX_DECODED_SECONDS;

  let exports;
  try {
    exports = await loadModule();
  } catch (error) {
    console.error("Speex decoder failed to load:", error);
    return null;
  }

  const handle = exports.xk_decoder_create(header.mode);
  if (!handle) return null;

  const sizePointer = exports.xk_alloc(4);
  const chunks = [];
  let sampleCount = 0;

  try {
    for (let i = 1; i < packets.length; i++) {
      const packet = packets[i];
      if (packet.length < 5) continue;
      if (sampleCount >= maxSamples) break;

      const dataPointer = exports.xk_alloc(packet.length);
      if (!dataPointer) break;
      memory().set(packet, dataPointer);
      const status = exports.xk_decoder_decode(
        handle,
        dataPointer,
        packet.length
      );
      exports.xk_free(dataPointer);
      if (status !== 0) continue;

      const samplesPointer = exports.xk_decoder_samples(handle, sizePointer);
      const count = dataView().getUint32(sizePointer, true);
      if (!samplesPointer || !count) continue;
      chunks.push(
        Buffer.from(memory().subarray(samplesPointer, samplesPointer + count * 2))
      );
      sampleCount += count;
    }
  } finally {
    exports.xk_free(sizePointer);
    exports.xk_decoder_free(handle);
  }

  if (!sampleCount) return null;
  return buildWav(Buffer.concat(chunks), sampleRate);
}

module.exports = {
  decodeOggSpeexToWav,
  _internal: {
    readOggPackets,
    parseSpeexHeader,
    buildWav,
  },
};
