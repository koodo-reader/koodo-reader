import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Guard the vendored engine bundle as well as the kookit source. The bundle is
// rebuilt from D:\Project\kookit; this catches a stale or incorrectly rebuilt
// artifact being committed.
const bundle = readFileSync(
  new URL("../../assets/lib/kookit.min.js", import.meta.url),
  "utf8"
);

describe("kookit.min.js footnote sink", () => {
  it("parses collected footnote text in an inert document", () => {
    const start = bundle.indexOf("async getFootnoteContent(node)");
    const end = bundle.indexOf("handleBatchTransResult", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const footnoteContent = bundle.slice(start, end);
    expect(footnoteContent).toMatch(
      /parseFromString\(\s*content\s*,\s*"text\/html"\s*\)/
    );
    expect(footnoteContent).not.toMatch(/\.innerHTML\s*=\s*content/);
  });
});
