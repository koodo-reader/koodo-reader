import { describe, expect, it, vi } from "vitest";
import { recognize } from "./deepseekOcr";

describe("DeepSeek OCR plugin", () => {
  it("uploads the image and strips layout markers", async () => {
    const post = vi.fn().mockResolvedValue({
      data: {
        pages: [
          {
            index: 0,
            text: "<｜ref｜>标题<｜/ref｜><｜box｜>[[52, 40, 948, 96]]<｜/box｜>\n正文",
          },
        ],
      },
    });
    const image = `data:image/png;base64,${Buffer.from("image").toString("base64")}`;

    const result = await recognize(image, { post } as never, {
      apiKey: "test-key",
    });

    expect(result).toBe("标题\n正文");
    expect(post).toHaveBeenCalledTimes(1);
    const [url, form, options] = post.mock.calls[0];
    expect(url).toBe("https://api.deepseek.com/v1/tools/ocr");
    expect(form.get("purpose")).toBe("text_recognition");
    expect((form.get("file") as File).name).toBe("image.png");
    expect(options.headers.Authorization).toBe("Bearer test-key");
  });

  it("rejects when apiKey is missing", async () => {
    await expect(
      recognize(
        "data:image/png;base64,aGVsbG8=",
        { post: vi.fn() } as never,
        {}
      )
    ).rejects.toThrow("Missing DeepSeek apiKey");
  });

  it("returns empty text for a blank page instead of failing", async () => {
    const post = vi.fn().mockResolvedValue({
      data: { pages: [{ index: 0, text: "", finish_reason: "stop" }] },
    });
    const image = `data:image/png;base64,${Buffer.from("image").toString("base64")}`;

    await expect(
      recognize(image, { post } as never, { apiKey: "test-key" })
    ).resolves.toBe("");
  });

  it("returns empty text when pages is empty", async () => {
    const post = vi.fn().mockResolvedValue({ data: { pages: [] } });
    const image = `data:image/png;base64,${Buffer.from("image").toString("base64")}`;

    await expect(
      recognize(image, { post } as never, { apiKey: "test-key" })
    ).resolves.toBe("");
  });

  it("rejects responses without pages", async () => {
    const post = vi.fn().mockResolvedValue({ data: { page_count: 0 } });
    const image = `data:image/png;base64,${Buffer.from("image").toString("base64")}`;

    await expect(
      recognize(image, { post } as never, { apiKey: "test-key" })
    ).rejects.toThrow("DeepSeek OCR returned no pages");
  });
});
