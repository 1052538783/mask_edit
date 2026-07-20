'use client';

import { useState } from 'react';
import { Badge, EmptyState, InfoBar, StatCard } from '../AdminUI';
import PricingEditor from './PricingEditor';

interface Row { key: string; value: number }

export interface CostStats {
  logCount: number;
  days: string[];
  cost: {
    total: number;
    pricedLogs: number;
    unpricedLogs: number;
    avgPerImage: number;
    byProvider: Row[];
    byFamily: Row[];
    byDay: Row[];
  };
  credits: {
    total: number;
    byModel: Row[];
    byDay: Row[];
  };
  tokens: {
    total: number;
    input: number;
    output: number;
    byProvider: { key: string; count: number; tokens: number }[];
  };
}

const TABS = [
  { key: 'pricing', label: '定价配置' },
  { key: 'cost', label: '配置计费成本' },
  { key: 'credits', label: '配置积分消耗' },
  { key: 'tokens', label: 'Tokens' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function yuan(n: number): string {
  return `¥${n.toFixed(2)}`;
}
function num(n: number): string {
  return n.toLocaleString('en-US');
}

/** 简易柱状条（占比可视化）。 */
function BarRow({ label, value, max, format }: { label: string; value: number; max: number; format: (n: number) => string }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr 90px', alignItems: 'center', gap: 12, fontSize: 14, marginBottom: 8 }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      <span style={{ height: 8, borderRadius: 999, background: 'var(--accent)', overflow: 'hidden' }}>
        <span style={{ display: 'block', height: '100%', width: `${pct}%`, background: 'var(--main)' }} />
      </span>
      <strong style={{ textAlign: 'right' }}>{format(value)}</strong>
    </div>
  );
}

export default function CostView({ stats }: { stats: CostStats }) {
  const [tab, setTab] = useState<TabKey>('pricing');
  const { cost, credits, tokens } = stats;
  const costMax = Math.max(...cost.byProvider.map(r => r.value), ...cost.byFamily.map(r => r.value), 1);
  const costDayMax = Math.max(...cost.byDay.map(r => r.value), 1);
  const creditsMax = Math.max(...credits.byModel.map(r => r.value), 1);
  const creditsDayMax = Math.max(...credits.byDay.map(r => r.value), 1);

  return (
    <div>
      <h1 className="ss-page-title">成本与积分</h1>

      <div className="ss-tabs">
        {TABS.map(t => (
          <button key={t.key} className={`ss-tab ${t.key === tab ? 'active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      {tab === 'pricing' && <PricingEditor />}

      {tab === 'cost' && (
        <div>
          <InfoBar><strong>配置计费成本（本系统定价表计算，非供应商真实账单）</strong>：按「模型族 × 命中供应商 × 分辨率」的后台单价 × 出图张数，在生图时固化写入日志 actualCost；此前未配价或旧日志不计入（另计「未计价」）。</InfoBar>
          <div className="ss-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(180px, 1fr))', margin: '14px 0 18px' }}>
            <StatCard icon="coins" label="累计配置计费成本" value={yuan(cost.total)} delta={<span>{cost.pricedLogs} 条已计价</span>} tone="green" />
            <StatCard icon="chart" label="平均每张配置成本" value={yuan(cost.avgPerImage)} delta={<span>按已计价出图数</span>} tone="purple" />
            <StatCard icon="database" label="已计价记录" value={num(cost.pricedLogs)} delta={<span>写入了 actualCost（配置计费）</span>} />
            <StatCard icon="file" label="未计价记录" value={num(cost.unpricedLogs)} delta={<span>旧日志 / 单价为 0</span>} tone="orange" />
          </div>
          <div className="ss-panel-grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 18 }}>
            <section className="ss-card ss-card-pad">
              <h2 className="ss-card-title">按供应商</h2>
              {cost.byProvider.length ? cost.byProvider.map(r => <BarRow key={r.key} label={r.key} value={r.value} max={costMax} format={yuan} />) : <EmptyState>暂无成本数据</EmptyState>}
            </section>
            <section className="ss-card ss-card-pad">
              <h2 className="ss-card-title">按模型族</h2>
              {cost.byFamily.length ? cost.byFamily.map(r => <BarRow key={r.key} label={r.key} value={r.value} max={costMax} format={yuan} />) : <EmptyState>暂无成本数据</EmptyState>}
            </section>
          </div>
          <section className="ss-card ss-card-pad">
            <h2 className="ss-card-title">最近 7 天成本</h2>
            {cost.byDay.map(r => <BarRow key={r.key} label={r.key.slice(5)} value={r.value} max={costDayMax} format={yuan} />)}
          </section>
        </div>
      )}

      {tab === 'credits' && (
        <div>
          <InfoBar><strong>配置积分消耗（本系统定价表计算，非供应商账单）</strong>：= 后台积分单价 × 出图张数，生图时固化写入日志 actualCredits，反映用户侧消费口径。</InfoBar>
          <div className="ss-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(180px, 1fr))', margin: '14px 0 18px' }}>
            <StatCard icon="coins" label="累计配置积分消耗" value={num(credits.total)} delta={<span>来自 actualCredits（配置计费）</span>} tone="cyan" />
            <StatCard icon="cube" label="涉及模型族" value={num(credits.byModel.length)} delta={<span>有消费的模型</span>} />
          </div>
          <div className="ss-panel-grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <section className="ss-card ss-card-pad">
              <h2 className="ss-card-title">按模型族</h2>
              {credits.byModel.length ? credits.byModel.map(r => <BarRow key={r.key} label={r.key} value={r.value} max={creditsMax} format={num} />) : <EmptyState>暂无积分数据</EmptyState>}
            </section>
            <section className="ss-card ss-card-pad">
              <h2 className="ss-card-title">最近 7 天消费</h2>
              {credits.byDay.map(r => <BarRow key={r.key} label={r.key.slice(5)} value={r.value} max={creditsDayMax} format={num} />)}
            </section>
          </div>
        </div>
      )}

      {tab === 'tokens' && (
        <div>
          <InfoBar>Tokens 来自日志 usage 字段；上游未返回 usage 的记录不计入（缺失≠0），与「一张图定价」是两套独立口径。</InfoBar>
          <div className="ss-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(180px, 1fr))', margin: '14px 0 18px' }}>
            <StatCard icon="coins" label="总 Tokens" value={num(tokens.total)} delta={<span>来自日志 usage；上游未返回时不计入</span>} />
            <StatCard icon="database" label="Input Tokens" value={num(tokens.input)} delta={<span>promptTokens</span>} tone="green" />
            <StatCard icon="chart" label="Output Tokens" value={num(tokens.output)} delta={<span>completionTokens</span>} tone="purple" />
          </div>
          <section className="ss-card ss-table-wrap">
            <table className="ss-table">
              <thead><tr><th>供应商</th><th>请求数</th><th>Tokens</th><th>占比</th></tr></thead>
              <tbody>
                {tokens.byProvider.map(r => (
                  <tr key={r.key}>
                    <td>{r.key}</td>
                    <td>{r.count}</td>
                    <td>{num(r.tokens)}</td>
                    <td>{tokens.total ? `${((r.tokens / tokens.total) * 100).toFixed(1)}%` : '-'}</td>
                  </tr>
                ))}
                {tokens.byProvider.length === 0 && <tr><td colSpan={4}><EmptyState>暂无 API 日志，无法汇总 Tokens。</EmptyState></td></tr>}
              </tbody>
            </table>
          </section>
          <div style={{ marginTop: 12 }}><Badge tone="neutral">共 {num(stats.logCount)} 条日志（最多读取最近 500 条）</Badge></div>
        </div>
      )}
    </div>
  );
}
