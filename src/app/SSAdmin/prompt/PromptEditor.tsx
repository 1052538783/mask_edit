'use client';

import { useMemo, useState } from 'react';
import { Badge, Icon, type IconName } from '../AdminUI';
import { renderPromptTemplate } from '../../../server/promptTemplate';

interface PromptAssemblyConfig {
  analysisRequestTemplate: string;
  generationRequestTemplate: string;
  referenceUsageTemplate: string;
  referenceItemTemplate: string;
  selectedOptionTemplate: string;
  customOptionTemplate: string;
}

interface PromptConfig {
  schemaVersion?: number;
  prompts: Record<string, string | string[]>;
  promptAssembly: PromptAssemblyConfig;
  optionGroups?: OptionGroup[];
  referenceSlots?: ReferenceSlot[];
}

type SelectionMode = 'single' | 'multiple';
type DisplayMode = 'button-grid' | 'chips' | 'select';

interface OptionItem {
  value: string;
  label: string;
  previewImage?: string;
  prompt: string;
  enabled: boolean;
  order: number;
}

interface OptionGroup {
  key: string;
  label: string;
  section: string;
  enabled: boolean;
  order: number;
  selectionMode: SelectionMode;
  displayMode: DisplayMode;
  allowCustom: boolean;
  customLabel: string;
  customPlaceholder: string;
  options: OptionItem[];
}

interface ReferenceSlot {
  key: string;
  label: string;
  enabled: boolean;
  required: boolean;
  order: number;
  uploadLabel: string;
  help: string;
  aiRole: string;
  allowUserNote: boolean;
  userNotePlaceholder: string;
  maxImages: number;
}

interface PromptHistorySummary {
  id: string;
  version: number;
  createdAt: string;
  source: 'seed' | 'save' | 'restore';
  summary: string;
  restoredFromVersion?: number;
  proPromptChars: number;
  proAnalysisPromptChars: number;
  optionCount: number;
  proPromptPreview: string;
  proAnalysisPromptPreview: string;
  authorId?: string;
  authorName?: string;
  reason?: string;
  copiedFromVersion?: number;
  status?: 'published' | 'rollback';
  variables?: string[];
  diff?: Array<{ path: string; before: unknown; after: unknown }>;
  config?: PromptConfig;
}

interface PromptEditorProps {
  initialConfig: PromptConfig;
  initialOptionGroups: OptionGroup[];
  initialReferenceSlots: ReferenceSlot[];
  initialHistory: PromptHistorySummary[];
  filePath: string;
  historyFilePath: string;
}

const PROMPT_KEYS = {
  pro: 'mask_edit.pro',
  proAnalysis: 'mask_edit.proAnalysis',
};

type TabKey = 'prompts' | 'assembly' | 'slots' | 'options' | 'history';

const TABS: { key: TabKey; label: string; icon: IconName; desc: string }[] = [
  { key: 'prompts', label: '主 Prompt & 元指令', icon: 'edit', desc: '编辑发给生图/分析模型的基础文本' },
  { key: 'assembly', label: 'Prompt 拼装', icon: 'settings', desc: '编辑完整请求模板、规则和动态片段格式' },
  { key: 'slots', label: '参考图槽位', icon: 'image', desc: '控制前端上传区域和参考图的 AI 用途说明' },
  { key: 'options', label: '拍摄风格', icon: 'sliders', desc: '管理前端可选择的拍摄风格及对应提示词' },
  { key: 'history', label: '版本历史', icon: 'clock', desc: '每次保存的快照，可回滚到任意版本' },
];

function promptValueToText(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value.join('\n') : typeof value === 'string' ? value : '';
}

function cloneConfig(config: PromptConfig): PromptConfig {
  return structuredClone(config);
}

function configWithGroups(config: PromptConfig, groups: OptionGroup[]): PromptConfig {
  return {
    ...config,
    schemaVersion: 3,
    optionGroups: groups,
  };
}

function configWithReferenceSlots(config: PromptConfig, slots: ReferenceSlot[]): PromptConfig {
  return {
    ...config,
    schemaVersion: 3,
    referenceSlots: [...slots].sort((left, right) => left.order - right.order),
  };
}

function sourceLabel(source: PromptHistorySummary['source']): string {
  if (source === 'seed') return '初始';
  if (source === 'restore') return '回滚';
  return '保存';
}

function sourceTone(source: PromptHistorySummary['source']): 'info' | 'warning' | 'success' {
  if (source === 'seed') return 'info';
  if (source === 'restore') return 'warning';
  return 'success';
}

export default function PromptEditor({ initialConfig, initialOptionGroups, initialReferenceSlots, initialHistory, filePath, historyFilePath }: PromptEditorProps) {
  const [config, setConfig] = useState<PromptConfig>(initialConfig);
  const [optionGroups, setOptionGroups] = useState<OptionGroup[]>(initialOptionGroups);
  const [referenceSlots, setReferenceSlots] = useState<ReferenceSlot[]>(initialReferenceSlots);
  const [history, setHistory] = useState<PromptHistorySummary[]>(initialHistory);
  const [activeTab, setActiveTab] = useState<TabKey>('prompts');
  const [activeGroupKey, setActiveGroupKey] = useState(initialOptionGroups[0]?.key || 'photoStyle');
  const [expandedSlot, setExpandedSlot] = useState<string | null>(initialReferenceSlots[0]?.key || null);
  const [expandedOption, setExpandedOption] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [copiedFromVersion, setCopiedFromVersion] = useState<number | undefined>(initialHistory[0]?.version);

  const proPrompt = promptValueToText(config.prompts[PROMPT_KEYS.pro]);
  const proAnalysisPrompt = promptValueToText(config.prompts[PROMPT_KEYS.proAnalysis]);
  const activeGroup = optionGroups.find(group => group.key === activeGroupKey) || optionGroups[0];
  const enabledSlotCount = useMemo(() => referenceSlots.filter(slot => slot.enabled).length, [referenceSlots]);

  function toast(tone: 'info' | 'success' | 'danger', text: string) {
    setMsg({ tone, text });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => setMsg(current => (current && current.text === text ? null : current)), 4000);
    }
  }

  function setPrompt(promptKey: string, value: string) {
    setConfig(current => {
      const next = cloneConfig(current);
      next.prompts[promptKey] = value.split('\n');
      return next;
    });
  }

  function setAssemblyField(field: keyof PromptAssemblyConfig, value: string) {
    setConfig(current => ({
      ...cloneConfig(current),
      schemaVersion: 3,
      promptAssembly: { ...current.promptAssembly, [field]: value },
    }));
  }

  function commitGroups(groups: OptionGroup[]) {
    const sortedGroups = groups.map(group => ({
      ...group,
      options: [...group.options].sort((left, right) => left.order - right.order),
    })).sort((left, right) => left.order - right.order);
    setOptionGroups(sortedGroups);
    setConfig(current => configWithGroups(cloneConfig(current), sortedGroups));
  }

  function commitReferenceSlots(slots: ReferenceSlot[]) {
    const sortedSlots = [...slots].sort((left, right) => left.order - right.order);
    setReferenceSlots(sortedSlots);
    setConfig(current => configWithReferenceSlots(cloneConfig(current), sortedSlots));
  }

  function mutateReferenceSlot(slotKey: string, mutate: (slot: ReferenceSlot) => ReferenceSlot) {
    commitReferenceSlots(referenceSlots.map(slot => slot.key === slotKey ? mutate(slot) : slot));
  }

  function mutateGroup(groupKey: string, mutate: (group: OptionGroup) => OptionGroup) {
    commitGroups(optionGroups.map(group => group.key === groupKey ? mutate(group) : group));
  }

  function mutateOption(groupKey: string, optionValue: string, mutate: (option: OptionItem) => OptionItem) {
    mutateGroup(groupKey, group => ({
      ...group,
      options: group.options.map(option => option.value === optionValue ? mutate(option) : option),
    }));
  }

  function addOption(groupKey: string) {
    mutateGroup(groupKey, group => {
      let index = 1;
      let key = `new_option_${index}`;
      while (group.options.some(option => option.value === key)) {
        index += 1;
        key = `new_option_${index}`;
      }
      const created: OptionItem = {
        value: key,
        label: `新选项 ${index}`,
        previewImage: '',
        prompt: '请在这里填写该选项对应的提示词片段。',
        enabled: true,
        order: (group.options.length + 1) * 10,
      };
      setExpandedOption(`${groupKey}:${key}`);
      return { ...group, options: [...group.options, created] };
    });
  }

  function deleteOption(groupKey: string, optionKey: string) {
    if (!confirm(`确认删除选项「${optionKey}」？保存后前端将不再展示该选项。`)) return;
    mutateGroup(groupKey, group => ({ ...group, options: group.options.filter(option => option.value !== optionKey) }));
  }

  function renameOption(groupKey: string, oldKey: string, newKey: string) {
    const key = newKey.trim();
    if (!key || key === oldKey) return;
    mutateGroup(groupKey, group => {
      if (group.options.some(option => option.value === key)) {
        toast('danger', `选项「${key}」已存在，不能重复。`);
        return group;
      }
      return {
        ...group,
        options: group.options.map(option => option.value === oldKey ? { ...option, value: key } : option),
      };
    });
  }

  function updateOptionField<K extends keyof OptionItem>(groupKey: string, optionKey: string, field: K, value: OptionItem[K]) {
    mutateOption(groupKey, optionKey, option => ({ ...option, [field]: value }));
  }

  async function save() {
    if ((changeReason.match(/[\u3400-\u9fff]/g)?.length || 0) < 4) {
      toast('danger', '保存前请填写至少 4 个汉字的修改原因。');
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch('/api/ssadmin/prompts', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ config, reason: changeReason, copiedFromVersion }),
      });
      const d = await r.json();
      if (!r.ok) {
        toast('danger', `保存失败：${d.message || r.status}`);
        return;
      }
      setConfig(d.config);
      setOptionGroups(d.optionGroups);
      if (Array.isArray(d.referenceSlots)) setReferenceSlots(d.referenceSlots);
      if (Array.isArray(d.history)) setHistory(d.history);
      setLastSavedAt(d.savedAt);
      setChangeReason('');
      setCopiedFromVersion(d.history?.[0]?.version);
      toast('success', '已保存。前端会在下一次刷新目录或请求预览时读取新配置。');
    } finally {
      setSaving(false);
    }
  }

  async function reload() {
    const r = await fetch('/api/ssadmin/prompts');
    const d = await r.json();
    if (r.ok) {
      setConfig(d.config);
      setOptionGroups(d.optionGroups);
      if (Array.isArray(d.referenceSlots)) setReferenceSlots(d.referenceSlots);
      if (Array.isArray(d.history)) setHistory(d.history);
      toast('info', '已重新加载当前配置文件。');
    } else {
      toast('danger', `重新加载失败：${d.message || r.status}`);
    }
  }

  async function restoreVersion(version: number) {
    if (!confirm(`确认回滚到 Prompt v${version}？当前未保存的编辑会被覆盖。`)) return;
    const reason = window.prompt('请输入恢复原因（至少 4 个汉字）：', '');
    if (reason === null) return;
    if ((reason.match(/[\u3400-\u9fff]/g)?.length || 0) < 4) {
      toast('danger', '恢复原因至少需包含 4 个汉字。');
      return;
    }
    setRestoringVersion(version);
    setMsg(null);
    try {
      const r = await fetch('/api/ssadmin/prompts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version, reason }),
      });
      const d = await r.json();
      if (!r.ok) {
        toast('danger', `回滚失败：${d.message || r.status}`);
        return;
      }
      setConfig(d.config);
      setOptionGroups(d.optionGroups);
      if (Array.isArray(d.referenceSlots)) setReferenceSlots(d.referenceSlots);
      if (Array.isArray(d.history)) setHistory(d.history);
      setLastSavedAt(d.savedAt);
      toast('success', `已回滚到 v${d.restoredFromVersion}，并生成新的当前版本。`);
    } finally {
      setRestoringVersion(null);
    }
  }

  function copyHistoricalVersion(entry: PromptHistorySummary) {
    if (!entry.config) {
      toast('danger', '该历史版本缺少完整快照，无法复制。');
      return;
    }
    const draft = cloneConfig(entry.config);
    setConfig(draft);
    setOptionGroups(draft.optionGroups || []);
    setReferenceSlots(draft.referenceSlots || []);
    setCopiedFromVersion(entry.version);
    setActiveTab('prompts');
    toast('info', `已从 v${entry.version} 复制为本地草稿，填写原因后可保存为新版本。`);
  }

  return (
    <div className="ssp-shell">
      <header className="ssp-header">
        <div className="ssp-header-titles">
          <h1 className="ssp-title">Prompt 配置中心</h1>
          <div className="ssp-meta">
            <span><Icon name="save" size={14} />&nbsp;{lastSavedAt ? `已保存 · ${new Date(lastSavedAt).toLocaleString('zh-CN')}` : '尚未保存本次会话'}</span>
            <span className="ssp-meta-dot">·</span>
            <span title={filePath}><Icon name="folder" size={14} />&nbsp;{filePath.split('/').pop()}</span>
          </div>
        </div>
        <div className="ssp-header-actions">
          <button className="ss-btn" onClick={reload}><Icon name="refresh" size={16} />重新加载</button>
          <button className="ss-btn primary" disabled={saving} onClick={save}>
            <Icon name="save" size={16} />{saving ? '保存中...' : '保存并生效'}
          </button>
        </div>
      </header>

      {msg && (
        <div className={`ssp-toast ssp-toast-${msg.tone}`} onClick={() => setMsg(null)}>
          <Icon name={msg.tone === 'danger' ? 'alert' : msg.tone === 'success' ? 'check' : 'info'} size={16} />
          <span>{msg.text}</span>
          <button className="ssp-toast-close" aria-label="关闭">×</button>
        </div>
      )}

      <nav className="ssp-tabs" role="tablist">
        {TABS.map(tab => (
          <button
            key={tab.key}
            className={`ssp-tab ${tab.key === activeTab ? 'active' : ''}`}
            role="tab"
            aria-selected={tab.key === activeTab}
            onClick={() => setActiveTab(tab.key)}
          >
            <Icon name={tab.icon} size={16} />
            <span className="ssp-tab-label">{tab.label}</span>
            <span className="ssp-tab-desc">{tab.desc}</span>
          </button>
        ))}
      </nav>

      <section className="ssp-card" style={{ margin: '14px 0', padding: 16 }}>
        <label className="ssp-field full">
          <span className="ssp-field-label">修改原因（必填，至少 4 个汉字）{copiedFromVersion ? ` · 草稿复制自 v${copiedFromVersion}` : ''}</span>
          <span className="ssp-field-body"><input className="ss-input" value={changeReason} onChange={event => setChangeReason(event.target.value)} placeholder="例如：优化场景一致性要求" /></span>
        </label>
      </section>

      <div className="ssp-body">
        {activeTab === 'prompts' && (
          <PromptsPanel
            proPrompt={proPrompt}
            proAnalysisPrompt={proAnalysisPrompt}
            onChangePro={value => setPrompt(PROMPT_KEYS.pro, value)}
            onChangeProAnalysis={value => setPrompt(PROMPT_KEYS.proAnalysis, value)}
          />
        )}
        {activeTab === 'assembly' && (
          <AssemblyPanel
            assembly={config.promptAssembly}
            proPrompt={proPrompt}
            proAnalysisPrompt={proAnalysisPrompt}
            slots={referenceSlots}
            onChange={setAssemblyField}
          />
        )}
        {activeTab === 'slots' && (
          <ReferenceSlotsPanel
            slots={referenceSlots}
            enabledCount={enabledSlotCount}
            expandedSlot={expandedSlot}
            onToggle={key => setExpandedSlot(current => current === key ? null : key)}
            onMutate={mutateReferenceSlot}
          />
        )}
        {activeTab === 'options' && (
          <OptionsPanel
            groups={optionGroups}
            activeGroup={activeGroup}
            onSelectGroup={setActiveGroupKey}
            onMutateGroup={mutateGroup}
            onAddOption={addOption}
            onDeleteOption={deleteOption}
            onRenameOption={renameOption}
            onUpdateField={updateOptionField}
            expandedOption={expandedOption}
            onToggleOption={key => setExpandedOption(current => current === key ? null : key)}
          />
        )}
        {activeTab === 'history' && (
          <HistoryPanel
            history={history}
            historyFilePath={historyFilePath}
            restoringVersion={restoringVersion}
            onRestore={restoreVersion}
            onCopy={copyHistoricalVersion}
          />
        )}
      </div>
    </div>
  );
}

function PromptsPanel({ proPrompt, proAnalysisPrompt, onChangePro, onChangeProAnalysis }: {
  proPrompt: string;
  proAnalysisPrompt: string;
  onChangePro: (v: string) => void;
  onChangeProAnalysis: (v: string) => void;
}) {
  return (
    <div className="ssp-panel">
      <PromptCard
        title="主 Prompt"
        badge={PROMPT_KEYS.pro}
        value={proPrompt}
        onChange={onChangePro}
        minHeight={320}
        hint="生图请求最终使用的基础提示词。分析模型失败时会直接把它作为静态模板送去生图。"
      />
      <PromptCard
        title="AI 撰写提示词（元指令）"
        badge={PROMPT_KEYS.proAnalysis}
        value={proAnalysisPrompt}
        onChange={onChangeProAnalysis}
        minHeight={260}
        hint={<>生图前会把「这段元指令 + 当前主 Prompt + 参考图用途 + 已选专业选项 + 用户补充」一起发给「模型渠道配置」里配置的分析模型（按兜底顺序，首选失败自动换下一个），由它撰写完整六段提示词。此处只写指导语气/要求，无需重复主模板。</>}
      />
      <div className="ssp-inline-tips">
        <div><Icon name="info" size={14} />&nbsp;修改后需要点右上角「保存并生效」；未保存时切换 Tab 编辑仍会保留。</div>
        <div><Icon name="info" size={14} />&nbsp;每次保存都会写一份版本快照到「版本历史」，可随时回滚。</div>
      </div>
    </div>
  );
}

function PromptCard({ title, badge, value, onChange, minHeight, hint }: {
  title: string;
  badge: string;
  value: string;
  onChange: (v: string) => void;
  minHeight: number;
  hint?: React.ReactNode;
}) {
  return (
    <section className="ssp-card">
      <header className="ssp-card-head">
        <div>
          <h2 className="ssp-card-title">{title}</h2>
          {hint && <div className="ssp-card-hint">{hint}</div>}
        </div>
        <div className="ssp-card-meta">
          <Badge tone="info">{badge}</Badge>
          <span className="ssp-char-count">{value.length.toLocaleString('en-US')} 字</span>
        </div>
      </header>
      <textarea
        className="ss-textarea ssp-textarea"
        style={{ minHeight }}
        value={value}
        onChange={event => onChange(event.target.value)}
        spellCheck={false}
      />
    </section>
  );
}

const ASSEMBLY_FIELDS: { key: keyof PromptAssemblyConfig; title: string; variables: string; hint: string; minHeight: number }[] = [
  { key: 'analysisRequestTemplate', title: '分析模型完整请求模板', variables: 'metaInstruction, basePrompt, referenceUsage, selectedOptions, customOptions, userNote', hint: '最终发送给 gemini-3.1-flash-lite 的文本。可使用 {{#if variable}}...{{/if}} 控制可选区块。', minHeight: 320 },
  { key: 'generationRequestTemplate', title: '生图模型完整请求模板', variables: 'prompt, referenceUsage, aspectRatio, outputSize, outputSpec, resolution', hint: '分析模型输出或静态 Prompt 进入生图模型前的最终拼装方式。', minHeight: 180 },
  { key: 'referenceUsageTemplate', title: '参考图用途汇总模板', variables: 'referenceItems', hint: '负责组合逐图用途；产品和场景要求请统一写在主 Prompt 中。', minHeight: 180 },
  { key: 'referenceItemTemplate', title: '单张参考图模板', variables: 'index, slotLabel, slotKey, role, userNote', hint: '每张参考图都会按此格式渲染；主图和场景图不再有源码特殊处理。', minHeight: 180 },
  { key: 'selectedOptionTemplate', title: '已选预设选项格式', variables: 'groupKey, groupLabel, optionKey, optionPrompt', hint: '每个后台预设选项进入分析模型时的单行格式。', minHeight: 100 },
  { key: 'customOptionTemplate', title: '用户自定义选项格式', variables: 'groupKey, groupLabel, customText', hint: '用户选择“其他”并填写内容时的单行格式。', minHeight: 100 },
];

function AssemblyPanel({ assembly, proPrompt, proAnalysisPrompt, slots, onChange }: {
  assembly: PromptAssemblyConfig;
  proPrompt: string;
  proAnalysisPrompt: string;
  slots: ReferenceSlot[];
  onChange: (field: keyof PromptAssemblyConfig, value: string) => void;
}) {
  const preview = useMemo(() => {
    const enabledSlots = slots.filter(slot => slot.enabled).slice(0, 3);
    const referenceItems = enabledSlots.map((slot, index) => renderPromptTemplate(assembly.referenceItemTemplate, {
      index: index + 1,
      slotLabel: slot.label,
      slotKey: slot.key,
      role: slot.aiRole,
      userNote: slot.allowUserNote && index === 0 ? '（示例）用户对该参考图的补充说明' : '',
    })).join('\n');
    const referenceUsage = renderPromptTemplate(assembly.referenceUsageTemplate, {
      referenceItems,
    });
    return renderPromptTemplate(assembly.analysisRequestTemplate, {
      metaInstruction: proAnalysisPrompt,
      basePrompt: proPrompt,
      referenceUsage,
      selectedOptions: '（示例）后台选项提示词会按“已选预设选项格式”插入这里',
      customOptions: '',
      userNote: '',
    });
  }, [assembly, proAnalysisPrompt, proPrompt, slots]);

  return (
    <div className="ssp-panel">
      <section className="ssp-panel-head">
        <div>
          <h2 className="ssp-card-title">Prompt 拼装规则</h2>
          <div className="ssp-card-hint">这里控制运行时新增的全部文本。源码只替换变量，不再包含主图、场景或一致性业务文案。</div>
        </div>
        <Badge tone="success">全部可编辑</Badge>
      </section>

      {ASSEMBLY_FIELDS.map(field => (
        <PromptCard
          key={field.key}
          title={field.title}
          badge={field.key}
          value={assembly[field.key]}
          onChange={value => onChange(field.key, value)}
          minHeight={field.minHeight}
          hint={<>{field.hint}<br />可用变量：<code>{field.variables}</code></>}
        />
      ))}

      <section className="ssp-card">
        <header className="ssp-card-head">
          <div>
            <h2 className="ssp-card-title">分析模型输入预览</h2>
            <div className="ssp-card-hint">使用当前未保存配置和已启用参考图槽位生成；实际任务中的选项、用户补充和图片内容会动态替换。</div>
          </div>
          <Badge tone="info">即时预览</Badge>
        </header>
        <pre className="ss-code ss-logs-prompt-box" style={{ whiteSpace: 'pre-wrap', maxHeight: 620, overflow: 'auto' }}>{preview || '当前模板渲染结果为空'}</pre>
      </section>
    </div>
  );
}

function ReferenceSlotsPanel({ slots, enabledCount, expandedSlot, onToggle, onMutate }: {
  slots: ReferenceSlot[];
  enabledCount: number;
  expandedSlot: string | null;
  onToggle: (key: string) => void;
  onMutate: (slotKey: string, mutate: (slot: ReferenceSlot) => ReferenceSlot) => void;
}) {
  return (
    <div className="ssp-panel">
      <section className="ssp-panel-head">
        <div>
          <h2 className="ssp-card-title">参考图槽位</h2>
          <div className="ssp-card-hint">前端上传区按顺序渲染，禁用的槽位会同时从前端和 AI 分析输入中隐藏。</div>
        </div>
        <div className="ssp-panel-head-actions">
          <Badge tone="success">已启用 {enabledCount} / {slots.length}</Badge>
        </div>
      </section>

      <div className="ssp-slot-list">
        {slots.map(slot => {
          const expanded = expandedSlot === slot.key;
          return (
            <article key={slot.key} className={`ssp-slot ${expanded ? 'expanded' : ''} ${slot.enabled ? '' : 'disabled'}`}>
              <button
                type="button"
                className="ssp-slot-summary"
                onClick={() => onToggle(slot.key)}
                aria-expanded={expanded}
              >
                <div className="ssp-slot-summary-main">
                  <span className="ssp-slot-order">{slot.order}</span>
                  <div className="ssp-slot-summary-titles">
                    <div className="ssp-slot-name">
                      {slot.label}
                      <code className="ssp-slot-key">{slot.key}</code>
                    </div>
                    <div className="ssp-slot-badges">
                      {slot.enabled ? <Badge tone="success">启用</Badge> : <Badge tone="danger">禁用</Badge>}
                      {slot.required && <Badge tone="warning">必传</Badge>}
                      {slot.allowUserNote && <Badge tone="info">可补充用途</Badge>}
                    </div>
                  </div>
                </div>
                <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={18} />
              </button>

              {expanded && (
                <div className="ssp-slot-body">
                  <div className="ssp-slot-section">
                    <div className="ssp-section-title">前端展示</div>
                    <div className="ssp-field-grid">
                      <Field label="名称">
                        <input className="ss-input" value={slot.label} onChange={e => onMutate(slot.key, s => ({ ...s, label: e.target.value }))} />
                      </Field>
                      <Field label="上传按钮文案">
                        <input className="ss-input" value={slot.uploadLabel} onChange={e => onMutate(slot.key, s => ({ ...s, uploadLabel: e.target.value }))} />
                      </Field>
                      <Field label="排序">
                        <input className="ss-input" type="number" value={slot.order} onChange={e => onMutate(slot.key, s => ({ ...s, order: Number(e.target.value) || 0 }))} />
                      </Field>
                      <Field label="最多上传张数">
                        <input className="ss-input" type="number" min={1} max={8} value={slot.maxImages || 1} onChange={e => onMutate(slot.key, s => ({ ...s, maxImages: Math.min(8, Math.max(1, Number(e.target.value) || 1)) }))} />
                      </Field>
                      <Field label="开关">
                        <div className="ssp-switch-row">
                          <SwitchLabel checked={slot.enabled} onChange={v => onMutate(slot.key, s => ({ ...s, enabled: v }))}>启用</SwitchLabel>
                          <SwitchLabel checked={slot.required} onChange={v => onMutate(slot.key, s => ({ ...s, required: v }))}>必传</SwitchLabel>
                        </div>
                      </Field>
                      <Field label="前端提示" fullWidth>
                        <textarea className="ss-textarea" style={{ minHeight: 64 }} value={slot.help} onChange={e => onMutate(slot.key, s => ({ ...s, help: e.target.value }))} />
                      </Field>
                    </div>
                  </div>

                  <div className="ssp-slot-section">
                    <div className="ssp-section-title">AI 使用说明</div>
                    <div className="ssp-field-grid">
                      <Field label="AI 用途说明" fullWidth>
                        <textarea className="ss-textarea" style={{ minHeight: 96 }} value={slot.aiRole} onChange={e => onMutate(slot.key, s => ({ ...s, aiRole: e.target.value }))} />
                        <div className="ssp-field-hint">发给分析模型/生图模型时，会作为「参考图 N：用途」写入 Prompt。</div>
                      </Field>
                    </div>
                  </div>

                  <div className="ssp-slot-section">
                    <div className="ssp-section-title">用户补充</div>
                    <div className="ssp-field-grid">
                      <Field label="允许用户补充">
                        <SwitchLabel checked={slot.allowUserNote} onChange={v => onMutate(slot.key, s => ({ ...s, allowUserNote: v }))}>前端显示用途输入框</SwitchLabel>
                      </Field>
                      <Field label="占位文案">
                        <input className="ss-input" value={slot.userNotePlaceholder} onChange={e => onMutate(slot.key, s => ({ ...s, userNotePlaceholder: e.target.value }))} disabled={!slot.allowUserNote} />
                      </Field>
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}
        {slots.length === 0 && <div className="ssp-empty">当前未配置任何参考图槽位。</div>}
      </div>
    </div>
  );
}

function OptionsPanel({ groups, activeGroup, onSelectGroup, onMutateGroup, onAddOption, onDeleteOption, onRenameOption, onUpdateField, expandedOption, onToggleOption }: {
  groups: OptionGroup[];
  activeGroup: OptionGroup | undefined;
  onSelectGroup: (key: string) => void;
  onMutateGroup: (key: string, mutate: (group: OptionGroup) => OptionGroup) => void;
  onAddOption: (key: string) => void;
  onDeleteOption: (groupKey: string, optionKey: string) => void;
  onRenameOption: (groupKey: string, oldKey: string, newKey: string) => void;
  onUpdateField: <K extends keyof OptionItem>(groupKey: string, optionKey: string, field: K, value: OptionItem[K]) => void;
  expandedOption: string | null;
  onToggleOption: (key: string) => void;
}) {
  return (
    <div className="ssp-panel ssp-panel-options">
      <aside className="ssp-options-nav">
        <div className="ssp-options-nav-head">选项分组</div>
        <div className="ssp-options-nav-list">
          {groups.map(group => (
            <button
              key={group.key}
              className={`ssp-options-nav-item ${activeGroup?.key === group.key ? 'active' : ''}`}
              onClick={() => onSelectGroup(group.key)}
            >
              <div className="ssp-options-nav-main">
                <span className={`ssp-dot ${group.enabled ? '' : 'off'}`} />
                <span className="ssp-options-nav-name">{group.label}</span>
              </div>
              <span className="ssp-options-nav-count">{group.options.length}</span>
            </button>
          ))}
        </div>
      </aside>

      <div className="ssp-options-main">
        {activeGroup ? (
          <>
            <section className="ssp-card">
              <header className="ssp-card-head">
                <div>
                  <h2 className="ssp-card-title">{activeGroup.label} · 分组设置</h2>
                  <div className="ssp-card-hint">Key: <code>{activeGroup.key}</code>；空分组或禁用分组会从前端隐藏。</div>
                </div>
              </header>
              <div className="ssp-field-grid ssp-field-grid-tight">
                <Field label="前端名称">
                  <input className="ss-input" value={activeGroup.label} onChange={e => onMutateGroup(activeGroup.key, g => ({ ...g, label: e.target.value }))} />
                </Field>
                <Field label="拼接段落">
                  <input className="ss-input" value={activeGroup.section} onChange={e => onMutateGroup(activeGroup.key, g => ({ ...g, section: e.target.value }))} />
                </Field>
                <Field label="排序">
                  <input className="ss-input" type="number" value={activeGroup.order} onChange={e => onMutateGroup(activeGroup.key, g => ({ ...g, order: Number(e.target.value) || 0 }))} />
                </Field>
                <Field label="选择方式">
                  <select className="ss-input" value={activeGroup.selectionMode} onChange={e => onMutateGroup(activeGroup.key, g => ({ ...g, selectionMode: e.target.value as SelectionMode }))}>
                    <option value="single">单选</option>
                    <option value="multiple">多选</option>
                  </select>
                </Field>
                <Field label="展示方式">
                  <select className="ss-input" value={activeGroup.displayMode} onChange={e => onMutateGroup(activeGroup.key, g => ({ ...g, displayMode: e.target.value as DisplayMode }))}>
                    <option value="button-grid">按钮网格</option>
                    <option value="chips">紧凑标签</option>
                    <option value="select">下拉选择</option>
                  </select>
                </Field>
                <Field label="启用">
                  <SwitchLabel checked={activeGroup.enabled} onChange={v => onMutateGroup(activeGroup.key, g => ({ ...g, enabled: v }))}>前端展示该分组</SwitchLabel>
                </Field>
                <Field label="允许自定义">
                  <SwitchLabel checked={activeGroup.allowCustom} onChange={v => onMutateGroup(activeGroup.key, g => ({ ...g, allowCustom: v }))}>显示「其他」输入</SwitchLabel>
                </Field>
                <Field label="「其他」按钮文案">
                  <input className="ss-input" value={activeGroup.customLabel} onChange={e => onMutateGroup(activeGroup.key, g => ({ ...g, customLabel: e.target.value }))} disabled={!activeGroup.allowCustom} />
                </Field>
                <Field label="「其他」占位" fullWidth>
                  <input className="ss-input" value={activeGroup.customPlaceholder} onChange={e => onMutateGroup(activeGroup.key, g => ({ ...g, customPlaceholder: e.target.value }))} disabled={!activeGroup.allowCustom} />
                </Field>
              </div>
            </section>

            <section className="ssp-card">
              <header className="ssp-card-head">
                <div>
                  <h2 className="ssp-card-title">选项列表</h2>
                  <div className="ssp-card-hint">点击行展开编辑详细提示词；选项值是前端提交给服务端的 key，需要保持唯一。</div>
                </div>
                <button className="ss-btn primary" onClick={() => onAddOption(activeGroup.key)}><Icon name="plus" size={16} />新增选项</button>
              </header>

              <div className="ssp-option-table">
                <div className="ssp-option-row ssp-option-head">
                  <span className="col-order">排序</span>
                  <span className="col-value">选项值</span>
                  <span className="col-label">按钮显示</span>
                  <span className="col-toggle">启用</span>
                  <span className="col-actions" />
                </div>
                {activeGroup.options.map(option => {
                  const rowKey = `${activeGroup.key}:${option.value}`;
                  const isOpen = expandedOption === rowKey;
                  return (
                    <div key={rowKey} className={`ssp-option-item ${isOpen ? 'expanded' : ''}`}>
                      <div className="ssp-option-row">
                        <input
                          className="ss-input ssp-cell-input col-order"
                          type="number"
                          value={option.order}
                          onChange={e => onUpdateField(activeGroup.key, option.value, 'order', Number(e.target.value) || 0)}
                        />
                        <input
                          className="ss-input ssp-cell-input col-value"
                          defaultValue={option.value}
                          onBlur={e => onRenameOption(activeGroup.key, option.value, e.target.value)}
                        />
                        <input
                          className="ss-input ssp-cell-input col-label"
                          value={option.label}
                          onChange={e => onUpdateField(activeGroup.key, option.value, 'label', e.target.value)}
                        />
                        <div className="col-toggle">
                          <SwitchLabel checked={option.enabled} onChange={v => onUpdateField(activeGroup.key, option.value, 'enabled', v)}>展示</SwitchLabel>
                        </div>
                        <div className="col-actions">
                          <button className="ss-btn" onClick={() => onToggleOption(rowKey)}>
                            <Icon name={isOpen ? 'chevronUp' : 'chevronDown'} size={16} />
                            {isOpen ? '收起' : '编辑'}
                          </button>
                          <button className="ss-btn danger" onClick={() => onDeleteOption(activeGroup.key, option.value)}>
                            <Icon name="trash" size={16} />
                          </button>
                        </div>
                      </div>
                      {isOpen && (
                        <div className="ssp-option-detail">
                          <Field label="提示词片段" fullWidth>
                            <textarea
                              className="ss-textarea"
                              style={{ minHeight: 140 }}
                              value={option.prompt}
                              onChange={e => onUpdateField(activeGroup.key, option.value, 'prompt', e.target.value)}
                            />
                          </Field>
                          {activeGroup.key === 'photoStyle' && (
                            <Field label="预览图 URL" fullWidth>
                              <input
                                className="ss-input"
                                value={option.previewImage || ''}
                                placeholder="鼠标悬停时展示，例如 /style-previews/xxx.jpg"
                                onChange={e => onUpdateField(activeGroup.key, option.value, 'previewImage', e.target.value)}
                              />
                            </Field>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {activeGroup.options.length === 0 && <div className="ssp-empty">该分组暂无选项，点右上角「新增选项」添加。</div>}
              </div>
            </section>
          </>
        ) : (
          <div className="ssp-empty">请选择左侧任一分组开始编辑。</div>
        )}
      </div>
    </div>
  );
}

function HistoryPanel({ history, historyFilePath, restoringVersion, onRestore, onCopy }: {
  history: PromptHistorySummary[];
  historyFilePath: string;
  restoringVersion: number | null;
  onRestore: (version: number) => void;
  onCopy: (entry: PromptHistorySummary) => void;
}) {
  return (
    <div className="ssp-panel">
      <section className="ssp-panel-head">
        <div>
          <h2 className="ssp-card-title">版本历史</h2>
          <div className="ssp-card-hint">每次保存都会生成一份快照；回滚会把该版本重新写为最新版本，不会破坏历史。</div>
        </div>
        <div className="ssp-panel-head-actions">
          <span className="ssp-meta" title={historyFilePath}><Icon name="folder" size={14} />&nbsp;{historyFilePath.split('/').pop()}</span>
        </div>
      </section>

      <ol className="ssp-timeline">
        {history.map((entry, index) => (
          <li key={entry.id} className={`ssp-timeline-item ${index === 0 ? 'current' : ''}`}>
            <span className="ssp-timeline-dot" />
            <div className="ssp-timeline-card">
              <div className="ssp-timeline-head">
                <div className="ssp-timeline-titles">
                  <strong>v{entry.version}</strong>
                  <Badge tone={sourceTone(entry.source)}>{sourceLabel(entry.source)}</Badge>
                  {index === 0 && <Badge tone="success">当前</Badge>}
                  {entry.restoredFromVersion && <span className="ssp-timeline-note">回滚自 v{entry.restoredFromVersion}</span>}
                </div>
                <div className="ssp-timeline-actions">
                  <span className="ssp-timeline-time">{new Date(entry.createdAt).toLocaleString('zh-CN')}</span>
                  <button className="ss-btn" onClick={() => onCopy(entry)}><Icon name="copy" size={14} />复制为草稿</button>
                  {index !== 0 && (
                    <button className="ss-btn" disabled={restoringVersion === entry.version} onClick={() => onRestore(entry.version)}>
                      <Icon name="refresh" size={14} />{restoringVersion === entry.version ? '回滚中' : '回滚到此版本'}
                    </button>
                  )}
                </div>
              </div>
              <div className="ssp-timeline-summary">{entry.summary}</div>
              <div className="ssp-timeline-summary">作者：{entry.authorName || '系统'}{entry.authorId ? `（${entry.authorId}）` : ''} · 原因：{entry.reason || '历史数据未记录'} · 状态：{entry.status || sourceLabel(entry.source)}</div>
              {!!entry.variables?.length && <div className="ssp-timeline-summary">变量：{entry.variables.map(variable => `{{${variable}}}`).join('、')}</div>}
              <div className="ssp-timeline-preview">
                <div><span className="label">主 Prompt</span><span>{entry.proPromptPreview || '空'}</span></div>
                <div><span className="label">元指令</span><span>{entry.proAnalysisPromptPreview || '空'}</span></div>
              </div>
              <details className="ssp-timeline-summary">
                <summary>查看完整内容与变更 diff</summary>
                <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 420, overflow: 'auto' }}>{JSON.stringify({ diff: entry.diff || [], config: entry.config || null }, null, 2)}</pre>
              </details>
            </div>
          </li>
        ))}
        {history.length === 0 && <li className="ssp-empty">暂无版本记录。</li>}
      </ol>
    </div>
  );
}

function Field({ label, children, fullWidth }: { label: string; children: React.ReactNode; fullWidth?: boolean }) {
  return (
    <label className={`ssp-field ${fullWidth ? 'full' : ''}`}>
      <span className="ssp-field-label">{label}</span>
      <span className="ssp-field-body">{children}</span>
    </label>
  );
}

function SwitchLabel({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className={`ssp-switch ${checked ? 'on' : ''}`}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="ssp-switch-track"><span className="ssp-switch-thumb" /></span>
      <span className="ssp-switch-text">{children}</span>
    </label>
  );
}
