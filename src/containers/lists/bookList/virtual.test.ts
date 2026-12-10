import { describe, expect, it } from "vitest";
import {
  buildRowOffsets,
  findRowAtOffset,
  getAveragePitch,
  getVisibleRowRange,
} from "./virtual";

describe("buildRowOffsets", () => {
  it("uses the average pitch for rows that were not measured", () => {
    expect(buildRowOffsets(3, [], 100)).toEqual([0, 100, 200, 300]);
  });

  it("prefers measured pitches and keeps the first row offset", () => {
    expect(buildRowOffsets(3, [120], 100, 12)).toEqual([12, 132, 232, 332]);
  });

  it("returns a single offset for an empty list", () => {
    expect(buildRowOffsets(0, [], 100)).toEqual([0]);
  });
});

describe("findRowAtOffset", () => {
  const offsets = buildRowOffsets(4, [], 100); // 0,100,200,300,400

  it("finds the row containing the offset", () => {
    expect(findRowAtOffset(offsets, 0)).toBe(0);
    expect(findRowAtOffset(offsets, 99)).toBe(0);
    expect(findRowAtOffset(offsets, 100)).toBe(1);
    expect(findRowAtOffset(offsets, 250)).toBe(2);
  });

  it("clamps offsets past the end to the last row", () => {
    expect(findRowAtOffset(offsets, 100000)).toBe(3);
  });
});

describe("getVisibleRowRange", () => {
  const offsets = buildRowOffsets(10, [], 100); // 0..1000

  it("covers the visible rows plus the buffer", () => {
    expect(getVisibleRowRange(offsets, 250, 300, 1)).toEqual({
      startRow: 1,
      endRow: 7,
    });
  });

  it("clamps to the list bounds", () => {
    expect(getVisibleRowRange(offsets, 0, 200, 2)).toEqual({
      startRow: 0,
      endRow: 4,
    });
    expect(getVisibleRowRange(offsets, 2000, 200, 2)).toEqual({
      startRow: 7,
      endRow: 10,
    });
  });

  it("returns an empty range for an empty list", () => {
    expect(getVisibleRowRange([0], 0, 300, 2)).toEqual({
      startRow: 0,
      endRow: 0,
    });
  });
});

describe("getAveragePitch", () => {
  it("falls back when nothing was measured", () => {
    expect(getAveragePitch([], 210)).toBe(210);
  });

  it("averages the measured pitches only", () => {
    expect(getAveragePitch([200, undefined, 220], 0)).toBe(210);
  });
});
