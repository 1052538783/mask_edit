export type RegionAction = 'remove' | 'repaint';

export interface AnnotationRegion {
  color: string;
  label: string;
  action: RegionAction;
  prompt: string;
}

export interface RegionConfig {
  action: RegionAction;
  prompt: string;
}

export const MAX_ANNOTATION_REGIONS = 6;

export const ANNOTATION_COLOR_CANDIDATES = [
  '#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE',
  '#007AFF', '#5856D6', '#AF52DE', '#FF2D55', '#FF6482',
  '#A2845E', '#FFFFFF', '#8E8E93', '#00FF00', '#00FFFF',
  '#FF00FF', '#FFD700', '#1E90FF', '#FF4500', '#7FFF00',
];

export const COLOR_NAME_MAP: Record<string, string> = {
  '#FF3B30': '红色',
  '#FF9500': '橙色',
  '#FFCC00': '黄色',
  '#34C759': '绿色',
  '#00C7BE': '青色',
  '#007AFF': '蓝色',
  '#5856D6': '靛色',
  '#AF52DE': '紫色',
  '#FF2D55': '粉色',
  '#FF6482': '玫红色',
  '#A2845E': '棕色',
  '#FFFFFF': '白色',
  '#8E8E93': '灰色',
  '#00FF00': '荧光绿色',
  '#00FFFF': '荧光青色',
  '#FF00FF': '品红色',
  '#FFD700': '金色',
  '#1E90FF': '道奇蓝色',
  '#FF4500': '橙红色',
  '#7FFF00': '草绿色',
};

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const [rs, gs, bs] = [r, g, b].map(channel => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(first: [number, number, number], second: [number, number, number]): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function colorDistance(first: [number, number, number], second: [number, number, number]): number {
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
}

export async function analyzeImageColors(imageSrc: string): Promise<string[]> {
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(image, 0, 0, 64, 64);
        const pixels = context.getImageData(0, 0, 64, 64).data;
        const bins = new Map<string, number>();
        for (let offset = 0; offset < pixels.length; offset += 4) {
          if (pixels[offset + 3] < 16) continue;
          const key = `${Math.floor(pixels[offset] / 64)},${Math.floor(pixels[offset + 1] / 64)},${Math.floor(pixels[offset + 2] / 64)}`;
          bins.set(key, (bins.get(key) || 0) + 1);
        }
        const dominantColors = [...bins.entries()]
          .sort((left, right) => right[1] - left[1])
          .slice(0, 5)
          .map(([key]) => key.split(',').map(value => Number(value) * 64 + 32) as [number, number, number]);
        const ranked = ANNOTATION_COLOR_CANDIDATES.map(hex => {
          const rgb = hexToRgb(hex);
          const score = dominantColors.length
            ? Math.min(...dominantColors.map(dominant => contrastRatio(rgb, dominant)))
            : 1;
          return { hex, rgb, score };
        }).sort((left, right) => right.score - left.score);
        const selected: typeof ranked = [];
        for (const candidate of ranked) {
          if (selected.length >= MAX_ANNOTATION_REGIONS) break;
          if (!selected.some(item => colorDistance(item.rgb, candidate.rgb) < 80)) selected.push(candidate);
        }
        for (const candidate of ranked) {
          if (selected.length >= MAX_ANNOTATION_REGIONS) break;
          if (!selected.some(item => item.hex === candidate.hex)) selected.push(candidate);
        }
        resolve(selected.map(item => item.hex));
      } catch {
        resolve(ANNOTATION_COLOR_CANDIDATES.slice(0, MAX_ANNOTATION_REGIONS));
      }
    };
    image.onerror = () => resolve(ANNOTATION_COLOR_CANDIDATES.slice(0, MAX_ANNOTATION_REGIONS));
    image.src = imageSrc;
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片解码失败'));
    image.src = src;
  });
}

export async function applyAnnotationOverlay(imageSrc: string, overlayDataUrl: string): Promise<string> {
  const [image, overlay] = await Promise.all([loadImage(imageSrc), loadImage(overlayDataUrl)]);
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  context.drawImage(overlay, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

/**
 * 服务端严格合成管线只读取 alpha：标注像素透明，未标注像素保留原图 RGB 与不透明度。
 */
export async function buildMaskFromOverlay(imageSrc: string, overlayDataUrl: string): Promise<string> {
  const [image, overlay] = await Promise.all([loadImage(imageSrc), loadImage(overlayDataUrl)]);
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  const maskPixels = context.getImageData(0, 0, canvas.width, canvas.height);

  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = canvas.width;
  overlayCanvas.height = canvas.height;
  const overlayContext = overlayCanvas.getContext('2d', { willReadFrequently: true })!;
  overlayContext.drawImage(overlay, 0, 0, canvas.width, canvas.height);
  const overlayPixels = overlayContext.getImageData(0, 0, canvas.width, canvas.height).data;

  for (let offset = 0; offset < maskPixels.data.length; offset += 4) {
    maskPixels.data[offset + 3] = overlayPixels[offset + 3] > 10 ? 0 : 255;
  }
  context.putImageData(maskPixels, 0, 0);
  return canvas.toDataURL('image/png');
}

export function buildBananaAnnotatedPrompt(mainPrompt: string, regions: AnnotationRegion[]): string {
  const instructions = regions.map((region, index) => {
    const label = COLOR_NAME_MAP[region.color.toUpperCase()] || region.label || `第 ${index + 1} 个颜色`;
    if (region.action === 'remove') {
      return `- ${label}半透明标记区域：移除该区域内的内容，并根据周围环境自然补全，不能留下色块、边框或标记痕迹。`;
    }
    return `- ${label}半透明标记区域：${region.prompt.trim()}。`;
  });
  const globalRequirement = mainPrompt.trim() || '保持原图的主体、构图、光影、透视和整体风格';
  return `${globalRequirement}

图1是未经标记的原始图片，图2是在同一张图片上叠加了彩色半透明区域标记的定位图。请以图1为最终画面基准，只把图2用于识别下列区域：
${instructions.join('\n')}
严格保持所有未标记区域与图1一致。最终结果中不得出现任何彩色标记、描边、蒙版或辅助线。`;
}
