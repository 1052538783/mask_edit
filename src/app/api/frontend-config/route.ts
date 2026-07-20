import { NextResponse } from 'next/server';
import { getConfig } from '../../../server/config/configStore';
import { getPricing } from '../../../server/pricing/pricingStore';
import { modelToFamily } from '../../../server/pricing/lookup';
import { PRICING_RESOLUTIONS } from '../../../server/pricing/schema';
import type { GenerationModel } from '../../../services/database';
import { getModelDisplayConfig } from '../../../server/models/modelConfigStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 取某模型族用于「预计积分」的代表供应商：默认渠道 → 首个启用 → 首个。 */
function representativeProvider(familyKey: string): string | undefined {
  const channels = getConfig().families[familyKey]?.channels || [];
  const pick = channels.find(c => c.isDefault && c.enabled) || channels.find(c => c.enabled) || channels[0];
  return pick?.provider;
}

/**
 * 公开前端配置（无鉴权，前端 demo 用）：
 * - 模型显示名（family.frontendName，后台可配）
 * - 各分辨率前端积分单价（代表供应商，仅 credits，不暴露成本¥）
 */
export async function GET() {
  const config = getConfig();
  const pricing = getPricing();

  const models = getModelDisplayConfig().models
    .filter(model => model.enabled)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(model => {
    const value = model.modelKey as GenerationModel;
    const familyKey = model.familyKey || modelToFamily(value);
    const family = config.families[familyKey];
    const provider = representativeProvider(familyKey);
    const providerPricing = provider ? pricing.families[familyKey]?.providers[provider] : undefined;
    const credits = Object.fromEntries(
      PRICING_RESOLUTIONS.map(resolution => [resolution, providerPricing?.[resolution]?.credits || 0]),
    ) as Record<(typeof PRICING_RESOLUTIONS)[number], number>;
    return {
      value,
      label: model.displayName || family?.frontendName || '',
      shortName: model.shortName,
      description: model.description,
      defaultResolution: model.defaultResolution,
      defaultAspectRatio: model.defaultAspectRatio,
      credits,
    };
  });

  return NextResponse.json({ success: true, code: 0, message: 'ok', data: { models } });
}
