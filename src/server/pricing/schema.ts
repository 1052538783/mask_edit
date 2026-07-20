/**
 * pricing/schema.ts — 成本/积分定价配置的类型与手写校验（镜像 config/schema.ts，零依赖）。
 *
 * 定价维度：模型族(family) × 供应商(canonical provider) × 分辨率(1K/2K/4K)。
 * 每档两套独立数值：cost(成本价 ¥，内部统计用) + credits(前端积分，展示用)。
 */

export const PRICING_RESOLUTIONS = ['1K', '2K', '4K'] as const;
export type PricingResolution = (typeof PRICING_RESOLUTIONS)[number];

/** 一档价格：成本价(¥) 与 前端积分，两套独立。 */
export interface ResolutionPrice {
  cost: number;
  credits: number;
}

export type ProviderPricing = Record<PricingResolution, ResolutionPrice>;

export interface FamilyPricing {
  providers: Record<string, ProviderPricing>;
}

export interface PricingConfigFile {
  version: number;
  updatedAt: string;
  currency: string;
  families: Record<string, FamilyPricing>;
}

function fail(reason: string): never {
  throw new Error(`PRICING_INVALID:${reason}`);
}

function validatePrice(value: unknown, where: string): ResolutionPrice {
  const price = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const cost = Number(price.cost);
  const credits = Number(price.credits);
  if (!Number.isFinite(cost) || cost < 0) fail(`${where}: cost must be a non-negative number`);
  if (!Number.isFinite(credits) || credits < 0) fail(`${where}: credits must be a non-negative number`);
  return { cost, credits };
}

/** 手写 schema 校验：失败抛 `PRICING_INVALID:...`，并归一化数值（缺档补 0）。 */
export function validatePricingConfigFile(data: unknown): PricingConfigFile {
  if (!data || typeof data !== 'object') fail('root must be an object');
  const file = data as Record<string, unknown>;
  if (!file.families || typeof file.families !== 'object') fail('families missing');

  const families: Record<string, FamilyPricing> = {};
  for (const [familyKey, fam] of Object.entries(file.families as Record<string, unknown>)) {
    if (!fam || typeof fam !== 'object') fail(`family ${familyKey} must be an object`);
    const providers = (fam as Record<string, unknown>).providers;
    if (!providers || typeof providers !== 'object') fail(`family ${familyKey} providers must be an object`);

    const outProviders: Record<string, ProviderPricing> = {};
    for (const [providerKey, prov] of Object.entries(providers as Record<string, unknown>)) {
      if (!prov || typeof prov !== 'object') fail(`${familyKey}.${providerKey} must be an object`);
      const byResolution = prov as Record<string, unknown>;
      const outPricing = {} as ProviderPricing;
      for (const resolution of PRICING_RESOLUTIONS) {
        outPricing[resolution] = validatePrice(byResolution[resolution], `${familyKey}.${providerKey}.${resolution}`);
      }
      outProviders[providerKey] = outPricing;
    }
    families[familyKey] = { providers: outProviders };
  }

  return {
    version: typeof file.version === 'number' ? file.version : 0,
    updatedAt: typeof file.updatedAt === 'string' ? file.updatedAt : new Date(0).toISOString(),
    currency: typeof file.currency === 'string' && file.currency ? file.currency : 'CNY',
    families,
  };
}
