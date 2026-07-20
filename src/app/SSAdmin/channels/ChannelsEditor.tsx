'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { ChannelConfig, ChannelConfigFile } from '../../../server/config/schema';
import { Badge, Icon, InfoBar } from '../AdminUI';

interface Meta { filePath: string; source: 'file' | 'defaults'; version: number }
type KeyStatus = Record<string, Record<string, { apiKeyEnv: string; hasKey: boolean }>>;
type Health = Record<string, { sampleCount: number; success: number; failed: number; successRate: number | null; measuredAt: string }>;
interface HistoryItem { id: string; version: number; createdAt: string; authorName: string; reason: string; restoredFromVersion?: number }

function reorder(channels: ChannelConfig[]) {
  channels.forEach((channel, i) => { channel.order = i + 1; });
}

export default function ChannelsEditor() {
  const [config, setConfig] = useState<ChannelConfigFile | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({});
  const [activeFamily, setActiveFamily] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [health, setHealth] = useState<Health>({});

  async function load() {
    const r = await fetch('/api/ssadmin/config');
    if (!r.ok) { setMsg('未授权或加载失败'); return; }
    const d = await r.json();
    setConfig(d.config);
    setMeta(d.meta);
    setKeyStatus(d.keyStatus || {});
    setHistory(d.history || []);
    setHealth(d.health || {});
    setActiveFamily((current) => current || Object.keys(d.config.families)[0] || '');
  }

  useEffect(() => { load(); }, []);

  const families = useMemo(() => config ? Object.entries(config.families) : [], [config]);
  const family = config && activeFamily ? config.families[activeFamily] : null;
  const analysisFamilies = useMemo(() => families.filter(([, f]) => f.role === 'analysis'), [families]);
  const analysisOrder = (config?.analysisModelOrder || []).filter(key => config?.families[key]);

  function mutate(fn: (c: ChannelConfigFile) => void) {
    if (!config) return;
    const next = structuredClone(config);
    fn(next);
    setConfig(next);
  }

  function setField(idx: number, field: keyof ChannelConfig, value: string | number | boolean) {
    mutate(c => {
      const channel = c.families[activeFamily].channels[idx] as unknown as Record<string, unknown>;
      channel[field] = value;
    });
  }

  function toggle(idx: number) {
    mutate(c => {
      const ch = c.families[activeFamily].channels[idx];
      ch.enabled = !ch.enabled;
    });
  }

  function move(idx: number, dir: -1 | 1) {
    mutate(c => {
      const channels = c.families[activeFamily].channels;
      const next = idx + dir;
      if (next < 0 || next >= channels.length) return;
      [channels[idx], channels[next]] = [channels[next], channels[idx]];
      reorder(channels);
    });
  }

  function moveTo(source: number, target: number) {
    if (source === target) return;
    mutate(c => {
      const channels = c.families[activeFamily].channels;
      if (source < 0 || source >= channels.length || target < 0 || target >= channels.length) return;
      const [channel] = channels.splice(source, 1);
      channels.splice(target, 0, channel);
      reorder(channels);
    });
  }

  function mutateAnalysisOrder(fn: (order: string[]) => string[]) {
    mutate(c => { c.analysisModelOrder = fn(c.analysisModelOrder || []); });
  }

  function toggleAnalysisFamily(key: string) {
    mutateAnalysisOrder(order => order.includes(key) ? order.filter(k => k !== key) : [...order, key]);
  }

  function moveAnalysisFamily(idx: number, dir: -1 | 1) {
    mutateAnalysisOrder(order => {
      const next = [...order];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return next;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  }

  function moveAnalysisFamilyTo(source: number, target: number) {
    if (source === target) return;
    mutateAnalysisOrder(order => {
      const next = [...order];
      if (source < 0 || source >= next.length || target < 0 || target >= next.length) return next;
      const [key] = next.splice(source, 1);
      next.splice(target, 0, key);
      return next;
    });
  }

  function remove(idx: number) {
    if (!confirm('确认删除该渠道？保存后才会写入配置文件。')) return;
    mutate(c => {
      const channels = c.families[activeFamily].channels;
      channels.splice(idx, 1);
      reorder(channels);
    });
  }

  async function save() {
    if (!config) return;
    setSaving(true);
    setMsg('');
    try {
      const r = await fetch('/api/ssadmin/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config, reason }) });
      const d = await r.json();
      if (r.ok) {
        setMsg(`已保存，生效版本 v${d.version}`);
        setConfig(d.config);
        setReason('');
        await load();
      } else {
        setMsg(`保存失败：${d.message}`);
      }
    } finally {
      setSaving(false);
    }
  }

  async function restore(version: number) {
    if (!confirm(`确认恢复渠道配置 v${version}？`)) return;
    const restoreReason = window.prompt('请输入恢复原因（至少 4 个汉字）：', '');
    if (restoreReason === null) return;
    const r = await fetch('/api/ssadmin/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version, reason: restoreReason }) });
    const d = await r.json();
    if (!r.ok) { setMsg(`恢复失败：${d.message}`); return; }
    setConfig(d.config);
    setHistory(d.history || []);
    setMsg(`已从 v${version} 恢复并生成新版本`);
  }

  function toggleUrlSupport(idx: number) {
    mutate(c => {
      const channel = c.families[activeFamily].channels[idx];
      channel.inputForms = channel.inputForms.includes('url') ? channel.inputForms.filter(form => form !== 'url') : [...channel.inputForms, 'url'];
    });
  }

  function exportConfig() {
    if (!config) return;
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'channel-config.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!config || !family) return <div className="ss-card ss-card-pad">{msg || '加载中...'}</div>;

  return (
    <div>
      <div className="ss-page-head">
        <h1 className="ss-page-title">模型渠道配置</h1>
        <div className="ss-toolbar">
          <button className="ss-btn" onClick={exportConfig}><Icon name="download" size={18} />导出配置</button>
          <Link className="ss-btn" href={`/SSAdmin/channels/edit?family=${encodeURIComponent(activeFamily)}`}><Icon name="plus" size={18} />新增渠道</Link>
          <button className="ss-btn primary" disabled={saving} onClick={save}><Icon name="save" size={18} />{saving ? '保存中...' : '保存配置'}</button>
        </div>
      </div>

      <InfoBar>拖拽排序手柄或用上下移动按钮调整渠道顺序；启用渠道按顺序执行，失败后自动兜底到下一个可用渠道。</InfoBar>
      {msg && <div className="ss-info" style={{ color: msg.startsWith('保存失败') ? '#b91c1c' : '#166534', borderColor: msg.startsWith('保存失败') ? '#fecaca' : '#bbf7d0', background: msg.startsWith('保存失败') ? '#fef2f2' : '#f0fdf4' }}>{msg}</div>}

      {analysisFamilies.length > 0 && (
        <section className="ss-card ss-table-wrap" style={{ marginBottom: 18 }}>
          <div className="ss-card-pad" style={{ paddingBottom: 0 }}>
            <h2 className="ss-card-title">分析模型选择与兜底顺序</h2>
            <div className="ss-alert-list" style={{ marginBottom: 12 }}>
              <div><span className="ss-dot info" />&nbsp; 顺序第一个是当前实际使用的分析模型；调用失败会按顺序自动尝试下一个模型。</div>
              <div><span className="ss-dot info" />&nbsp; 未勾选的模型不参与分析调用；每个模型自己的渠道兜底顺序在下方对应 tab 里配置。</div>
            </div>
          </div>
          <table className="ss-table">
            <thead>
              <tr><th>参与兜底</th><th>排序</th><th>分析模型</th><th>族 key</th></tr>
            </thead>
            <tbody>
              {analysisOrder.map((key, idx) => (
                <tr
                  key={key}
                  onDragOver={event => event.preventDefault()}
                  onDrop={event => {
                    event.preventDefault();
                    const source = event.dataTransfer.getData('application/x-analysis-index');
                    if (/^\d+$/.test(source)) moveAnalysisFamilyTo(Number(source), idx);
                  }}
                >
                  <td>
                    <label className="ss-switch">
                      <input type="checkbox" checked onChange={() => toggleAnalysisFamily(key)} />
                      <span className="ss-slider" />
                    </label>
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        draggable
                        onDragStart={event => {
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('application/x-analysis-index', String(idx));
                        }}
                        title="拖拽调整顺序"
                        style={{ cursor: 'grab', userSelect: 'none', fontWeight: 800 }}
                      >⠿</span>
                      <button className="ss-link" onClick={() => moveAnalysisFamily(idx, -1)} disabled={idx === 0} aria-label="上移"><Icon name="arrowLeft" size={18} /></button>
                      <strong>{idx + 1}</strong>
                      <button className="ss-link" onClick={() => moveAnalysisFamily(idx, 1)} disabled={idx === analysisOrder.length - 1} aria-label="下移"><Icon name="arrowRight" size={18} /></button>
                    </div>
                  </td>
                  <td><strong>{config.families[key].frontendName}</strong></td>
                  <td><code>{key}</code></td>
                </tr>
              ))}
              {analysisFamilies.filter(([key]) => !analysisOrder.includes(key)).map(([key, f]) => (
                <tr key={key}>
                  <td>
                    <label className="ss-switch">
                      <input type="checkbox" checked={false} onChange={() => toggleAnalysisFamily(key)} />
                      <span className="ss-slider" />
                    </label>
                  </td>
                  <td className="ss-muted">未参与</td>
                  <td><strong>{f.frontendName}</strong></td>
                  <td><code>{key}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="ss-tabs">
        {families.map(([key]) => (
          <button key={key} className={`ss-tab ${key === activeFamily ? 'active' : ''}`} onClick={() => setActiveFamily(key)}>{key}</button>
        ))}
      </div>

      <section className="ss-card ss-card-pad" style={{ marginBottom: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
        <label style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>模型显示名</label>
        <input className="ss-input" style={{ maxWidth: 280 }} value={family.frontendName}
          onChange={e => mutate(c => { c.families[activeFamily].frontendName = e.target.value; })} />
        <span className="ss-muted ss-small">前端模型下拉、结果与记录里显示的名称（保存后前端刷新生效）。</span>
      </section>

      <section className="ss-card ss-table-wrap" style={{ marginBottom: 18 }}>
        <table className="ss-table">
          <thead>
            <tr>
              <th>排序</th>
              <th>启用</th>
              <th>供应商</th>
              <th>前端展示名称</th>
              <th>实际模型名</th>
              <th>接口地址 / BaseURL</th>
              <th>API Key</th>
              <th>超时(秒)</th>
              <th>重试次数</th>
              <th>URL来源图</th>
              <th>成本说明</th>
              <th>近期成功率</th>
              <th>智能比例</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {family.channels.map((channel, idx) => (
              <tr
                key={`${channel.id}-${idx}`}
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  const source = event.dataTransfer.getData('application/x-channel-index');
                  if (/^\d+$/.test(source)) moveTo(Number(source), idx);
                }}
              >
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      draggable
                      onDragStart={event => {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('application/x-channel-index', String(idx));
                      }}
                      title="拖拽调整顺序"
                      style={{ cursor: 'grab', userSelect: 'none', fontWeight: 800 }}
                    >⠿</span>
                    <button className="ss-link" onClick={() => move(idx, -1)} disabled={idx === 0} aria-label="上移"><Icon name="arrowLeft" size={18} /></button>
                    <strong>{channel.order}</strong>
                    <button className="ss-link" onClick={() => move(idx, 1)} disabled={idx === family.channels.length - 1} aria-label="下移"><Icon name="arrowRight" size={18} /></button>
                  </div>
                </td>
                <td>
                  <label className="ss-switch">
                    <input type="checkbox" checked={channel.enabled} onChange={() => toggle(idx)} />
                    <span className="ss-slider" />
                  </label>
                </td>
                <td><strong>{channel.providerDisplayName}</strong><div className="ss-muted ss-small">{channel.provider}</div></td>
                <td><input className="ss-input" value={channel.frontendName} onChange={e => setField(idx, 'frontendName', e.target.value)} /></td>
                <td><input className="ss-input" value={channel.realModel} onChange={e => setField(idx, 'realModel', e.target.value)} /></td>
                <td><input className="ss-input" value={channel.baseURL} onChange={e => setField(idx, 'baseURL', e.target.value)} /></td>
                <td>
                  <div><code>{channel.apiKeyEnv}</code></div>
                  <Badge tone={keyStatus[activeFamily]?.[channel.id]?.hasKey ? 'success' : 'danger'}>
                    {keyStatus[activeFamily]?.[channel.id]?.hasKey ? '已配置' : '未配置'}
                  </Badge>
                </td>
                <td><input className="ss-input" type="number" min={1} value={Math.round(channel.timeoutMs / 1000)} onChange={e => setField(idx, 'timeoutMs', Number(e.target.value || 0) * 1000)} /></td>
                <td><input className="ss-input" type="number" min={0} value={channel.maxRetries} onChange={e => setField(idx, 'maxRetries', Number(e.target.value || 0))} /></td>
                <td><input type="checkbox" checked={channel.inputForms.includes('url')} onChange={() => toggleUrlSupport(idx)} /></td>
                <td><input className="ss-input" value={channel.costDescription || ''} onChange={e => setField(idx, 'costDescription', e.target.value)} /></td>
                <td>{health[`${activeFamily}:${channel.id}`]?.successRate === null || !health[`${activeFamily}:${channel.id}`] ? '暂无样本' : `${Math.round(health[`${activeFamily}:${channel.id}`].successRate! * 100)}% (${health[`${activeFamily}:${channel.id}`].sampleCount})`}</td>
                <td><Badge tone={channel.supportsSmartRatio ? 'info' : 'neutral'}>{channel.supportsSmartRatio ? '支持' : '不支持'}</Badge></td>
                <td>
                  <div style={{ display: 'flex', gap: 12 }}>
                    <Link className="ss-link" href={`/SSAdmin/channels/edit?family=${encodeURIComponent(activeFamily)}&id=${encodeURIComponent(channel.id)}`} aria-label="编辑"><Icon name="edit" size={18} /></Link>
                    <button className="ss-link" style={{ color: '#ef4444' }} onClick={() => remove(idx)} aria-label="删除"><Icon name="trash" size={18} /></button>
                  </div>
                </td>
              </tr>
            ))}
            {family.channels.length === 0 && <tr><td colSpan={12} className="ss-muted">当前模型族暂无渠道</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="ss-card ss-card-pad" style={{ marginBottom: 18 }}>
        <label><strong>修改原因（至少 4 个汉字）</strong><input className="ss-input" value={reason} onChange={event => setReason(event.target.value)} placeholder="例如：调整百度渠道顺序" /></label>
      </section>

      <section className="ss-card ss-card-pad" style={{ marginBottom: 18 }}>
        <h2 className="ss-card-title">渠道配置版本历史</h2>
        <div className="ss-table-wrap"><table className="ss-table"><thead><tr><th>版本</th><th>时间</th><th>操作者</th><th>原因</th><th>操作</th></tr></thead><tbody>
          {history.map(item => <tr key={item.id}><td>v{item.version}{item.restoredFromVersion ? ` ← v${item.restoredFromVersion}` : ''}</td><td>{new Date(item.createdAt).toLocaleString('zh-CN')}</td><td>{item.authorName}</td><td>{item.reason}</td><td><button className="ss-btn" onClick={() => restore(item.version)}>恢复</button></td></tr>)}
          {!history.length && <tr><td colSpan={5} className="ss-muted">尚无历史版本，下次保存后开始记录。</td></tr>}
        </tbody></table></div>
      </section>

      <div className="ss-three-col">
        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">当前配置来源</h2>
          <dl className="ss-kv">
            <dt>配置文件路径</dt><dd>{meta?.filePath || '-'}</dd>
            <dt>配置版本</dt><dd>v{meta?.version ?? config.version}</dd>
            <dt>最后更新时间</dt><dd>{new Date(config.updatedAt).toLocaleString('zh-CN')}</dd>
            <dt>状态</dt><dd><Badge tone="success">已生效</Badge></dd>
          </dl>
        </section>
        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">配置说明</h2>
          <div className="ss-alert-list">
            <div><span className="ss-dot info" />&nbsp; 顺序越靠前优先级越高。</div>
            <div><span className="ss-dot info" />&nbsp; 仅启用渠道会参与调用。</div>
            <div><span className="ss-dot info" />&nbsp; 保存会写入配置文件并立即生效。</div>
            <div><span className="ss-dot info" />&nbsp; 前端会热读取最新配置，无需重启服务。</div>
          </div>
        </section>
        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">快速操作</h2>
          <div className="ss-grid">
            <div className="ss-muted ss-small">当前未接入渠道探活、批量测试和缓存清理接口，因此不展示相关操作。</div>
          </div>
        </section>
      </div>
    </div>
  );
}
