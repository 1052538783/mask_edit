/**
 * tokens.ts — 计算落日志的 totalTokens（纯函数，便于单测）。
 *
 * 口径：只有上游**确实返回了 usage** 才写 totalTokens；未返回时留 undefined（不写 0），
 * 避免把「缺失」当成「0 消耗」的真实值。
 */
export interface UpstreamUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export function computeTotalTokens(usage?: UpstreamUsage | null): number | undefined {
  if (!usage) return undefined;
  return (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0);
}
