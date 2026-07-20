import type { CategorizedImages, EmbeddedApiLog, GenerationModel, GptImage2Channel, GptImage2Provider, OutputFormat } from './database';

export type TaskStatus = 'pending' | 'processing' | 'success' | 'failed' | 'expired';

interface GenerationTaskRequest {
  model: GenerationModel;
  images: CategorizedImages;
  aspectRatio: string;
  imageSize: string;
  resolution?: string;
  outputFormat: OutputFormat;
  taskType?: string;
  promptKey?: string;
  /** 用户在前端预览面板手改后的完整提示词覆盖；为空则由服务端按选项拼装。 */
  prompt?: string;
  optionKeys?: Record<string, string | string[]>;
  photoStyle?: string;
  shootingAngle?: string[];
  wrinkleLevel?: string;
  /** 拍摄风格/拍摄角度/褶皱度选「其他」时用户自己填写的说明；没有预设文案可查，原文发给分析模型。 */
  customPhotoStyle?: string;
  customShootingAngle?: string;
  customWrinkleLevel?: string;
  customOptions?: Record<string, string>;
  /** 用户在「补充说明」输入框填写的自由文本；作为额外输入交给分析模型参考，不是最终提示词覆盖。 */
  userNote?: string;
  gptImage2Channel?: GptImage2Channel;
  gptImage2Provider?: GptImage2Provider;
  /** Mask 局部编辑：与原图同尺寸的 PNG base64（透明区域=要编辑的区域）；缺省为普通生图。 */
  maskBase64?: string;
  /** Mask alpha 阈值（0-254，默认 127）。 */
  maskAlphaThreshold?: number;
  /** Seedream 5.0 Pro 专属：是否给输出图加"AI生成"水印，默认不加。 */
  watermark?: boolean;
}

interface TaskSubmitData {
  taskId?: string;
}

export interface TaskQueryResponse {
  taskId?: string | null;
  status: TaskStatus;
  progress?: number;
  result?: {
    mimeType: string;
    fileName: string;
    base64: string;
    width?: number;
    height?: number;
    sizeBytes: number;
    cosUrl?: string;
    cosKey?: string;
    key?: string;
  } | null;
  results?: Array<{
    mimeType: string;
    fileName: string;
    base64: string;
    width?: number;
    height?: number;
    sizeBytes: number;
    cosUrl?: string;
    cosKey?: string;
    key?: string;
  }> | null;
  images?: string[] | null;
  usages?: Array<{
    channel?: string | null;
    model?: string | null;
    inputTokens?: number;
    outputTokens?: number;
  }> | null;
  apiLog?: EmbeddedApiLog | null;
  promptKey?: string | null;
  prompt?: string | null;
  error?: { code?: string; message?: string } | string | null;
  /** 本次任务实际消耗的前端积分（生图时按定价固化；未配价为 null）。 */
  credits?: number | null;
}

export interface FrontendModelConfig {
  value: GenerationModel;
  label: string;
  shortName?: string;
  description?: string;
  defaultResolution?: string;
  defaultAspectRatio?: string;
  credits: Record<string, number>;
}

/** 拉取公开前端配置：模型显示名（后台可配）+ 各分辨率前端积分单价。 */
export async function fetchFrontendConfig(): Promise<FrontendModelConfig[]> {
  const response = await fetch('/api/frontend-config');
  const data = await parseJsonResponse<{ models?: FrontendModelConfig[] }>(response);
  return data.models || [];
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (typeof data?.code === 'number') {
    if (data.code !== 0) throw new Error(data?.data?.reason || data.message || `任务接口返回错误 (${data.code})`);
    return data.data as T;
  }
  if (!response.ok) throw new Error(data?.data?.reason || data?.message || data?.error || `任务接口请求失败 (${response.status})`);
  return data as T;
}

const SUBMIT_REQUEST_TIMEOUT_MS = 60_000;
const QUERY_REQUEST_TIMEOUT_MS = 30_000;

class RequestTimeoutError extends Error {}

async function fetchJsonWithTimeout<T>(input: RequestInfo | URL, init: RequestInit, timeoutMs: number, timeoutMessage: string): Promise<T> {
  const controller = new AbortController();
  const parentSignal = init.signal;
  let timedOut = false;
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    // body 解析必须与建连共用同一超时信号；否则 headers 已返回但 body 半开仍会永久 pending。
    return await parseJsonResponse<T>(response);
  } catch (error) {
    if (timedOut) throw new RequestTimeoutError(timeoutMessage);
    throw error;
  } finally {
    window.clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException('任务已取消', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(signal?.reason || new DOMException('任务已取消', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function toRequestReference(reference: CategorizedImages['ecommerce'][number]) {
  return {
    id: reference.id,
    slot: reference.slot,
    base64: reference.base64,
    mimeType: reference.mimeType,
    thumbnail: reference.thumbnail,
    role: reference.role,
    cosUrl: reference.cosUrl,
    cosKey: reference.cosKey,
    sourceWidth: reference.sourceWidth,
    sourceHeight: reference.sourceHeight,
  };
}

function toRequestImages(images: CategorizedImages): CategorizedImages {
  return { ecommerce: images.ecommerce.map(toRequestReference) };
}

interface PromptPreviewInput {
  promptKey?: string;
  optionKeys?: Record<string, string[]>;
  customPhotoStyle?: string;
  customShootingAngle?: string;
  customWrinkleLevel?: string;
  customOptions?: Record<string, string>;
  userNote?: string;
}

export interface PromptCatalogOption {
  value: string;
  label: string;
  previewImage?: string;
  order?: number;
}

export interface PromptCatalogGroup {
  key: string;
  label: string;
  section: string;
  enabled: boolean;
  order: number;
  selectionMode: 'single' | 'multiple';
  displayMode: 'button-grid' | 'chips' | 'select';
  allowCustom: boolean;
  customLabel: string;
  customPlaceholder: string;
  options: PromptCatalogOption[];
}

export interface PromptReferenceSlot {
  key: string;
  label: string;
  enabled: boolean;
  required: boolean;
  order: number;
  uploadLabel: string;
  help: string;
  allowUserNote: boolean;
  userNotePlaceholder: string;
  /** 此用途槽位允许上传的最大图片数。 */
  maxImages: number;
}

export interface PromptCatalog {
  promptKeys: { pro: string };
  referenceSlots: PromptReferenceSlot[];
  groups: PromptCatalogGroup[];
}

export async function fetchPromptCatalog(): Promise<PromptCatalog> {
  const response = await fetch('/api/prompts/catalog', { cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.code !== 0) {
    throw new Error(data?.message || `提示词目录加载失败 (${response.status})`);
  }
  return data.data as PromptCatalog;
}

/** 按当前选项向服务端请求拼装后的最终提示词，用于前端可编辑预览面板。 */
export async function fetchPromptPreview(input: PromptPreviewInput): Promise<string> {
  const response = await fetch('/api/prompts/build', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskType: 'mask_edit', ...input }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.code !== 0) {
    throw new Error(data?.message || `提示词预览失败 (${response.status})`);
  }
  return (data.data?.prompt as string) || '';
}

export async function submitGenerationTask(request: GenerationTaskRequest, signal?: AbortSignal): Promise<{ taskId: string; status: TaskStatus }> {
  const payload = {
    taskType: request.taskType || 'mask_edit',
    promptKey: request.promptKey,
    prompt: request.prompt,
    optionKeys: request.optionKeys,
    model: request.model,
    images: toRequestImages(request.images),
    aspectRatio: request.aspectRatio,
    imageSize: request.imageSize,
    resolution: request.resolution || 'auto',
    outputFormat: request.outputFormat,
    photoStyle: request.photoStyle,
    shootingAngle: request.shootingAngle,
    wrinkleLevel: request.wrinkleLevel,
    customPhotoStyle: request.customPhotoStyle,
    customShootingAngle: request.customShootingAngle,
    customWrinkleLevel: request.customWrinkleLevel,
    customOptions: request.customOptions,
    userNote: request.userNote,
    gptImage2Channel: request.gptImage2Channel,
    gptImage2Provider: request.gptImage2Provider,
    maskBase64: request.maskBase64,
    maskAlphaThreshold: request.maskAlphaThreshold,
    watermark: request.watermark,
  };
  const data = await fetchJsonWithTimeout<TaskSubmitData>('/task/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  }, SUBMIT_REQUEST_TIMEOUT_MS, '任务提交超时，请检查网络后重试');
  if (!data.taskId) throw new Error('任务提交失败，未返回 taskId');
  return { taskId: data.taskId, status: 'pending' };
}

export async function queryGenerationTask(taskId: string, signal?: AbortSignal, timeoutMs = QUERY_REQUEST_TIMEOUT_MS): Promise<TaskQueryResponse> {
  return fetchJsonWithTimeout<TaskQueryResponse>(`/task/query?taskId=${encodeURIComponent(taskId)}`, {
    cache: 'no-store',
    signal,
  }, timeoutMs, '任务查询超时');
}

// 2026-07-02：从 12 分钟提到 18 分钟。按当前后端最坏情况估算：image2 兜底链默认 4 个渠道，
// 前 3 个非最后渠道各 15 秒快速失败（约 45 秒），最后一个渠道在 4K 下按 imageSize 给足完整
// 生成时长最长 900 秒（15 分钟）——合计约 15.75 分钟，12 分钟明显不够，会出现「后端其实还在
// 正常兜底、前端却已经提示超时失败」的错位。18 分钟留出安全余量，同时仍远小于旧版可能出现的
// 几十分钟量级等待（旧版超时会被误判成软错误在原渠道重试，外加内部重试三次层层叠加）。
export async function pollGenerationTask(taskId: string, intervalMs = 3500, timeoutMs = 18 * 60 * 1000, signal?: AbortSignal): Promise<TaskQueryResponse> {
  const deadlineAt = Date.now() + timeoutMs;
  let immediate = true;
  for (;;) {
    if (signal?.aborted) throw signal.reason || new DOMException('任务已取消', 'AbortError');
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) throw new Error('任务查询超时，请稍后在服务端日志中检查结果。');
    if (!immediate) await wait(Math.min(intervalMs, remainingMs), signal);
    immediate = false;
    let task: TaskQueryResponse;
    try {
      task = await queryGenerationTask(taskId, signal, Math.min(QUERY_REQUEST_TIMEOUT_MS, Math.max(1, deadlineAt - Date.now())));
    } catch (error) {
      // 单次查询超时只代表这个连接失败；在总 deadline 前继续下一轮。
      if (error instanceof RequestTimeoutError && Date.now() < deadlineAt) continue;
      throw error;
    }
    if (task.status === 'success') return task;
    if (task.status === 'failed' || task.status === 'expired') {
      throw new Error((typeof task.error === 'string' ? task.error : task.error?.message) || (task.status === 'expired' ? '任务不存在或已过期' : '任务生成失败'));
    }
  }
}
