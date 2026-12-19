import Collection from "../../models/Collection";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";

/**
 * recordLocation / favoriteBooks / topBooks 在 localStorage 里都是「整张表一个键」：
 * 读一本书的进度要把整张表 JSON.parse 一遍（上万本约 2MB、单次约 6ms，本机实测）。
 * 书卡渲染一次要读 1 次进度 + 3~4 次收藏/置顶，于是每张卡都在重复解析同一张表。
 *
 * 这里用原始字符串做指纹：值没变时 localStorage.getItem 返回同一个字符串对象，
 * 引用比较是 O(1)（实测 0.0006ms）；只有真的写入过才重新解析。指纹天然覆盖所有
 * 写入方（包括 kookit-extra 里的 ConfigService 和同步流程），不需要手动失效。
 *
 * 代价：常驻一份解析后的 recordLocation（上万本约几 MB 内存），换掉的是每次渲染
 * 都重新 parse 一遍整张表。
 */
const cache: Record<string, { raw: string | null; value: unknown }> = {};

function cachedValue<T>(key: string, parse: (raw: string | null) => T): T {
  const raw = ConfigService.getItem(key);
  const entry = cache[key];
  if (entry && entry.raw === raw) {
    return entry.value as T;
  }
  const value = parse(raw);
  cache[key] = { raw, value };
  return value;
}

function parseJson(raw: string | null): any {
  // 与 ConfigService.getAllObjectConfig / getAllListConfig 一致："{}" 视为空
  if (!raw || raw === "{}") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseStringSet(raw: string | null): Set<string> {
  const value = parseJson(raw);
  if (!Array.isArray(value)) return new Set();
  return new Set(value.filter((item) => typeof item === "string"));
}

/** 某本书的阅读进度记录（recordLocation[bookKey]），没有则返回 null。只读，不要改返回值 */
export function getBookRecordLocation(bookKey: string) {
  if (!bookKey) return null;
  const map = cachedValue<Record<string, any>>("recordLocation", parseJson);
  return (map && map[bookKey]) || null;
}

export function isFavoriteKey(key: string): boolean {
  return cachedValue<Set<string>>("favoriteBooks", parseStringSet).has(key);
}

export function isTopKey(key: string): boolean {
  return cachedValue<Set<string>>("topBooks", parseStringSet).has(key);
}

export function isCollectionFavorite(collection: Collection): boolean {
  if (isFavoriteKey(collection.key)) return true;
  return collection.books.some((bookKey) => isFavoriteKey(bookKey));
}

export function getCollectionPercentageNumber(collection: Collection): number {
  if (!collection.books.length) return 0;
  let total = 0;
  collection.books.forEach((bookKey) => {
    const location = getBookRecordLocation(bookKey);
    const percentage = parseFloat(location?.percentage || "0");
    total += isNaN(percentage) ? 0 : percentage;
  });
  return total / collection.books.length;
}

export function getCollectionPercentage(collection: Collection): string {
  if (!collection.books.length) return "";
  return getCollectionPercentageNumber(collection) + "";
}

export function getCollectionReadingStatus(collection: Collection): string {
  if (!collection.books.length) return "unread";
  let finishedCount = 0;
  let readingCount = 0;
  collection.books.forEach((bookKey) => {
    const location = getBookRecordLocation(bookKey);
    let percentage = parseFloat(location?.percentage || "0");
    if (isNaN(percentage)) percentage = 0;
    if (percentage >= 1) {
      finishedCount++;
    } else if (percentage > 0) {
      readingCount++;
    }
  });
  if (finishedCount === collection.books.length) return "finished";
  if (finishedCount > 0 || readingCount > 0) return "reading";
  return "unread";
}
