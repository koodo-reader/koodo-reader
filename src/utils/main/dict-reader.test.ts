import { afterAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "fflate";
import dictReaderModule from "./dict-reader";

// The main-process dictionary module is plain CommonJS JavaScript.
const dictReader: any = dictReaderModule;

const {
  _internal,
  importDictionaryBundles,
  importDictionaryBuffer,
  lookupDictionary,
  migrateDictionaries,
  removeDictionary,
  clearDictCache,
} = dictReader;

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "koodo-dict-"));
  tempDirs.push(dir);
  return dir;
};

const u32 = (value: number) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value, 0);
  return buffer;
};

const buildMdxHeader = (attrs: string) => {
  const xml = Buffer.from(`<Dictionary ${attrs}/>`, "utf16le");
  return Buffer.concat([u32(xml.length), xml]);
};

const buildStarDict = (word: string, definition: string) => {
  const body = Buffer.from(definition, "utf8");
  const idx = Buffer.concat([
    Buffer.from(`${word}\0`, "utf8"),
    u32(0),
    u32(body.length),
  ]);
  const ifo = Buffer.from(
    [
      "StarDict's dict ifo file",
      "version=2.4.2",
      "wordcount=1",
      `idxfilesize=${idx.length}`,
      "bookname=Test Dictionary",
      "sametypesequence=m",
      "",
    ].join("\n"),
    "utf8"
  );
  return { ifo, idx, dict: body };
};

const buildStarDictBundle = (entries: Array<[string, string]>) => {
  const bodyParts: Buffer[] = [];
  const idxParts: Buffer[] = [];
  let offset = 0;
  for (const [word, definition] of entries) {
    const body = Buffer.from(definition, "utf8");
    idxParts.push(
      Buffer.concat([
        Buffer.from(`${word}\0`, "utf8"),
        u32(offset),
        u32(body.length),
      ])
    );
    bodyParts.push(body);
    offset += body.length;
  }
  const idx = Buffer.concat(idxParts);
  const ifo = Buffer.from(
    [
      "StarDict's dict ifo file",
      "version=2.4.2",
      `wordcount=${entries.length}`,
      `idxfilesize=${idx.length}`,
      "bookname=Test Dictionary",
      "sametypesequence=m",
      "",
    ].join("\n"),
    "utf8"
  );
  return { ifo, idx, dict: Buffer.concat(bodyParts) };
};

const buildSynFile = (entries: Array<[string, number]>) =>
  Buffer.concat(
    entries.map(([synonym, index]) =>
      Buffer.concat([Buffer.from(`${synonym}\0`, "utf8"), u32(index)])
    )
  );

const u16 = (value: number) => {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16BE(value, 0);
  return buffer;
};

const u64 = (value: number) => {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(value / 2 ** 32), 0);
  buffer.writeUInt32BE(value >>> 0, 4);
  return buffer;
};

/** Builds a minimal MDict 2.0 file (stored) with one key block per group. */
const buildMdict = (
  groups: { key: string; definition: string }[][],
  encoding: "UTF-8" | "UTF-16" = "UTF-8"
) => {
  const wide = encoding === "UTF-16";
  const encodeKey = (key: string) =>
    Buffer.from(key, wide ? "utf16le" : "utf8");
  // UTF-16 keys are NUL-terminated with two bytes, UTF-8 with one.
  const terminator = wide ? Buffer.from([0, 0]) : Buffer.from([0]);
  // Key info stores the key length; for UTF-16 that is a character count.
  const keyLength = (key: string) => (wide ? key.length : encodeKey(key).length);

  const blocks: { key: string; start: number }[][] = [];
  const recordParts: Buffer[] = [];
  let recordOffset = 0;

  for (const group of groups) {
    const keys: { key: string; start: number }[] = [];
    for (const entry of group) {
      const data = Buffer.from(entry.definition, "utf8");
      keys.push({ key: entry.key, start: recordOffset });
      recordOffset += data.length;
      recordParts.push(data);
    }
    blocks.push(keys);
  }
  const recordData = Buffer.concat(recordParts);

  // Each key block holds [compression type][adler32][offset + key + NUL]...
  const keyBlockBuffers = blocks.map((keys) => {
    const parts: Buffer[] = [];
    for (const item of keys) {
      parts.push(u64(item.start), encodeKey(item.key), terminator);
    }
    return Buffer.concat([u32(0), u32(0), Buffer.concat(parts)]);
  });
  const keyBlocks = Buffer.concat(keyBlockBuffers);

  const infoParts: Buffer[] = [];
  blocks.forEach((keys, index) => {
    const first = keys[0].key;
    const last = keys[keys.length - 1].key;
    infoParts.push(
      u64(keys.length),
      u16(keyLength(first)),
      Buffer.concat([encodeKey(first), terminator]),
      u16(keyLength(last)),
      Buffer.concat([encodeKey(last), terminator]),
      u64(keyBlockBuffers[index].length),
      u64(keyBlockBuffers[index].length - 8)
    );
  });
  const keyInfo = Buffer.concat(infoParts);

  const xml = Buffer.from(
    `<Dictionary Title="Test MDX" GeneratedByEngineVersion="2.0" RequiredEngineVersion="2.0" Encrypted="No" Encoding="${encoding}" Format="Html"/>`,
    "utf16le"
  );
  const header = Buffer.concat([u32(xml.length), xml, u32(0)]);

  const entriesCount = blocks.reduce((sum, keys) => sum + keys.length, 0);
  const keyHeader = Buffer.concat([
    u64(blocks.length),
    u64(entriesCount),
    u64(keyInfo.length),
    u64(keyInfo.length),
    u64(keyBlocks.length),
    u32(0),
  ]);

  const recordBlock = Buffer.concat([u32(0), u32(0), recordData]);
  const recordInfo = Buffer.concat([
    u64(recordBlock.length),
    u64(recordData.length),
  ]);
  const recordHeader = Buffer.concat([
    u64(1),
    u64(entriesCount),
    u64(recordInfo.length),
    u64(recordBlock.length),
  ]);

  return Buffer.concat([
    header,
    keyHeader,
    keyInfo,
    keyBlocks,
    recordHeader,
    recordInfo,
    recordBlock,
  ]);
};

const buildMdx = (groups: { key: string; definition: string }[][]) =>
  buildMdict(groups, "UTF-8");

/** Builds a minimal MDD resource bundle (UTF-16 keys, stored). */
const buildMdd = (groups: { key: string; definition: string }[][]) =>
  buildMdict(groups, "UTF-16");

afterAll(async () => {
  clearDictCache();
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("dictionary helper functions", () => {
  it("builds de-duplicated lookup candidates", () => {
    const candidates = _internal.buildLookupCandidates("  Hello!  ");
    expect(candidates).toContain("Hello!");
    expect(candidates).toContain("hello");
    expect(new Set(candidates).size).toBe(candidates.length);
  });

  it("parses StarDict ifo files", () => {
    const ifo = _internal.parseIfo(
      "StarDict's dict ifo file\nversion=2.4.2\nbookname=Demo\n"
    );
    expect(ifo.bookname).toBe("Demo");
    expect(ifo.version).toBe("2.4.2");
  });

  it("decodes DICT base64 numbers", () => {
    expect(_internal.decodeDictBase64("A")).toBe(0);
    expect(_internal.decodeDictBase64("B")).toBe(1);
    expect(_internal.decodeDictBase64("AQ")).toBe(16);
    expect(_internal.decodeDictBase64("AAE")).toBe(4);
  });

  it("parses DICT index entries", () => {
    const parsed = _internal.parseDictIndex("hello\tAA\tAK\n");
    expect(parsed.words).toEqual(["hello"]);
    expect(Array.from(parsed.entries)).toEqual([0, 10]);
  });

  it("splits single and multi type StarDict entries", () => {
    const single = _internal.parseStarDictFields(
      Buffer.from("definition", "utf8"),
      "m"
    );
    expect(single).toHaveLength(1);
    expect(single[0].type).toBe("m");
    expect(single[0].data.toString("utf8")).toBe("definition");

    const multi = _internal.parseStarDictFields(
      Buffer.from("term\0definition", "utf8"),
      "tm"
    );
    expect(multi.map((field: any) => field.type)).toEqual(["t", "m"]);
    expect(multi[0].data.toString("utf8")).toBe("term");
    expect(multi[1].data.toString("utf8")).toBe("definition");
  });

  it("recognizes dictzip dictionary files", () => {
    const file = _internal.classifyFile("C:\\dicts\\My Dict.dict.dz");
    expect(file.isDictZip).toBe(true);
    expect(file.stem).toBe("my dict");
    expect(file.extension).toBe("dz");
  });

  it("groups StarDict companion files under one stem", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:\\dicts\\demo.ifo",
      "C:\\dicts\\demo.idx",
      "C:\\dicts\\demo.dict.dz",
      "C:\\dicts\\demo.syn",
    ]);
    expect(orphans).toHaveLength(0);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].kind).toBe("stardict");
    expect(bundles[0].dict.isDictZip).toBe(true);
  });

  it("recognizes a gzipped StarDict index", () => {
    const file = _internal.classifyFile("C:\\dicts\\demo.idx.gz");
    expect(file.isIdxGzip).toBe(true);
    expect(file.stem).toBe("demo");
    expect(file.extension).toBe("gz");
  });

  it("groups a StarDict bundle whose index is gzipped", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:\\dicts\\demo.ifo",
      "C:\\dicts\\demo.idx.gz",
      "C:\\dicts\\demo.dict.dz",
    ]);
    expect(orphans).toHaveLength(0);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].kind).toBe("stardict");
    expect(bundles[0].idx.name).toBe("demo.idx.gz");
    expect(bundles[0].dict.isDictZip).toBe(true);
  });

  it("pairs an mdd whose name only differs by spaces and punctuation", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:\\dicts\\牛津高阶英汉双解 第7版.mdx",
      "C:\\dicts\\牛津高阶英汉双解+第7版.mdd",
    ]);
    expect(orphans).toHaveLength(0);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].kind).toBe("mdict");
    expect(bundles[0].mdd).toHaveLength(1);
    expect(bundles[0].mdd[0].name).toBe("牛津高阶英汉双解+第7版.mdd");
  });

  it("keeps an mdd that matches no mdx as an orphan", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:\\dicts\\牛津高阶英汉双解.mdx",
      "C:\\dicts\\柯林斯高阶.mdd",
    ]);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].mdd).toHaveLength(0);
    expect(orphans.map((file: any) => file.name)).toEqual([
      "柯林斯高阶.mdd",
    ]);
  });

  it("does not pair an mdd that only extends the stem with alphanumerics", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:\\dicts\\demo.mdx",
      "C:\\dicts\\demo2.mdd",
    ]);
    expect(bundles[0].mdd).toHaveLength(0);
    expect(orphans.map((file: any) => file.name)).toEqual(["demo2.mdd"]);
  });

  it("pairs numbered mdd companions with the mdx", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:\\dicts\\demo.mdx",
      "C:\\dicts\\demo.mdd",
      "C:\\dicts\\demo.1.mdd",
      "C:\\dicts\\demo.2.mdd",
    ]);
    expect(orphans).toHaveLength(0);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].mdd.map((file: any) => file.name)).toEqual([
      "demo.mdd",
      "demo.1.mdd",
      "demo.2.mdd",
    ]);
  });

  it("pairs an mdd separated from the stem by a delimiter", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:\\dicts\\demo.mdx",
      "C:\\dicts\\demo_audio.mdd",
    ]);
    expect(orphans).toHaveLength(0);
    expect(bundles[0].mdd.map((file: any) => file.name)).toEqual([
      "demo_audio.mdd",
    ]);
  });
});

describe("MDict encryption handling", () => {
  const describeMdx = async (encrypted: string) => {
    const dir = await makeTempDir();
    await writeFile(
      path.join(dir, "demo.mdx"),
      buildMdxHeader(
        `Title="Demo" Format="Html" Encrypted="${encrypted}"`
      )
    );
    return _internal.describeBundle({
      kind: "mdict",
      stem: "demo",
      mdx: { name: "demo.mdx", absPath: path.join(dir, "demo.mdx") },
      mdd: [],
      css: [],
    });
  };

  it("treats Encrypted=2 as supported", async () => {
    const meta = await describeMdx("2");
    expect(meta.name).toBe("Demo");
    expect(meta.unsupported).toBeUndefined();
  });

  it("flags Encrypted=1 as unsupported", async () => {
    const meta = await describeMdx("1");
    expect(meta.unsupported).toBe(true);
    expect(meta.unsupportedReason).toBe("mdict-encrypted");
  });
});

describe("Slob lzma2 decompression", () => {
  it("decodes a raw lzma2 payload", async () => {
    const payload = Buffer.from(
      "4AbfADxdACWb7MhvEA/jcaN74U1eJSfPnOvb9qf23pG+a1wb4dgd0QNiqaCRPHX8++U9nnCe4KC7/tFprsomdJTUAAA=",
      "base64"
    );
    const raw = await _internal.unlzma2(payload);
    expect(raw.toString("utf8")).toBe(
      "Koodo Reader Slob lzma2 regression payload. ".repeat(40)
    );
  });

  it("decodes a payload larger than 512 KB in one pass", async () => {
    const payload = Buffer.from(
      "7DT/AONdACWb7MhvEA/jcaN74U1eJSfPnOvb9qf23pG+a1wb4dgd0QNiqaCRPHX8++U9nnCe4KC7/tFprsoqxbw91zlezH6TcOe1l+ErSXguU2SCfnDKpRiW8My9P4Gr+76N2mOImQmpiQ7RBGHN0kjyD/OlfNwmyLCLsmkYYOw5gCoEF8KykO27dUTQdElcxG2ykuegyM4HBO6f3qVCy4g/XACP0E6vJiiUcR89jyThcJ6nI1/sKMuF0ZWYin4qkfIndfcZwAaYTZj92K/VkA/EJVP49ZE2MQWlsO5vwXBNRwzRkOLhSBAAAA==",
      "base64"
    );
    const raw = await _internal.unlzma2(payload);
    const text = "Koodo Reader Slob lzma2 regression payload. ".repeat(20000);
    expect(raw).toHaveLength(800000);
    expect(raw.toString("utf8")).toBe(text.slice(0, 800000));
  });
});

describe("Slob collation search", () => {
  // Keys in the order a slob writer stores them: ICU collation places
  // "älg" next to its base letter, not after every ASCII word.
  const keys = [
    "älg",
    "apple",
    "avocado",
    "b0",
    "b1",
    "b2",
    "b3",
    "b4",
    "b5",
    "b6",
    "b7",
    "b8",
    "b9",
    "cabbage",
    "cherry",
    "d0",
    "d1",
    "d2",
    "d3",
    "d4",
    "d5",
    "d6",
    "d7",
    "d8",
    "d9",
  ];

  it("collates accented words next to their base letter", () => {
    expect(_internal.slobCompare("älg", "apple")).toBeLessThan(0);
    expect(_internal.slobCompare("älg", "avocado")).toBeLessThan(0);
    expect(_internal.slobCompare("banana", "älg")).toBeGreaterThan(0);
  });

  it("finds references stored in Unicode collation order", async () => {
    const reader = new _internal.SlobReader();
    reader.refCount = keys.length;
    reader.decodeRef = async (index: number) => ({ key: keys[index] });

    const found = await reader.findRef("älg");
    expect(found && found.key).toBe("älg");
    for (const key of ["apple", "avocado", "b0", "d9"]) {
      const ref = await reader.findRef(key);
      expect(ref && ref.key).toBe(key);
    }
    const miss = await reader.findRef("missing");
    expect(miss).toBeUndefined();
  });
});

describe("StarDict import and lookup", () => {
  it("imports a bundle into its own directory and looks it up", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const files = buildStarDict("hello", "a greeting");

    await writeFile(path.join(source, "demo.ifo"), files.ifo);
    await writeFile(path.join(source, "demo.idx"), files.idx);
    await writeFile(path.join(source, "demo.dict"), files.dict);

    const result = await importDictionaryBundles(storage, [
      path.join(source, "demo.ifo"),
      path.join(source, "demo.idx"),
      path.join(source, "demo.dict"),
    ]);

    expect(result.ok).toBe(true);
    expect(result.imported).toHaveLength(1);
    const dict = result.imported[0];
    expect(dict.kind).toBe("stardict");
    expect(dict.name).toBe("Test Dictionary");
    expect(dict.files).toMatchObject({
      ifo: "demo.ifo",
      idx: "demo.idx",
      dict: "demo.dict",
    });

    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: dict.id,
      word: "hello",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toBe("a greeting");

    const missing = await lookupDictionary({
      storagePath: storage,
      dictId: dict.id,
      word: "unknown",
    });
    expect(missing).toMatchObject({ ok: false, reason: "not-found" });

    const remove = await removeDictionary(storage, dict.id);
    expect(remove.ok).toBe(true);
  });

  it("imports and looks up a bundle with a gzipped index", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const files = buildStarDict("hello", "a greeting");

    await writeFile(path.join(source, "demo.ifo"), files.ifo);
    await writeFile(path.join(source, "demo.idx.gz"), gzipSync(files.idx));
    await writeFile(path.join(source, "demo.dict"), files.dict);

    const result = await importDictionaryBundles(storage, [
      path.join(source, "demo.ifo"),
      path.join(source, "demo.idx.gz"),
      path.join(source, "demo.dict"),
    ]);

    expect(result.ok).toBe(true);
    expect(result.imported).toHaveLength(1);
    const dict = result.imported[0];
    expect(dict.kind).toBe("stardict");
    expect(dict.files).toMatchObject({
      ifo: "demo.ifo",
      idx: "demo.idx.gz",
      dict: "demo.dict",
    });
    expect(dict.wordCount).toBe(1);

    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: dict.id,
      word: "hello",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toBe("a greeting");
  });
});

describe("dictionary metadata", () => {
  const writeStarDict = async (source: string) => {
    const files = buildStarDictBundle([
      ["hello", "a greeting"],
      ["world", "the earth"],
    ]);
    const paths = [
      path.join(source, "demo.ifo"),
      path.join(source, "demo.idx"),
      path.join(source, "demo.dict"),
    ];
    await writeFile(paths[0], files.ifo);
    await writeFile(paths[1], files.idx);
    await writeFile(paths[2], files.dict);
    return { files, paths };
  };

  it("stores the headword count, size and content id", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const { files, paths } = await writeStarDict(source);

    const result = await importDictionaryBundles(storage, paths);
    const dict = result.imported[0];
    expect(dict.wordCount).toBe(2);
    expect(dict.size).toBe(
      files.ifo.length + files.idx.length + files.dict.length
    );
    expect(dict.contentId).toMatch(/^[0-9a-f]{64}$/);
  });

  it("counts MDict headwords from the key header", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([
        [
          { key: "run", definition: "run definition" },
          { key: "walk", definition: "walk definition" },
        ],
        [{ key: "zebra", definition: "zebra definition" }],
      ])
    );

    const result = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
    ]);
    expect(result.imported[0].wordCount).toBe(3);
    expect(result.imported[0].size).toBeGreaterThan(0);
  });

  it("counts DICT headwords from the index", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const index = "hello\tAA\tAK\n";
    await writeFile(path.join(source, "demo.index"), index);
    await writeFile(path.join(source, "demo.dict"), "0123456789");

    const result = await importDictionaryBundles(storage, [
      path.join(source, "demo.index"),
      path.join(source, "demo.dict"),
    ]);
    expect(result.imported[0]).toMatchObject({
      kind: "dict",
      name: "demo",
      wordCount: 1,
      size: Buffer.byteLength(index) + 10,
    });
  });

  it("stores the size and headword count of a downloaded dictionary", async () => {
    const storage = await makeTempDir();
    const result = await importDictionaryBuffer(storage, {
      id: "cloud-1",
      name: "Cloud MDX",
      extension: "mdx",
      buffer: buildMdx([[{ key: "apple", definition: "apple definition" }]]),
    });
    expect(result.dict).toMatchObject({ wordCount: 1 });
    expect(result.dict.size).toBeGreaterThan(0);
  });

  it("refuses to import the same dictionary twice", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const { paths } = await writeStarDict(source);

    const first = await importDictionaryBundles(storage, paths);
    const existing = [
      { name: first.imported[0].name, contentId: first.imported[0].contentId },
    ];
    const second = await importDictionaryBundles(storage, paths, existing);

    expect(second.ok).toBe(false);
    expect(second.imported).toEqual([]);
    expect(second.duplicates).toEqual([first.imported[0].name]);
    // The refused bundle leaves no directory behind.
    expect(await readdir(path.join(storage, "dict"))).toHaveLength(1);
  });

  it("refuses a dictionary imported before content ids existed", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const { paths } = await writeStarDict(source);

    const result = await importDictionaryBundles(storage, paths, [
      { name: "test dictionary", contentId: "" },
    ]);
    expect(result.imported).toEqual([]);
    expect(result.duplicates).toEqual(["Test Dictionary"]);
  });

  it("keeps a dictionary whose name repeats but content differs", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const { paths } = await writeStarDict(source);

    const result = await importDictionaryBundles(storage, paths, [
      { name: "Test Dictionary", contentId: "0".repeat(64) },
    ]);
    expect(result.duplicates).toEqual([]);
    expect(result.imported).toHaveLength(1);
  });
});

describe("StarDict spec ordering", () => {
  const utf8 = (word: string) => Buffer.from(word, "utf8");

  it("orders words by folded UTF-8 bytes, not Unicode lowercasing", () => {
    expect(_internal.stardictCompare(utf8("Öl"), utf8("ä"))).toBeLessThan(0);
    expect(_internal.stardictCompare(utf8("ä"), utf8("Öl"))).toBeGreaterThan(0);
    expect(_internal.stardictCompare(utf8("hello"), utf8("Pylon"))).toBeLessThan(0);
  });

  it("keeps ASCII case-insensitive matching", () => {
    expect(_internal.stardictFoldEqual(utf8("apple"), utf8("Apple"))).toBe(
      true
    );
    expect(_internal.stardictFoldEqual(utf8("apple"), utf8("applf"))).toBe(
      false
    );
  });

  it("breaks case ties with raw byte order", () => {
    expect(
      _internal.stardictCompare(utf8("Apple"), utf8("apple"))
    ).toBeLessThan(0);
  });
});

describe("StarDict spec-sorted index lookup", () => {
  // g_ascii_strcasecmp() disk order as StarDict tools write it: all-ASCII
  // words first, then "Ö…" (0xC3 0x96) before "ä…" (0xC3 0xA4) and
  // "ö…" (0xC3 0xB6). A toLowerCase() binary search misses "Öl",
  // "öde" and "öffnen" in this index.
  const entries: Array<[string, string]> = [
    ["hello", "hi"],
    ["Pylon", "mast"],
    ["Zebra", "horse"],
    ["Ökonomie", "economy"],
    ["Öl", "oil"],
    ["öde", "desolate"],
    ["öffnen", "to open"],
    ["ölkuchen", "oil cake"],
  ];

  const importFixture = async (syn?: Buffer) => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const files = buildStarDictBundle(entries);
    await writeFile(path.join(source, "demo.ifo"), files.ifo);
    await writeFile(path.join(source, "demo.idx"), files.idx);
    await writeFile(path.join(source, "demo.dict"), files.dict);
    const filePaths = [
      path.join(source, "demo.ifo"),
      path.join(source, "demo.idx"),
      path.join(source, "demo.dict"),
    ];
    if (syn) {
      await writeFile(path.join(source, "demo.syn"), syn);
      filePaths.push(path.join(source, "demo.syn"));
    }
    const result = await importDictionaryBundles(storage, filePaths);
    expect(result.ok).toBe(true);
    return { storage, dictId: result.imported[0].id };
  };

  it("looks up every word in a spec-sorted index", async () => {
    const { storage, dictId } = await importFixture();
    for (const [word, definition] of entries) {
      const lookup = await lookupDictionary({
        storagePath: storage,
        dictId,
        word,
      });
      expect(lookup.ok).toBe(true);
      expect(lookup.content).toBe(definition);
    }
  });

  it("finds a capitalized headword from its lowercase query", async () => {
    const { storage, dictId } = await importFixture();
    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId,
      word: "öl",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toBe("oil");
  });

  it("resolves synonyms from a spec-sorted .syn file", async () => {
    // Synonyms in stardict_strcmp() order; "Ölchen" points at "Öl".
    const syn = buildSynFile([
      ["Ölchen", 4],
      ["öcher", 4],
      ["ödegw", 4],
    ]);
    const { storage, dictId } = await importFixture(syn);
    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId,
      word: "Ölchen",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toBe("oil");
  });
});

describe("buffer import", () => {
  it("writes a downloaded dictionary into its own directory", async () => {
    const storage = await makeTempDir();
    const result = await importDictionaryBuffer(storage, {
      id: "buffer-123",
      name: "Buffer Dictionary",
      extension: "mdx",
      buffer: Buffer.from("not a real mdx file", "utf8"),
    });

    expect(result.ok).toBe(true);
    expect(result.dict).toMatchObject({
      id: "buffer-123",
      name: "Buffer Dictionary",
      kind: "mdict",
      files: { mdx: "buffer-123.mdx", mdd: [], css: [] },
    });
    // A malformed MDX is stored but flagged instead of crashing the import.
    expect(result.dict.unsupported).toBe(true);

    const remove = await removeDictionary(storage, "buffer-123");
    expect(remove.ok).toBe(true);
  });
});

describe("MDict lookup", () => {
  const importDemo = async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([
        [
          { key: "run", definition: "run definition" },
          { key: "run-", definition: "run dash definition" },
          { key: "runa", definition: "runa definition" },
        ],
        [
          { key: "zebra", definition: "zebra definition" },
          { key: "zebrafish", definition: "zebrafish definition" },
        ],
      ])
    );
    const result = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
    ]);
    expect(result.ok).toBe(true);
    expect(result.imported).toHaveLength(1);
    const dict = result.imported[0];
    expect(dict.kind).toBe("mdict");
    const file = path.join(storage, "dict", dict.id, dict.files.mdx);
    const lookup = (word: string) =>
      lookupDictionary({ storagePath: storage, dictId: dict.id, word });
    return { file, lookup };
  };

  it("skips the eager key block parse", async () => {
    const { file } = await importDemo();
    const mdx = new _internal.LazyMdx(file);
    // Large dictionaries take seconds and hundreds of MB to parse eagerly.
    expect(mdx.keywordList).toHaveLength(0);
    expect(mdx.lookup("run").definition).toBe("run definition");
  });

  it("looks up entries across key blocks", async () => {
    const { lookup } = await importDemo();
    expect(await lookup("run")).toMatchObject({ ok: true, content: "run definition" });
    // Keys that normalize to the same block entry must still resolve exactly.
    expect(await lookup("run-")).toMatchObject({
      ok: true,
      content: "run dash definition",
    });
    // Last entry of a block needs the next block's start offset.
    expect(await lookup("runa")).toMatchObject({
      ok: true,
      content: "runa definition",
    });
    expect(await lookup("zebra")).toMatchObject({
      ok: true,
      content: "zebra definition",
    });
    // Last entry of the file ends at the last record block's end offset.
    expect(await lookup("zebrafish")).toMatchObject({
      ok: true,
      content: "zebrafish definition",
    });
    expect(await lookup("runner")).toMatchObject({
      ok: false,
      reason: "not-found",
    });
  });

  it("falls back to eager parsing when block last keys are out of order", async () => {
    const source = await makeTempDir();
    const file = path.join(source, "unordered.mdx");
    await writeFile(
      file,
      buildMdx([
        [{ key: "Z", definition: "Z definition" }],
        [{ key: "a", definition: "a definition" }],
        [{ key: "b", definition: "b definition" }],
        [{ key: "c", definition: "c definition" }],
        [{ key: "d", definition: "d definition" }],
      ])
    );

    const mdx = new _internal.LazyMdx(file);
    // The block index cannot find Z in this file order, so keys are parsed eagerly.
    expect(mdx.keywordList.length).toBeGreaterThan(0);
    expect(mdx.lookup("Z").definition).toBe("Z definition");
  });
});

describe("MDD resource bundles", () => {
  const decode = (definition: string) =>
    Buffer.from(definition, "base64").toString("utf8");

  it("locates resources without parsing every key block", async () => {
    const source = await makeTempDir();
    const file = path.join(source, "demo.mdd");
    await writeFile(
      file,
      buildMdd([
        [
          { key: "\\a.gif", definition: "AAA" },
          { key: "\\b.gif", definition: "BBB" },
        ],
        [{ key: "\\c.gif", definition: "CCC" }],
      ])
    );

    const mdd = new _internal.LazyMdd(file);
    // The whole key list is what the eager parse costs; it must stay empty.
    expect(mdd.keywordList).toHaveLength(0);
    expect(decode(mdd.locate("\\b.gif").definition)).toBe("BBB");
    expect(decode(mdd.locate("\\c.gif").definition)).toBe("CCC");
    expect(mdd.locate("\\missing.gif").definition).toBeNull();
  });

  it("falls back to eager parsing when block last keys are out of order", async () => {
    const source = await makeTempDir();
    const file = path.join(source, "unordered.mdd");
    await writeFile(
      file,
      buildMdd([
        [{ key: "\\z.gif", definition: "ZZZ" }],
        [{ key: "\\a.gif", definition: "AAA" }],
      ])
    );

    const mdd = new _internal.LazyMdd(file);
    expect(mdd.keywordList.length).toBeGreaterThan(0);
    expect(decode(mdd.locate("\\a.gif").definition)).toBe("AAA");
  });

  it("inlines mdd resources through an imported bundle", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "pic.mdx"),
      buildMdx([[{ key: "alpha", definition: '<img src="pic/a.png">' }]])
    );
    await writeFile(
      path.join(source, "pic.mdd"),
      buildMdd([[{ key: "\\pic\\a.png", definition: "PNGDATA" }]])
    );

    const imported = await importDictionaryBundles(storage, [
      path.join(source, "pic.mdx"),
      path.join(source, "pic.mdd"),
    ]);
    expect(imported.ok).toBe(true);
    const dict = imported.imported[0];
    expect(dict.files.mdd).toHaveLength(1);

    const result = await lookupDictionary({
      storagePath: storage,
      dictId: dict.id,
      word: "alpha",
    });
    expect(result.ok).toBe(true);
    // The exact payload of `\pic\a.png`, so a missing resource cannot pass.
    expect(result.content).toContain("data:image/png;base64,UE5HREFUQQ==");
    expect(result.content).not.toContain("pic/a.png");
  });
});

describe("legacy dictionary migration", () => {
  it("moves loose files into a timestamp directory", async () => {
    const storage = await makeTempDir();
    const dictRoot = path.join(storage, "dict");
    await mkdir(dictRoot, { recursive: true });
    const files = buildStarDict("legacy", "migrated definition");

    await writeFile(path.join(dictRoot, "123.ifo"), files.ifo);
    await writeFile(path.join(dictRoot, "123.idx"), files.idx);
    await writeFile(path.join(dictRoot, "123.dict"), files.dict);

    const result = await migrateDictionaries(storage, [
      { id: "123", name: "Legacy" },
    ]);

    expect(result.removedIds).toEqual([]);
    expect(result.migrated).toHaveLength(1);
    expect(result.migrated[0]).toMatchObject({
      id: "123",
      kind: "stardict",
      name: "Legacy",
    });

    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: "123",
      word: "legacy",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toBe("migrated definition");
  });

  it("drops records whose files are gone", async () => {
    const storage = await makeTempDir();
    const result = await migrateDictionaries(storage, [
      { id: "999", name: "Missing" },
    ]);
    expect(result.migrated).toEqual([]);
    expect(result.removedIds).toEqual(["999"]);
  });
});

describe("Dictionary stylesheets", () => {
  const { scopeCss, collectStylesheetHrefs } = _internal;

  it("collects stylesheet links from an entry", () => {
    const hrefs = collectStylesheetHrefs(
      '<link rel="stylesheet" href="p.css"/><link rel="icon" href="favicon.ico"><link type="text/css" rel="Stylesheet" href="v.css">'
    );
    expect(hrefs).toEqual(["p.css", "v.css"]);
  });

  it("scopes every selector to the entry container", () => {
    const css = scopeCss(
      'body{margin:0}.x,.y{color:red}@media screen{.z{top:0}}@font-face{font-family:F}@import url(1.css);',
      ".dict-entry"
    );
    expect(css).toContain(".dict-entry{margin:0}");
    expect(css).toContain(".dict-entry .x,.dict-entry .y{color:red}");
    expect(css).toContain("@media screen{.dict-entry .z{top:0}}");
    expect(css).toContain("@font-face{font-family:F}");
    expect(css).not.toContain("@import");
  });

  it("drops leading comments before scoping", () => {
    const css = scopeCss("/* header */ body{margin:0}.x{color:red}", ".dict-entry");
    expect(css).toBe(".dict-entry{margin:0}.dict-entry .x{color:red}");
  });

  it("keeps braces inside strings intact", () => {
    const css = scopeCss('.x:after{content:"}"}.y{color:blue}', ".dict-entry");
    expect(css).toBe(
      '.dict-entry .x:after{content:"}"}.dict-entry .y{color:blue}'
    );
  });

  it("does not double-scope selectors that already start with the scope", () => {
    const css = scopeCss(".dict-entry .x{color:red}", ".dict-entry");
    expect(css).toBe(".dict-entry .x{color:red}");
  });
});

describe("MDict sidecar assets", () => {
  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );

  it("pairs css and image files with the dictionary", () => {
    const { bundles, orphans } = _internal.groupBundlesByStem([
      "C:/dicts/demo.mdx",
      "C:/dicts/p.css",
      "C:/dicts/v.png",
      "C:/dicts/cover.jpg",
    ]);
    expect(orphans).toHaveLength(0);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].css.map((file: any) => file.name)).toEqual(["p.css"]);
    expect(bundles[0].images.map((file: any) => file.name)).toEqual([
      "v.png",
      "cover.jpg",
    ]);
  });

  it("inlines stylesheets and folder images into the entry", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([
        [
          {
            key: "apple",
            definition:
              '<link rel="stylesheet" href="p.css"/><div class="hw">apple</div><img src="v.png">',
          },
        ],
      ])
    );
    await writeFile(path.join(source, "p.css"), ".hw{font-weight:bold}");
    await writeFile(path.join(source, "v.png"), PNG);

    const result = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
      path.join(source, "p.css"),
      path.join(source, "v.png"),
    ]);
    expect(result.ok).toBe(true);
    const dict = result.imported[0];
    expect(dict.files.css).toEqual(["p.css"]);
    expect(dict.files.images).toEqual(["v.png"]);

    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: dict.id,
      word: "apple",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toContain(
      '<div class="dict-entry"><style>.dict-entry .hw{font-weight:bold}</style>'
    );
    expect(lookup.content).toContain(
      `data:image/png;base64,${PNG.toString("base64")}`
    );
  });

  it("leaves entries untouched when the dictionary ships no assets", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([[{ key: "apple", definition: "<b>apple</b>" }]])
    );
    const result = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
    ]);
    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: result.imported[0].id,
      word: "apple",
    });
    expect(lookup.content).toBe("<b>apple</b>");
  });
});

describe("Inline dictionary styles", () => {
  it("keeps <style> blocks from the entry instead of dropping them", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([
        [
          {
            key: "apple",
            definition:
              '<style>body{margin:0}.hw{font-weight:bold}</style><div class="hw">apple</div>',
          },
        ],
      ])
    );
    const imported = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
    ]);
    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: imported.imported[0].id,
      word: "apple",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toContain(
      '<div class="dict-entry"><style>.dict-entry{margin:0}.dict-entry .hw{font-weight:bold}</style>'
    );
    expect(lookup.content).not.toContain("<style>body");
  });

  it("scopes <style> blocks with non-canonical closing tags", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    const styles = [
      "<style>body{margin:0}.hw{font-weight:bold}</style >",
      "<style>body{margin:0}.hw{font-weight:bold}</style\t>",
      "<style>body{margin:0}.hw{font-weight:bold}</style foo>",
      "<STYLE>body{margin:0}.hw{font-weight:bold}</STYLE/>",
    ];
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([
        styles.map((style, index) => ({
          key: `word${index}`,
          definition: `<div class="hw">apple</div>${style}`,
        })),
      ])
    );
    const imported = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
    ]);
    const dictId = imported.imported[0].id;
    for (let index = 0; index < styles.length; index++) {
      const lookup = await lookupDictionary({
        storagePath: storage,
        dictId,
        word: `word${index}`,
      });
      expect(lookup.ok).toBe(true);
      expect(lookup.content).toContain(
        '<div class="dict-entry"><style>.dict-entry{margin:0}.dict-entry .hw{font-weight:bold}</style>'
      );
      expect(lookup.content).not.toContain("<style>body");
      expect(lookup.content).toContain('<div class="hw">apple</div>');
    }
  });

  it("drops unclosed <style> blocks instead of leaking them", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([
        [
          {
            key: "apple",
            definition:
              '<div class="hw">apple</div><style>body{visibility:hidden}',
          },
        ],
      ])
    );
    const imported = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
    ]);
    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: imported.imported[0].id,
      word: "apple",
    });
    expect(lookup.ok).toBe(true);
    expect(lookup.content).toBe('<div class="hw">apple</div>');
  });

  it("drops script and keeps the entry content", async () => {
    const storage = await makeTempDir();
    const source = await makeTempDir();
    await writeFile(
      path.join(source, "demo.mdx"),
      buildMdx([
        [
          {
            key: "apple",
            definition:
              '<div onclick="alert(1)">apple</div><script>alert(2)</script>',
          },
        ],
      ])
    );
    const imported = await importDictionaryBundles(storage, [
      path.join(source, "demo.mdx"),
    ]);
    const lookup = await lookupDictionary({
      storagePath: storage,
      dictId: imported.imported[0].id,
      word: "apple",
    });
    expect(lookup.content).toBe('<div onclick="alert(1)">apple</div>');
  });
});
