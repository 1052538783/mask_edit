import { NextResponse } from 'next/server';
import { requireSsAdmin } from '../../../../server/auth/guard';
import { getPricing, savePricing, resetPricing, getPricingMeta } from '../../../../server/pricing/pricingStore';
import { NON_IMAGE_FAMILIES } from '../../../../server/pricing/defaults';
import { getConfig } from '../../../../server/config/configStore';
import type { PricingConfigFile } from '../../../../server/pricing/schema';

export const runtime = 'nodejs';

/** 从当前渠道配置派生「family → 展示名 + 唯一 canonical provider(含展示名)」，供定价编辑器渲染行，自动同步新增渠道。 */
function getProvidersByFamily() {
  const config = getConfig();
  return Object.fromEntries(
    Object.entries(config.families)
      .filter(([familyKey]) => !NON_IMAGE_FAMILIES.has(familyKey))
      .map(([familyKey, family]) => {
        const providers: { id: string; displayName: string }[] = [];
        const seen = new Set<string>();
        for (const channel of family.channels) {
          if (seen.has(channel.provider)) continue;
          seen.add(channel.provider);
          providers.push({ id: channel.provider, displayName: channel.providerDisplayName || channel.provider });
        }
        return [familyKey, { frontendName: family.frontendName, providers }];
      }),
  );
}

/** 读取当前定价 + 元信息 + 渠道派生的供应商列表。 */
export async function GET() {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  return NextResponse.json({ success: true, pricing: getPricing(), meta: getPricingMeta(), providersByFamily: getProvidersByFamily() });
}

/** 保存整份定价。 */
export async function PUT(request: Request) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ success: false, message: 'invalid body' }, { status: 400 });
  }
  try {
    const result = savePricing(body as PricingConfigFile);
    return NextResponse.json({ success: true, ...result, pricing: getPricing() });
  } catch (error) {
    return NextResponse.json({ success: false, message: (error as Error).message }, { status: 400 });
  }
}

/** 恢复默认定价。 */
export async function POST() {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const result = resetPricing();
  return NextResponse.json({ success: true, ...result, pricing: getPricing() });
}
