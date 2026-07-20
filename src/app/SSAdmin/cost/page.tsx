import { isSsAdminAuthed } from '../../../server/auth/session';
import { queryLogs } from '../../../server/logging/logQuery';
import SSAdminLogin from '../SSAdminLogin';
import CostView, { type CostStats } from './CostView';

export const dynamic = 'force-dynamic';

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function lastNDays(days: number): string[] {
  const now = new Date();
  return Array.from({ length: days }, (_item, index) => {
    const d = new Date(now);
    d.setDate(now.getDate() - (days - index - 1));
    return dateKey(d);
  });
}

/** 把 [key → number] 的 Map 转成按值降序的行数组。 */
function toRows(map: Map<string, number>): { key: string; value: number }[] {
  return Array.from(map.entries()).map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value);
}

export default async function CostPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;

  const logs = queryLogs({ limit: 500 });
  const days = lastNDays(7);

  // ── 成本(¥) ──
  const costByProvider = new Map<string, number>();
  const costByFamily = new Map<string, number>();
  const costByDay = new Map<string, number>(days.map(d => [d, 0]));
  let totalCost = 0;
  let pricedImages = 0;   // 有计价的出图张数（算平均单价用）
  let pricedLogs = 0;     // 有 actualCost 的日志条数
  let unpricedLogs = 0;   // 成功但无计价（旧日志/未配价）

  // ── 积分 ──
  const creditsByModel = new Map<string, number>();
  const creditsByDay = new Map<string, number>(days.map(d => [d, 0]));
  let totalCredits = 0;

  // ── Tokens（保留原逻辑） ──
  const tokensByProvider = new Map<string, { count: number; tokens: number }>();
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;

  for (const log of logs) {
    const provider = log.finalProvider || log.provider || 'unknown';
    const family = log.modelFamily || log.realModelName || 'unknown';
    const day = (log.createdAt || '').slice(0, 10);
    const images = log.outputImageCount || 0;

    // Tokens
    const t = tokensByProvider.get(provider) || { count: 0, tokens: 0 };
    t.count += 1;
    t.tokens += log.totalTokens || 0;
    tokensByProvider.set(provider, t);
    totalTokens += log.totalTokens || 0;
    inputTokens += log.inputTokens || 0;
    outputTokens += log.outputTokens || 0;

    // 成本
    if (typeof log.actualCost === 'number') {
      totalCost += log.actualCost;
      pricedLogs += 1;
      pricedImages += images;
      costByProvider.set(provider, (costByProvider.get(provider) || 0) + log.actualCost);
      costByFamily.set(family, (costByFamily.get(family) || 0) + log.actualCost);
      if (costByDay.has(day)) costByDay.set(day, (costByDay.get(day) || 0) + log.actualCost);
    } else if (log.status === 'success') {
      unpricedLogs += 1;
    }

    // 积分
    if (typeof log.actualCredits === 'number') {
      totalCredits += log.actualCredits;
      creditsByModel.set(family, (creditsByModel.get(family) || 0) + log.actualCredits);
      if (creditsByDay.has(day)) creditsByDay.set(day, (creditsByDay.get(day) || 0) + log.actualCredits);
    }
  }

  const stats: CostStats = {
    logCount: logs.length,
    days,
    cost: {
      total: totalCost,
      pricedLogs,
      unpricedLogs,
      avgPerImage: pricedImages ? totalCost / pricedImages : 0,
      byProvider: toRows(costByProvider),
      byFamily: toRows(costByFamily),
      byDay: days.map(d => ({ key: d, value: costByDay.get(d) || 0 })),
    },
    credits: {
      total: totalCredits,
      byModel: toRows(creditsByModel),
      byDay: days.map(d => ({ key: d, value: creditsByDay.get(d) || 0 })),
    },
    tokens: {
      total: totalTokens,
      input: inputTokens,
      output: outputTokens,
      byProvider: Array.from(tokensByProvider.entries())
        .map(([key, v]) => ({ key, count: v.count, tokens: v.tokens }))
        .sort((a, b) => b.tokens - a.tokens),
    },
  };

  return <CostView stats={stats} />;
}
