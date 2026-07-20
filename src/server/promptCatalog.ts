import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJsonConfigFile } from './standaloneApiConfig';
import { atomicWriteJson, DATA_DIR, readJsonFile } from './lib/atomicJson';
import { validatePromptTemplate } from './promptTemplate';

export type PromptValue = string | string[];

export type PromptOptionSelectionMode = 'single' | 'multiple';
export type PromptOptionDisplayMode = 'button-grid' | 'chips' | 'select';

export interface PromptOptionItemConfig {
  value: string;
  label: string;
  previewImage?: string;
  prompt: string;
  enabled: boolean;
  order: number;
}

export interface PromptOptionGroupConfig {
  key: string;
  label: string;
  section: string;
  enabled: boolean;
  order: number;
  selectionMode: PromptOptionSelectionMode;
  displayMode: PromptOptionDisplayMode;
  allowCustom: boolean;
  customLabel: string;
  customPlaceholder: string;
  options: PromptOptionItemConfig[];
}

export interface PromptReferenceSlotConfig {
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

export interface PromptAssemblyConfig {
  /** 发给分析模型的完整文本模板。 */
  analysisRequestTemplate: string;
  /** 发给生图模型的完整文本模板。 */
  generationRequestTemplate: string;
  /** 所有参考图用途说明的汇总模板。 */
  referenceUsageTemplate: string;
  /** 单张参考图用途说明模板。 */
  referenceItemTemplate: string;
  /** 已选预设选项的单行格式。 */
  selectedOptionTemplate: string;
  /** 用户自定义选项的单行格式。 */
  customOptionTemplate: string;
}

export interface MaskEditPromptConfig {
  schemaVersion?: number;
  prompts: Record<string, PromptValue>;
  promptAssembly: PromptAssemblyConfig;
  /** 旧结构兼容字段：保存时会由 optionGroups 自动同步，运行时不再作为展示主数据源。 */
  options?: Record<string, Record<string, string>>;
  optionGroups?: PromptOptionGroupConfig[];
  referenceSlots?: PromptReferenceSlotConfig[];
}

export interface PromptHistorySummary {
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
  config?: MaskEditPromptConfig;
}

interface PromptHistoryEntry extends PromptHistorySummary {
  config: MaskEditPromptConfig;
}

interface PromptHistoryFile {
  version: number;
  updatedAt: string;
  nextVersion: number;
  entries: PromptHistoryEntry[];
}

export const MASK_EDIT_PROMPT_KEYS = {
  pro: 'mask_edit.pro',
} as const;

/** 专业模式「整段提示词分析」元指令键（可选、后台可编辑）：只放指导语气/要求，基础模板与已选选项在请求时动态拼接。 */
export const PRO_ANALYSIS_PROMPT_KEY = 'mask_edit.proAnalysis';
export interface PromptChangeContext {
  authorId: string;
  authorName: string;
  reason: string;
  copiedFromVersion?: number;
}

export const PROMPT_ASSEMBLY_VARIABLES = {
  analysisRequestTemplate: ['metaInstruction', 'basePrompt', 'referenceUsage', 'selectedOptions', 'customOptions', 'userNote'],
  generationRequestTemplate: ['prompt', 'referenceUsage', 'aspectRatio', 'outputSize', 'outputSpec', 'resolution'],
  referenceUsageTemplate: ['referenceItems'],
  referenceItemTemplate: ['index', 'slotLabel', 'slotKey', 'role', 'userNote'],
  selectedOptionTemplate: ['groupKey', 'groupLabel', 'optionKey', 'optionPrompt'],
  customOptionTemplate: ['groupKey', 'groupLabel', 'customText'],
} as const;

/** 读取专业模式整段分析元指令文本（缺失返回空串，由调用方决定兜底为静态模板拼接）。 */
export function readProAnalysisPrompt(): string {
  return promptValueToText(readMaskEditPromptConfig().prompts[PRO_ANALYSIS_PROMPT_KEY]);
}

const OPTION_LABELS: Record<string, string> = {
  front: '正视图',
  top: '俯拍图',
  side: '侧拍图',
  fortyfive: '45°斜角',
  fabric_detail: '细节-面料',
  pillow_detail: '细节-枕芯',
  touch_detail: '细节-手拿面料',
  bed_sheet_detail: '细节-床单',
  wide: '远景',
  medium: '中景',
  close: '近景',
  macro: '特写',
  flat: '平整',
  slight: '轻微褶皱',
  natural: '自然褶皱',
  rich: '丰富褶皱',
};

export const PROMPT_OPTION_GROUPS = [
  {
    key: 'photoStyle',
    label: '拍摄风格',
    section: '环境与光影',
    enabled: true,
    order: 20,
    selectionMode: 'single',
    displayMode: 'chips',
    allowCustom: true,
    customLabel: '其他',
    customPlaceholder: '请描述您想要的拍摄风格，例如：暖色调圣诞节日风，带一点雪景装饰',
  },
] as const;

export type PromptOptionGroupKey = typeof PROMPT_OPTION_GROUPS[number]['key'];

export const PROMPT_REFERENCE_SLOTS = [
  {
    key: 'main',
    label: '主商品图',
    enabled: true,
    required: true,
    order: 10,
    uploadLabel: '上传主图',
    help: '可上传同一产品的多角度与细节图，AI 会综合参考并锁定产品一致性。',
    aiRole: '这是同一件产品的主商品参考图之一。请综合所有主商品参考图互相补充的信息，锁定产品的品类、颜色、图案/花型、文字/Logo/刺绣/标签、材质纹理、款式结构、部件数量、套件关系、边缘工艺、比例轮廓和关键细节，不得新增、删除、替换、改色或重新设计。不同图片存在视角差异时应理解为同一产品的多视角证据，只允许改变摆放位置、必要透视和环境融合光影。',
    allowUserNote: true,
    userNotePlaceholder: '可选：说明这张主商品图需要严格保留什么，例如：花型、颜色、Logo、套件关系、边缘工艺',
    maxImages: 3,
  },
  {
    key: 'scene',
    label: '场景+构图参考图',
    enabled: true,
    required: false,
    order: 30,
    uploadLabel: '场景+构图',
    help: '场景与构图共用这一张图；上传后同时锁定背景空间、拍摄视角和画面布局。',
    aiRole: '背景强参考图。上传后必须尽量保持该图的空间结构、墙地材质、家具位置、软装摆放、光线方向、主色调和透视关系；只把主商品图中的产品自然放入该场景，不要随机更换房间、家具布局或背景风格。未上传场景图时，才允许 AI 自由生成合适背景。',
    allowUserNote: true,
    userNotePlaceholder: '可选：说明需要强保持的场景/构图元素，例如：床头、窗户位置、墙面材质、灯光方向、拍摄角度、主体位置',
    maxImages: 1,
  },
] as const;

export function promptValueToText(value: PromptValue | undefined): string {
  return (Array.isArray(value) ? value.join('\n') : typeof value === 'string' ? value : '').trim();
}

function textValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function templateValue(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`PROMPT_CONFIG_INVALID:${fieldName} required`);
  return value.trim();
}

const DEPRECATED_REFERENCE_USAGE_VARIABLES = ['productConsistencyRule', 'sceneRule'] as const;

/**
 * schema v3 早期版本曾把产品/场景业务规则放在 referenceUsageTemplate。
 * 浏览器可能仍保留旧编辑状态；保存时自动删除这些废弃条件区块，避免要求管理员手工刷新或清理 JSON。
 */
function migrateLegacyReferenceUsageTemplate(template: string): string {
  let migrated = template;
  for (const variable of DEPRECATED_REFERENCE_USAGE_VARIABLES) {
    migrated = migrated
      .replace(new RegExp(`{{#if\\s+${variable}}}[\\s\\S]*?{{\\/if}}`, 'g'), '')
      .replace(new RegExp(`{{\\s*${variable}\\s*}}`, 'g'), '');
  }
  return migrated.trim();
}

function normalizePromptAssembly(config: MaskEditPromptConfig): PromptAssemblyConfig {
  if (!config.promptAssembly || typeof config.promptAssembly !== 'object') {
    throw new Error('PROMPT_CONFIG_INVALID:promptAssembly missing');
  }
  const raw = config.promptAssembly as Partial<PromptAssemblyConfig>;
  const normalized: PromptAssemblyConfig = {
    analysisRequestTemplate: templateValue(raw.analysisRequestTemplate, 'promptAssembly.analysisRequestTemplate'),
    generationRequestTemplate: templateValue(raw.generationRequestTemplate, 'promptAssembly.generationRequestTemplate'),
    referenceUsageTemplate: migrateLegacyReferenceUsageTemplate(templateValue(raw.referenceUsageTemplate, 'promptAssembly.referenceUsageTemplate')),
    referenceItemTemplate: templateValue(raw.referenceItemTemplate, 'promptAssembly.referenceItemTemplate'),
    selectedOptionTemplate: templateValue(raw.selectedOptionTemplate, 'promptAssembly.selectedOptionTemplate'),
    customOptionTemplate: templateValue(raw.customOptionTemplate, 'promptAssembly.customOptionTemplate'),
  };
  for (const [field, allowed] of Object.entries(PROMPT_ASSEMBLY_VARIABLES)) {
    validatePromptTemplate(normalized[field as keyof typeof PROMPT_ASSEMBLY_VARIABLES], allowed, `promptAssembly.${field}`);
  }
  return normalized;
}

function boolValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function numberValue(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionLabel(value: string): string {
  return OPTION_LABELS[value] || value;
}

function normalizeSelectionMode(value: unknown, fallback: PromptOptionSelectionMode): PromptOptionSelectionMode {
  return value === 'multiple' ? 'multiple' : value === 'single' ? 'single' : fallback;
}

function normalizeDisplayMode(value: unknown, fallback: PromptOptionDisplayMode): PromptOptionDisplayMode {
  return value === 'select' || value === 'chips' || value === 'button-grid' ? value : fallback;
}

function sortByOrder<T extends { order: number }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => left.item.order - right.item.order || left.index - right.index)
    .map(entry => entry.item);
}

function legacyOptionsFromConfig(config: MaskEditPromptConfig): Record<string, Record<string, string>> {
  return config.options && typeof config.options === 'object' ? config.options : {};
}

function normalizePromptOptionGroups(config: MaskEditPromptConfig): PromptOptionGroupConfig[] {
  const defaultsByKey = new Map(PROMPT_OPTION_GROUPS.map(group => [group.key, group]));
  const rawGroups = Array.isArray(config.optionGroups) ? config.optionGroups : [];
  const legacyOptions = legacyOptionsFromConfig(config);
  const sourceGroups = rawGroups.length
    ? rawGroups
    : [
        ...PROMPT_OPTION_GROUPS.map(group => ({
          ...group,
          options: Object.entries(legacyOptions[group.key] || {}).map(([value, prompt], index) => ({
            value,
            label: optionLabel(value),
            previewImage: '',
            prompt,
            enabled: true,
            order: (index + 1) * 10,
          })),
        })),
        ...Object.entries(legacyOptions)
          .filter(([key]) => !defaultsByKey.has(key as PromptOptionGroupKey))
          .map(([key, options], index) => ({
            key,
            label: key,
            section: '风格与材质',
            enabled: true,
            order: 1000 + index * 10,
            selectionMode: 'single' as const,
            displayMode: 'chips' as const,
            allowCustom: true,
            customLabel: '其他',
            customPlaceholder: `请描述您想要的${key}`,
            options: Object.entries(options || {}).map(([value, prompt], optionIndex) => ({
              value,
              label: optionLabel(value),
              previewImage: '',
              prompt,
              enabled: true,
              order: (optionIndex + 1) * 10,
            })),
          })),
      ];

  const seenGroups = new Set<string>();
  const normalized = sourceGroups.map((rawGroup, groupIndex) => {
    const raw = rawGroup as Partial<PromptOptionGroupConfig>;
    const key = textValue(raw.key);
    if (!key) throw new Error('PROMPT_CONFIG_INVALID:optionGroups contains empty group key');
    if (seenGroups.has(key)) throw new Error(`PROMPT_CONFIG_INVALID:optionGroups.${key} duplicated`);
    seenGroups.add(key);
    const defaults = defaultsByKey.get(key as PromptOptionGroupKey);
    const label = textValue(raw.label) || defaults?.label || key;
    const section = textValue(raw.section) || defaults?.section || '风格与材质';
    const rawOptions = Array.isArray(raw.options) ? raw.options : [];
    const seenOptions = new Set<string>();
    const options = rawOptions.map((rawOption, optionIndex) => {
      const option = rawOption as Partial<PromptOptionItemConfig>;
      const value = textValue(option.value);
      if (!value) throw new Error(`PROMPT_CONFIG_INVALID:${key} contains empty option value`);
      if (seenOptions.has(value)) throw new Error(`PROMPT_CONFIG_INVALID:${key}.${value} duplicated`);
      seenOptions.add(value);
      const prompt = textValue(option.prompt);
      if (!prompt) throw new Error(`PROMPT_CONFIG_INVALID:${key}.${value} prompt required`);
      return {
        value,
        label: textValue(option.label) || optionLabel(value),
        previewImage: textValue(option.previewImage),
        prompt,
        enabled: boolValue(option.enabled, true),
        order: numberValue(option.order, (optionIndex + 1) * 10),
      };
    });
    return {
      key,
      label,
      section,
      enabled: boolValue(raw.enabled, defaults?.enabled ?? true),
      order: numberValue(raw.order, defaults?.order ?? (groupIndex + 1) * 10),
      selectionMode: normalizeSelectionMode(raw.selectionMode, defaults?.selectionMode ?? 'single'),
      displayMode: normalizeDisplayMode(raw.displayMode, defaults?.displayMode ?? 'chips'),
      allowCustom: boolValue(raw.allowCustom, defaults?.allowCustom ?? true),
      customLabel: textValue(raw.customLabel) || defaults?.customLabel || '其他',
      customPlaceholder: textValue(raw.customPlaceholder) || defaults?.customPlaceholder || `请描述您想要的${label}`,
      options: sortByOrder(options),
    };
  });

  return sortByOrder(normalized);
}

function normalizeReferenceSlots(config: MaskEditPromptConfig): PromptReferenceSlotConfig[] {
  const defaultsByKey = new Map<string, PromptReferenceSlotConfig>(PROMPT_REFERENCE_SLOTS.map(slot => [slot.key, slot]));
  const rawSlots = Array.isArray(config.referenceSlots) && config.referenceSlots.length
    ? config.referenceSlots
    : PROMPT_REFERENCE_SLOTS;
  const seen = new Set<string>();
  const slots = rawSlots.map((rawSlot, index) => {
    const raw = rawSlot as Partial<PromptReferenceSlotConfig>;
    const key = textValue(raw.key);
    if (!key) throw new Error('PROMPT_CONFIG_INVALID:referenceSlots contains empty slot key');
    if (seen.has(key)) throw new Error(`PROMPT_CONFIG_INVALID:referenceSlots.${key} duplicated`);
    seen.add(key);
    const defaults = defaultsByKey.get(key);
    const label = textValue(raw.label) || defaults?.label || key;
    return {
      key,
      label,
      enabled: boolValue(raw.enabled, defaults?.enabled ?? true),
      required: boolValue(raw.required, defaults?.required ?? false),
      order: numberValue(raw.order, defaults?.order ?? (index + 1) * 10),
      uploadLabel: textValue(raw.uploadLabel) || defaults?.uploadLabel || label,
      help: textValue(raw.help) || defaults?.help || '',
      // aiRole 允许管理员主动清空；只在整个 referenceSlots 旧结构缺失时使用迁移默认值。
      aiRole: typeof raw.aiRole === 'string' ? raw.aiRole.trim() : (rawSlots.length ? '' : defaults?.aiRole || ''),
      allowUserNote: boolValue(raw.allowUserNote, defaults?.allowUserNote ?? false),
      userNotePlaceholder: textValue(raw.userNotePlaceholder) || defaults?.userNotePlaceholder || `请说明${label}的用途`,
      maxImages: Math.min(8, Math.max(1, numberValue(raw.maxImages, defaults?.maxImages ?? 1))),
    };
  });
  return sortByOrder(slots);
}

export function readMaskEditPromptConfig(): MaskEditPromptConfig {
  return validateMaskEditPromptConfig(readJsonConfigFile<MaskEditPromptConfig>('mask_edit.prompts.json'));
}

export function maskEditPromptFilePath(): string {
  const candidates = [
    path.join(process.cwd(), 'config', 'prompts', 'mask_edit.prompts.json'),
    path.join(process.cwd(), '..', 'config', 'prompts', 'mask_edit.prompts.json'),
    path.join(process.cwd(), '..', '..', 'config', 'prompts', 'mask_edit.prompts.json'),
  ];
  return candidates.find(candidate => existsSync(candidate)) || candidates[0];
}

export function maskEditPromptHistoryFilePath(): string {
  return path.join(DATA_DIR, 'prompt-history', 'mask_edit.history.json');
}

export function validateMaskEditPromptConfig(data: unknown): MaskEditPromptConfig {
  if (!data || typeof data !== 'object') throw new Error('PROMPT_CONFIG_INVALID:root must be an object');
  const config = data as MaskEditPromptConfig;
  if (!config.prompts || typeof config.prompts !== 'object') throw new Error('PROMPT_CONFIG_INVALID:prompts missing');
  for (const promptKey of Object.values(MASK_EDIT_PROMPT_KEYS)) {
    if (!promptValueToText(config.prompts[promptKey])) throw new Error(`PROMPT_CONFIG_INVALID:${promptKey} required`);
  }
  if (config.options !== undefined && (!config.options || typeof config.options !== 'object')) {
    throw new Error('PROMPT_CONFIG_INVALID:options must be an object');
  }
  if (config.options) {
    for (const [groupKey, options] of Object.entries(config.options)) {
      if (!groupKey.trim()) throw new Error('PROMPT_CONFIG_INVALID:options contains empty group key');
      if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error(`PROMPT_CONFIG_INVALID:${groupKey} must be an object`);
      for (const [key, value] of Object.entries(options)) {
        if (!key.trim()) throw new Error(`PROMPT_CONFIG_INVALID:${groupKey} contains empty option key`);
        if (typeof value !== 'string' || !value.trim()) throw new Error(`PROMPT_CONFIG_INVALID:${groupKey}.${key} prompt required`);
      }
    }
  }
  const optionGroups = normalizePromptOptionGroups(config);
  const referenceSlots = normalizeReferenceSlots(config);
  const promptAssembly = normalizePromptAssembly(config);
  return {
    schemaVersion: 3,
    prompts: {
      [MASK_EDIT_PROMPT_KEYS.pro]: config.prompts[MASK_EDIT_PROMPT_KEYS.pro],
      ...config.prompts,
    },
    promptAssembly,
    optionGroups,
    referenceSlots,
  };
}

function writePromptConfigFile(config: MaskEditPromptConfig): { savedAt: string; filePath: string; config: MaskEditPromptConfig } {
  const filePath = maskEditPromptFilePath();
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  renameSync(tmp, filePath);
  return { savedAt: new Date().toISOString(), filePath, config };
}

function countOptions(config: MaskEditPromptConfig): number {
  return getPromptOptionEntries(config).reduce((sum, group) => sum + group.options.length, 0);
}

function previewText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 140);
}

function promptHistorySummary(config: MaskEditPromptConfig, previous?: MaskEditPromptConfig | null): string {
  const pro = promptValueToText(config.prompts[MASK_EDIT_PROMPT_KEYS.pro]);
  const proAnalysis = promptValueToText(config.prompts[PRO_ANALYSIS_PROMPT_KEY]);
  const optionCount = countOptions(config);
  if (!previous) return `主Prompt ${pro.length} 字，元指令 ${proAnalysis.length} 字，选项 ${optionCount} 个`;

  const prevPro = promptValueToText(previous.prompts[MASK_EDIT_PROMPT_KEYS.pro]);
  const prevProAnalysis = promptValueToText(previous.prompts[PRO_ANALYSIS_PROMPT_KEY]);
  const prevOptionCount = countOptions(previous);
  const changes: string[] = [];
  if (prevPro !== pro) changes.push(`主Prompt ${prevPro.length}→${pro.length} 字`);
  if (prevProAnalysis !== proAnalysis) changes.push(`元指令 ${prevProAnalysis.length}→${proAnalysis.length} 字`);
  if (prevOptionCount !== optionCount) changes.push(`选项 ${prevOptionCount}→${optionCount} 个`);
  if (JSON.stringify(previous.promptAssembly) !== JSON.stringify(config.promptAssembly)) changes.push('提示词拼装规则已修改');
  return changes.length ? changes.join('，') : '保存当前配置快照';
}

function makeHistoryEntry(
  config: MaskEditPromptConfig,
  version: number,
  source: PromptHistorySummary['source'],
  previous?: MaskEditPromptConfig | null,
  restoredFromVersion?: number,
  context?: PromptChangeContext,
): PromptHistoryEntry {
  const proPrompt = promptValueToText(config.prompts[MASK_EDIT_PROMPT_KEYS.pro]);
  const proAnalysisPrompt = promptValueToText(config.prompts[PRO_ANALYSIS_PROMPT_KEY]);
  return {
    id: `prompt-${version}-${randomUUID()}`,
    version,
    createdAt: new Date().toISOString(),
    source,
    summary: promptHistorySummary(config, previous),
    restoredFromVersion,
    proPromptChars: proPrompt.length,
    proAnalysisPromptChars: proAnalysisPrompt.length,
    optionCount: countOptions(config),
    proPromptPreview: previewText(proPrompt),
    proAnalysisPromptPreview: previewText(proAnalysisPrompt),
    authorId: context?.authorId || 'system',
    authorName: context?.authorName || '系统',
    reason: context?.reason || '初始配置建档',
    copiedFromVersion: context?.copiedFromVersion,
    status: source === 'restore' ? 'rollback' : 'published',
    variables: [...new Set(Object.values(config.promptAssembly).flatMap(template => [...template.matchAll(/{{(?:#if\s+)?([A-Za-z][A-Za-z0-9_]*)\s*}}/g)].map(match => match[1])))],
    diff: buildPromptDiff(previous, config),
    config: structuredClone(config),
  };
}

function buildPromptDiff(previous: MaskEditPromptConfig | null | undefined, next: MaskEditPromptConfig): Array<{ path: string; before: unknown; after: unknown }> {
  if (!previous) return [{ path: '$', before: null, after: '初始版本' }];
  const changes: Array<{ path: string; before: unknown; after: unknown }> = [];
  const compare = (pathName: string, before: unknown, after: unknown) => {
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ path: pathName, before, after });
  };
  for (const key of new Set([...Object.keys(previous.prompts), ...Object.keys(next.prompts)])) {
    compare(`prompts.${key}`, previous.prompts[key], next.prompts[key]);
  }
  for (const key of Object.keys(next.promptAssembly) as Array<keyof PromptAssemblyConfig>) {
    compare(`promptAssembly.${key}`, previous.promptAssembly?.[key], next.promptAssembly[key]);
  }
  compare('optionGroups', previous.optionGroups, next.optionGroups);
  compare('referenceSlots', previous.referenceSlots, next.referenceSlots);
  return changes;
}

function readPromptHistoryFile(): PromptHistoryFile {
  const parsed = readJsonFile<PromptHistoryFile>(maskEditPromptHistoryFilePath());
  const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
  const maxVersion = entries.reduce((max, entry) => Math.max(max, Number(entry.version) || 0), 0);
  return {
    version: 1,
    updatedAt: parsed?.updatedAt || '',
    nextVersion: Math.max(Number(parsed?.nextVersion) || 1, maxVersion + 1),
    entries,
  };
}

function writePromptHistoryFile(file: PromptHistoryFile) {
  atomicWriteJson(maskEditPromptHistoryFilePath(), {
    ...file,
    updatedAt: new Date().toISOString(),
    entries: file.entries,
  });
}

function appendPromptHistory(
  config: MaskEditPromptConfig,
  source: PromptHistorySummary['source'],
  previous?: MaskEditPromptConfig | null,
  restoredFromVersion?: number,
  context?: PromptChangeContext,
): PromptHistoryEntry {
  const file = readPromptHistoryFile();
  const entry = makeHistoryEntry(config, file.nextVersion, source, previous, restoredFromVersion, context);
  writePromptHistoryFile({
    ...file,
    nextVersion: entry.version + 1,
    entries: [entry, ...file.entries],
  });
  return entry;
}

function toPromptHistorySummary(entry: PromptHistoryEntry): PromptHistorySummary {
  return {
    id: entry.id,
    version: entry.version,
    createdAt: entry.createdAt,
    source: entry.source,
    summary: entry.summary,
    restoredFromVersion: entry.restoredFromVersion,
    proPromptChars: entry.proPromptChars,
    proAnalysisPromptChars: entry.proAnalysisPromptChars,
    optionCount: entry.optionCount,
    proPromptPreview: entry.proPromptPreview,
    proAnalysisPromptPreview: entry.proAnalysisPromptPreview,
    authorId: entry.authorId,
    authorName: entry.authorName,
    reason: entry.reason,
    copiedFromVersion: entry.copiedFromVersion,
    status: entry.status,
    variables: entry.variables,
    diff: entry.diff,
    config: structuredClone(entry.config),
  };
}

export function getPromptHistory(): PromptHistorySummary[] {
  const file = readPromptHistoryFile();
  if (file.entries.length === 0) {
    const current = readMaskEditPromptConfig();
    appendPromptHistory(current, 'seed');
    return getPromptHistory();
  }
  return file.entries.map(toPromptHistorySummary);
}

function validatedPromptReason(reason: unknown): string {
  const value = typeof reason === 'string' ? reason.trim() : '';
  if ((value.match(/[\u3400-\u9fff]/g)?.length || 0) < 4) throw new Error('CHANGE_REASON_INVALID:修改原因至少包含 4 个汉字');
  return value;
}

export function saveMaskEditPromptConfig(data: unknown, context: PromptChangeContext): { savedAt: string; filePath: string; config: MaskEditPromptConfig; history: PromptHistorySummary[] } {
  const previous = readMaskEditPromptConfig();
  const config = validateMaskEditPromptConfig(data);
  const auditedContext = { ...context, reason: validatedPromptReason(context.reason) };
  const result = writePromptConfigFile(config);
  appendPromptHistory(config, 'save', previous, undefined, auditedContext);
  return { ...result, history: getPromptHistory() };
}

export function restoreMaskEditPromptVersion(version: number, context: PromptChangeContext): { savedAt: string; filePath: string; config: MaskEditPromptConfig; history: PromptHistorySummary[]; restoredFromVersion: number } {
  if (!Number.isFinite(version)) throw new Error('PROMPT_HISTORY_INVALID:version required');
  const file = readPromptHistoryFile();
  const target = file.entries.find(entry => entry.version === version);
  if (!target) throw new Error(`PROMPT_HISTORY_NOT_FOUND:version ${version}`);
  const previous = readMaskEditPromptConfig();
  // 旧快照没有 promptAssembly：回滚内容时沿用当前已发布的拼装规则，避免重新引入源码兜底文案。
  const restored = target.config.promptAssembly
    ? target.config
    : { ...target.config, promptAssembly: previous.promptAssembly };
  const config = validateMaskEditPromptConfig(restored);
  const auditedContext = { ...context, reason: validatedPromptReason(context.reason), copiedFromVersion: target.version };
  const result = writePromptConfigFile(config);
  appendPromptHistory(config, 'restore', previous, target.version, auditedContext);
  return { ...result, history: getPromptHistory(), restoredFromVersion: target.version };
}

export function getPromptOptionEntries(config: MaskEditPromptConfig) {
  return normalizePromptOptionGroups(config);
}

export function getReferenceSlotEntries(config: MaskEditPromptConfig): PromptReferenceSlotConfig[] {
  return normalizeReferenceSlots(config);
}

export function getFrontendPromptCatalog(config: MaskEditPromptConfig) {
  return {
    promptKeys: MASK_EDIT_PROMPT_KEYS,
    referenceSlots: getReferenceSlotEntries(config).map(slot => ({
      key: slot.key,
      label: slot.label,
      enabled: slot.enabled,
      required: slot.required,
      order: slot.order,
      uploadLabel: slot.uploadLabel,
      help: slot.help,
      allowUserNote: slot.allowUserNote,
      userNotePlaceholder: slot.userNotePlaceholder,
      maxImages: slot.maxImages,
    })),
    groups: getPromptOptionEntries(config)
      .filter(group => group.enabled)
      .map(group => ({
      key: group.key,
      label: group.label,
      section: group.section,
      enabled: group.enabled,
      order: group.order,
      selectionMode: group.selectionMode,
      displayMode: group.displayMode,
      allowCustom: group.allowCustom,
      customLabel: group.customLabel,
      customPlaceholder: group.customPlaceholder,
      options: group.options.filter(option => option.enabled).map(option => ({
        value: option.value,
        label: option.label,
        previewImage: option.previewImage,
        order: option.order,
      })),
    })),
  };
}

export function pickPromptPreviewSampleOptions(config: MaskEditPromptConfig): Record<string, string[]> {
  const groups = new Map(getPromptOptionEntries(config).map(group => [group.key, group]));
  const pick = (key: PromptOptionGroupKey, preferred?: string) => {
    const options = groups.get(key)?.options.filter(option => option.enabled) || [];
    if (preferred && options.some(option => option.value === preferred)) return [preferred];
    return options[0]?.value ? [options[0].value] : [];
  };

  return {
    photoStyle: pick('photoStyle', '简约现代风'),
  };
}

export function getPromptOptionPromptMap(config: MaskEditPromptConfig, includeDisabled = false): Record<string, Record<string, string>> {
  return Object.fromEntries(getPromptOptionEntries(config).map(group => [
    group.key,
    Object.fromEntries(group.options
      .filter(option => includeDisabled || option.enabled)
      .map(option => [option.value, option.prompt])),
  ]));
}
