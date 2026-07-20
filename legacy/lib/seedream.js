import pngjs from "pngjs";

const { PNG } = pngjs;
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const MAX_INPUT_PIXELS = 36_000_000;

export class SeedreamPipelineError extends Error {
  constructor(stage, message, options = {}) {
    super(`[${stage}] ${message}`, options);
    this.name = "SeedreamPipelineError";
    this.stage = stage;
  }
}

export function normalizeSeedreamSize(value, fallback = "2K") {
  if (value === "1K" || value === "2K") return value;
  return fallback === "1K" ? "1K" : "2K";
}

export function validateSeedreamImage(buffer, label = "输入图片") {
  if (buffer.length > MAX_INPUT_BYTES) {
    throw new SeedreamPipelineError(
      "输入校验",
      `${label}不能超过 30 MB`,
    );
  }

  let png;
  try {
    png = PNG.sync.read(buffer, { skipRescale: false });
  } catch (error) {
    throw new SeedreamPipelineError(
      "输入校验",
      `${label}无法解析为 PNG：${error.message}`,
      { cause: error },
    );
  }

  const pixels = png.width * png.height;
  const ratio = png.width / png.height;
  if (png.width <= 14 || png.height <= 14) {
    throw new SeedreamPipelineError("输入校验", `${label}的宽和高必须都大于 14 px`);
  }
  if (pixels > MAX_INPUT_PIXELS) {
    throw new SeedreamPipelineError(
      "输入校验",
      `${label}不能超过 3600 万像素`,
    );
  }
  if (ratio < 1 / 16 || ratio > 16) {
    throw new SeedreamPipelineError(
      "输入校验",
      `${label}的宽高比必须在 1:16 到 16:1 之间`,
    );
  }

  return { width: png.width, height: png.height, pixels };
}

// 直接把用户输入原样发给模型，不做任何拼接、改写或"帮忙补充系统说明"——
// 用户明确要求过：不需要替他写提示词。effective_prompt 在调试面板里
// 和 prompt 字段并排展示，就是为了让"发的和你写的一模一样"这件事一目了然。
export function buildSeedreamPrompt(userPrompt) {
  return userPrompt;
}

function pngDataUrl(buffer) {
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

// 通用版本：接受任意数量（最多 10 张，见火山方舟文档）的图片 buffer，
// 数组顺序即模型理解的 图1/图2/... 顺序。
export function buildSeedreamMultiImageRequest({ model, prompt, buffers, size }) {
  const images = buffers.map(pngDataUrl);
  return {
    model,
    prompt,
    image: images.length === 1 ? images[0] : images,
    size: normalizeSeedreamSize(size),
    response_format: "b64_json",
    output_format: "png",
    watermark: false,
  };
}

export function buildSeedreamRequest({
  model,
  prompt,
  sourceBuffer,
  referenceBuffer,
  size,
}) {
  const buffers = referenceBuffer ? [sourceBuffer, referenceBuffer] : [sourceBuffer];
  return buildSeedreamMultiImageRequest({ model, prompt, buffers, size });
}

export function extractSeedreamImage(result) {
  const output = result?.data?.[0];
  if (!output?.b64_json) {
    throw new SeedreamPipelineError(
      "模型响应",
      "Seedream 5.0 Pro 返回中没有找到 PNG Base64 图片",
    );
  }
  return Buffer.from(output.b64_json, "base64");
}
