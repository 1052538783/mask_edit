import pngjs from "pngjs";

const { PNG } = pngjs;

const SUPPORTED_ASPECT_RATIOS = [
  ["1:1", 1],
  ["2:3", 2 / 3],
  ["3:2", 3 / 2],
  ["3:4", 3 / 4],
  ["4:3", 4 / 3],
  ["4:5", 4 / 5],
  ["5:4", 5 / 4],
  ["9:16", 9 / 16],
  ["16:9", 16 / 9],
  ["21:9", 21 / 9],
];

export class Banana2PipelineError extends Error {
  constructor(stage, message, options = {}) {
    super(`[${stage}] ${message}`, options);
    this.name = "Banana2PipelineError";
    this.stage = stage;
  }
}

function decodePng(buffer, stage, label) {
  try {
    return PNG.sync.read(buffer, { skipRescale: false });
  } catch (error) {
    throw new Banana2PipelineError(stage, `${label}无法解析为 PNG：${error.message}`, {
      cause: error,
    });
  }
}

function encodePng(png, stage = "图片生成") {
  try {
    return PNG.sync.write(png, { colorType: 6, inputColorType: 6 });
  } catch (error) {
    throw new Banana2PipelineError(stage, `PNG 编码失败：${error.message}`, {
      cause: error,
    });
  }
}

function clampInteger(value, minimum, maximum, fallback) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(maximum, Math.max(minimum, number));
}

function resizeBilinear(source, width, height) {
  if (source.width === width && source.height === height) return source;
  const output = new PNG({ width, height });
  const xScale = source.width / width;
  const yScale = source.height / height;

  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.max(0, Math.min(source.height - 1, (y + 0.5) * yScale - 0.5));
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(source.height - 1, y0 + 1);
    const yWeight = sourceY - y0;
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.max(0, Math.min(source.width - 1, (x + 0.5) * xScale - 0.5));
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(source.width - 1, x0 + 1);
      const xWeight = sourceX - x0;
      const targetOffset = (y * width + x) * 4;
      const offsets = [
        (y0 * source.width + x0) * 4,
        (y0 * source.width + x1) * 4,
        (y1 * source.width + x0) * 4,
        (y1 * source.width + x1) * 4,
      ];
      for (let channel = 0; channel < 4; channel += 1) {
        const top =
          source.data[offsets[0] + channel] * (1 - xWeight) +
          source.data[offsets[1] + channel] * xWeight;
        const bottom =
          source.data[offsets[2] + channel] * (1 - xWeight) +
          source.data[offsets[3] + channel] * xWeight;
        output.data[targetOffset + channel] = Math.round(
          top * (1 - yWeight) + bottom * yWeight,
        );
      }
    }
  }
  return output;
}

export function nearestAspectRatio(width, height) {
  const ratio = width / height;
  return SUPPORTED_ASPECT_RATIOS.reduce((best, item) =>
    Math.abs(item[1] - ratio) < Math.abs(best[1] - ratio) ? item : best,
  )[0];
}

// 用户明确要求去掉"局部裁剪""边缘模式""输出比例"这几个可配置项：
// 现在永远发送完整原图、永远严格模式合成（Mask 外字节零改动）、
// 宽高比永远按原图实际比例自动匹配，不再有值得暴露的选项。
export function normalizeBanana2Options(input = {}, defaults = {}) {
  return {
    alphaThreshold: clampInteger(
      input.alphaThreshold,
      0,
      254,
      defaults.alphaThreshold ?? 127,
    ),
    imageSize: ["1K", "2K", "4K"].includes(input.imageSize)
      ? input.imageSize
      : defaults.imageSize || "2K",
  };
}

export function prepareBanana2Inputs({ imageBuffer, maskBuffer, options }) {
  const image = decodePng(imageBuffer, "输入解析", "原图");
  const mask = decodePng(maskBuffer, "蒙版校验", "Mask");
  if (image.width !== mask.width || image.height !== mask.height) {
    throw new Banana2PipelineError(
      "蒙版校验",
      `原图与 Mask 尺寸不一致：原图 ${image.width} × ${image.height}，Mask ${mask.width} × ${mask.height}`,
    );
  }

  const editMask = new Uint8Array(image.width * image.height);
  let minX = image.width;
  let minY = image.height;
  let maxX = -1;
  let maxY = -1;
  let editPixels = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const pixel = y * image.width + x;
      const alpha = mask.data[pixel * 4 + 3];
      if (alpha > options.alphaThreshold) continue;
      editMask[pixel] = 1;
      editPixels += 1;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (editPixels === 0) {
    throw new Banana2PipelineError(
      "蒙版校验",
      `Mask 在 alpha 阈值 ${options.alphaThreshold} 下没有可编辑像素`,
    );
  }

  // 始终发送完整原图，不做局部裁剪；crop 字段固定等于整张图的范围，
  // 保留这个字段只是因为合成阶段的坐标数学需要一个统一的"发送区域"概念。
  const crop = { x: 0, y: 0, width: image.width, height: image.height };
  const editBounds = { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const aspectRatio = nearestAspectRatio(image.width, image.height);

  return {
    image,
    mask,
    crop,
    editMask,
    editPixels,
    editPercent: Number(
      ((editPixels / (image.width * image.height)) * 100).toFixed(4),
    ),
    editBounds,
    originalSize: { width: image.width, height: image.height },
    aspectRatio,
    sourceCropBuffer: encodePng(image, "图片准备"),
  };
}

// 直接把用户输入原样发给模型，不做任何拼接、改写或"帮忙补充系统说明"——
// 用户明确要求过：不需要替他写提示词。effective_prompt 在调试面板里
// 和 prompt 字段并排展示，就是为了让"发的和你写的一模一样"这件事一目了然。
export function buildBanana2Prompt(userPrompt) {
  return userPrompt;
}

export function extractBanana2Image(result) {
  for (const candidate of result?.candidates || []) {
    for (const part of candidate?.content?.parts || []) {
      const inline = part.inlineData || part.inline_data;
      if (!inline?.data) continue;
      const mimeType = inline.mimeType || inline.mime_type || "image/png";
      if (!mimeType.startsWith("image/")) continue;
      return {
        buffer: Buffer.from(inline.data, "base64"),
        mimeType,
      };
    }
  }
  const finishReason = result?.candidates?.[0]?.finishReason;
  const blockReason = result?.promptFeedback?.blockReason;
  throw new Banana2PipelineError(
    "模型响应",
    `Banana 2 未返回有效图片${finishReason ? `，finishReason=${finishReason}` : ""}${blockReason ? `，blockReason=${blockReason}` : ""}`,
  );
}

// 永远严格模式：Mask 精确标记的像素才替换成模型输出，其余每一个字节
// 强制保留原图原始值——用户明确要求去掉"柔和边缘"这个可配置项。
export function finalizeBanana2Output({ generatedBuffer, prepared }) {
  const generated = decodePng(generatedBuffer, "模型响应", "返回图片");
  if (generated.width < 16 || generated.height < 16) {
    throw new Banana2PipelineError(
      "模型响应",
      `返回图片尺寸异常：${generated.width} × ${generated.height}`,
    );
  }
  const generatedCrop = resizeBilinear(
    generated,
    prepared.crop.width,
    prepared.crop.height,
  );
  const finalImage = new PNG({
    width: prepared.image.width,
    height: prepared.image.height,
  });
  finalImage.data.set(prepared.image.data);

  for (let y = 0; y < prepared.crop.height; y += 1) {
    for (let x = 0; x < prepared.crop.width; x += 1) {
      const pixel = y * prepared.crop.width + x;
      if (!prepared.editMask[pixel]) continue;
      const generatedOffset = pixel * 4;
      const fullOffset =
        ((prepared.crop.y + y) * prepared.image.width + prepared.crop.x + x) * 4;
      finalImage.data[fullOffset] = generatedCrop.data[generatedOffset];
      finalImage.data[fullOffset + 1] = generatedCrop.data[generatedOffset + 1];
      finalImage.data[fullOffset + 2] = generatedCrop.data[generatedOffset + 2];
      finalImage.data[fullOffset + 3] = prepared.image.data[fullOffset + 3];
    }
  }

  return {
    buffer: encodePng(finalImage, "图片合成"),
    generatedWidth: generated.width,
    generatedHeight: generated.height,
    finalWidth: finalImage.width,
    finalHeight: finalImage.height,
  };
}
