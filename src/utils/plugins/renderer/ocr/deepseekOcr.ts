import type { OCRPlugin } from "../../types";
import {
  base64ToUint8Array,
  normalizeOcrText,
  parseImageBase64,
  throwOcrRequestError,
} from "./common";

interface DeepseekOcrPage {
  index?: number;
  text?: string;
}

const imageExtensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
};

// DeepSeek 的逐页识别结果会保留 <｜ref｜>、<｜box｜> 等布局标记及坐标，
// 这里只保留可朗读的纯文本
const stripLayoutMarkers = (text: string) =>
  text
    .replace(/<｜box｜>\[\[[^\]]*\]\]<｜\/box｜>/g, "")
    .replace(/<｜[^｜>\n]*｜>/g, "");

export const recognize: OCRPlugin = async (imageBase64, axios, config) => {
  const apiKey = config.apiKey || "";
  if (!apiKey) {
    throw new Error("Missing DeepSeek apiKey");
  }

  try {
    const { base64, mimeType } = parseImageBase64(imageBase64);
    const bytes = base64ToUint8Array(base64);
    const extension = imageExtensions[mimeType.toLowerCase()] || "png";
    const form = new FormData();
    form.append(
      "file",
      new Blob([bytes as BlobPart], { type: mimeType }),
      `image.${extension}`
    );
    form.append("purpose", "text_recognition");

    const res = await axios.post(
      "https://api.deepseek.com/v1/tools/ocr",
      form,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      }
    );

    const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    if (data?.error) {
      throw new Error(data.error.message || "DeepSeek OCR request failed");
    }

    const pages: DeepseekOcrPage[] = Array.isArray(data?.pages)
      ? data.pages
      : [];
    return normalizeOcrText(
      pages
        .map((page) => stripLayoutMarkers(String(page?.text || "")))
        .filter(Boolean)
        .join("\n")
    );
  } catch (error) {
    throwOcrRequestError(error);
  }
};
