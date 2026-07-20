'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { Badge, Icon, InfoBar } from '../AdminUI';
import { PRICING_RESOLUTIONS, type PricingConfigFile, type PricingResolution } from '../../../server/pricing/schema';

interface Meta { filePath: string; source: 'file' | 'defaults'; version: number }
interface ProviderInfo { id: string; displayName: string }
type ProvidersByFamily = Record<string, { frontendName: string; providers: ProviderInfo[] }>;

/** 确保定价对象里存在 family→provider→resolution 的档位（缺则补 0），返回可写副本。 */
function ensureCell(pricing: PricingConfigFile, family: string, provider: string): void {
  const fam = (pricing.families[family] ||= { providers: {} });
  const prov = (fam.providers[provider] ||= {} as Record<PricingResolution, { cost: number; credits: number }>);
  for (const r of PRICING_RESOLUTIONS) prov[r] ||= { cost: 0, credits: 0 };
}

export default function PricingEditor() {
  const [pricing, setPricing] = useState<PricingConfigFile | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [providersByFamily, setProvidersByFamily] = useState<ProvidersByFamily>({});
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    const r = await fetch('/api/ssadmin/pricing');
    if (!r.ok) { setMsg('未授权或加载失败'); return; }
    const d = await r.json();
    setPricing(d.pricing);
    setMeta(d.meta);
    setProvidersByFamily(d.providersByFamily || {});
  }

  useEffect(() => { load(); }, []);

  // 以「渠道派生的 family/provider」为准渲染行，价格从 pricing 取（缺则 0），保证新增渠道自动出现。
  const rows = useMemo(() => {
    const out: { family: string; familyName: string; provider: string; providerName: string }[] = [];
    for (const [family, info] of Object.entries(providersByFamily)) {
      for (const provider of info.providers) {
        out.push({ family, familyName: info.frontendName || family, provider: provider.id, providerName: provider.displayName });
      }
    }
    return out;
  }, [providersByFamily]);

  function priceOf(family: string, provider: string, resolution: PricingResolution): { cost: number; credits: number } {
    return pricing?.families[family]?.providers[provider]?.[resolution] || { cost: 0, credits: 0 };
  }

  function setPrice(family: string, provider: string, resolution: PricingResolution, field: 'cost' | 'credits', value: number) {
    setPricing(prev => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      ensureCell(next, family, provider);
      next.families[family].providers[provider][resolution][field] = Number.isFinite(value) && value >= 0 ? value : 0;
      return next;
    });
  }

  async function save() {
    if (!pricing) return;
    // 保存前把渲染的所有行补齐进 pricing（含新增渠道派生但 pricing 尚无的 provider）。
    const payload = structuredClone(pricing);
    for (const row of rows) ensureCell(payload, row.family, row.provider);
    setSaving(true);
    setMsg('');
    try {
      const r = await fetch('/api/ssadmin/pricing', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const d = await r.json();
      if (r.ok) { setMsg(`已保存，生效版本 v${d.version}`); await load(); }
      else setMsg(`保存失败：${d.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    if (!confirm('确认恢复默认定价？所有价格将被重置为 0。')) return;
    const r = await fetch('/api/ssadmin/pricing', { method: 'POST' });
    const d = await r.json();
    if (r.ok) { setMsg(`已恢复默认，版本 v${d.version}`); await load(); }
  }

  if (!pricing) return <div className="ss-card ss-card-pad">{msg || '加载中...'}</div>;

  return (
    <div>
      <div className="ss-page-head" style={{ marginTop: 8 }}>
        <div className="ss-muted ss-small">按「模型族 × 供应商 × 分辨率」配置成本价(¥) 与前端积分——两套独立数值。</div>
        <div className="ss-toolbar">
          <button className="ss-btn" onClick={reset}><Icon name="refresh" size={18} />恢复默认</button>
          <button className="ss-btn primary" disabled={saving} onClick={save}><Icon name="save" size={18} />{saving ? '保存中...' : '保存定价'}</button>
        </div>
      </div>

      <InfoBar>成本价(¥)仅用于后台成本统计；前端积分用于展示给用户。同一模型族下同一供应商的多个渠道（如 API易 Official/VIP）共用一价。</InfoBar>
      {msg && <div className="ss-info" style={{ marginTop: 10, color: msg.startsWith('保存失败') ? 'var(--destructive)' : 'var(--success)', borderColor: 'currentColor', background: 'transparent' }}>{msg}</div>}

      <section className="ss-card ss-table-wrap" style={{ margin: '14px 0 18px' }}>
        <table className="ss-table">
          <thead>
            <tr>
              <th rowSpan={2} style={{ verticalAlign: 'bottom' }}>模型族</th>
              <th rowSpan={2} style={{ verticalAlign: 'bottom' }}>供应商</th>
              {PRICING_RESOLUTIONS.map(r => <th key={r} colSpan={2} style={{ textAlign: 'center', borderLeft: '1px solid var(--border)' }}>{r}</th>)}
            </tr>
            <tr>
              {PRICING_RESOLUTIONS.map(r => (
                <Fragment key={r}>
                  <th style={{ borderLeft: '1px solid var(--border)', fontWeight: 600 }}>成本¥</th>
                  <th style={{ fontWeight: 600 }}>积分</th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={`${row.family}-${row.provider}`}>
                <td><strong>{row.familyName}</strong><div className="ss-muted ss-small">{row.family}</div></td>
                <td><strong>{row.providerName}</strong><div className="ss-muted ss-small">{row.provider}</div></td>
                {PRICING_RESOLUTIONS.map(res => {
                  const cell = priceOf(row.family, row.provider, res);
                  return (
                    <Fragment key={res}>
                      <td style={{ borderLeft: '1px solid var(--border)' }}>
                        <input className="ss-input" type="number" min={0} step="0.01" style={{ width: 90 }}
                          value={cell.cost} onChange={e => setPrice(row.family, row.provider, res, 'cost', Number(e.target.value))} />
                      </td>
                      <td>
                        <input className="ss-input" type="number" min={0} step="1" style={{ width: 80 }}
                          value={cell.credits} onChange={e => setPrice(row.family, row.provider, res, 'credits', Number(e.target.value))} />
                      </td>
                    </Fragment>
                  );
                })}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={2 + PRICING_RESOLUTIONS.length * 2} className="ss-muted">暂无可定价的模型族 / 供应商</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="ss-card ss-card-pad">
        <h2 className="ss-card-title">当前配置来源</h2>
        <dl className="ss-kv">
          <dt>配置文件路径</dt><dd>{meta?.filePath || '-'}</dd>
          <dt>配置版本</dt><dd>v{meta?.version ?? pricing.version}</dd>
          <dt>最后更新时间</dt><dd>{new Date(pricing.updatedAt).toLocaleString('zh-CN')}</dd>
          <dt>状态</dt><dd><Badge tone="success">已生效</Badge></dd>
        </dl>
      </section>
    </div>
  );
}
