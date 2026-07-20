/**
 * imageUtils.ts - 图片工具函数
 * 处理图片的压缩、转换、base64 编码等操作
 */


export async function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('无法读取参考图像素尺寸'));
    };

    image.src = objectUrl;
  });
}

/** 单边最大尺寸：约 4K，等比缩放，超过才缩（不放大小图）。 */
const COMPRESS_MAX_DIMENSION = 4095;
/** 超限后的第二档：2K。 */
const COMPRESS_FALLBACK_DIMENSION = 2048;
/**
 * 压缩目标字节数（解码后，非 base64 文本长度）：留在后端 assertImageSize 的 10MB 硬顶之内的安全余量。
 * Google 生图请求本身的限制是全部参考图+Prompt 合计 20MB，但本项目后端已经对单张图片做了更严格的
 * 10MB 硬顶校验（提交时和生成时各校验一次），压缩目标按这道更严的限制来，不会出现「前端压到 20MB 以内
 * 却被后端 10MB 校验拒绝」的错位。
 */
const COMPRESS_TARGET_BYTES = 9 * 1024 * 1024;
/**
 * 压缩尝试序列：先按用户要求的规格（4K WebP 90%），超限则降到 2K WebP 90%；
 * 万一 2K 90% 还是超限（极端情况），继续降质量，保证循环到能提交为止，不会中途放弃。
 */
const COMPRESS_ATTEMPTS: { dimension: number; quality: number }[] = [
  { dimension: COMPRESS_MAX_DIMENSION, quality: 0.9 },
  { dimension: COMPRESS_FALLBACK_DIMENSION, quality: 0.9 },
  { dimension: COMPRESS_FALLBACK_DIMENSION, quality: 0.75 },
  { dimension: COMPRESS_FALLBACK_DIMENSION, quality: 0.6 },
];

/** base64 文本长度换算回解码后的字节数（× 3/4，忽略末尾 = 填充的极小误差，用于安全余量判断已经足够精确）。 */
function estimateDecodedBytesFromBase64(base64: string): number {
  return Math.floor((base64.length * 3) / 4);
}

function drawToCanvas(img: HTMLImageElement, maxDimension: number): HTMLCanvasElement {
  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    if (width > height) {
      height = Math.round((height / width) * maxDimension);
      width = maxDimension;
    } else {
      width = Math.round((width / height) * maxDimension);
      height = maxDimension;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 canvas context');
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

/** 优先编码成 WebP；如果当前浏览器的 canvas 不支持 WebP 编码（会静默退化成 PNG），改用 JPEG。 */
function encodeCanvas(canvas: HTMLCanvasElement, quality: number): { base64: string; mimeType: string } {
  const webpDataUrl = canvas.toDataURL('image/webp', quality);
  if (webpDataUrl.startsWith('data:image/webp')) {
    return { base64: webpDataUrl.split(',')[1], mimeType: 'image/webp' };
  }
  const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
  return { base64: jpegDataUrl.split(',')[1], mimeType: 'image/jpeg' };
}

/**
 * 压缩图片：单边最大 ~4K、WebP 90% 质量（不支持 WebP 编码的浏览器自动退回 JPEG）；
 * 压缩后如果预估体积仍然超过安全阈值，依次降到 2K、再逐步降质量，直到达标或降到底为止。
 * 返回 base64 字符串（不含前缀）和实际使用的 MIME 类型。
 */
export async function compressImage(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        let result: { base64: string; mimeType: string } | undefined;
        for (const { dimension, quality } of COMPRESS_ATTEMPTS) {
          const canvas = drawToCanvas(img, dimension);
          result = encodeCanvas(canvas, quality);
          if (estimateDecodedBytesFromBase64(result.base64) <= COMPRESS_TARGET_BYTES) break;
        }
        if (!result) throw new Error('图片压缩失败');
        resolve(result);
      } catch (error) {
        reject(error instanceof Error ? error : new Error('图片压缩失败'));
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片加载失败'));
    };

    img.src = url;
  });
}

/**
 * 从 base64 创建缩略图
 */
export async function createThumbnail(
  base64: string,
  mimeType: string,
  size: number = 200
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;

      if (width > height) {
        height = Math.round((height / width) * size);
        width = size;
      } else {
        width = Math.round((width / height) * size);
        height = size;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('无法创建 canvas context'));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
      resolve(dataUrl.split(',')[1]);
    };

    img.onerror = () => reject(new Error('缩略图创建失败'));
    img.src = `data:${mimeType};base64,${base64}`;
  });
}

/**
 * base64 转 Blob
 */
function base64ToBlob(base64: string, mimeType: string): Blob {
  const byteCharacters = atob(base64);
  const byteArrays: ArrayBuffer[] = [];

  for (let offset = 0; offset < byteCharacters.length; offset += 512) {
    const slice = byteCharacters.slice(offset, offset + 512);
    const byteNumbers = new Array(slice.length);
    for (let i = 0; i < slice.length; i++) {
      byteNumbers[i] = slice.charCodeAt(i);
    }
    const uint8 = new Uint8Array(byteNumbers);
    byteArrays.push(uint8.buffer as ArrayBuffer);
  }

  return new Blob(byteArrays, { type: mimeType });
}

/**
 * 下载 base64 图片
 */
export function downloadBase64Image(
  base64: string,
  mimeType: string,
  filename: string
): void {
  if (isRemoteImageResult(base64, mimeType)) {
    const a = document.createElement('a');
    a.href = base64;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return;
  }

  if (base64.startsWith('data:image/')) {
    const a = document.createElement('a');
    a.href = base64;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return;
  }

  const blob = base64ToBlob(base64, mimeType);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function isRemoteImageResult(image: string, mimeType: string): boolean {
  return mimeType === 'image/url' || /^https?:\/\//.test(image);
}

function isLocalImageResult(image: string, mimeType: string): boolean {
  return mimeType === 'image/local-file' || image.startsWith('local-file:');
}

export function isAppImagePath(image: string): boolean {
  if (!image.startsWith('/')) return false;
  if (image.startsWith('/api/') || image.startsWith('/_next/')) return true;
  return /^\/[^?#]+\.(png|jpe?g|webp|gif|svg|avif)([?#].*)?$/i.test(image);
}

function localImagePlaceholder(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="#f3f4f6"/><text x="320" y="232" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" fill="#6b7280">原图已保存到本地生成记录文件夹</text><text x="320" y="270" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#9ca3af">打开详情时会读取本地文件</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function missingImagePlaceholder(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="#f3f4f6"/><text x="320" y="250" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" fill="#9ca3af">暂无缩略图</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function getImageResultSrc(image: string, mimeType: string): string {
  if (!image) return missingImagePlaceholder();
  if (isLocalImageResult(image, mimeType)) return localImagePlaceholder();
  if (isRemoteImageResult(image, mimeType) || image.startsWith('data:image/') || isAppImagePath(image)) return image;
  return `data:${mimeType};base64,${image}`;
}
