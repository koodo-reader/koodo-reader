import { describe, expect, it } from "vitest";
import { SqlStatement } from "../../assets/lib/kookit-extra-browser.min";

describe("SqlStatement sqliteToJson converters", () => {
  it("returns missing rows unchanged instead of throwing", () => {
    const converters = SqlStatement.sqliteToJson as unknown as Record<
      string,
      (row: unknown) => unknown
    >;
    for (const dbName of [
      "notes",
      "bookmarks",
      "books",
      "plugins",
      "words",
    ]) {
      const convert = converters[dbName];
      expect(convert(undefined)).toBeUndefined();
      expect(convert(null)).toBeNull();
    }
  });
});
