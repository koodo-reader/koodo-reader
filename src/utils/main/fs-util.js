const fs = require("fs");
const fsExtra = require("fs-extra");
const path = require("path");

const isFilesystemRoot = (value, platform = process.platform) => {
  if (typeof value !== "string" || !value) return false;
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const resolved = pathApi.resolve(value);
  return pathApi.parse(resolved).root === resolved;
};

// Resolve symlinks/junctions before checking containment. lstat is used
// instead of existsSync so a broken symlink cannot be used to write outside
// an allowed directory. Non-existent suffixes are resolved through their
// nearest existing ancestor (also needed for new files).
const resolveRootPath = (value, depth = 0) => {
  const resolved = path.resolve(value);
  let stat = null;
  try {
    stat = fs.lstatSync(resolved);
  } catch (error) {
    stat = null;
  }
  if (stat && stat.isSymbolicLink()) {
    if (depth > 16) return resolved;
    try {
      const link = fs.readlinkSync(resolved);
      return resolveRootPath(
        path.resolve(path.dirname(resolved), link),
        depth + 1
      );
    } catch (error) {
      return resolved;
    }
  }
  if (stat) {
    try {
      return fs.realpathSync(resolved);
    } catch (error) {
      // keep the resolved path if realpath is unavailable (e.g. inside asar)
      return resolved;
    }
  }
  const parent = path.dirname(resolved);
  if (parent === resolved) return resolved;
  return path.join(
    resolveRootPath(parent, depth + 1),
    path.basename(resolved)
  );
};

const isPathInsideRoot = (root, target, platform = process.platform) => {
  if (typeof root !== "string" || typeof target !== "string") return false;
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const relative = pathApi.relative(
    pathApi.resolve(root),
    pathApi.resolve(target)
  );
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(".." + pathApi.sep) &&
      !pathApi.isAbsolute(relative))
  );
};

// readFile 的 options 可以带 flag；flag: "w" 会在读之前截断文件。
// 受限窗口的 read 只保留 encoding，避免把 read 变成写。
const sanitizeReadOptions = (options) => {
  if (options === undefined || options === null) return options;
  if (typeof options === "string") return options;
  if (typeof options !== "object") return undefined;
  const sanitized = {};
  if (typeof options.encoding === "string") {
    sanitized.encoding = options.encoding;
  }
  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
};

// readdir 的 recursive 会沿子目录（包括符号链接）继续遍历；受限窗口
// 只保留 withFileTypes/encoding。
const sanitizeReaddirOptions = (options) => {
  if (options === undefined || options === null) return options;
  if (typeof options === "string") return options;
  if (typeof options !== "object") return undefined;
  const sanitized = {};
  if (typeof options.encoding === "string") {
    sanitized.encoding = options.encoding;
  }
  if (options.withFileTypes === true) {
    sanitized.withFileTypes = true;
  }
  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
};

const getDirSize = (targetPath) => {
  if (!fs.existsSync(targetPath)) return 0;
  try {
    const stat = fs.statSync(targetPath);
    if (stat.isFile()) return stat.size;
    const entries = fs.readdirSync(targetPath, { withFileTypes: true });
    return entries.reduce((total, entry) => {
      const entryPath = path.join(targetPath, entry.name);
      if (entry.isDirectory()) return total + getDirSize(entryPath);
      return total + (fs.statSync(entryPath).size || 0);
    }, 0);
  } catch (error) {
    console.error("Error calculating directory size:", error);
    return 0;
  }
};

const normalizeFileData = (value) => {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  return value;
};

const createReaderFileAccess = ({
  dataRoot,
  appPath,
  homePath,
  platform = process.platform,
  isTrustedSender = (_sender) => false,
}) => {
  const readerFileRoots = new WeakMap();

  const getDefaultRoots = () => {
    const roots = [
      { path: resolveRootPath(dataRoot), writable: true },
      // 阅读器只通过 fs 读取 build/lib 下的 caj2pdf wasm。
      {
        path: resolveRootPath(path.join(appPath, "build", "lib")),
        writable: false,
      },
    ];
    // 阅读器设置里的 iCloud 同步需要探测这个固定目录；实际同步由主进程完成。
    if (platform === "darwin" && homePath) {
      const iCloudPath = path.join(
        homePath,
        "Library",
        "Mobile Documents",
        "iCloud~com~koodoreader~expo",
        "Documents"
      );
      if (fs.existsSync(iCloudPath)) {
        roots.push({ path: resolveRootPath(iCloudPath), writable: false });
      }
    }
    return roots;
  };

  const buildRoots = (config, previousRoots) => {
    const roots = new Map();
    const addRoot = (value, writable) => {
      if (typeof value !== "string" || !path.isAbsolute(value)) return;
      const resolved = resolveRootPath(value);
      // A symlink/junction must not turn an allowed root into a filesystem root.
      if (isFilesystemRoot(resolved, platform)) return;
      const existing = roots.get(resolved);
      roots.set(resolved, {
        path: resolved,
        writable: Boolean(existing && existing.writable) || writable === true,
      });
    };
    for (const root of previousRoots || getDefaultRoots()) {
      if (!root || typeof root.path !== "string") continue;
      addRoot(root.path, root.writable === true);
    }
    const addDirectory = (value, writable) => {
      if (typeof value !== "string" || !path.isAbsolute(value)) return;
      try {
        if (
          !fs.statSync(value).isDirectory() ||
          isFilesystemRoot(value, platform)
        ) {
          return;
        }
      } catch (error) {
        return;
      }
      addRoot(value, writable);
    };
    const addFile = (value) => {
      if (typeof value !== "string" || !path.isAbsolute(value)) return;
      try {
        if (fs.statSync(value).isFile()) addRoot(value, false);
      } catch (error) {
        // 云端/虚拟路径不是本地文件，忽略即可
      }
    };
    addDirectory(config && config.storagePath, true);
    // Markdown note sync writes to a user-configured folder outside the library.
    addDirectory(config && config.markdownSyncPath, true);
    addFile(config && config.bookPath);
    return Array.from(roots.values());
  };

  const register = (contents, config, sender) => {
    const trusted = isTrustedSender(sender);
    const previousRoots =
      sender && readerFileRoots.has(sender)
        ? readerFileRoots.get(sender)
        : undefined;
    const roots = trusted
      ? buildRoots(config, getDefaultRoots())
      : buildRoots(null, previousRoots);
    readerFileRoots.set(contents, roots);
  };

  const copyRoots = (fromContents, toContents) => {
    const previous =
      fromContents && readerFileRoots.has(fromContents)
        ? readerFileRoots.get(fromContents)
        : undefined;
    readerFileRoots.set(toContents, previous || getDefaultRoots());
  };

  // 原生对话框选中的路径视为用户显式授权：只加给发起选择的那个受限
  // webContents，不会影响其他窗口；主窗口不在 readerFileRoots 中，无操作。
  const grant = (sender, value, writable) => {
    if (!sender || !readerFileRoots.has(sender)) return;
    if (typeof value !== "string" || !path.isAbsolute(value)) return;
    const resolved = resolveRootPath(value);
    if (isFilesystemRoot(resolved, platform)) return;
    const roots = readerFileRoots.get(sender);
    const existing = roots.find((root) => root.path === resolved);
    if (existing) {
      existing.writable = existing.writable || writable === true;
      return;
    }
    roots.push({ path: resolved, writable: writable === true });
  };

  const isRestricted = (contents) =>
    Boolean(contents && readerFileRoots.has(contents));

  const isReaderFilePathAllowed = (contents, filePath, writableOnly = false) => {
    const roots = readerFileRoots.get(contents);
    if (!roots) return true;
    if (
      typeof filePath !== "string" ||
      !path.isAbsolute(filePath) ||
      filePath.length > 4096 ||
      filePath.includes("\0") ||
      (platform === "win32" && /^[/\\]{2}[?.][/\\]/.test(filePath))
    ) {
      return false;
    }
    const resolved = resolveRootPath(filePath);
    return roots.some(
      (root) =>
        isPathInsideRoot(root.path, resolved, platform) &&
        (!writableOnly || root.writable === true)
    );
  };

  const checkCommand = (sender, operation, args) => {
    if (!sender || !readerFileRoots.has(sender)) return true;
    const command = args || {};
    const requireRead = (value) => {
      if (!isReaderFilePathAllowed(sender, value, false)) {
        throw new Error("File path is outside the allowed directories");
      }
    };
    const requireWrite = (value) => {
      if (!isReaderFilePathAllowed(sender, value, true)) {
        throw new Error("File path is outside the writable directories");
      }
    };
    switch (operation) {
      case "exists":
        return isReaderFilePathAllowed(sender, command.path, false);
      case "read":
      case "readdir":
      case "stat":
        requireRead(command.path);
        return true;
      case "copyFile":
      case "copy":
        requireRead(command.source);
        requireWrite(command.destination);
        return true;
      case "rename":
        requireWrite(command.source);
        requireWrite(command.destination);
        return true;
      default:
        // write / append / mkdir / unlink / rm / emptyDir。
        // 未知 operation 会在调用方的主 switch 里以 unsupported 拒绝。
        requireWrite(command.path);
        return true;
    }
  };

  const runCommand = (args, sender) => {
    if (!args || typeof args.operation !== "string") {
      throw new TypeError("Invalid file operation");
    }
    const operation = args.operation;
    const restricted = isRestricted(sender);
    if (checkCommand(sender, operation, args) === false) return false;
    const filePath = args.path === undefined ? undefined : args.path;
    const readOptions =
      restricted && operation === "read"
        ? sanitizeReadOptions(args.options)
        : args.options;
    const readdirOptions =
      restricted && operation === "readdir"
        ? sanitizeReaddirOptions(args.options)
        : args.options;
    switch (operation) {
      case "exists":
        return fs.existsSync(filePath);
      case "mkdir":
        return fs.mkdirSync(filePath, args.options || {});
      case "read":
        return fs.readFileSync(filePath, readOptions);
      case "write":
        return fs.writeFileSync(
          filePath,
          normalizeFileData(args.data),
          args.options
        );
      case "append":
        return fs.appendFileSync(
          filePath,
          normalizeFileData(args.data),
          args.options
        );
      case "readdir": {
        const entries = fs.readdirSync(filePath, readdirOptions || {});
        return readdirOptions && readdirOptions.withFileTypes
          ? entries.map((entry) => ({
              name: entry.name,
              isFile: entry.isFile(),
              isDirectory: entry.isDirectory(),
            }))
          : entries;
      }
      case "stat": {
        const stat = fs.statSync(filePath);
        return {
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          isFile: stat.isFile(),
          isDirectory: stat.isDirectory(),
        };
      }
      case "unlink":
        return fs.unlinkSync(filePath);
      case "copyFile":
        return fs.copyFileSync(args.source, args.destination);
      case "rename":
        return fs.renameSync(args.source, args.destination);
      case "rm":
        return fs.rmSync(filePath, args.options || {});
      case "emptyDir":
        return fsExtra.emptyDirSync(filePath);
      case "copy":
        return fsExtra.copy(args.source, args.destination);
      default:
        throw new Error(`Unsupported file operation: ${operation}`);
    }
  };

  return {
    register,
    copyRoots,
    grant,
    isRestricted,
    checkCommand,
    runCommand,
  };
};

module.exports = {
  createReaderFileAccess,
  getDirSize,
  normalizeFileData,
  isFilesystemRoot,
  isPathInsideRoot,
  resolveRootPath,
  sanitizeReadOptions,
  sanitizeReaddirOptions,
};
