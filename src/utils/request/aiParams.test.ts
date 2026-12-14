import { describe, expect, it, vi } from "vitest";

vi.mock("../common", () => ({
  getServerRegion: () => "global",
  reloadManager: () => {},
}));
vi.mock("../storage/tokenService", () => ({ default: {} }));
vi.mock("./reader", () => ({ resetReaderRequest: () => {} }));
vi.mock("./user", () => ({ resetUserRequest: () => {} }));
vi.mock("./thirdparty", () => ({ resetThirdpartyRequest: () => {} }));

import { getAIRequestParams, getDefaultAIRequestParams } from "./common";

describe("getAIRequestParams", () => {
  it("uses built-in params when custom is off", () => {
    expect(getAIRequestParams("openai")).toEqual({ reasoning_effort: "none" });
  });

  it("uses custom params when enabled", () => {
    expect(
      getAIRequestParams("openai", {
        isCustomAIRequestParams: true,
        customAIRequestParams: '{"enable_thinking": false}',
      })
    ).toEqual({ enable_thinking: false });
  });

  it("sends nothing when enabled but empty", () => {
    expect(
      getAIRequestParams("anthropic", {
        isCustomAIRequestParams: true,
        customAIRequestParams: "",
      })
    ).toEqual({});
  });

  it("sends nothing when custom JSON is invalid", () => {
    expect(
      getAIRequestParams("qwen", {
        isCustomAIRequestParams: true,
        customAIRequestParams: "{oops",
      })
    ).toEqual({});
  });

  it("prefills the built-in params of the selected provider", () => {
    expect(JSON.parse(getDefaultAIRequestParams("openai"))).toEqual({
      reasoning_effort: "none",
    });
    // 没有对应厂商的关闭思考参数时填空串
    expect(getDefaultAIRequestParams("custom")).toBe("");
    expect(getDefaultAIRequestParams("google")).toBe("");
  });
});
