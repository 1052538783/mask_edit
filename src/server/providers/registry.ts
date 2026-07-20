/**
 * registry.ts — 按 configStore 解析「某模型族应按什么顺序尝试哪些启用渠道」（Phase 3A）。
 *
 * 取代 geminiApi 中硬编码的 providerOrder：兜底链顺序、启停一律由后台配置驱动。
 * Key 从 channel.apiKeyEnv 对应的 process.env 读取（Next 运行时已把 .env.local 注入 process.env）。
 */
import { getConfig } from '../config/configStore';
import type { ResolvedChannel } from './types';

/** 返回该模型族中「已启用」且按 order 升序排列的渠道列表（含 Key 状态）。 */
export function resolveEnabledChannels(family: string): ResolvedChannel[] {
  const fam = getConfig().families[family];
  if (!fam) return [];
  return [...fam.channels]
    .filter(c => c.enabled)
    .sort((a, b) => a.order - b.order)
    .map(c => {
      const apiKey = (process.env[c.apiKeyEnv] || '').trim();
      return { channel: c, apiKey, hasKey: apiKey.length > 0 };
    });
}

/** 仅返回「已启用且有 Key」的渠道——真正可发起请求的兜底链。 */
export function resolveUsableChannels(family: string): ResolvedChannel[] {
  return resolveEnabledChannels(family).filter(r => r.hasKey);
}

/** 取某族默认渠道（isDefault 优先，否则 order 最前的启用项）。 */
export function resolveDefaultChannel(family: string): ResolvedChannel | null {
  const enabled = resolveEnabledChannels(family);
  return enabled.find(r => r.channel.isDefault) || enabled[0] || null;
}

/** 分析模型族本字段引入前的兼容默认值：仅使用 Gemini 分析族，保持老配置文件行为不变。 */
const DEFAULT_ANALYSIS_FAMILY_ORDER = ['gemini-3.1-flash-lite-analysis'];

/** 返回分析模型（role:'analysis' 的族）之间的兜底顺序：下标 0 = 当前主选模型。未配置时回退到仅 Gemini 分析族。 */
export function resolveAnalysisFamilyOrder(): string[] {
  const order = getConfig().analysisModelOrder;
  return Array.isArray(order) && order.length > 0 ? order : DEFAULT_ANALYSIS_FAMILY_ORDER;
}
