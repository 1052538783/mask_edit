/**
 * apiLog.ts — OpenAPI 强日志骨架（Phase 1C）。
 *
 * 每次生图落一行 JSONL 到 data/api-logs/<date>.jsonl。字段按 SPEC §5.3 分组。
 * 安全兜底：写入前对整条记录递归清洗——脱敏 sk- 开头的 Key、截断超长字符串（base64），
 * 即使调用方忘记处理也不会泄漏 Key 或写入数 MB base64。日志写入任何异常都被吞，绝不影响生图。
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { DATA_DIR } from '../lib/atomicJson';

const LOGS_DIR = path.join(DATA_DIR, 'api-logs');
const MAX_STRING_LEN = 512;
const KEY_PATTERN = /sk-[A-Za-z0-9_-]{6,}/g;
const FULL_TEXT_LOG_FIELDS = new Set(['finalPrompt', 'analysisRequestPrompt', 'apiRequest', 'apiResponse', 'apiMetadata']);

export interface ApiLogEntry {
  // 基础
  requestId: string;
  taskId?: string;
  sessionId?: string;
  functionName?: string;
  createdAt: string;
  finishedAt?: string;
  latencyMs?: number;
  status: string;
  // 模型与渠道
  modelFamily?: string;
  frontendModelName?: string;
  realModelName?: string;
  provider?: string;
  providerDisplayName?: string;
  providerAttempts?: {
    provider: string;
    status: string;
    errorClass?: string;
    errorMessage?: string;
    statusCode?: number | null;
    durationMs?: number;
    url?: string;
  }[];
  finalProvider?: string;
  fallbackOrder?: string[];
  // Prompt
  promptVersion?: number;
  selectedOptions?: Record<string, unknown>;
  promptVariables?: Record<string, unknown>;
  finalPrompt?: string;
  finalPromptHash?: string;
  /** 「专业提示词分析」发送给分析模型的完整输入（元指令+基础模板+参考图用途+已选选项+补充要求）。 */
  analysisRequestPrompt?: string;
  /** 「专业提示词分析」输入的哈希（便于对齐同一次分析）。 */
  analysisRequestPromptHash?: string;
  // 请求
  normalizedRequest?: Record<string, unknown>;
  /** 上游 API 请求体日志（Key 脱敏、图片 base64 占位后完整保留）。 */
  apiRequest?: string;
  /** 上游 API 响应体日志（Key 脱敏、图片 base64 占位后完整保留）。 */
  apiResponse?: string;
  /** 上游 API 调用元数据，例如供应商、重试、兜底、智能比例等。 */
  apiMetadata?: string;
  imageCount?: number;
  imageSourceTypes?: string[];
  requestBytes?: number;
  // 响应
  outputImageCount?: number;
  outputFormat?: string;
  /** 生成结果图的 COS URL（模型输出）。 */
  imageUrls?: string[];
  /** 本次调用发给模型的参考图 COS URL（模型输入）。用于日志追溯"到底送了哪几张"。 */
  referenceImageUrls?: string[];
  errorMessage?: string;
  errorClass?: string;
  // token / 成本（成本在 Phase 4 接入）
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCost?: number;
  actualCost?: number;
  estimatedCredits?: number;
  actualCredits?: number;
  // 耗时分段
  promptBuildMs?: number;
  imagePreprocessMs?: number;
  queueWaitMs?: number;
  providerRequestMs?: number;
  totalLatencyMs?: number;
}

export function newRequestId(): string {
  return `req_${randomUUID()}`;
}

export function hashPrompt(prompt: string): string {
  return createHash('sha256').update(prompt).digest('hex').slice(0, 16);
}

/** 脱敏：把 sk-xxxx 这类 Key 替换为前缀 + ***。 */
export function redactKey(value: string): string {
  return value.replace(KEY_PATTERN, m => `${m.slice(0, 5)}***`);
}

/** 截断超长字符串（如 base64），保留前 n 字符并标注原长度。 */
export function truncateBase64(value: string, n = 64): string {
  return value.length > n ? `${value.slice(0, n)}…[truncated ${value.length} chars]` : value;
}

function shouldKeepFullString(pathParts: string[]): boolean {
  const fieldName = pathParts[pathParts.length - 1];
  return FULL_TEXT_LOG_FIELDS.has(fieldName);
}

/** 递归清洗：脱敏 Key + 截断超长字符串。finalPrompt 需完整保留便于后台排查。 */
function sanitize(value: unknown, pathParts: string[] = []): unknown {
  if (typeof value === 'string') {
    const redacted = redactKey(value);
    if (shouldKeepFullString(pathParts)) return redacted;
    return redacted.length > MAX_STRING_LEN ? truncateBase64(redacted, 64) : redacted;
  }
  if (Array.isArray(value)) return value.map((item, index) => sanitize(item, [...pathParts, String(index)]));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = sanitize(v, [...pathParts, k]);
    return out;
  }
  return value;
}

function logFileForToday(): string {
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  return path.join(LOGS_DIR, `${date}.jsonl`);
}

/** 追加一条日志（JSONL）。内部已脱敏/截断，且永不抛。 */
export function writeApiLog(entry: ApiLogEntry): void {
  try {
    mkdirSync(LOGS_DIR, { recursive: true });
    const safe = sanitize(entry);
    appendFileSync(logFileForToday(), `${JSON.stringify(safe)}\n`, 'utf8');
  } catch (error) {
    console.error('[apiLog] write failed.', error);
  }
}
