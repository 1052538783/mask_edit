/**
 * Mask 局部编辑强制合成管线（自 legacy/lib/banana2-mask.js 原样 TS 化移植）。
 *
 * 核心约定（与旧 mask demo 完全一致）：
 * - 永远发送完整原图给模型，不做局部裁剪；
 * - 永远严格模式合成：Mask 精确标记的像素才替换成模型输出，其余每一个字节保留原图原始值；
 * - 宽高比永远按原图实际比例自动匹配最近档位。
 */
import pngjs from 'pngjs';

const { PNG } = pngjs;

type PngImage = InstanceType<typeof PNG>;

const SUPPORTED_ASPECT_RATIOS: Array<[string, number]> = [
  ['1:1', 1],
  ['2:3', 2 / 3],
  ['3:2', 3 / 2],
  ['3:4', 3 / 4],
  ['4:3', 4 / 3],
  ['4:5', 4 / 5],
  ['5:4', 5 / 4],
  ['9:16', 9 / 16],
  ['16:9', 16 / 9],
  ['21:9', 21 / 9],
];

export class MaskPipelineError extends Error {
  readonly stage: string;

  constructor(stage: string, message: string, options: ErrorOptions = {}) {
    super(`MASK_PIPELINE:[${stage}] ${message}`, options);
    this.name = 'MaskPipelineError';
    this.stage = stage;
  }
}

function decodePng(buffer: Buffer, stage: string, label: string): PngImage {
  try {
    return PNG.sync.read(buffer, { skipRescale: false });
  } catch (error) {
    throw new MaskPipelineError(stage, `${label}无法解析为 PNG：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

function encodePng(png: PngImage, stage = '图片生成'): Buffer {
  try {
    return PNG.sync.write(png, { colorType: 6, inputColorType: 6 });
  } catch (error) {
    throw new MaskPipelineError(stage, `PNG 编码失败：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

function clampInteger(value: unknown, minimum: number, maximum: number, fallback: number): number {
  const number = Number.parseInt(String(value), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(maximum, Math.max(minimum, number));
}

/** 双线性缩放：把模型返回图重采样到原图尺寸，供逐像素合成。 */
function resizeBilinear(source: PngImage, width: number, height: number): PngImage {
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
        output.data[targetOffset + channel] = Math.round(top * (1 - yWeight) + bottom * yWeight);
      }
    }
  }
  return output;
}

export function nearestAspectRatio(width: number, height: number): string {
  const ratio = width / height;
  return SUPPORTED_ASPECT_RATIOS.reduce((best, item) =>
    Math.abs(item[1] - ratio) < Math.abs(best[1] - ratio) ? item : best,
  )[0];
}

export interface MaskPipelineOptions {
  alphaThreshold: number;
}

/** Mask alpha 阈值归一化：透明（alpha ≤ 阈值）判定为「要重绘的区域」。 */
export function normalizeMaskOptions(input: { alphaThreshold?: unknown } = {}): MaskPipelineOptions {
  return {
    alphaThreshold: clampInteger(input.alphaThreshold, 0, 254, 127),
  };
}

export interface PreparedMaskInputs {
  image: PngImage;
  crop: { x: number; y: number; width: number; height: number };
  editMask: Uint8Array;
  editPixels: number;
  editPercent: number;
  editBounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  originalSize: { width: number; height: number };
  aspectRatio: string;
  /** 发送给模型的完整原图 PNG（重编码，规避奇异编码差异）。 */
  sourceBuffer: Buffer;
}

export function prepareMaskInputs({ imageBuffer, maskBuffer, options }: {
  imageBuffer: Buffer;
  maskBuffer: Buffer;
  options: MaskPipelineOptions;
}): PreparedMaskInputs {
  const image = decodePng(imageBuffer, '输入解析', '原图');
  const mask = decodePng(maskBuffer, '蒙版校验', 'Mask');
  if (image.width !== mask.width || image.height !== mask.height) {
    throw new MaskPipelineError(
      '蒙版校验',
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
    throw new MaskPipelineError(
      '蒙版校验',
      `Mask 在 alpha 阈值 ${options.alphaThreshold} 下没有可编辑像素`,
    );
  }

  // 始终发送完整原图，不做局部裁剪；crop 字段固定等于整张图的范围，
  // 保留这个字段只是因为合成阶段的坐标数学需要一个统一的「发送区域」概念。
  const crop = { x: 0, y: 0, width: image.width, height: image.height };
  const editBounds = { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const aspectRatio = nearestAspectRatio(image.width, image.height);

  return {
    image,
    crop,
    editMask,
    editPixels,
    editPercent: Number(((editPixels / (image.width * image.height)) * 100).toFixed(4)),
    editBounds,
    originalSize: { width: image.width, height: image.height },
    aspectRatio,
    sourceBuffer: encodePng(image, '图片准备'),
  };
}

export interface FinalizedMaskOutput {
  buffer: Buffer;
  generatedWidth: number;
  generatedHeight: number;
  finalWidth: number;
  finalHeight: number;
}

/** 严格模式合成：仅 editMask 标记像素替换 RGB（alpha 保留原图），其余字节零改动。 */
export function finalizeMaskOutput({ generatedBuffer, prepared }: {
  generatedBuffer: Buffer;
  prepared: PreparedMaskInputs;
}): FinalizedMaskOutput {
  const generated = decodePng(generatedBuffer, '模型响应', '返回图片');
  if (generated.width < 16 || generated.height < 16) {
    throw new MaskPipelineError(
      '模型响应',
      `返回图片尺寸异常：${generated.width} × ${generated.height}`,
    );
  }
  const generatedCrop = resizeBilinear(generated, prepared.crop.width, prepared.crop.height);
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
      const fullOffset = ((prepared.crop.y + y) * prepared.image.width + prepared.crop.x + x) * 4;
      finalImage.data[fullOffset] = generatedCrop.data[generatedOffset];
      finalImage.data[fullOffset + 1] = generatedCrop.data[generatedOffset + 1];
      finalImage.data[fullOffset + 2] = generatedCrop.data[generatedOffset + 2];
      finalImage.data[fullOffset + 3] = prepared.image.data[fullOffset + 3];
    }
  }

  return {
    buffer: encodePng(finalImage, '图片合成'),
    generatedWidth: generated.width,
    generatedHeight: generated.height,
    finalWidth: finalImage.width,
    finalHeight: finalImage.height,
  };
}
