import type { ModelDisplayConfigFile } from './schema';

export const DEFAULT_MODEL_DISPLAY_CONFIG: ModelDisplayConfigFile = {
  version: 1,
  updatedAt: '2026-07-14T00:00:00.000Z',
  updatedBy: 'system',
  models: [
    { modelKey: 'image2', familyKey: 'gpt-image-2', displayName: 'GPT Image 2', shortName: 'Image 2', description: '百度云 GPT-Image-2 商品重拍（当前默认停用，可在后台重新启用）', enabled: false, sortOrder: 10, defaultResolution: '2K', defaultAspectRatio: 'smart' },
    { modelKey: 'banana2', familyKey: 'nano-banana-2', displayName: 'Nano Banana 2', shortName: 'Banana 2', description: '通用商品生图', enabled: true, sortOrder: 20, defaultResolution: '2K', defaultAspectRatio: 'smart' },
    { modelKey: 'banana2pro', familyKey: 'nano-banana-pro', displayName: 'Nano Banana Pro', shortName: 'Banana Pro', description: '高质量通用商品生图', enabled: true, sortOrder: 30, defaultResolution: '2K', defaultAspectRatio: 'smart' },
    { modelKey: 'seedream5pro', familyKey: 'seedream-5-pro', displayName: 'Seedream 5 Pro', shortName: 'Seedream', description: '火山方舟 Seedream 商品生图', enabled: true, sortOrder: 40, defaultResolution: '2K', defaultAspectRatio: 'smart' },
  ],
};
