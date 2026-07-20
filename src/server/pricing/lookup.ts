/**
 * pricing/lookup.ts — 生图时按 模型族×供应商×分辨率 查单价（服务端专用）。
 *
 * ⚠️ 引 pricingStore（node fs），勿被前端 bundle 引入。
 */
import { getPricing } from './pricingStore';
import { PRICING_RESOLUTIONS, type PricingResolution, type ResolutionPrice } from './schema';

/** 前端模型值 → 模型族 key（与 config/defaults 的 families key 对齐）。 */
export function modelToFamily(model: string): string {
  switch (model) {
    case 'image2': return 'gpt-image-2';
    case 'banana2': return 'nano-banana-2';
    case 'banana2pro': return 'nano-banana-pro';
    case 'seedream5pro': return 'seedream-5-pro';
    default: return model;
  }
}

function normalizeResolution(imageSize: string | undefined): PricingResolution {
  return (PRICING_RESOLUTIONS as readonly string[]).includes(imageSize || '') ? (imageSize as PricingResolution) : '1K';
}

/** 查一张图的单价（成本¥ + 积分）。任一维度缺失回退 {0,0}，不抛。 */
export function lookupPrice(family: string, provider: string | undefined, imageSize: string | undefined): ResolutionPrice {
  const zero: ResolutionPrice = { cost: 0, credits: 0 };
  if (!provider) return zero;
  const price = getPricing().families[family]?.providers[provider]?.[normalizeResolution(imageSize)];
  return price ? { cost: price.cost, credits: price.credits } : zero;
}
