import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { FILE_RULES, TASK_CLEANUP_INTERVAL_MS, TASK_TTL_MS, TERMINAL_TASK_TTL_MS, getMaxUploadBytes, resolveResolution, resolutionToImageSize, type StandaloneTaskStatus } from './standaloneApiConfig';
import { generateContentFromParts, analyzeImageStyle, type ContentPart, type GenerationResult, type ModelAuth, type StyleAnalysisChannel, type ResolvedGenerationChannel, type ResolvedImage2Channel } from '../services/geminiApi';
import { parseImageDimensionsFromBase64 } from '../services/imageDimensions';
import type { CategorizedImages, EmbeddedApiLog, GenerationModel, OutputFormat, SelectedReference } from '../services/database';
import { saveIndex, loadIndex, saveDetail, loadDetail, removeDetail, type MemoryImageResult, type PersistedTaskMeta } from './tasks/taskRepo';
import { writeApiLog, newRequestId, hashPrompt } from './logging/apiLog';
import { computeTotalTokens } from './logging/tokens';
import { extractProviderLogFields } from './logging/providerMeta';
import { lookupPrice, modelToFamily } from './pricing/lookup';
import { resolveEnabledChannels, resolveUsableChannels, resolveAnalysisFamilyOrder } from './providers/registry';
import { getPromptOptionEntries, getReferenceSlotEntries, readMaskEditPromptConfig, readProAnalysisPrompt, type MaskEditPromptConfig, type PromptOptionGroupConfig, type PromptReferenceSlotConfig } from './promptCatalog';
import { isValidProAnalyzedPrompt } from './promptAnalysis';
import { renderPromptTemplate } from './promptTemplate';
import { uploadImageToCos, isCosConfigured } from './cos';
import { prepareMaskInputs, finalizeMaskOutput, normalizeMaskOptions, MaskPipelineError, type PreparedMaskInputs } from './mask/banana2Mask';
import { isModelEnabled } from './models/modelConfigStore';

export type TaskStatus = StandaloneTaskStatus;

interface TaskAuthInput extends Partial<ModelAuth> {
  apiYiApiKey?: string;
  apiyiApiKey?: string;
}

interface TaskSubmitBody {
  taskType?: string;
  task_type?: string;
  requestId?: string;
  request_id?: string;
  promptKey?: string;
  prompt_key?: string;
  optionKeys?: Record<string, unknown>;
  option_keys?: Record<string, unknown>;
  model?: GenerationModel;
  images?: Partial<CategorizedImages>;
  aspectRatio?: string;
  aspect_ratio?: string;
  resolution?: string;
  imageSize?: string;
  image_size?: string;
  outputFormat?: OutputFormat;
  output_format?: OutputFormat;
  gptImage2Channel?: string;
  gptImage2Provider?: string;
  fixedPrompt?: string;
  fixed_prompt?: string;
  prompt?: string;
  photoStyle?: string;
  photo_style?: string;
  shootingAngle?: string[] | string;
  shooting_angle?: string[] | string;
  wrinkleLevel?: string;
  wrinkle_level?: string;
  userNote?: string;
  user_note?: string;
  customPhotoStyle?: string;
  custom_photo_style?: string;
  customShootingAngle?: string;
  custom_shooting_angle?: string;
  customWrinkleLevel?: string;
  custom_wrinkle_level?: string;
  customOptions?: Record<string, unknown>;
  custom_options?: Record<string, unknown>;
  auth?: TaskAuthInput;
  apiKey?: string;
  apiYiApiKey?: string;
  apiyiApiKey?: string;
  bananaRouterApiKey?: string;
  bananaRouter1kApiKey?: string;
  mtuoApiKey?: string;
  /** Mask 局部编辑：与原图同尺寸的 PNG（base64，不带 data: 前缀）；透明区域=要编辑的区域。 */
  maskBase64?: string;
  mask_base64?: string;
  /** Mask alpha 阈值（0-254，默认 127）：alpha ≤ 阈值判定为可编辑像素。 */
  maskAlphaThreshold?: number | string;
  mask_alpha_threshold?: number | string;
  /** Seedream 5.0 Pro 专属：是否给输出图加"AI生成"水印，默认不加；其余模型忽略此字段。 */
  watermark?: boolean;
}

interface ToolboxUsage {
  channel: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
}

interface StoredTask {
  taskId: string;
  status: TaskStatus;
  progress: number;
  createdAt: number;
  updatedAt: number;
  model: GenerationModel;
  requestId?: string;
  taskType: string;
  promptKey: string;
  prompt?: string;
  result?: GenerationResult;
  memoryResults?: MemoryImageResult[];
  usage?: GenerationResult['usage'];
  error?: string;
  errorCode?: string;
  apiLog?: EmbeddedApiLog;
  apiLogId?: string;
  consumedCredits?: number;
}

const taskErrorContext = new AsyncLocalStorage<{ taskId: string }>();

export interface TaskQueryResponse {
  taskId: string;
  status: TaskStatus;
  progress: number;
  result?: MemoryImageResult | null;
  results?: MemoryImageResult[] | null;
  images?: string[] | null;
  usages?: ToolboxUsage[] | null;
  apiLog?: EmbeddedApiLog | null;
  apiLogId?: string | null;
  promptKey?: string | null;
  prompt?: string | null;
  error?: { code: string; message: string } | string | null;
  credits?: number | null;
}

const globalTaskStore = globalThis as typeof globalThis & {
  __homeTextileAiTaskMap?: Map<string, StoredTask>;
  __homeTextileAiTaskCleanupTimer?: ReturnType<typeof setInterval>;
  __homeTextileAiProcessHandlersInstalled?: boolean;
  __homeTextileAiTasksRestored?: boolean;
};
const taskMap = globalTaskStore.__homeTextileAiTaskMap || new Map<string, StoredTask>();
globalTaskStore.__homeTextileAiTaskMap = taskMap;

function logTaskError(taskId: string, message: string, error: unknown) {
  console.error(`[TaskMap] taskId=${taskId} ${message}`, error);
}

function toMeta(task: StoredTask): PersistedTaskMeta {
  return {
    taskId: task.taskId,
    status: task.status,
    progress: task.progress,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    model: task.model,
    requestId: task.requestId,
    taskType: task.taskType,
    promptKey: task.promptKey,
    error: task.error,
    errorCode: task.errorCode,
    apiLogId: task.apiLogId,
  };
}

/** 全量持久化任务索引；调用方根据返回值决定是否允许状态继续前进。 */
function persistIndex(): boolean {
  try {
    saveIndex([...taskMap.values()].map(toMeta));
    return true;
  } catch (error) {
    console.error('[TaskMap] persistIndex failed.', error);
    return false;
  }
}

function persistDetailSafe(taskId: string, detail: { memoryResults?: MemoryImageResult[]; apiLog?: EmbeddedApiLog | null; usage?: GenerationResult['usage']; prompt?: string; consumedCredits?: number }): boolean {
  try {
    saveDetail(taskId, detail);
    return true;
  } catch (error) {
    console.error(`[TaskMap] persistDetail failed. taskId=${taskId}`, error);
    return false;
  }
}

/** 启动时从磁盘恢复任务索引：终态任务仍可查询；被中断的进行中任务标记 failed，避免前端空转。 */
function restoreTasksFromDiskOnce() {
  if (globalTaskStore.__homeTextileAiTasksRestored) return;
  globalTaskStore.__homeTextileAiTasksRestored = true;
  let changed = false;
  for (const meta of loadIndex()) {
    if (taskMap.has(meta.taskId)) continue;
    const interrupted = meta.status === 'pending' || meta.status === 'processing';
    taskMap.set(meta.taskId, {
      taskId: meta.taskId,
      status: interrupted ? 'failed' : meta.status,
      progress: interrupted ? 100 : meta.progress,
      createdAt: meta.createdAt,
      updatedAt: interrupted ? Date.now() : meta.updatedAt,
      model: meta.model,
      requestId: meta.requestId,
      taskType: meta.taskType,
      promptKey: meta.promptKey,
      error: interrupted ? '服务重启导致任务中断，请重试' : meta.error,
      errorCode: interrupted ? 'TASK_INTERRUPTED' : meta.errorCode,
      apiLogId: meta.apiLogId,
    });
    if (interrupted) changed = true;
  }
  if (changed) persistIndex();
}

/** 终态任务若内存缺图片/apiLog（多为重启后仅恢复了索引），从明细文件懒加载补齐。 */
function hydrateTaskFromDisk(task: StoredTask) {
  if (task.status === 'success' && !task.memoryResults?.length) {
    const detail = loadDetail(task.taskId);
    if (detail?.memoryResults?.length) {
      task.memoryResults = detail.memoryResults;
      task.apiLog = detail.apiLog ?? task.apiLog;
      task.usage = detail.usage ?? task.usage;
      task.consumedCredits = detail.consumedCredits ?? task.consumedCredits;
      if (!task.prompt) task.prompt = detail.prompt;
    } else {
      task.status = 'failed';
      task.progress = 100;
      task.updatedAt = Date.now();
      task.errorCode = 'TASK_RESULT_MISSING';
      task.error = '任务结果记录缺失或已损坏，请重试';
      persistIndex();
    }
  } else if (task.status === 'failed' && !task.apiLog) {
    const detail = loadDetail(task.taskId);
    if (detail?.apiLog) task.apiLog = detail.apiLog;
    if (!task.prompt && detail?.prompt) task.prompt = detail.prompt;
  }
}

function isTerminalTask(task: StoredTask): boolean {
  return task.status === 'success' || task.status === 'failed' || task.status === 'expired';
}

/**
 * 超时扫描：非终态只转为 failed，继续保留一个终态查询窗口；
 * 只有超过终态保留期才真正删除。允许传 now 便于无付费 API 的生命周期回归测试。
 */
export function sweepExpiredTasks(now = Date.now()): { failed: number; removed: number } {
  let changed = false;
  let failed = 0;
  let removed = 0;
  for (const [taskId, task] of taskMap.entries()) {
    if (!isTerminalTask(task)) {
      if (now - task.createdAt <= TASK_TTL_MS) continue;
      task.status = 'failed';
      task.progress = 100;
      task.updatedAt = now;
      task.errorCode = 'TASK_TIMEOUT';
      task.error = `任务超时：已超过最大等待时间 ${Math.round(TASK_TTL_MS / 60000)} 分钟`;
      persistDetailSafe(taskId, { apiLog: task.apiLog, prompt: task.prompt });
      changed = true;
      failed += 1;
      console.error(`[TaskMap] taskId=${taskId} timed out after ${TASK_TTL_MS / 60000} minutes and was marked failed.`);
      continue;
    }
    if (now - task.updatedAt <= TERMINAL_TASK_TTL_MS) continue;
    taskMap.delete(taskId);
    removeDetail(taskId);
    changed = true;
    removed += 1;
    console.error(`[TaskMap] taskId=${taskId} terminal record was removed after ${TERMINAL_TASK_TTL_MS / 3600000} hours.`);
  }
  if (changed) persistIndex();
  return { failed, removed };
}

function installTaskCleanupTimer() {
  if (globalTaskStore.__homeTextileAiTaskCleanupTimer) return;
  const timer = setInterval(() => sweepExpiredTasks(), TASK_CLEANUP_INTERVAL_MS);
  timer.unref?.();
  globalTaskStore.__homeTextileAiTaskCleanupTimer = timer;
}

function installProcessErrorHandlers() {
  if (globalTaskStore.__homeTextileAiProcessHandlersInstalled) return;
  process.on('uncaughtException', error => {
    const taskId = taskErrorContext.getStore()?.taskId || 'unknown';
    console.error(`[TaskMap] taskId=${taskId} uncaughtException captured by server task guard.`, error);
  });
  process.on('unhandledRejection', reason => {
    const taskId = taskErrorContext.getStore()?.taskId || 'unknown';
    console.error(`[TaskMap] taskId=${taskId} unhandledRejection captured by server task guard.`, reason);
  });
  globalTaskStore.__homeTextileAiProcessHandlersInstalled = true;
}

installTaskCleanupTimer();
installProcessErrorHandlers();
restoreTasksFromDiskOnce();

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseEnvContent(content: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  content.split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex <= 0) return;
    const key = trimmed.slice(0, separatorIndex).trim();
    let value = trimmed.slice(separatorIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && value) parsed[key] = value;
  });
  return parsed;
}

let runtimeEnvCache: Record<string, string> | undefined;

function readRuntimeEnvFiles(): Record<string, string> {
  if (runtimeEnvCache) return runtimeEnvCache;
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, '.env'),
    path.join(cwd, '.env.local'),
  ];
  const runtimeEnv: Record<string, string> = {};
  [...new Set(candidates)].forEach(filePath => {
    if (!existsSync(filePath)) return;
    Object.assign(runtimeEnv, parseEnvContent(readFileSync(filePath, 'utf8')));
  });
  runtimeEnvCache = runtimeEnv;
  return runtimeEnv;
}

function envValue(...names: string[]): string {
  for (const name of names) {
    const value = stringValue(process.env[name]);
    if (value) return value;
  }
  const localEnv = readRuntimeEnvFiles();
  for (const name of names) {
    const value = stringValue(localEnv[name]);
    if (value) return value;
  }
  return '';
}

function setNestedValue(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return;
  let current = target;
  for (const part of parts.slice(0, -1)) {
    const next = current[part];
    if (!next || typeof next !== 'object' || Array.isArray(next)) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

function expandFlatFormBody(rawBody: unknown): TaskSubmitBody {
  if (!rawBody || typeof rawBody !== 'object') return {};
  const body = rawBody as Record<string, unknown>;
  const rows = Array.isArray(body.fields)
    ? body.fields
    : Array.isArray(body.data)
      ? body.data
      : Array.isArray(rawBody)
        ? rawBody
        : null;

  if (rows) {
    const expanded: Record<string, unknown> = {};
    rows.forEach(row => {
      if (!row || typeof row !== 'object') return;
      const key = stringValue((row as Record<string, unknown>).key);
      if (!key) return;
      setNestedValue(expanded, key, (row as Record<string, unknown>).value);
    });
    return expanded as TaskSubmitBody;
  }

  const expanded: Record<string, unknown> = { ...body };
  Object.entries(body).forEach(([key, value]) => {
    if (!key.includes('.')) return;
    delete expanded[key];
    setNestedValue(expanded, key, value);
  });

  if (typeof body.key === 'string' && Object.prototype.hasOwnProperty.call(body, 'value')) {
    const single: Record<string, unknown> = {};
    setNestedValue(single, body.key, body.value);
    return single as TaskSubmitBody;
  }

  return expanded as TaskSubmitBody;
}

function assertImageSize(base64: string) {
  const estimatedBytes = Math.floor(base64.replace(/\s/g, '').length * 3 / 4);
  const maxUploadImageBytes = getMaxUploadBytes();
  if (estimatedBytes > maxUploadImageBytes) {
    throw new Error(`INVALID_IMAGE_FILE:File size exceeds ${FILE_RULES.maxFileSizeMB}MB`);
  }
}

function assertImageMimeType(mimeType: string) {
  if (!(FILE_RULES.allowedMimeTypes as readonly string[]).includes(mimeType)) {
    throw new Error(`INVALID_IMAGE_FILE:Unsupported mime type ${mimeType || 'unknown'}`);
  }
}

function normalizeDimension(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.round(value);
}

function normalizeReference(reference: Partial<SelectedReference> | string): SelectedReference {
  if (typeof reference === 'string') {
    const dataUrlMatch = reference.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
    const base64 = dataUrlMatch ? dataUrlMatch[2] : reference;
    const mimeType = dataUrlMatch ? dataUrlMatch[1] : 'image/png';
    const parsedDimensions = parseImageDimensionsFromBase64(base64, mimeType);
    assertImageMimeType(mimeType);
    assertImageSize(base64);
    return {
      id: `ref-${randomUUID()}`,
      slot: '',
      base64,
      mimeType,
      thumbnail: '',
      role: '',
      sourceWidth: parsedDimensions?.width,
      sourceHeight: parsedDimensions?.height,
    };
  }
  const base64 = stringValue(reference.base64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const mimeType = stringValue(reference.mimeType) || 'image/png';
  assertImageMimeType(mimeType);
  assertImageSize(base64);
  const parsedDimensions = parseImageDimensionsFromBase64(base64, mimeType);
  const cosUrl = stringValue(reference.cosUrl);
  const cosKey = stringValue(reference.cosKey);
  return {
    id: stringValue(reference.id) || `ref-${randomUUID()}`,
    slot: stringValue(reference.slot),
    base64,
    mimeType,
    thumbnail: stringValue(reference.thumbnail),
    role: stringValue(reference.role),
    cosUrl: cosUrl || undefined,
    cosKey: cosKey || undefined,
    sourceWidth: normalizeDimension(reference.sourceWidth) || parsedDimensions?.width,
    sourceHeight: normalizeDimension(reference.sourceHeight) || parsedDimensions?.height,
  };
}

function normalizeReferences(references?: Partial<SelectedReference>[] | string[] | Partial<SelectedReference> | string): SelectedReference[] {
  if (!references) return [];
  return (Array.isArray(references) ? references : [references]).map(normalizeReference);
}

function normalizeTaskModel(body: TaskSubmitBody): GenerationModel {
  const requested = stringValue(body.model);
  if (requested === 'image2' || requested === 'banana2' || requested === 'banana2pro' || requested === 'seedream5pro') return requested;
  const configured = envValue('GENERATION_MODEL', 'AI_GENERATION_MODEL');
  if (configured === 'image2' || configured === 'banana2' || configured === 'banana2pro' || configured === 'seedream5pro') return configured;
  return 'banana2';
}

function noEnabledChannelMessage(model: GenerationModel): string {
  const family = modelToFamily(model);
  const enabled = resolveEnabledChannels(family);
  if (enabled.length === 0) {
    return `当前模型族 ${family} 没有启用渠道，请在后台渠道配置启用后重试。`;
  }
  const missingEnvs = Array.from(new Set(enabled.filter(channel => !channel.hasKey).map(channel => channel.channel.apiKeyEnv).filter(Boolean)));
  const keyHint = missingEnvs.length ? `请在 .env.local 配置 ${missingEnvs.join(' / ')} 后重启服务。` : '请检查后台渠道配置和环境变量。';
  return `当前模型族 ${family} 没有「已启用且配置了 Key」的渠道。${keyHint}`;
}

function normalizeAspectRatio(body: TaskSubmitBody): string {
  const value = stringValue(body.aspectRatio) || stringValue(body.aspect_ratio) || 'auto';
  return value === 'auto' ? 'smart' : value;
}

function normalizeImageSizeValue(body: TaskSubmitBody): string {
  const resolution = resolveResolution(body.aspectRatio || body.aspect_ratio, body.resolution);
  return resolutionToImageSize(resolution, stringValue(body.imageSize) || stringValue(body.image_size));
}

function normalizeOutputFormat(body: TaskSubmitBody): OutputFormat {
  const value = stringValue(body.outputFormat) || stringValue(body.output_format) || 'png';
  if (value === 'jpg' || value === 'jpeg') return 'jpeg';
  return value === 'webp' ? 'webp' : 'png';
}

function normalizeTaskType(body: TaskSubmitBody): string {
  return stringValue(body.taskType) || stringValue(body.task_type) || 'mask_edit';
}

/** 唯一路径固定为 pro 模板（2026-07-03 起不再区分简单/专业模式）；忽略请求体里任何历史 mode/promptKey 值，旧调用方静默按此路径处理，不报错。 */
function normalizePromptKey(): string {
  return 'mask_edit.pro';
}

function normalizeRequestId(body: TaskSubmitBody): string | undefined {
  return stringValue(body.requestId) || stringValue(body.request_id) || undefined;
}

function normalizeReferenceSlotsForImages(references: SelectedReference[], promptConfig: MaskEditPromptConfig): SelectedReference[] {
  const slots = getReferenceSlotEntries(promptConfig);
  const enabledSlots = slots.filter(slot => slot.enabled);
  const slotByKey = new Map(enabledSlots.map(slot => [slot.key, slot]));
  const primaryRequiredSlot = enabledSlots.find(slot => slot.required) || enabledSlots[0];
  const normalizedReferences = references.map((reference, index) => {
    if (!reference.slot && index === 0 && primaryRequiredSlot) return { ...reference, slot: primaryRequiredSlot.key };
    return reference;
  });
  const filtered = normalizedReferences.filter(reference => !reference.slot || slotByKey.has(reference.slot));
  const orderOf = (reference: SelectedReference, index: number) => {
    if (!reference.slot) return 1000 + index;
    return slotByKey.get(reference.slot)?.order ?? 1000 + index;
  };
  const sorted = filtered
    .map((reference, index) => ({ reference, index }))
    .sort((left, right) => orderOf(left.reference, left.index) - orderOf(right.reference, right.index) || left.index - right.index)
    .map(entry => entry.reference);
  for (const slot of enabledSlots.filter(item => item.required)) {
    if (!sorted.some(reference => reference.slot === slot.key)) {
      throw new Error(`INVALID_IMAGE_FILE:Missing required reference slot ${slot.label}`);
    }
  }
  for (const slot of enabledSlots) {
    const count = sorted.filter(reference => reference.slot === slot.key).length;
    if (count > slot.maxImages) {
      throw new Error(`INVALID_IMAGE_FILE:${slot.label}最多上传 ${slot.maxImages} 张`);
    }
  }
  return sorted;
}

function normalizeImages(images?: Partial<CategorizedImages>): CategorizedImages {
  const promptConfig = readMaskEditPromptConfig();
  const normalized = {
    ecommerce: normalizeReferenceSlotsForImages(
      normalizeReferences(images?.ecommerce as Partial<SelectedReference>[] | string[] | Partial<SelectedReference> | string | undefined),
      promptConfig,
    ),
  };
  // 通用生图允许不带参考图（纯文生图）；上传了参考图时才校验数量上限。
  if (normalized.ecommerce.length > FILE_RULES.maxFileCount) throw new Error(`INVALID_IMAGE_FILE:Max file count is ${FILE_RULES.maxFileCount}`);
  return normalized;
}

function referenceSlotFor(reference: SelectedReference, index: number, slots: PromptReferenceSlotConfig[]): PromptReferenceSlotConfig | undefined {
  const enabledSlots = slots.filter(slot => slot.enabled);
  if (reference.slot) return enabledSlots.find(slot => slot.key === reference.slot);
  if (index === 0) return enabledSlots.find(slot => slot.required) || enabledSlots[0];
  return undefined;
}

function referenceRoleText(reference: SelectedReference, index: number, slots: PromptReferenceSlotConfig[], promptConfig: MaskEditPromptConfig): string {
  const slot = referenceSlotFor(reference, index, slots);
  const userNote = slot && !slot.allowUserNote ? '' : stringValue(reference.role);
  return renderPromptTemplate(promptConfig.promptAssembly.referenceItemTemplate, {
    index: index + 1,
    slotLabel: slot?.label || '',
    slotKey: slot?.key || '',
    role: slot?.aiRole || '',
    userNote,
  });
}

function referenceUsageLines(images: CategorizedImages, promptConfig: MaskEditPromptConfig): string[] {
  const slots = getReferenceSlotEntries(promptConfig);
  return images.ecommerce.slice(0, 8).map((reference, index) => referenceRoleText(reference, index, slots, promptConfig));
}

/** 提取参考图的 COS URL 列表，写入日志方便追溯本次调用「实际送了哪几张」。 */
function referenceImageUrlsOf(images: CategorizedImages | undefined): string[] | undefined {
  if (!images) return undefined;
  const urls = images.ecommerce.slice(0, 8).map(img => img.cosUrl).filter((url): url is string => Boolean(url));
  return urls.length ? urls : undefined;
}

function buildReferenceUsageText(images: CategorizedImages, promptConfig: MaskEditPromptConfig): string {
  const lines = referenceUsageLines(images, promptConfig);
  return renderPromptTemplate(promptConfig.promptAssembly.referenceUsageTemplate, {
    referenceItems: lines.join('\n'),
  });
}

function buildContentPartsFromPrompt(images: CategorizedImages, prompt: string, body: TaskSubmitBody): ContentPart[] {
  const promptConfig = readMaskEditPromptConfig();
  const usageText = buildReferenceUsageText(images, promptConfig);
  const aspectRatio = normalizeAspectRatio(body);
  const outputSize = normalizeImageSizeValue(body);
  const resolution = resolveResolution(body.aspectRatio || body.aspect_ratio, body.resolution).value;
  const requestPrompt = renderPromptTemplate(promptConfig.promptAssembly.generationRequestTemplate, {
    prompt,
    referenceUsage: usageText,
    aspectRatio,
    outputSize,
    resolution,
    outputSpec: resolution === 'auto' ? `${aspectRatio} / ${outputSize}` : `${resolution} / ${outputSize}`,
  });
  const parts: ContentPart[] = [{ text: requestPrompt }];
  // 智能比例应跟随决定最终构图的参考图：场景+构图图优先；没有场景图时才使用首张主商品图。
  // 显式标记来源，避免参考图按后台 slot.order 重排后，生图适配器机械取数组第一张而跟错画幅。
  const smartAspectReference = images.ecommerce.find(image => image.slot === 'scene') || images.ecommerce[0];
  images.ecommerce.slice(0, 8).forEach(img => {
    parts.push({ inlineData: {
      mimeType: img.mimeType,
      data: img.base64,
      sourceWidth: img.sourceWidth,
      sourceHeight: img.sourceHeight,
      sourceUrl: img.cosUrl,
      smartAspectSource: img === smartAspectReference,
    } });
  });
  return parts;
}

function resolveAuth(body: TaskSubmitBody): ModelAuth {
  const auth = body.auth || {};
  const requestApiKey = stringValue(body.apiKey) || stringValue(body.apiYiApiKey) || stringValue(body.apiyiApiKey) || stringValue(auth.apiKey) || stringValue(auth.apiYiApiKey) || stringValue(auth.apiyiApiKey);
  const envApiKey = envValue('AI_API_KEY', 'OPENAI_API_KEY', 'APIYI_API_KEY', 'API_KEY');
  const apiKey = requestApiKey || envApiKey;
  const bananaRouterApiKey = stringValue(body.bananaRouterApiKey) || stringValue(auth.bananaRouterApiKey) || requestApiKey || envValue('BANANA_ROUTER_API_KEY');
  const mtuoApiKey = stringValue(body.mtuoApiKey) || stringValue(auth.mtuoApiKey) || envValue('MTUO_API_KEY');
  // 百度渠道在 image2 adapter 内直接读 BAIDU_API_KEY，但提交预检也必须认它；
  // 否则“只启用百度”的正常部署会在进入 adapter 前误报 API_KEY_MISSING。
  const baiduApiKey = envValue('BAIDU_API_KEY');
  if (!apiKey && !bananaRouterApiKey && !mtuoApiKey && !baiduApiKey) throw new Error('API_KEY_MISSING');
  return {
    apiKey,
    gptImage2Channel: stringValue(body.gptImage2Channel) === 'all' || stringValue(auth.gptImage2Channel) === 'all' || envValue('GPT_IMAGE_2_CHANNEL') === 'all' ? 'all' : 'vip',
    gptImage2Provider: stringValue(body.gptImage2Provider) === 'apiyi' || stringValue(auth.gptImage2Provider) === 'apiyi' || envValue('GPT_IMAGE_2_PROVIDER') === 'apiyi' ? 'apiyi' : 'bananarouter',
    bananaRouterApiKey,
    bananaRouter1kApiKey: stringValue(body.bananaRouter1kApiKey) || stringValue(auth.bananaRouter1kApiKey) || envValue('BANANA_ROUTER_1K_API_KEY', 'BANANA_ROUTER_1K_KEY'),
    mtuoApiKey,
  };
}

function normalizeStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(stringValue).filter(Boolean);
  const text = stringValue(value);
  if (!text) return [];
  return text.split(/[、,，]/).map(item => item.trim()).filter(Boolean);
}

type PromptValue = string | string[];

function promptValueToText(value: PromptValue | undefined, promptKey: string): string {
  const text = Array.isArray(value) ? value.join('\n') : stringValue(value);
  if (!text) throw new Error(`PROMPT_FILE_NOT_FOUND:${promptKey}`);
  return text.trim();
}

function normalizePromptOptionKeys(body: TaskSubmitBody, promptConfig?: MaskEditPromptConfig): Record<string, string[]> {
  const rawOptionKeys = body.optionKeys || body.option_keys || {};
  const result: Record<string, string[]> = {};
  if (rawOptionKeys && typeof rawOptionKeys === 'object' && !Array.isArray(rawOptionKeys)) {
    for (const [key, value] of Object.entries(rawOptionKeys)) {
      const values = normalizeStringList(value);
      if (key.trim() && values.length) result[key.trim()] = values;
    }
  };
  const appendLegacy = (key: string, value: unknown) => {
    const values = normalizeStringList(value);
    if (values.length) result[key] = [...(result[key] || []), ...values];
  };
  appendLegacy('photoStyle', body.photoStyle || body.photo_style);
  appendLegacy('shootingAngle', body.shootingAngle || body.shooting_angle);
  appendLegacy('wrinkleLevel', body.wrinkleLevel || body.wrinkle_level);

  const knownKeys = promptConfig ? new Set(getPromptOptionEntries(promptConfig).map(group => group.key)) : undefined;
  return Object.fromEntries(Object.entries(result)
    .filter(([key]) => !knownKeys || knownKeys.has(key))
    .map(([key, values]) => [key, Array.from(new Set(values))]));
}

/** 用户在「补充说明」输入框里填写的自由文本：作为额外输入交给分析模型参考，不是最终提示词覆盖。 */
function normalizeUserNote(body: TaskSubmitBody): string {
  return stringValue(body.userNote) || stringValue(body.user_note);
}

function normalizeCustomOptions(body: TaskSubmitBody): Record<string, string> {
  const result: Record<string, string> = {};
  const rawCustomOptions = body.customOptions || body.custom_options || {};
  if (rawCustomOptions && typeof rawCustomOptions === 'object' && !Array.isArray(rawCustomOptions)) {
    for (const [key, value] of Object.entries(rawCustomOptions)) {
      const text = stringValue(value);
      if (key.trim() && text) result[key.trim()] = text;
    }
  }
  const appendLegacy = (key: string, value: unknown) => {
    const text = stringValue(value);
    if (text) result[key] = text;
  };
  appendLegacy('photoStyle', body.customPhotoStyle || body.custom_photo_style);
  appendLegacy('shootingAngle', body.customShootingAngle || body.custom_shooting_angle);
  appendLegacy('wrinkleLevel', body.customWrinkleLevel || body.custom_wrinkle_level);
  return result;
}

function normalizeCustomOptionEntries(body: TaskSubmitBody, groups: PromptOptionGroupConfig[]): { group: PromptOptionGroupConfig; text: string }[] {
  const customOptions = normalizeCustomOptions(body);
  return groups
    .filter(group => group.enabled && group.allowCustom)
    .map(group => ({ group, text: customOptions[group.key] || '' }))
    .filter(entry => entry.text);
}

function buildSelectedOptionLines(body: TaskSubmitBody, promptConfig: MaskEditPromptConfig, groups: PromptOptionGroupConfig[]): string {
  const optionKeys = normalizePromptOptionKeys(body, promptConfig);
  const lines: string[] = [];
  for (const group of groups) {
    if (!group.enabled) continue;
    const selectedValues = Array.from(new Set(optionKeys[group.key] || []));
    const selected = group.selectionMode === 'single' ? selectedValues.slice(0, 1) : selectedValues;
    const options = new Map(group.options.filter(option => option.enabled).map(option => [option.value, option]));
    for (const optionKey of selected) {
      const option = options.get(optionKey);
      if (!option?.prompt.trim()) continue;
      lines.push(renderPromptTemplate(promptConfig.promptAssembly.selectedOptionTemplate, {
        groupKey: group.key,
        groupLabel: group.label,
        optionKey,
        optionPrompt: option.prompt.trim(),
      }));
    }
  }
  return lines.filter(Boolean).join('\n');
}

function buildCustomOptionLines(body: TaskSubmitBody, promptConfig: MaskEditPromptConfig, groups: PromptOptionGroupConfig[]): string {
  return normalizeCustomOptionEntries(body, groups)
    .map(({ group, text }) => renderPromptTemplate(promptConfig.promptAssembly.customOptionTemplate, {
      groupKey: group.key,
      groupLabel: group.label,
      customText: text,
    }))
    .filter(Boolean)
    .join('\n');
}

function resolvePromptOverride(body: TaskSubmitBody): string {
  return stringValue(body.prompt) || stringValue(body.fixedPrompt) || stringValue(body.fixed_prompt);
}

/** 通用生图：后台不再拼接任何内置提示词，生成请求只使用用户提交的提示词原文；缺失即拒绝。 */
function buildPrompt(body: TaskSubmitBody): string {
  const override = resolvePromptOverride(body);
  if (override) return override;
  throw new Error('PROMPT_REQUIRED:提示词不能为空，请输入画面描述后再提交');
}

/** 提示词预览：复用 buildPrompt 的拼装逻辑（不需要图片/Key），供前端 /api/prompts/build 调用。 */
export function buildPromptPreview(rawBody: unknown): { prompt: string } {
  const body = expandFlatFormBody(rawBody);
  return { prompt: buildPrompt(body) };
}

function styleAnalysisImageParts(images: CategorizedImages): ContentPart[] {
  return images.ecommerce.slice(0, 8).map(img => ({
    inlineData: { mimeType: img.mimeType, data: img.base64, sourceWidth: img.sourceWidth, sourceHeight: img.sourceHeight },
  }));
}

/** 拼装「整段提示词分析」的完整请求文本：元指令 + 动态读取的基础 pro 模板 + 已选选项清单 + 用户补充说明。 */
function buildProAnalysisRequestPrompt(metaInstruction: string, body: TaskSubmitBody, promptConfig: MaskEditPromptConfig, referenceUsageText?: string): string {
  const baseTemplate = promptValueToText(promptConfig.prompts['mask_edit.pro'], 'mask_edit.pro');
  const optionGroups = getPromptOptionEntries(promptConfig);
  return renderPromptTemplate(promptConfig.promptAssembly.analysisRequestTemplate, {
    metaInstruction,
    basePrompt: baseTemplate,
    referenceUsage: referenceUsageText || '',
    selectedOptions: buildSelectedOptionLines(body, promptConfig, optionGroups),
    customOptions: buildCustomOptionLines(body, promptConfig, optionGroups),
    userNote: normalizeUserNote(body),
  });
}

const proAnalysisCache = new Map<string, Promise<string>>();

/** 实际发起一次「整段提示词分析」调用并落日志；返回前只拦截空结果，不强制输出格式（供缓存包裹）。 */
async function runProAnalysis(images: CategorizedImages, analysisPrompt: string, channels: StyleAnalysisChannel[], taskId: string): Promise<string> {
  const requestId = newRequestId();
  const startedAt = Date.now();
  try {
    const result = await analyzeImageStyle(styleAnalysisImageParts(images), analysisPrompt, channels);
    const text = result.text.trim();
    if (!isValidProAnalyzedPrompt(text)) throw new Error('PRO_ANALYSIS_EMPTY_RESULT:analysis result is empty');
    const providerLogFields = extractProviderLogFields(result.apiLog);
    writeApiLog({
      requestId, taskId,
      createdAt: new Date(startedAt).toISOString(),
      finishedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      totalLatencyMs: Date.now() - startedAt,
      status: 'success',
      functionName: 'pro-prompt-analysis',
      modelFamily: result.familyKey,
      realModelName: result.upstreamModel,
      provider: result.provider,
      finalProvider: result.provider,
      analysisRequestPrompt: analysisPrompt,
      analysisRequestPromptHash: hashPrompt(analysisPrompt),
      finalPrompt: text,
      finalPromptHash: hashPrompt(text),
      apiRequest: result.apiLog.requestBody,
      apiResponse: result.apiLog.responseBody,
      apiMetadata: result.apiLog.metadata,
      imageCount: images.ecommerce.length,
      referenceImageUrls: referenceImageUrlsOf(images),
      inputTokens: result.usage?.promptTokens,
      outputTokens: result.usage?.completionTokens,
      totalTokens: computeTotalTokens(result.usage),
      providerRequestMs: result.apiLog.durationMs,
      ...providerLogFields,
    });
    return text;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const apiLog = (error as { apiLog?: EmbeddedApiLog } | null)?.apiLog;
    const providerLogFields = extractProviderLogFields(apiLog);
    writeApiLog({
      requestId, taskId,
      createdAt: new Date(startedAt).toISOString(),
      finishedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      status: 'failed',
      functionName: 'pro-prompt-analysis',
      modelFamily: channels[channels.length - 1]?.familyKey,
      analysisRequestPrompt: analysisPrompt,
      analysisRequestPromptHash: hashPrompt(analysisPrompt),
      apiRequest: apiLog?.requestBody,
      apiResponse: apiLog?.responseBody,
      apiMetadata: apiLog?.metadata,
      errorMessage: cleanErrorMessage(message),
      errorClass: mapErrorCode(message),
      imageCount: images.ecommerce.length,
      referenceImageUrls: referenceImageUrlsOf(images),
      providerRequestMs: apiLog?.durationMs,
      ...providerLogFields,
    });
    throw error;
  }
}

/**
 * 专业模式生图前：让分析模型看参考图 + 已选选项 + 用户补充说明，直接撰写完整提示词（合并了原来的款式分析与选项模板拼接）。
 * 未配置元指令 / 无参考图 / 无可用渠道 / 调用失败 / 返回空结果 → 返回 undefined，由调用方降级为静态模板 + 已选选项拼接
 * （2026-07-02 起降级路径不再调用款式分析——见 resolvePrompt，专业模式的图片理解完全由这一步的整段分析承担，失败就没有）。
 */
async function resolveProAnalyzedPrompt(images: CategorizedImages, body: TaskSubmitBody, taskId: string): Promise<string | undefined> {
  const metaInstruction = readProAnalysisPrompt();
  if (!metaInstruction) return undefined;
  if (images.ecommerce.length === 0) return undefined;
  // 按 analysisModelOrder 依次展开每个分析族的可用渠道，族顺序优先、族内再按渠道 order，
  // 拼成一份跨模型的有序兜底列表交给 analyzeImageStyle：先试的模型失败了才轮到下一个模型。
  const channels: StyleAnalysisChannel[] = resolveAnalysisFamilyOrder().flatMap(familyKey =>
    resolveUsableChannels(familyKey).map(c => ({
      provider: c.channel.provider,
      realModel: c.channel.realModel,
      apiKey: c.apiKey,
      channelId: c.channel.id,
      baseURL: c.channel.baseURL,
      familyKey,
    })));
  if (channels.length === 0) return undefined;

  const promptConfig = readMaskEditPromptConfig();
  const analysisPrompt = buildProAnalysisRequestPrompt(metaInstruction, body, promptConfig, buildReferenceUsageText(images, promptConfig));
  const cacheKey = hashPrompt(`${analysisPrompt}|${images.ecommerce.map(img => img.base64).join('|')}`);
  let pending = proAnalysisCache.get(cacheKey);
  if (!pending) {
    pending = runProAnalysis(images, analysisPrompt, channels, taskId)
      .catch(error => { proAnalysisCache.delete(cacheKey); throw error; });
    proAnalysisCache.set(cacheKey, pending);
  }
  try {
    const text = (await pending).trim();
    return text || undefined;
  } catch (error) {
    logTaskError(taskId, 'pro prompt analysis failed, fallback to static template (no style analysis).', error);
    return undefined;
  }
}

/**
 * 统一编排最终提示词：用户提示词优先（通用生图的唯一正常路径，不触发任何分析调用）。
 * 未带提示词时仅在后台仍配置了分析元指令的情况下尝试「整段分析」兜底；
 * 两者都没有则由 buildPrompt 抛出 PROMPT_REQUIRED（提交时已在 validateTaskSubmission 拦截）。
 */
async function resolvePrompt(images: CategorizedImages, body: TaskSubmitBody, taskId: string): Promise<string> {
  const override = resolvePromptOverride(body);
  if (override) return override;

  const analyzed = await resolveProAnalyzedPrompt(images, body, taskId);
  return analyzed || buildPrompt(body);
}

function resolveMaskBase64(body: TaskSubmitBody): string {
  return stringValue(body.maskBase64) || stringValue(body.mask_base64);
}

/**
 * Mask 局部编辑管线准备（提交校验与执行阶段共用）：
 * 解码原图 + Mask、校验尺寸一致与可编辑像素、按原图比例锁定宽高比档位。
 * 未携带 mask 时返回 undefined（普通生图不受影响）。
 */
function prepareMaskPipeline(images: CategorizedImages, body: TaskSubmitBody): PreparedMaskInputs | undefined {
  const maskBase64 = resolveMaskBase64(body);
  if (!maskBase64) return undefined;
  const main = images.ecommerce[0];
  if (!main) throw new MaskPipelineError('输入解析', '局部编辑必须同时提交原图');
  const options = normalizeMaskOptions({ alphaThreshold: body.maskAlphaThreshold ?? body.mask_alpha_threshold });
  return prepareMaskInputs({
    imageBuffer: Buffer.from(main.base64.replace(/\s/g, ''), 'base64'),
    maskBuffer: Buffer.from(maskBase64.replace(/\s/g, ''), 'base64'),
    options,
  });
}

async function runGenerationTask(taskId: string, body: TaskSubmitBody) {
  const task = taskMap.get(taskId);
  if (!task || isTerminalTask(task)) return;
  const startedAt = Date.now();
  const requestId = newRequestId();
  task.apiLogId = requestId;
  task.status = 'processing';
  task.progress = 20;
  task.updatedAt = Date.now();
  if (!persistIndex()) {
    task.status = 'failed';
    task.progress = 100;
    task.errorCode = 'TASK_STATE_PERSIST_FAILED';
    task.error = '任务状态持久化失败，已停止本次生图请求';
    task.updatedAt = Date.now();
    return;
  }

  let images: CategorizedImages | undefined;
  try {
    images = normalizeImages(body.images);
    // Mask 局部编辑：先做像素级蒙版校验；宽高比强制锁定为原图最近档位；
    // 发送给模型的主图替换为重编码后的完整原图（与旧 mask demo 行为一致）。
    const maskPrepared = prepareMaskPipeline(images, body);
    if (maskPrepared) {
      body.aspectRatio = maskPrepared.aspectRatio;
      body.aspect_ratio = undefined;
      body.resolution = undefined;
      images.ecommerce[0].base64 = maskPrepared.sourceBuffer.toString('base64');
      images.ecommerce[0].mimeType = 'image/png';
    }
    resolveResolution(body.aspectRatio || body.aspect_ratio, body.resolution);
    const prompt = await resolvePrompt(images, body, taskId);
    task.prompt = prompt;
    const parts = buildContentPartsFromPrompt(images, prompt, body);
    task.progress = 45;
    task.updatedAt = Date.now();
    const taskModel = normalizeTaskModel(body);
    if (!isModelEnabled(taskModel)) throw new Error(`MODEL_DISABLED:${taskModel}`);
    // 所有模型族的兜底顺序/启停/realModel/baseURL/Key 均由后台渠道配置驱动。
    // image2：传入渠道 id + timeoutMs，由各渠道 builder 发起；banana2/pro：传入解析后的完整渠道。
    let image2Channels: ResolvedImage2Channel[] | undefined;
    let resolvedChannels: ResolvedGenerationChannel[] | undefined;
    if (taskModel === 'image2') {
      image2Channels = resolveEnabledChannels('gpt-image-2').map(c => ({ id: c.channel.id, timeoutMs: c.channel.timeoutMs }));
    } else {
      const usable = resolveUsableChannels(modelToFamily(taskModel));
      if (usable.length === 0) throw new Error(`NO_ENABLED_CHANNEL:${noEnabledChannelMessage(taskModel)}`);
      resolvedChannels = usable.map(c => ({ id: c.channel.id, provider: c.channel.provider, realModel: c.channel.realModel, baseURL: c.channel.baseURL, apiKey: c.apiKey, timeoutMs: c.channel.timeoutMs, maxRetries: c.channel.maxRetries }));
    }
    // GPT-Image-2 原生支持蒙版编辑（模型按蒙版做引导，非精确像素替换）；仅 image2 转发原生蒙版。
    // banana2/pro 的区域定位由客户端额外提交的彩色标注图与分区提示词负责，Mask 仍只用于本地严格合成。
    const maskInlineData = taskModel === 'image2' && maskPrepared
      ? { mimeType: 'image/png', data: resolveMaskBase64(body).replace(/\s/g, '') }
      : undefined;
    const result = await generateContentFromParts(
      taskModel === 'image2' ? resolveAuth(body) : { apiKey: '' },
      parts,
      normalizeAspectRatio(body),
      normalizeImageSizeValue(body),
      taskModel,
      normalizeOutputFormat(body),
      image2Channels,
      resolvedChannels,
      maskInlineData,
      body.watermark === true,
    );
    const memoryResults = await buildMemoryImageResults(taskId, result);

    // Mask 局部编辑：模型结果按蒙版强制合成——Mask 外的像素恢复原图原始字节，
    // 输出恒为 PNG（尺寸与原图一致），随后照常走 COS 上传与记录落库。
    if (maskPrepared) {
      for (const item of memoryResults) {
        const finalized = finalizeMaskOutput({
          generatedBuffer: Buffer.from(item.base64.replace(/\s/g, ''), 'base64'),
          prepared: maskPrepared,
        });
        item.base64 = finalized.buffer.toString('base64');
        item.mimeType = 'image/png';
      }
    }

    // 结果图必须上传腾讯云 COS，让前端直连 COS、图片流量不经服务器带宽；
    // 未配置或上传失败都会进入任务失败状态，避免静默回退到服务器 base64。
    // 这一步不受「局部编辑」面板的 COS 开关影响——那个开关控制的是提交给模型的输入图
    // 要不要走 COS（在客户端 uploadReferenceToCos 完成，见 MaskPaintPanel/PointBoxPanel），
    // 模型返回的结果始终强制走 COS。
    if (!isCosConfigured()) throw new Error('COS_NOT_CONFIGURED');
    for (const item of memoryResults) {
      const buffer = Buffer.from(item.base64.replace(/\s/g, ''), 'base64');
      const uploaded = await uploadImageToCos(buffer, item.mimeType, 'generated');
      item.cosUrl = uploaded.cosUrl;
      item.cosKey = uploaded.cosKey;
      item.key = uploaded.key;
    }

    // 成本/积分：按 模型族×命中供应商×分辨率 查后台定价，×出图张数固化。
    const providerLogFields = extractProviderLogFields(result.apiLog);
    const modelFamily = modelToFamily(taskModel);
    const imageSize = normalizeImageSizeValue(body);
    const price = lookupPrice(modelFamily, providerLogFields.finalProvider, imageSize);
    const outputCount = memoryResults.length;
    const consumedCredits = price.credits * outputCount || undefined;

    // 扫描器/重启恢复可能在上游迟到前先将任务置为终态；迟到结果不得覆盖已告知客户端的终态。
    if (isTerminalTask(task)) return;
    if (!persistDetailSafe(taskId, { memoryResults, apiLog: result.apiLog, usage: result.usage, prompt, consumedCredits })) {
      throw new Error('TASK_RESULT_PERSIST_FAILED:生图结果持久化失败');
    }
    task.status = 'success';
    task.progress = 100;
    task.result = result;
    task.memoryResults = memoryResults;
    task.usage = result.usage;
    task.apiLog = result.apiLog;
    task.consumedCredits = consumedCredits;
    task.updatedAt = Date.now();
    if (!persistIndex()) {
      task.status = 'failed';
      task.errorCode = 'TASK_STATE_PERSIST_FAILED';
      task.error = '生成结果已保存，但任务终态持久化失败；请联系管理员恢复结果';
      throw new Error('TASK_STATE_PERSIST_FAILED:任务终态持久化失败');
    }
    writeApiLog({
      requestId,
      taskId,
      createdAt: new Date(startedAt).toISOString(),
      finishedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      totalLatencyMs: Date.now() - startedAt,
      status: 'success',
      functionName: task.taskType,
      modelFamily,
      realModelName: task.model,
      finalPrompt: prompt,
      finalPromptHash: hashPrompt(prompt),
      apiRequest: result.apiLog.requestBody,
      apiResponse: result.apiLog.responseBody,
      apiMetadata: result.apiLog.metadata,
      promptVersion: 0,
      inputTokens: result.usage?.promptTokens,
      outputTokens: result.usage?.completionTokens,
      // 仅当上游真的返回了 usage 才写 totalTokens；未返回时留空（不写 0，避免把「缺失」当「0 消耗」）。
      totalTokens: computeTotalTokens(result.usage),
      outputImageCount: outputCount,
      imageCount: images.ecommerce.length,
      referenceImageUrls: referenceImageUrlsOf(images),
      imageUrls: memoryResults.map(item => item.cosUrl).filter((url): url is string => Boolean(url)),
      providerRequestMs: result.apiLog.durationMs,
      actualCost: price.cost * outputCount || undefined,
      actualCredits: price.credits * outputCount || undefined,
      ...providerLogFields,
    });
  } catch (error) {
    logTaskError(taskId, 'generation task failed.', error);
    if (isTerminalTask(task)) return;
    task.status = 'failed';
    task.progress = 100;
    const message = error instanceof Error ? error.message : String(error);
    task.errorCode = mapErrorCode(message);
    task.error = cleanErrorMessage(message);
    task.apiLog = (error as { apiLog?: EmbeddedApiLog } | null)?.apiLog;
    task.updatedAt = Date.now();
    persistDetailSafe(taskId, { apiLog: task.apiLog, prompt: task.prompt });
    persistIndex();
    const providerLogFields = extractProviderLogFields(task.apiLog);
    writeApiLog({
      requestId,
      taskId,
      createdAt: new Date(startedAt).toISOString(),
      finishedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      totalLatencyMs: Date.now() - startedAt,
      status: 'failed',
      functionName: task.taskType,
      realModelName: task.model,
      errorMessage: task.error,
      errorClass: task.errorCode,
      finalPrompt: task.prompt,
      finalPromptHash: task.prompt ? hashPrompt(task.prompt) : undefined,
      apiRequest: task.apiLog?.requestBody,
      apiResponse: task.apiLog?.responseBody,
      apiMetadata: task.apiLog?.metadata,
      imageCount: images?.ecommerce.length,
      referenceImageUrls: referenceImageUrlsOf(images),
      providerRequestMs: task.apiLog?.durationMs,
      ...providerLogFields,
    });
  }
}

function extensionFromMimeType(mimeType: string): string {
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  return 'png';
}

async function normalizeGeneratedImageBase64(imageBase64: string, mimeType: string): Promise<{ base64: string; mimeType: string }> {
  if (imageBase64.startsWith('data:')) {
    const match = imageBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
    if (match) return { mimeType: match[1], base64: match[2] };
  }

  if (mimeType === 'image/url' || /^https?:\/\//i.test(imageBase64)) {
    const response = await fetch(imageBase64);
    if (!response.ok) throw new Error(`GENERATION_FAILED:Failed to fetch generated image (${response.status})`);
    const arrayBuffer = await response.arrayBuffer();
    const responseMimeType = response.headers.get('content-type')?.split(';')[0] || 'image/png';
    return { mimeType: responseMimeType, base64: Buffer.from(arrayBuffer).toString('base64') };
  }

  return { base64: imageBase64, mimeType };
}

async function buildMemoryImageResult(taskId: string, item: { imageBase64: string; mimeType: string; outputIndex?: number }): Promise<MemoryImageResult> {
  const normalized = await normalizeGeneratedImageBase64(item.imageBase64, item.mimeType);
  const sizeBytes = Buffer.byteLength(normalized.base64.replace(/\s/g, ''), 'base64');
  const dimensions = parseImageDimensionsFromBase64(normalized.base64, normalized.mimeType);
  const extension = extensionFromMimeType(normalized.mimeType);
  const outputIndex = item.outputIndex || 1;
  return {
    mimeType: normalized.mimeType,
    fileName: `${taskId}-${outputIndex}.${extension}`,
    base64: normalized.base64,
    width: dimensions?.width,
    height: dimensions?.height,
    sizeBytes,
  };
}

async function buildMemoryImageResults(taskId: string, result: GenerationResult): Promise<MemoryImageResult[]> {
  const resultItems = result.results?.length
    ? result.results
    : [{ imageBase64: result.imageBase64, mimeType: result.mimeType, outputIndex: 1 }];
  return Promise.all(resultItems.map(item => buildMemoryImageResult(taskId, item)));
}

function mapErrorCode(message: string): string {
  if (message.includes('API_KEY_MISSING')) return 'API_KEY_MISSING';
  if (message.includes('INVALID_IMAGE_FILE')) return 'INVALID_IMAGE_FILE';
  if (message.includes('UNSUPPORTED_RESOLUTION') || message.includes('RESOLUTION_ASPECT_RATIO_MISMATCH')) return 'UNSUPPORTED_RESOLUTION';
  if (message.includes('TASK_TYPE_PROMPT_NOT_FOUND')) return 'TASK_TYPE_PROMPT_NOT_FOUND';
  if (message.includes('PROMPT_FILE_NOT_FOUND') || message.includes('PROMPT_FILE_INVALID_JSON')) return 'PROMPT_CONFIG_ERROR';
  if (message.includes('COS_UPLOAD_FAILED')) return 'COS_UPLOAD_FAILED';
  if (message.includes('COS_NOT_CONFIGURED')) return 'COS_NOT_CONFIGURED';
  if (message.includes('NO_ENABLED_CHANNEL')) return 'NO_ENABLED_CHANNEL';
  if (message.includes('MODEL_DISABLED')) return 'MODEL_DISABLED';
  if (message.includes('TASK_RESULT_PERSIST_FAILED')) return 'TASK_RESULT_PERSIST_FAILED';
  if (message.includes('TASK_STATE_PERSIST_FAILED')) return 'TASK_STATE_PERSIST_FAILED';
  if (message.includes('MASK_PIPELINE')) return 'MASK_PIPELINE_ERROR';
  return 'GENERATION_FAILED';
}

function cleanErrorMessage(message: string): string {
  if (message.includes('API_KEY_MISSING')) return 'API Key is missing';
  if (message.includes('INVALID_IMAGE_FILE:')) return message.split('INVALID_IMAGE_FILE:')[1] || 'Invalid image file';
  if (message.includes('UNSUPPORTED_RESOLUTION')) return 'Unsupported resolution';
  if (message.includes('RESOLUTION_ASPECT_RATIO_MISMATCH')) return 'Resolution does not match aspectRatio';
  if (message.includes('TASK_TYPE_PROMPT_NOT_FOUND')) return 'Task type prompt not found';
  if (message.includes('PROMPT_FILE_NOT_FOUND')) return 'Prompt config file not found';
  if (message.includes('PROMPT_FILE_INVALID_JSON')) return 'Prompt option config is invalid JSON';
  if (message.includes('COS_UPLOAD_FAILED:')) return `图片上传 COS 失败：${(message.split('COS_UPLOAD_FAILED:')[1] || '').trim()}`;
  if (message.includes('COS_NOT_CONFIGURED')) return 'COS 未正确配置（检查 TENCENT_SECRET_ID/KEY、COS_BUCKET、COS_REGION）';
  if (message.includes('NO_ENABLED_CHANNEL')) return message.split('NO_ENABLED_CHANNEL:')[1]?.trim() || '当前模型族没有已启用且配置了 Key 的渠道';
  if (message.includes('MODEL_DISABLED')) return '该模型已被后台禁用，请刷新页面后选择其他模型';
  if (message.includes('TASK_RESULT_PERSIST_FAILED')) return '生图结果持久化失败，请稍后重试或联系管理员';
  if (message.includes('TASK_STATE_PERSIST_FAILED')) return '任务状态持久化失败，请联系管理员检查磁盘或数据库';
  if (message.includes('GENERATION_FAILED:')) return message.split('GENERATION_FAILED:')[1] || 'Image generation failed';
  if (message.includes('MASK_PIPELINE:')) return message.split('MASK_PIPELINE:')[1] || 'Mask 局部编辑管线处理失败';
  return message;
}

function buildUsage(task: StoredTask): ToolboxUsage[] | null {
  const usage = task.usage;
  if (!usage) return null;
  return [{
    channel: task.apiLog?.url || null,
    model: task.model,
    inputTokens: usage.promptTokens || 0,
    outputTokens: usage.completionTokens || 0,
  }];
}

function toClientMemoryResult(item: MemoryImageResult): MemoryImageResult {
  if (!item.cosUrl) return item;
  return {
    ...item,
    base64: '',
  };
}

export function submitGenerationTask(rawBody: unknown): { taskId: string; status: TaskStatus } {
  const body = expandFlatFormBody(rawBody);
  validateTaskSubmission(body);
  const taskId = randomUUID();
  taskMap.set(taskId, {
    taskId,
    status: 'pending',
    progress: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    model: normalizeTaskModel(body),
    requestId: normalizeRequestId(body),
    taskType: normalizeTaskType(body),
    promptKey: normalizePromptKey(),
  });
  if (!persistIndex()) {
    taskMap.delete(taskId);
    throw new Error('TASK_PERSIST_FAILED:任务记录持久化失败，未启动生图请求');
  }
  setTimeout(() => {
    taskErrorContext.run({ taskId }, () => {
      runGenerationTask(taskId, body).catch(error => {
        const task = taskMap.get(taskId);
        logTaskError(taskId, 'generation task escaped the async runner.', error);
        if (!task || isTerminalTask(task)) return;
        task.status = 'failed';
        task.progress = 100;
        const message = error instanceof Error ? error.message : String(error);
        task.errorCode = mapErrorCode(message);
        task.error = cleanErrorMessage(message);
        task.apiLog = (error as { apiLog?: EmbeddedApiLog } | null)?.apiLog;
        task.updatedAt = Date.now();
        persistDetailSafe(taskId, { apiLog: task.apiLog, prompt: task.prompt });
        persistIndex();
      });
    });
  }, 0);
  return { taskId, status: 'pending' };
}

function validateTaskSubmission(body: TaskSubmitBody) {
  resolveResolution(body.aspectRatio || body.aspect_ratio, body.resolution);
  buildPrompt(body);
  // 带 mask 时提交即做像素级校验（PNG 可解析/尺寸一致/存在可编辑像素），无效直接 400 拒绝，不建任务。
  prepareMaskPipeline(normalizeImages(body.images), body);
  // 提交即校验渠道可用性：banana2/pro 若无「启用且有 Key」的渠道，直接拒绝（不建任务、不发上游请求）。
  const model = normalizeTaskModel(body);
  if (!isModelEnabled(model)) throw new Error(`MODEL_DISABLED:${model}`);
  if (model !== 'image2' && resolveUsableChannels(modelToFamily(model)).length === 0) {
    throw new Error(`NO_ENABLED_CHANNEL:${noEnabledChannelMessage(model)}`);
  }
  if (model === 'image2') resolveAuth(body);
}

export function queryGenerationTask(taskId: string): TaskQueryResponse | null {
  const task = taskMap.get(taskId);
  if (!task) return null;

  hydrateTaskFromDisk(task);

  if (task.status === 'success' && task.memoryResults?.length) {
    const clientResults = task.memoryResults.map(toClientMemoryResult);
    return {
      taskId,
      status: 'success',
      progress: task.progress,
      result: clientResults[0],
      results: clientResults,
      images: task.memoryResults.map(item => item.cosUrl || `data:${item.mimeType};base64,${item.base64}`),
      usages: buildUsage(task),
      apiLog: task.apiLog || null,
      apiLogId: task.apiLogId || null,
      promptKey: task.promptKey,
      prompt: task.prompt || null,
      credits: task.consumedCredits ?? null,
    };
  }

  if (task.status === 'failed') {
    return {
      taskId,
      status: 'failed',
      progress: task.progress,
      images: null,
      usages: null,
      apiLog: task.apiLog || null,
      apiLogId: task.apiLogId || null,
      promptKey: task.promptKey,
      prompt: task.prompt || null,
      error: { code: task.errorCode || 'GENERATION_FAILED', message: task.error || 'Image generation failed' },
    };
  }

  return { taskId, status: task.status, progress: task.progress, images: null, usages: null, apiLog: null, apiLogId: task.apiLogId || null, promptKey: task.promptKey, prompt: task.prompt || null };
}
