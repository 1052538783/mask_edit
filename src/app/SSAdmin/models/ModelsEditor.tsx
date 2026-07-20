'use client';

import { useEffect, useState } from 'react';
import type { ModelDisplayConfigFile } from '../../../server/models/schema';
import { Icon, InfoBar } from '../AdminUI';

export default function ModelsEditor() {
  const [config, setConfig] = useState<ModelDisplayConfigFile | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    const response = await fetch('/api/ssadmin/models', { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message || '加载失败');
    setConfig(body.config);
  }

  useEffect(() => { load().catch(error => setMessage(error.message)); }, []);

  function mutate(index: number, field: string, value: unknown) {
    if (!config) return;
    const next = structuredClone(config);
    (next.models[index] as unknown as Record<string, unknown>)[field] = value;
    setConfig(next);
  }

  function move(index: number, direction: -1 | 1) {
    if (!config) return;
    const target = index + direction;
    if (target < 0 || target >= config.models.length) return;
    const next = structuredClone(config);
    [next.models[index], next.models[target]] = [next.models[target], next.models[index]];
    next.models.forEach((model, order) => { model.sortOrder = (order + 1) * 10; });
    setConfig(next);
  }

  async function save() {
    if (!config) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/ssadmin/models', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config, reason }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || '保存失败');
      setConfig(body.config);
      setReason('');
      setMessage(`已保存并即时生效（v${body.config.version}）`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setSaving(false); }
  }

  if (!config) return <div className="ss-card ss-card-pad">{message || '加载中…'}</div>;
  return (
    <div>
      <div className="ss-page-head"><h1 className="ss-page-title">前端模型配置</h1></div>
      <InfoBar>可在这里启用或停用模型。只有启用的模型会出现在前端；服务端也会拒绝请求已停用模型。每次保存都写入版本与审计记录。</InfoBar>
      <section className="ss-card ss-table-wrap">
        <table className="ss-table"><thead><tr><th>排序</th><th>启用</th><th>Key</th><th>展示名</th><th>短名</th><th>说明</th><th>默认分辨率</th><th>默认比例</th></tr></thead>
          <tbody>{config.models.map((model, index) => <tr key={model.modelKey}>
            <td><button className="ss-link" onClick={() => move(index, -1)} disabled={index === 0}>↑</button> {model.sortOrder} <button className="ss-link" onClick={() => move(index, 1)} disabled={index === config.models.length - 1}>↓</button></td>
            <td><label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><span className="ss-switch"><input type="checkbox" aria-label={`${model.displayName}${model.enabled ? '已启用' : '已停用'}`} checked={model.enabled} onChange={event => mutate(index, 'enabled', event.target.checked)} /><span className="ss-slider" /></span><span>{model.enabled ? '已启用' : '已停用'}</span></label></td>
            <td><code>{model.modelKey}</code></td>
            <td><input className="ss-input" value={model.displayName} onChange={event => mutate(index, 'displayName', event.target.value)} /></td>
            <td><input className="ss-input" value={model.shortName} onChange={event => mutate(index, 'shortName', event.target.value)} /></td>
            <td><input className="ss-input" value={model.description} onChange={event => mutate(index, 'description', event.target.value)} /></td>
            <td><select className="ss-input" value={model.defaultResolution} onChange={event => mutate(index, 'defaultResolution', event.target.value)}><option>1K</option><option>2K</option><option>4K</option></select></td>
            <td><input className="ss-input" value={model.defaultAspectRatio} onChange={event => mutate(index, 'defaultAspectRatio', event.target.value)} /></td>
          </tr>)}</tbody>
        </table>
      </section>
      <section className="ss-card ss-card-pad" style={{ marginTop: 16 }}>
        <label><strong>修改原因（至少 4 个汉字）</strong><input className="ss-input" value={reason} onChange={event => setReason(event.target.value)} placeholder="例如：调整默认模型顺序" /></label>
        <div className="ss-toolbar" style={{ marginTop: 12 }}><button className="ss-btn primary" disabled={saving} onClick={save}><Icon name="save" size={16} />{saving ? '保存中…' : '保存并生效'}</button>{message && <span>{message}</span>}</div>
      </section>
    </div>
  );
}
