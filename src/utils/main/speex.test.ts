import { describe, expect, it } from "vitest";
import speexModule from "./speex";

// The main-process Speex helper is plain CommonJS JavaScript.
const speex: any = speexModule;
const { readOggPackets, parseSpeexHeader, buildWav } = speex._internal;

/** Build one Ogg page from lacing values and its payload. */
const buildPage = (segments: number[], payload: Buffer) => {
  const header = Buffer.alloc(27 + segments.length);
  header.write("OggS", 0, "ascii");
  header[26] = segments.length;
  segments.forEach((size, index) => {
    header[27 + index] = size;
  });
  return Buffer.concat([header, payload]);
};

const pageForPackets = (packets: Buffer[]) => {
  const segments: number[] = [];
  for (const packet of packets) {
    let remaining = packet.length;
    while (remaining >= 255) {
      segments.push(255);
      remaining -= 255;
    }
    segments.push(remaining);
  }
  return buildPage(segments, Buffer.concat(packets));
};

describe("Ogg Speex helpers", () => {
  it("splits an Ogg page into packets", () => {
    const header = Buffer.from("Speex   " + "x".repeat(72), "ascii");
    const frame = Buffer.from("frame-two", "ascii");
    const packets = readOggPackets(pageForPackets([header, frame]));
    expect(packets).toHaveLength(2);
    expect(packets[0].toString("ascii", 0, 8)).toBe("Speex   ");
    expect(packets[1].toString("ascii")).toBe("frame-two");
  });

  it("joins a packet that spans two pages", () => {
    const payload = Buffer.alloc(300, 7);
    const firstPage = buildPage([255], payload.subarray(0, 255));
    const secondPage = buildPage([45], payload.subarray(255));
    const packets = readOggPackets(Buffer.concat([firstPage, secondPage]));
    expect(packets).toHaveLength(1);
    expect(packets[0].length).toBe(300);
  });

  it("reads sample rate and mode from the Speex header", () => {
    const header = Buffer.alloc(80);
    header.write("Speex   ", 0, "ascii");
    header.writeInt32LE(44100, 36);
    header.writeInt32LE(2, 40);
    header.writeInt32LE(640, 56);
    header.writeInt32LE(1, 64);
    expect(parseSpeexHeader(header)).toEqual({ rate: 44100, mode: 2 });
  });

  it("rejects non-Speex and multi-frame packets", () => {
    expect(parseSpeexHeader(Buffer.alloc(80))).toBeNull();

    const multiFrame = Buffer.alloc(80);
    multiFrame.write("Speex   ", 0, "ascii");
    multiFrame.writeInt32LE(1, 40);
    multiFrame.writeInt32LE(2, 64);
    expect(parseSpeexHeader(multiFrame)).toBeNull();
  });

  it("wraps PCM samples in a WAV container", () => {
    const wav = buildWav(Buffer.from([1, 2, 3, 4]), 16000);
    expect(wav.length).toBe(48);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(28)).toBe(32000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(40)).toBe(4);
  });
});
