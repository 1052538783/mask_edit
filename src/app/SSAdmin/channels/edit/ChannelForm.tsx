'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { ChannelConfig, ChannelConfigFile, InputForm } from '../../../../server/config/schema';
import { Badge, Icon, InfoBar } from '../../AdminUI';

const inputForms: { key: InputForm; label: string }[] = [
  { key: 'text', label: '文生图' },
  { key: 'file', label: '图生图' },
  { key: 'multipart', label: 'multipart' },
  { key: 'base64', label: 'base64' },
  { key: 'url', label: 'URL输入' },
];

function makeEmptyChannel(order: number): ChannelConfig {
  return {
    id: '',
    provider: '',
    providerDisplayName: '',
    frontendName: '',
    realModel: '',
    baseURL: '',
    apiKeyEnv: '',
    enabled: true,
    isDefault: false,
    order,
    timeoutMs: 60000,
    maxRetries: 2,
    inputForms: ['text', 'file', 'multipart'],
    outputFormats: ['png', 'jpeg', 'webp'],
    supportsSmartRatio: true,
    note: '',
    costDescription: '',
    disabledReason: '',
  };
}

export default function ChannelForm() {
  const params = useSearchParams();
  const router = useRouter();
  const initialFamily = params.get('family') || 'gpt-image-2';
  const editId = params.get('id') || '';
  const [config, setConfig] = useState<ChannelConfigFile | null>(null);
  const [familyKey, setFamilyKey] = useState(initialFamily);
  const [channel, setChannel] = useState<ChannelConfig | null>(null);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    async function load() {
      const r = await fetch('/api/ssadmin/config');
      if (!r.ok) { setMsg('未授权或加载失败'); return; }
      const d = await r.json();
      const loaded = d.config as ChannelConfigFile;
      const selectedFamily = loaded.families[initialFamily] ? initialFamily : Object.keys(loaded.families)[0];
      const existing = editId ? loaded.families[selectedFamily]?.channels.find(item => item.id === editId) : null;
      setConfig(loaded);
      setFamilyKey(selectedFamily);
      setChannel(structuredClone(existing || makeEmptyChannel((loaded.families[selectedFamily]?.channels.length || 0) + 1)));
    }
    load();
  }, [editId, initialFamily]);

  const families = useMemo(() => config ? Object.keys(config.families) : [], [config]);
  const endpointPreview = familyKey === 'gpt-image-2'
    ? '有参考图：POST {BaseURL}/images/edits（multipart image[]）；无参考图：POST {BaseURL}/images/generations'
    : `POST ${channel?.baseURL || '{BaseURL}'} （由渠道适配器按模型契约组装）`;

  function patch(field: keyof ChannelConfig, value: string | number | boolean | InputForm[]) {
    setChannel(current => current ? { ...current, [field]: value } : current);
  }

  function toggleInputForm(form: InputForm) {
    setChannel(current => {
      if (!current) return current;
      const exists = current.inputForms.includes(form);
      return {
        ...current,
        inputForms: exists ? current.inputForms.filter(item => item !== form) : [...current.inputForms, form],
      };
    });
  }

  async function save() {
    if (!config || !channel) return;
    if (!familyKey || !config.families[familyKey]) { setMsg('请选择有效模型族'); return; }
    if (!channel.id || !channel.provider || !channel.providerDisplayName || !channel.frontendName || !channel.realModel || !channel.baseURL || !channel.apiKeyEnv) {
      setMsg('请填写所有必填字段');
      return;
    }

    const next = structuredClone(config);
    const channels = next.families[familyKey].channels;
    const index = editId ? channels.findIndex(item => item.id === editId) : -1;
    const duplicate = channels.some((item, i) => item.id === channel.id && i !== index);
    if (duplicate) { setMsg(`供应商ID ${channel.id} 已存在`); return; }

    if (index >= 0) channels[index] = channel;
    else channels.push({ ...channel, order: channels.length + 1 });
    channels.forEach((item, i) => { item.order = i + 1; });

    setSaving(true);
    setMsg('');
    try {
      const r = await fetch('/api/ssadmin/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config: next, reason }) });
      const d = await r.json();
      if (!r.ok) {
        setMsg(`保存失败：${d.message}`);
      } else {
        router.push('/SSAdmin/channels');
      }
    } finally {
      setSaving(false);
    }
  }

  if (!config || !channel) return <div className="ss-card ss-card-pad">{msg || '加载中...'}</div>;

  return (
    <div>
      <div className="ss-page-head">
        <h1 className="ss-page-title">渠道新增 / 编辑</h1>
        <div className="ss-toolbar">
          <Link className="ss-btn" href="/SSAdmin/channels">取消</Link>
          <button className="ss-btn primary" onClick={save} disabled={saving}><Icon name="save" size={18} />{saving ? '保存中...' : '保存'}</button>
        </div>
      </div>

      <div className="ss-two-col" style={{ alignItems: 'start' }}>
        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">基础信息</h2>
          <div className="ss-form-grid">
            <label className="ss-label">所属模型族 <span className="required">*</span></label>
            <select className="ss-select" value={familyKey} onChange={e => setFamilyKey(e.target.value)} disabled={Boolean(editId)}>
              {families.map(family => <option key={family} value={family}>{family}</option>)}
            </select>
            <label className="ss-label">供应商ID <span className="required">*</span></label>
            <input className="ss-input" value={channel.id} onChange={e => patch('id', e.target.value)} placeholder="供应商唯一标识" disabled={Boolean(editId)} />
            <label className="ss-label">供应商名称 <span className="required">*</span></label>
            <input className="ss-input" value={channel.providerDisplayName} onChange={e => patch('providerDisplayName', e.target.value)} placeholder="后台展示名称" />
            <label className="ss-label">前端展示名称 <span className="required">*</span></label>
            <input className="ss-input" value={channel.frontendName} onChange={e => patch('frontendName', e.target.value)} placeholder="前端模型展示名称" />
            <label className="ss-label">实际模型名 <span className="required">*</span></label>
            <input className="ss-input" value={channel.realModel} onChange={e => patch('realModel', e.target.value)} placeholder="供应商实际模型名" />
            <label className="ss-label">接口地址 / BaseURL <span className="required">*</span></label>
            <input className="ss-input" value={channel.baseURL} onChange={e => patch('baseURL', e.target.value)} placeholder="供应商接口 BaseURL" />
            <label className="ss-label">API Key 环境变量名 <span className="required">*</span></label>
            <input className="ss-input" value={channel.apiKeyEnv} onChange={e => patch('apiKeyEnv', e.target.value)} placeholder="环境变量名，不填写明文 Key" />
            <label className="ss-label">备注</label>
            <textarea className="ss-textarea" value={channel.note} onChange={e => patch('note', e.target.value)} placeholder="请输入备注（可选）" maxLength={200} />
            <label className="ss-label">成本说明</label>
            <input className="ss-input" value={channel.costDescription || ''} onChange={e => patch('costDescription', e.target.value)} placeholder="例如：2K 约 0.2 元/张（以合同为准）" />
            <label className="ss-label">修改原因 <span className="required">*</span></label>
            <input className="ss-input" value={reason} onChange={e => setReason(e.target.value)} placeholder="至少 4 个汉字" />
          </div>
          <div className="ss-info" style={{ marginTop: 16 }}>后台只保存 API Key 的环境变量名，实际密钥从服务端环境变量读取，不写入渠道配置文件。</div>
        </section>

        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">能力与输入方式</h2>
          <div className="ss-grid">
            {inputForms.map(item => (
              <label key={item.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 40, borderBottom: '1px dashed #e2e8f0' }}>
                <span>{item.label}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" checked={channel.inputForms.includes(item.key)} onChange={() => toggleInputForm(item.key)} />
                  支持
                </span>
              </label>
            ))}
          </div>
          <div className="ss-divider" />
          <h2 className="ss-card-title">运行预览</h2>
          <dl className="ss-kv">
            <dt>当前模型族</dt><dd><Badge tone="info">{familyKey}</Badge></dd>
            <dt>请求示例</dt><dd><Badge tone="info">POST {endpointPreview}</Badge></dd>
            <dt>预计调用顺序</dt><dd><Badge tone="neutral">本渠道</Badge></dd>
          </dl>
          <pre className="ss-code" style={{ marginTop: 12 }}>{JSON.stringify({
            modelFamily: familyKey,
            providerId: channel.id || '{providerId}',
            model: channel.realModel || '{model}',
            baseUrl: channel.baseURL || '{BaseURL}',
            timeout: channel.timeoutMs / 1000,
            retries: channel.maxRetries,
            taskTimeout: Math.round(channel.timeoutMs / 60000),
          }, null, 2)}</pre>
        </section>
      </div>

      <section className="ss-card ss-card-pad" style={{ marginTop: 18 }}>
        <h2 className="ss-card-title">请求策略</h2>
        <div className="ss-three-col">
          <label className="ss-label">超时(秒) <input className="ss-input" type="number" min={1} style={{ marginTop: 8 }} value={Math.round(channel.timeoutMs / 1000)} onChange={e => patch('timeoutMs', Number(e.target.value || 0) * 1000)} /></label>
          <label className="ss-label">最大重试次数 <input className="ss-input" type="number" min={0} style={{ marginTop: 8 }} value={channel.maxRetries} onChange={e => patch('maxRetries', Number(e.target.value || 0))} /></label>
          <label className="ss-label">任务超时(分钟) <input className="ss-input" type="number" min={1} style={{ marginTop: 8 }} value={Math.max(1, Math.round(channel.timeoutMs / 60000))} onChange={e => patch('timeoutMs', Number(e.target.value || 0) * 60000)} /></label>
        </div>
        <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span className="ss-switch"><input type="checkbox" checked={channel.enabled} onChange={e => patch('enabled', e.target.checked)} /><span className="ss-slider" /></span>启用该渠道</label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span className="ss-switch"><input type="checkbox" checked={channel.supportsSmartRatio} onChange={e => patch('supportsSmartRatio', e.target.checked)} /><span className="ss-slider" /></span>启用智能比例</label>
        </div>
      </section>

      {msg && <InfoBar>{msg}</InfoBar>}
    </div>
  );
}
