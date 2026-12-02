import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createReaderFileAccess,
  getDirSize,
  isFilesystemRoot,
  isPathInsideRoot,
  sanitizeReadOptions,
  sanitizeReaddirOptions,
} from "./fs-util.js";

const tempDirs: string[] = [];

const makeTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koodo-fs-util-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("path helpers", () => {
  it("detects filesystem roots", () => {
    expect(isFilesystemRoot("/", "linux")).toBe(true);
    expect(isFilesystemRoot("/data", "linux")).toBe(false);
    expect(isFilesystemRoot("C:\\", "win32")).toBe(true);
    expect(isFilesystemRoot("C:\\Data", "win32")).toBe(false);
  });

  it("checks containment without matching prefix siblings", () => {
    expect(isPathInsideRoot("/data/lib", "/data/lib/a.epub", "linux")).toBe(
      true
    );
    expect(
      isPathInsideRoot("/data/lib", "/data/lib-other/a.epub", "linux")
    ).toBe(false);
    expect(
      isPathInsideRoot("C:\\Data\\Lib", "c:\\data\\lib\\a.epub", "win32")
    ).toBe(true);
  });
});

describe("option sanitizers", () => {
  it("drops write flags from read options", () => {
    expect(sanitizeReadOptions({ encoding: "utf8", flag: "w" })).toEqual({
      encoding: "utf8",
    });
    expect(sanitizeReadOptions({ flag: "w" })).toBeUndefined();
    expect(sanitizeReadOptions("utf8")).toBe("utf8");
  });

  it("drops recursive from readdir options", () => {
    expect(
      sanitizeReaddirOptions({ withFileTypes: true, recursive: true })
    ).toEqual({ withFileTypes: true });
    expect(sanitizeReaddirOptions({ recursive: true })).toBeUndefined();
  });
});

describe("reader file access", () => {
  it("allows reads anywhere in allowed roots but writes only in writable roots", () => {
    const dataRoot = makeTempDir();
    const appPath = makeTempDir();
    const outside = makeTempDir();
    const homePath = makeTempDir();
    const buildLib = path.join(appPath, "build", "lib");
    fs.mkdirSync(buildLib, { recursive: true });
    const wasm = path.join(buildLib, "caj2pdf_wasm.wasm");
    fs.writeFileSync(wasm, "wasm");
    const inside = path.join(dataRoot, "book", "a.epub");
    fs.mkdirSync(path.dirname(inside), { recursive: true });
    fs.writeFileSync(inside, "book");

    const mainSender = {};
    const reader = {};
    const nextReader = {};
    const access = createReaderFileAccess({
      dataRoot,
      appPath,
      homePath,
      platform: process.platform,
      isTrustedSender: (sender) => sender === mainSender,
    });
    access.register(reader, {}, mainSender);

    expect(access.isRestricted(reader)).toBe(true);
    expect(access.checkCommand(reader, "write", { path: inside })).toBe(true);
    expect(access.checkCommand(reader, "read", { path: wasm })).toBe(true);
    expect(() =>
      access.checkCommand(reader, "write", { path: wasm })
    ).toThrow(/writable/);
    expect(
      access.checkCommand(reader, "exists", {
        path: path.join(outside, "secret.txt"),
      })
    ).toBe(false);
    expect(() =>
      access.checkCommand(reader, "read", {
        path: path.join(outside, "secret.txt"),
      })
    ).toThrow(/allowed/);
    expect(
      access.checkCommand(reader, "copyFile", {
        source: inside,
        destination: path.join(dataRoot, "copy.epub"),
      })
    ).toBe(true);
    expect(() =>
      access.checkCommand(reader, "copyFile", {
        source: path.join(outside, "secret.txt"),
        destination: path.join(dataRoot, "copy.epub"),
      })
    ).toThrow(/allowed/);
    expect(() =>
      access.checkCommand(reader, "rename", {
        source: wasm,
        destination: path.join(dataRoot, "moved.wasm"),
      })
    ).toThrow(/writable/);

    access.grant(reader, outside, true);
    expect(() =>
      access.checkCommand(reader, "write", {
        path: path.join(outside, "export.txt"),
      })
    ).not.toThrow();

    access.copyRoots(reader, nextReader);
    expect(() =>
      access.checkCommand(nextReader, "write", {
        path: path.join(outside, "export.txt"),
      })
    ).not.toThrow();
  });

  it("runs read/write commands only in allowed roots", () => {
    const dataRoot = makeTempDir();
    const appPath = makeTempDir();
    const outside = makeTempDir();
    const homePath = makeTempDir();
    const mainSender = {};
    const reader = {};
    const access = createReaderFileAccess({
      dataRoot,
      appPath,
      homePath,
      platform: process.platform,
      isTrustedSender: (sender) => sender === mainSender,
    });
    access.register(reader, {}, mainSender);
    const file = path.join(dataRoot, "a.txt");

    access.runCommand({ operation: "write", path: file, data: "hello" }, reader);
    expect(fs.readFileSync(file, "utf8")).toBe("hello");
    expect(
      access.runCommand({ operation: "read", path: file, options: "utf8" }, reader)
    ).toBe("hello");
    expect(() =>
      access.runCommand(
        { operation: "write", path: path.join(outside, "x.txt"), data: "x" },
        reader
      )
    ).toThrow(/writable/);
    expect(
      access.runCommand(
        { operation: "exists", path: path.join(outside, "x.txt") },
        reader
      )
    ).toBe(false);
  });

  it("rejects symlink and broken symlink escapes", () => {
    const dataRoot = makeTempDir();
    const appPath = makeTempDir();
    const outside = makeTempDir();
    const homePath = makeTempDir();
    const mainSender = {};
    const reader = {};
    const access = createReaderFileAccess({
      dataRoot,
      appPath,
      homePath,
      platform: process.platform,
      isTrustedSender: (sender) => sender === mainSender,
    });
    access.register(reader, {}, mainSender);

    const link = path.join(dataRoot, "escape");
    try {
      fs.symlinkSync(
        outside,
        link,
        process.platform === "win32" ? "junction" : "dir"
      );
    } catch {
      return;
    }
    expect(() =>
      access.checkCommand(reader, "write", {
        path: path.join(link, "new.txt"),
      })
    ).toThrow(/writable/);

    const broken = path.join(dataRoot, "broken");
    try {
      fs.symlinkSync(
        path.join(outside, "new.txt"),
        broken,
        process.platform === "win32" ? "file" : "file"
      );
    } catch {
      return;
    }
    expect(() =>
      access.checkCommand(reader, "write", { path: broken })
    ).toThrow(/writable/);
  });
});

describe("getDirSize", () => {
  it("sums file sizes recursively", () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, "nested"));
    fs.writeFileSync(path.join(root, "a.txt"), "1234");
    fs.writeFileSync(path.join(root, "nested", "b.txt"), "12");
    expect(getDirSize(root)).toBe(6);
  });
});
