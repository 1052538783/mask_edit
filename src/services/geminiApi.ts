/**
 * geminiApi.ts - Gemini API 服务层
 * 调用 API 并返回结果 + 嵌入式日志数据
 */

import type { EmbeddedApiLog, GenerationModel, GptImage2Channel, GptImage2Provider, OutputFormat } from './database';
import { parseImageDimensionsFromBase64 } from './imageDimensions';
import { runWithSoftRetry, classifyError } from '../server/providers/errors';
import { bananaEndpointFromChannel } from './bananaEndpoint';
import { lookup } from 'node:dns/promises';

export interface InlineData {
  mimeType: string;
  data: string;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceUrl?: string;
  /** 业务层显式指定的智能比例画幅来源；未指定时兼容旧请求并使用第一张参考图。 */
  smartAspectSource?: boolean;
}

export interface ContentPart {
  text?: string;
  inlineData?: InlineData;
}

export interface GenerationResult {
  imageBase64: string;
  mimeType: string;
  results?: Array<{ imageBase64: string; mimeType: string; outputIndex: number }>;
  text?: string;
  usage?: { promptTokens: number; completionTokens: number; };
  /** 本次 API 调用的日志快照（用于持久化存储） */
  apiLog: EmbeddedApiLog;
}

export interface ModelAuth {
  apiKey: string;
  gptImage2Channel?: GptImage2Channel;
  gptImage2Provider?: GptImage2Provider;
  bananaRouterApiKey?: string;
  bananaRouter1kApiKey?: string;
  mtuoApiKey?: string;
}

/**
 * 携带上游调用日志的错误类型。
 * 取代此前在 Error 上 `(err as any).apiLog = ...` 的弱类型挂载方式，
 * 让 getErrorApiLog / wrapErrorWithLog 可以用 instanceof 安全识别。
 */
class ApiCallError extends Error {
  readonly apiLog: EmbeddedApiLog;
  constructor(apiLog: EmbeddedApiLog, message?: string) {
    super(message || apiLog.error || 'API 调用失败');
    this.name = 'ApiCallError';
    this.apiLog = apiLog;
  }
}

// 本模块只在服务端（taskStore）运行，网关地址直接取环境变量；
// 历史上的浏览器代理分支（/api/apiyi 等 rewrites）已随纯前端调用路径一并移除。
const APIYI_PROXY_ENDPOINT = process.env.APIYI_BASE_URL || 'https://api.apiyi.com';
const BANANA_ROUTER_PROXY_ENDPOINT = process.env.BANANA_ROUTER_BASE_URL || 'https://api.bananarouter.com';
const MTUO_PROXY_ENDPOINT = process.env.MTUO_BASE_URL || 'https://api.mtuo.ai';
const GPT_IMAGE_2_GENERATIONS_ENDPOINT = `${APIYI_PROXY_ENDPOINT}/v1/images/generations`;
const GPT_IMAGE_2_EDITS_ENDPOINT = `${APIYI_PROXY_ENDPOINT}/v1/images/edits`;
const BANANA_ROUTER_GPT_IMAGE_2_MODEL = 'gpt-image-2';
const BANANA_ROUTER_GPT_IMAGE_2_GENERATIONS_ENDPOINT = `${BANANA_ROUTER_PROXY_ENDPOINT}/v1/images/generations`;
const BANANA_ROUTER_GPT_IMAGE_2_EDITS_ENDPOINT = `${BANANA_ROUTER_PROXY_ENDPOINT}/v1/images/edits`;
const MTUO_GPT_IMAGE_2_MODEL = 'gpt-image-2';
const MTUO_GPT_IMAGE_2_GENERATIONS_ENDPOINT = `${MTUO_PROXY_ENDPOINT}/v1/images/generations`;
const MTUO_GPT_IMAGE_2_EDITS_ENDPOINT = `${MTUO_PROXY_ENDPOINT}/v1/images/edits`;
const GPT_IMAGE_2_QUALITY = 'medium';
const GPT_IMAGE_2_VIP_MAX_ATTEMPTS = 3;
const GPT_IMAGE_2_VIP_RETRY_BASE_DELAY = 2000;
const GPT_IMAGE_2_MODEL_BY_CHANNEL: Record<GptImage2Channel, string> = {
  all: 'gpt-image-2-all',
  vip: 'gpt-image-2-vip',
};

const GPT_IMAGE_2_VIP_SIZE_MAP: Record<string, Record<string, string>> = {
  '1K': {
    '1:1': '1536x1536',
    '2:3': '1024x1536',
    '3:2': '1536x1024',
    '3:4': '1152x1536',
    '4:3': '1536x1152',
    '4:5': '1232x1536',
    '5:4': '1536x1232',
    '9:16': '864x1536',
    '16:9': '1536x864',
  },
  '2K': {
    '1:1': '2048x2048',
    '2:3': '1360x2048',
    '3:2': '2048x1360',
    '3:4': '1536x2048',
    '4:3': '2048x1536',
    '4:5': '1632x2048',
    '5:4': '2048x1632',
    '9:16': '1152x2048',
    '16:9': '2048x1152',
    '21:9': '2048x864',
  },
  '4K': {
    '1:1': '2880x2880',
    '2:3': '2336x3520',
    '3:2': '3520x2336',
    '3:4': '2480x3312',
    '4:3': '3312x2480',
    '4:5': '2560x3216',
    '5:4': '3216x2560',
    '9:16': '2160x3840',
    '16:9': '3840x2160',
    '21:9': '3840x1632',
  },
};

const GPT_IMAGE_2_LIMITS = {
  maxEdge: 3840,
  minPixels: 655_360,
  maxPixels: 8_294_400,
  maxRatio: 3,
  multiple: 16,
} as const;

const SMART_TIER_TARGET_PIXELS: Record<string, number> = {
  '1K': 1_638_400,
  '2K': 4_194_304,
  '4K': 8_294_400,
};

interface SmartSizeResult {
  size: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  tier: string;
  warnings: string[];
}

interface ResolvedGptSize {
  size: string;
  aspectRatioMode: 'smart' | 'fixed';
  requestedSmartSize?: string;
  actualFallbackSize?: string;
  sourceImageSize?: string;
  sizeWarnings?: string[];
}

function floorToMultiple(value: number, multiple: number): number {
  return Math.max(multiple, Math.floor(value / multiple) * multiple);
}

function ceilToMultiple(value: number, multiple: number): number {
  return Math.max(multiple, Math.ceil(value / multiple) * multiple);
}

function normalizeGptImage2Size(width: number, height: number): { width: number; height: number; warnings: string[] } {
  const limits = GPT_IMAGE_2_LIMITS;
  const warnings: string[] = [];
  let nextWidth = width;
  let nextHeight = height;

  const ensureRatio = () => {
    const longEdge = Math.max(nextWidth, nextHeight);
    const shortEdge = Math.min(nextWidth, nextHeight);
    if (longEdge / shortEdge <= limits.maxRatio) return;
    const requiredShortEdge = ceilToMultiple(longEdge / limits.maxRatio, limits.multiple);
    if (nextWidth >= nextHeight) nextHeight = requiredShortEdge;
    else nextWidth = requiredShortEdge;
    warnings.push('原图比例超过 3:1，已使用最小画布补边到 GPT-image-2 合法比例');
  };

  const scaleDownByMaxEdge = () => {
    const maxEdge = Math.max(nextWidth, nextHeight);
    if (maxEdge <= limits.maxEdge) return;
    const scale = limits.maxEdge / maxEdge;
    nextWidth *= scale;
    nextHeight *= scale;
    warnings.push('最大边超过 3840px，已等比缩小');
  };

  const scaleDownByPixels = () => {
    const pixels = nextWidth * nextHeight;
    if (pixels <= limits.maxPixels) return;
    const scale = Math.sqrt(limits.maxPixels / pixels);
    nextWidth *= scale;
    nextHeight *= scale;
    warnings.push('总像素超过 GPT-image-2 上限，已等比缩小');
  };

  const scaleUpByPixels = () => {
    const pixels = nextWidth * nextHeight;
    if (pixels >= limits.minPixels) return;
    const scale = Math.sqrt(limits.minPixels / pixels);
    nextWidth *= scale;
    nextHeight *= scale;
    warnings.push('总像素低于 GPT-image-2 下限，已等比放大');
  };

  ensureRatio();
  scaleUpByPixels();
  scaleDownByMaxEdge();
  scaleDownByPixels();

  nextWidth = floorToMultiple(nextWidth, limits.multiple);
  nextHeight = floorToMultiple(nextHeight, limits.multiple);

  ensureRatio();
  scaleUpByPixels();
  scaleDownByMaxEdge();
  scaleDownByPixels();

  nextWidth = floorToMultiple(nextWidth, limits.multiple);
  nextHeight = floorToMultiple(nextHeight, limits.multiple);

  return { width: nextWidth, height: nextHeight, warnings };
}

function computeGptImage2SmartSize(sourceWidth: number, sourceHeight: number, tier: string): SmartSizeResult {
  const normalizedTier = normalizeImageSize(tier);
  const base = normalizeGptImage2Size(sourceWidth, sourceHeight);
  const targetPixels = SMART_TIER_TARGET_PIXELS[normalizedTier] || SMART_TIER_TARGET_PIXELS['2K'];
  const scale = Math.sqrt(targetPixels / (base.width * base.height));
  const target = normalizeGptImage2Size(base.width * scale, base.height * scale);
  return {
    size: `${target.width}x${target.height}`,
    width: target.width,
    height: target.height,
    sourceWidth,
    sourceHeight,
    tier: normalizedTier,
    warnings: [...base.warnings, ...target.warnings],
  };
}

function parseSize(value: string): { width: number; height: number } {
  const [width, height] = value.split('x').map(Number);
  return { width, height };
}

function findNearestFixedSize(size: string, imageSize: string): string {
  const ideal = parseSize(size);
  const idealRatio = ideal.width / ideal.height;
  const idealPixels = ideal.width * ideal.height;
  const candidates = Object.values(GPT_IMAGE_2_VIP_SIZE_MAP[normalizeImageSize(imageSize)] || GPT_IMAGE_2_VIP_SIZE_MAP['2K']);
  return candidates.reduce((best, candidate) => {
    const current = parseSize(candidate);
    const bestSize = parseSize(best);
    const currentScore = Math.abs((current.width / current.height) - idealRatio) * 10_000_000 + Math.abs((current.width * current.height) - idealPixels);
    const bestScore = Math.abs((bestSize.width / bestSize.height) - idealRatio) * 10_000_000 + Math.abs((bestSize.width * bestSize.height) - idealPixels);
    return currentScore < bestScore ? candidate : best;
  }, candidates[0]);
}

function isSmartAspectRatio(aspectRatio: string): boolean {
  return aspectRatio === 'smart';
}

function resolveGptImage2RequestSize(aspectRatio: string, imageSize: string, images: InlineData[], useFixedFallback: boolean): ResolvedGptSize {
  if (!isSmartAspectRatio(aspectRatio)) {
    return { size: resolveGptImage2VipSize(aspectRatio, imageSize), aspectRatioMode: 'fixed' };
  }
  const primaryImage = images.find(image => image.smartAspectSource) || images[0];
  const parsedDimensions = primaryImage && (!primaryImage.sourceWidth || !primaryImage.sourceHeight) ? parseImageDimensionsFromBase64(primaryImage.data, primaryImage.mimeType) : undefined;
  const sourceWidth = primaryImage?.sourceWidth || parsedDimensions?.width;
  const sourceHeight = primaryImage?.sourceHeight || parsedDimensions?.height;
  if (!sourceWidth || !sourceHeight) {
    throw new Error('请先上传有效参考图，智能比例会优先跟随场景构图图，未上传场景图时跟随主商品图。');
  }
  const smartSize = computeGptImage2SmartSize(sourceWidth, sourceHeight, imageSize);
  const actualSize = useFixedFallback ? findNearestFixedSize(smartSize.size, imageSize) : smartSize.size;
  return {
    size: actualSize,
    aspectRatioMode: 'smart',
    requestedSmartSize: smartSize.size,
    actualFallbackSize: useFixedFallback && actualSize !== smartSize.size ? actualSize : undefined,
    sourceImageSize: `${smartSize.sourceWidth}x${smartSize.sourceHeight}`,
    sizeWarnings: smartSize.warnings,
  };
}

/**
 * 对请求/响应体做 base64 脱敏（只脱敏 data 字段）
 */
function sanitizeForStorage(obj: unknown, parentKey?: string): unknown {
  if (parentKey && /api[-_]?key|authorization|secret|token|providerSecret/i.test(parentKey)) {
    return '[REDACTED]';
  }
  if (typeof obj === 'string') {
    return sanitizeTextForStorage(obj, parentKey);
  }
  if (Array.isArray(obj)) return obj.map(item => sanitizeForStorage(item));
  if (obj && typeof obj === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
      cleaned[key] = sanitizeForStorage(val, key);
    }
    return cleaned;
  }
  return obj;
}

function isLikelyBase64(value: string): boolean {
  if (value.length < 500) return false;
  if (value.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/\r\n]+={0,2}$/.test(value);
}

function sanitizeTextForStorage(value: string, parentKey?: string): string {
  const dataUrlMatch = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
  if (dataUrlMatch) {
    return `[DATA_URL_IMAGE mime=${dataUrlMatch[1]} length=${dataUrlMatch[2].length}]`;
  }

  let redacted = value.replace(/data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]{500,})/g, (_match, mimeType: string, data: string) => (
    `[DATA_URL_IMAGE mime=${mimeType} length=${data.length}]`
  ));

  if (isLikelyBase64(redacted) || ((parentKey === 'data' || parentKey === 'b64_json' || parentKey === 'image' || parentKey === 'image_url') && isLikelyBase64(redacted))) {
    return `[BASE64_IMAGE length=${redacted.length}]`;
  }

  redacted = redacted.replace(/"([A-Za-z0-9+/\r\n]{800,}={0,2})"/g, (_match, data: string) => (
    isLikelyBase64(data) ? `"[BASE64_IMAGE length=${data.length}]"` : `"${data}"`
  ));

  if (redacted.length > 20000) {
    return `${redacted.slice(0, 20000)}\n...[truncated ${redacted.length - 20000} chars]`;
  }

  return redacted;
}

function sanitizeResponseTextForStorage(value: string): string {
  try {
    const parsed = JSON.parse(value);
    return JSON.stringify(sanitizeForStorage(parsed), null, 2);
  } catch {
    return sanitizeTextForStorage(value);
  }
}

function tryParseJson(text: string): any | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function normalizeApiErrorMessage(status: number, responseText: string): string {
  const data = tryParseJson(responseText);
  const rawMessage = data?.error?.message || data?.localized_message || responseText;
  const code = data?.error?.code || data?.code;
  const type = data?.error?.type || data?.type;
  const violations = Array.isArray(data?.error?.metadata?.raw_response?.safety_violations)
    ? data.error.metadata.raw_response.safety_violations.join(', ')
    : '';
  const normalized = `${rawMessage} ${code || ''} ${type || ''} ${violations}`.toLowerCase();

  if (normalized.includes('safety') || normalized.includes('rejected by the safety system')) {
    return '请求被模型安全策略拒绝。已为后续请求加入更明确的电商产品摄影安全边界；如果仍失败，请更换模特参考图或减少人物相关描述后重试。';
  }

  if (status === 401 || status === 403) {
    return 'API Key 无效、余额不足或当前模型无调用权限，请检查设置中的 API Key 与上游账户权限。';
  }

  if (status === 429) {
    return '请求过于频繁或触发上游限流，请稍后重试。';
  }

  const compactMessage = String(rawMessage).replace(/\s+/g, ' ').trim();
  return `API 请求失败 (${status}): ${compactMessage.substring(0, 300)}`;
}

function resolveGptImage2VipSize(aspectRatio: string, imageSize: string): string {
  const normalizedSize = normalizeImageSize(imageSize);
  const size = GPT_IMAGE_2_VIP_SIZE_MAP[normalizedSize]?.[aspectRatio];
  if (!size) throw new Error('1K 暂不支持 21:9，请切换到 2K 或 4K。');
  return size;
}

function stripDataUrl(value: string): { base64: string; mimeType: string } {
  const match = value.match(/^data:([^;]+);base64,(.*)$/);
  if (!match) return { base64: value, mimeType: 'image/png' };
  return { mimeType: match[1], base64: match[2] };
}

const OPENAI_IMAGE_MAX_REFERENCE_BYTES = 50 * 1024 * 1024;
const OPENAI_IMAGE_URL_DOWNLOAD_TIMEOUT_MS = 30_000;

function remoteImageUrl(image: InlineData): string | undefined {
  const inlineValue = image.data.trim();
  if (/^https?:\/\//i.test(inlineValue)) return inlineValue;
  if (!inlineValue && image.sourceUrl && /^https?:\/\//i.test(image.sourceUrl.trim())) return image.sourceUrl.trim();
  return undefined;
}

function isBlockedRemoteAddress(address: string): boolean {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, '');
  const mappedIpv4 = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (mappedIpv4) return isBlockedRemoteAddress(mappedIpv4);
  if (normalized.includes(':')) {
    return normalized === '::'
      || normalized === '::1'
      || /^f[cd][0-9a-f:]*$/.test(normalized)
      || /^fe[89ab][0-9a-f:]*$/.test(normalized)
      || /^ff[0-9a-f:]*$/.test(normalized);
  }
  const octets = normalized.split('.').map(Number);
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [a, b] = octets;
  return a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224;
}

async function assertSafeRemoteImageUrl(value: string): Promise<URL> {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
    throw new Error('参考图 URL 必须是不含认证信息、使用标准 443 端口的 HTTPS 公网地址。');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const blockedHostname = hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || isBlockedRemoteAddress(hostname);
  if (blockedHostname) throw new Error('参考图 URL 不得指向本机、链路本地或内网地址。');
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('参考图 URL 域名解析失败。');
  }
  if (addresses.length === 0 || addresses.some(item => isBlockedRemoteAddress(item.address))) {
    throw new Error('参考图 URL 域名解析到了本机、链路本地或内网地址。');
  }
  return parsed;
}

function detectedImageMimeType(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return undefined;
}

async function downloadRemoteImageAsFile(value: string, index: number): Promise<File> {
  const url = await assertSafeRemoteImageUrl(value);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OPENAI_IMAGE_URL_DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error(`参考图 URL 下载失败 (HTTP ${response.status})。`);
    const declaredBytes = Number(response.headers.get('content-length') || 0);
    if (declaredBytes > OPENAI_IMAGE_MAX_REFERENCE_BYTES) {
      throw new Error(`参考图 URL 文件超过 ${OPENAI_IMAGE_MAX_REFERENCE_BYTES / 1024 / 1024}MB 上限。`);
    }
    const mimeType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!mimeType.startsWith('image/')) throw new Error(`参考图 URL 返回了非图片类型：${mimeType || 'unknown'}。`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > OPENAI_IMAGE_MAX_REFERENCE_BYTES) {
      throw new Error(`参考图 URL 文件超过 ${OPENAI_IMAGE_MAX_REFERENCE_BYTES / 1024 / 1024}MB 上限。`);
    }
    const detectedMimeType = detectedImageMimeType(bytes);
    if (!detectedMimeType || detectedMimeType !== mimeType) {
      throw new Error(`参考图 URL 的文件内容与声明类型不一致：${mimeType || 'unknown'}。`);
    }
    const base64 = Buffer.from(bytes).toString('base64');
    const dimensions = parseImageDimensionsFromBase64(base64, detectedMimeType);
    if (!dimensions || dimensions.width > 16_384 || dimensions.height > 16_384 || dimensions.width * dimensions.height > 100_000_000) {
      throw new Error('参考图 URL 的图片尺寸无法识别或超过安全上限。');
    }
    const extension = detectedMimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    return new File([bytes], `reference-${index + 1}.${extension}`, { type: detectedMimeType });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(`参考图 URL 下载超时（${OPENAI_IMAGE_URL_DOWNLOAD_TIMEOUT_MS / 1000}秒）。`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function inlineDataToFile(image: InlineData, index: number): Promise<File> {
  const sourceUrl = remoteImageUrl(image);
  if (sourceUrl) return downloadRemoteImageAsFile(sourceUrl, index);
  const normalized = stripDataUrl(image.data);
  const binary = atob(normalized.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.byteLength > OPENAI_IMAGE_MAX_REFERENCE_BYTES) {
    throw new Error(`参考图文件超过 ${OPENAI_IMAGE_MAX_REFERENCE_BYTES / 1024 / 1024}MB 上限。`);
  }
  const mimeType = normalized.mimeType === 'image/png' && image.mimeType ? image.mimeType : normalized.mimeType;
  const extension = mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  return new File([bytes], `reference-${index + 1}.${extension}`, { type: mimeType });
}

function collectPromptAndImages(parts: ContentPart[]): { prompt: string; images: InlineData[] } {
  const promptSegments: string[] = [];
  const images: InlineData[] = [];

  for (const part of parts) {
    if (part.text) promptSegments.push(part.text);
    if (part.inlineData) images.push(part.inlineData);
  }

  return { prompt: promptSegments.join('\n\n'), images: images.slice(0, 16) };
}

function toGeminiRequestParts(parts: ContentPart[]): ContentPart[] {
  return parts.map(part => {
    const requestPart: ContentPart = {};
    if (part.text) requestPart.text = part.text;
    if (part.inlineData) {
      requestPart.inlineData = {
        mimeType: part.inlineData.mimeType,
        data: part.inlineData.data,
      };
    }
    return requestPart;
  });
}

interface RetryAttemptLog {
  attempt: number;
  statusCode: number | null;
  durationMs: number;
  requestId?: string;
  error?: string;
  retryAfterMs?: number;
  delayMs?: number;
  errorClass?: string;
}

function imageFileLog(image: InlineData, index: number, fieldName: string) {
  const extension = image.mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  return {
    fieldName,
    fileName: `reference-${index + 1}.${extension}`,
    mimeType: image.mimeType,
    base64: remoteImageUrl(image) ? '[REMOTE_URL_DOWNLOADED_TO_FILE]' : image.data,
  };
}

function formatJsonRequestBodyForLog(body: unknown): string {
  return JSON.stringify(sanitizeForStorage(body), null, 2);
}

function formatMultipartRequestBodyForLog(fields: Record<string, string | number | undefined>, images: InlineData[], fieldName: string): string {
  return JSON.stringify(sanitizeForStorage({
    __bodyType: 'multipart/form-data',
    fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
    files: images.map((image, index) => imageFileLog(image, index, fieldName)),
  }), null, 2);
}

function formatCallMetadataForLog(metadata: Record<string, unknown>, retryHistory?: RetryAttemptLog[], maxAttempts = GPT_IMAGE_2_VIP_MAX_ATTEMPTS): string {
  return JSON.stringify(sanitizeForStorage({
    ...metadata,
    retry: retryHistory ? { maxAttempts, attempts: retryHistory } : undefined,
  }), null, 2);
}

function resolveApiYiKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? auth : auth.apiKey;
}

function resolveBananaRouterKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? '' : auth.bananaRouterApiKey || '';
}

function resolveBananaRouter1kKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? '' : auth.bananaRouter1kApiKey || auth.bananaRouterApiKey || '';
}

function getErrorApiLog(error: unknown): EmbeddedApiLog | undefined {
  return error instanceof ApiCallError ? error.apiLog : undefined;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function metadataObject(metadata?: string): Record<string, unknown> {
  const parsed = tryParseJson(metadata || '{}');
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function retryAttemptFromError(error: unknown, attempt: number, delayMs?: number): RetryAttemptLog {
  const apiLog = getErrorApiLog(error);
  return {
    attempt,
    statusCode: apiLog?.statusCode ?? null,
    durationMs: apiLog?.durationMs ?? 0,
    error: apiLog?.error || getErrorMessage(error),
    delayMs,
    errorClass: classifyError(error),
  };
}

function withRetryMetadata(apiLog: EmbeddedApiLog, retryHistory: RetryAttemptLog[], maxAttempts: number): EmbeddedApiLog {
  if (retryHistory.length === 0) return apiLog;
  return {
    ...apiLog,
    metadata: formatCallMetadataForLog(metadataObject(apiLog.metadata), retryHistory, maxAttempts),
  };
}

async function runBananaChannelWithRetry(run: () => Promise<GenerationResult>, maxRetries: number): Promise<GenerationResult> {
  const retryHistory: RetryAttemptLog[] = [];
  const safeMaxRetries = Math.max(0, Math.floor(maxRetries));
  const maxAttempts = safeMaxRetries + 1;
  try {
    const result = await runWithSoftRetry(run, {
      maxRetries: safeMaxRetries,
      baseDelayMs: 800,
      maxDelayMs: 30_000,
      onRetry: event => {
        retryHistory.push(retryAttemptFromError(event.error, event.attempt, event.delayMs));
      },
    });
    return retryHistory.length > 0
      ? { ...result, apiLog: withRetryMetadata(result.apiLog, retryHistory, maxAttempts) }
      : result;
  } catch (error) {
    if (retryHistory.length === 0) throw error;
    const finalAttempt = retryAttemptFromError(error, retryHistory.length + 1);
    const history = [...retryHistory, finalAttempt];
    const apiLog = getErrorApiLog(error);
    if (apiLog) throw new ApiCallError(withRetryMetadata(apiLog, history, maxAttempts), getErrorMessage(error));
    throw error;
  }
}

function buildFallbackApiLog(
  primaryProvider: string,
  fallbackProvider: string,
  primaryError: unknown,
  fallbackLog: EmbeddedApiLog,
): EmbeddedApiLog {
  const primaryLog = getErrorApiLog(primaryError);
  const primaryMessage = getErrorMessage(primaryError);
  return {
    url: `${primaryLog?.url || primaryProvider} -> ${fallbackLog.url}`,
    method: fallbackLog.method,
    requestBody: JSON.stringify(sanitizeForStorage({
      __logType: 'fallback-attempt-trace',
      note: '这不是单次 HTTP 请求体，而是按真实发生顺序记录的兜底调用轨迹。每个 attempt.requestBody 才是对应上游请求的真实 body 或 multipart 字段。',
      fallback: {
        primaryProvider,
        fallbackProvider,
        reason: primaryMessage,
      },
      primaryAttempt: primaryLog ? {
        url: primaryLog.url,
        method: primaryLog.method,
        statusCode: primaryLog.statusCode,
        durationMs: primaryLog.durationMs,
        success: primaryLog.success,
        error: primaryLog.error,
        requestBody: primaryLog.requestBody,
      } : { error: primaryMessage },
      fallbackAttempt: {
        url: fallbackLog.url,
        method: fallbackLog.method,
        statusCode: fallbackLog.statusCode,
        durationMs: fallbackLog.durationMs,
        success: fallbackLog.success,
        error: fallbackLog.error,
        requestBody: fallbackLog.requestBody,
      },
    }), null, 2),
    metadata: JSON.stringify(sanitizeForStorage({
      logType: 'fallback-attempt-trace',
      primaryProvider,
      fallbackProvider,
    }), null, 2),
    statusCode: fallbackLog.statusCode,
    responseBody: JSON.stringify(sanitizeForStorage({
      primaryAttempt: primaryLog ? {
        statusCode: primaryLog.statusCode,
        responseBody: primaryLog.responseBody,
        error: primaryLog.error,
      } : { error: primaryMessage },
      fallbackAttempt: {
        statusCode: fallbackLog.statusCode,
        responseBody: fallbackLog.responseBody,
        error: fallbackLog.error,
      },
    }), null, 2),
    // primaryLog 现在基本总有值（见 generateBananaWithChannels 里的说明，2026-07-02 起所有失败都带 apiLog），
    // 这里的 || 0 只是防御性兜底，正常情况下耗时统计已经是首次尝试 + 兜底尝试两段耗时相加，不会漏计。
    durationMs: (primaryLog?.durationMs || 0) + fallbackLog.durationMs,
    success: fallbackLog.success,
    error: fallbackLog.success
      ? `${primaryProvider} 调用失败，已自动兜底到 ${fallbackProvider} 并生成成功。原始错误：${primaryMessage}`
      : `${primaryProvider} 调用失败后，${fallbackProvider} 兜底也失败：${fallbackLog.error || getErrorMessage(primaryError)}`,
  };
}

function resolveMtuoKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? '' : auth.mtuoApiKey || '';
}

function normalizeImageSize(imageSize: string): string {
  return imageSize === '512' ? '1K' : imageSize;
}

function assertSupportedTierRatio(imageSize: string, aspectRatio: string) {
  if (normalizeImageSize(imageSize) === '1K' && aspectRatio === '21:9') {
    throw new Error('1K 暂不支持 21:9，请切换到 2K 或 4K。');
  }
}

function getTimeoutMs(model: GenerationModel, imageSize: string): number {
  const normalizedSize = normalizeImageSize(imageSize);
  if (model === 'banana2' || model === 'banana2pro') {
    if (normalizedSize === '1K') return 180_000;
    if (normalizedSize === '2K') return 300_000;
    return 600_000;
  }
  if (normalizedSize === '1K') return 180_000;
  if (normalizedSize === '2K') return 480_000;
  return 900_000;
}


function formatToMimeType(outputFormat: OutputFormat): string {
  return outputFormat === 'jpeg' ? 'image/jpeg' : `image/${outputFormat}`;
}

function isOutputFormatUnsupported(responseText: string): boolean {
  return /output[_-]?format|unsupported|unrecognized|unknown parameter|invalid parameter|不支持|未知参数/i.test(responseText);
}

function isRetryableGptImage2VipStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) return Math.max(0, timestamp - Date.now());
  return null;
}

function getBackoffDelayMs(attempt: number, retryAfterMs?: number | null): number {
  if (retryAfterMs !== null && retryAfterMs !== undefined) return retryAfterMs;
  const exponentialDelay = GPT_IMAGE_2_VIP_RETRY_BASE_DELAY * (2 ** (attempt - 1));
  const jitter = Math.floor(Math.random() * 500);
  return exponentialDelay + jitter;
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function parseGptImage2VipImageResponse(data: any, outputFormat: OutputFormat): Promise<{ imageBase64: string; mimeType: string; results: Array<{ imageBase64: string; mimeType: string; outputIndex: number }>; text?: string }> {
  const imageItems = Array.isArray(data?.data) ? data.data : [];
  const results = imageItems.flatMap((imageData: any, index: number) => {
    if (imageData?.b64_json) {
      const { base64, mimeType } = stripDataUrl(imageData.b64_json);
      return [{ imageBase64: base64, mimeType: mimeType || formatToMimeType(outputFormat), outputIndex: index + 1 }];
    }
    if (imageData?.url) return [{ imageBase64: imageData.url, mimeType: 'image/url', outputIndex: index + 1 }];
    return [];
  });
  if (results.length > 0) {
    return {
      imageBase64: results[0].imageBase64,
      mimeType: results[0].mimeType,
      results,
      text: imageItems.map((item: any) => item?.revised_prompt).filter(Boolean).join('\n\n') || undefined,
    };
  }

  const content = data?.choices?.[0]?.message?.content || data?.output_text;
  const text = typeof content === 'string' ? content : JSON.stringify(content || data || '');
  const dataUrlMatch = text.match(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/);
  if (dataUrlMatch) {
    const { base64, mimeType } = stripDataUrl(dataUrlMatch[0]);
    return { imageBase64: base64, mimeType, results: [{ imageBase64: base64, mimeType, outputIndex: 1 }], text };
  }
  const urlMatch = text.match(/https?:\/\/[^\s)"']+\.(?:png|jpe?g|webp)(?:\?[^\s)"']*)?/i);
  if (urlMatch) {
    return { imageBase64: urlMatch[0], mimeType: 'image/url', results: [{ imageBase64: urlMatch[0], mimeType: 'image/url', outputIndex: 1 }], text };
  }
  throw new Error('API 响应中未找到图片数据');
}

/**
 * 调用 Gemini 生成图片
 * 返回结果图 + 嵌入式 API 日志
 */
export async function generateContentFromParts(
  auth: string | ModelAuth,
  parts: ContentPart[],
  aspectRatio: string = '3:4',
  imageSize: string = '2K',
  model: GenerationModel = 'image2',
  outputFormat: OutputFormat = 'png',
  image2Channels?: ResolvedImage2Channel[],
  resolvedChannels?: ResolvedGenerationChannel[],
  /** GPT-Image-2 原生蒙版编辑（仅 image2 使用）：透明区域=待编辑区域，与本项目蒙版约定一致。 */
  maskInlineData?: InlineData,
  /** Seedream 5.0 Pro 专属：是否在输出图右下角添加"AI生成"水印，默认不加。 */
  watermark: boolean = false,
): Promise<GenerationResult> {
  assertSupportedTierRatio(imageSize, aspectRatio);
  if (model === 'image2' || (model as string) === 'gpt-image-2-vip') {
    return generateImage2WithFallback(auth, parts, aspectRatio, imageSize, outputFormat, image2Channels, maskInlineData);
  }
  if (model === 'seedream5pro') {
    return generateSeedreamWithChannels(resolvedChannels || [], parts, imageSize, outputFormat, watermark);
  }
  // banana2 / banana2pro：完全由后台渠道配置驱动（enabled/order/provider/baseURL/realModel/apiKeyEnv）。
  return generateBananaWithChannels(resolvedChannels || [], parts, aspectRatio, imageSize, model);
}

/** 一次 banana 生图请求的目标：由后台渠道配置（provider/baseURL/realModel）+ 运行期 Key 解析而来。 */
interface BananaRequestTarget { apiKey: string; endpoint: string; provider: string; upstreamModel: string; timeoutMs: number }

async function generateWithBananaChannel(
  target: BananaRequestTarget,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  model: GenerationModel,
): Promise<GenerationResult> {
  const banana2Target = target;
  if (!banana2Target.apiKey.trim()) {
    throw new Error(`渠道「${banana2Target.provider}」未配置 API Key（对应环境变量为空），请在 .env.local 配置后重试。`);
  }

  const requestBody = {
    contents: [{ parts: toGeminiRequestParts(parts) }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      thinkingConfig: {
        thinkingLevel: 'HIGH',
        includeThoughts: true,
      },
      imageConfig: isSmartAspectRatio(aspectRatio) ? { imageSize } : { aspectRatio, imageSize },
    },
  };
  const requestBodyForLog = formatJsonRequestBodyForLog(requestBody);
  const metadataForLog = formatCallMetadataForLog({
    provider: banana2Target.provider,
    upstreamModel: banana2Target.upstreamModel,
    requestBodySource: 'exact-json-body',
  });

  // 该渠道的有效超时 = min(后台配置的「超时(秒)」, 按模型+分辨率算出的合理生成时长)。
  // 后台把某个渠道（比如 BananaRouter）的超时调低，就能让它先快速失败、尽快切到下一个渠道，
  // 而不会被 getTimeoutMs 的大数值盖过——这个后台字段现在是真的生效，不再是摆设。
  const effectiveTimeoutMs = Math.min(banana2Target.timeoutMs, getTimeoutMs(model, imageSize));
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  const startTime = Date.now();

  try {
    const response = await fetch(banana2Target.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${banana2Target.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    const durationMs = Date.now() - startTime;

    if (!response.ok) {
      const errorText = await response.text();
      // 构建失败日志
      const apiLog: EmbeddedApiLog = {
        url: banana2Target.endpoint,
        method: 'POST',
        requestBody: requestBodyForLog,
        metadata: metadataForLog,
        statusCode: response.status,
        responseBody: sanitizeResponseTextForStorage(errorText),
        durationMs,
        success: false,
        error: `HTTP ${response.status}: ${errorText.substring(0, 200)}`,
      };
      throw new ApiCallError(apiLog, `API 请求失败 (${response.status}): ${errorText}`);
    }

    const data = await response.json();


    if (data.error) {
      const apiLog: EmbeddedApiLog = {
        url: banana2Target.endpoint,
        method: 'POST',
        requestBody: requestBodyForLog,
        metadata: metadataForLog,
        statusCode: response.status,
        responseBody: JSON.stringify(sanitizeForStorage(data), null, 2),
        durationMs,
        success: false,
        error: `API Error (${data.error.code}): ${data.error.message}`,
      };
      throw new ApiCallError(apiLog, `API 错误 (${data.error.code}): ${data.error.message}`);
    }

    if (!data.candidates || data.candidates.length === 0) {
      // 常见于 Gemini 因安全策略/内容审核直接拒绝生成：只在 promptFeedback.blockReason 里说明原因，
      // 不是网络错误——之前这里是裸 Error，没有 apiLog，后台日志完全查不到这次失败，跟别的失败长得一模一样。
      const blockReason = data.promptFeedback?.blockReason;
      const apiLog: EmbeddedApiLog = {
        url: banana2Target.endpoint,
        method: 'POST',
        requestBody: requestBodyForLog,
        metadata: metadataForLog,
        statusCode: response.status,
        responseBody: JSON.stringify(sanitizeForStorage(data), null, 2),
        durationMs,
        success: false,
        error: blockReason ? `未返回候选结果，promptFeedback.blockReason=${blockReason}` : '未返回任何候选结果（无 promptFeedback 说明）',
      };
      throw new ApiCallError(apiLog, blockReason ? `请求被安全策略拦截（${blockReason}），请调整参考图或提示词后重试` : 'API 未返回任何结果');
    }

    const candidate = data.candidates[0];
    let imageBase64 = '';
    let mimeType = 'image/png';
    let text = '';

    for (const part of candidate.content.parts) {
      if (part.thought) continue;
      if (part.inlineData) {
        imageBase64 = part.inlineData.data;
        mimeType = part.inlineData.mimeType;
      } else if (part.text) {
        text += part.text;
      }
    }

    if (!imageBase64) {
      // 同上：常见于 finishReason='SAFETY'/'PROHIBITED_CONTENT' 等安全拦截，只是这次候选结果本身存在、
      // 只是没有图片 part。之前同样是裸 Error，没有 apiLog。
      const finishReason = candidate.finishReason;
      const apiLog: EmbeddedApiLog = {
        url: banana2Target.endpoint,
        method: 'POST',
        requestBody: requestBodyForLog,
        metadata: metadataForLog,
        statusCode: response.status,
        responseBody: JSON.stringify(sanitizeForStorage(data), null, 2),
        durationMs,
        success: false,
        error: finishReason ? `候选结果无图片数据，finishReason=${finishReason}` : '候选结果无图片数据（无 finishReason 说明）',
      };
      throw new ApiCallError(apiLog, finishReason ? `未生成图片（${finishReason}），可能被安全策略拦截，请调整参考图或提示词后重试` : 'API 响应中未找到图片数据');
    }

    // 构建成功日志
    const apiLog: EmbeddedApiLog = {
      url: banana2Target.endpoint,
      method: 'POST',
      requestBody: requestBodyForLog,
      metadata: metadataForLog,
      statusCode: response.status,
      responseBody: JSON.stringify(sanitizeForStorage(data), null, 2),
      durationMs,
      success: true,
    };

    return {
      imageBase64,
      mimeType,
      text: text || undefined,
      usage: data.usageMetadata ? {
        promptTokens: data.usageMetadata.promptTokenCount,
        completionTokens: data.usageMetadata.candidatesTokenCount,
      } : undefined,
      apiLog,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    // 已经带 apiLog 的错误（!response.ok / data.error / 无候选结果 / 无图片数据）直接透传，不要重复包装。
    if (error instanceof ApiCallError) throw error;
    const durationMs = Date.now() - startTime;
    if (error instanceof DOMException && error.name === 'AbortError') {
      const apiLog: EmbeddedApiLog = {
        url: banana2Target.endpoint,
        method: 'POST',
        requestBody: requestBodyForLog,
        metadata: metadataForLog,
        statusCode: null,
        responseBody: '',
        durationMs,
        success: false,
        error: `请求超时（${Math.round(effectiveTimeoutMs / 1000)}秒）`,
      };
      throw new ApiCallError(apiLog, `请求超时（${Math.round(effectiveTimeoutMs / 1000)}秒），请检查网络连接或稍后重试`);
    }
    // 其余失败（网络错误 / 网关返回非 JSON 如 HTML 错误页导致 response.json() 抛 SyntaxError 等）：
    // 之前是裸错误直接 throw，没有 apiLog，后台日志完全查不到。这里统一补上，哪怕 responseBody 是空的，
    // 至少 error 字段能看到真实的失败原因（而不是让上层一个笼统的报错盖过去）。
    const message = error instanceof Error ? error.message : String(error);
    const apiLog: EmbeddedApiLog = {
      url: banana2Target.endpoint,
      method: 'POST',
      requestBody: requestBodyForLog,
      metadata: metadataForLog,
      statusCode: null,
      responseBody: '',
      durationMs,
      success: false,
      error: message,
    };
    throw new ApiCallError(apiLog, message);
  }
}

/** 参考图款式分析（图生文）渠道：由 registry 的 gemini-3.1-flash-lite-analysis 族解析而来。 */
export interface StyleAnalysisChannel {
  provider: string;
  realModel: string;
  apiKey: string;
  channelId?: string;
  /** OpenAI 兼容协议渠道（dashscope/volcengine）必需：直接拼 `${baseURL}/chat/completions`，不走 Gemini 代理常量。 */
  baseURL?: string;
  /** 该渠道所属的分析模型族 key，用于调用方按实际生效模型写日志（取代原先写死的 STYLE_ANALYSIS_FAMILY）。 */
  familyKey?: string;
}

export interface StyleAnalysisResult {
  text: string;
  provider: string;
  upstreamModel: string;
  /** 本次实际成功使用的分析模型族 key（对应 StyleAnalysisChannel.familyKey）。 */
  familyKey?: string;
  usage?: { promptTokens: number; completionTokens: number };
  apiLog: EmbeddedApiLog;
}

/** 图生文分析的上游 endpoint：Gemini generateContent 路径，按 provider 选代理基址（不用 channel.baseURL，因 apiyi 配置为 /v1 与实际 /v1beta 不一致）。 */
function analysisEndpointForProvider(provider: string, realModel: string): string {
  const base = provider === 'apiyi'
    ? APIYI_PROXY_ENDPOINT
    : provider === 'mtuo'
      ? MTUO_PROXY_ENDPOINT
      : BANANA_ROUTER_PROXY_ENDPOINT;
  return `${base}/v1beta/models/${encodeURIComponent(realModel)}:generateContent`;
}

/** 走 OpenAI Chat Completions 兼容协议的分析 provider（阿里云百炼/DashScope、火山方舟/Ark）。 */
const OPENAI_CHAT_ANALYSIS_PROVIDERS = new Set(['dashscope', 'volcengine']);

function buildGeminiAnalysisRequestBody(imageParts: ContentPart[], analysisPrompt: string) {
  return {
    contents: [{ parts: toGeminiRequestParts([...imageParts, { text: analysisPrompt }]) }],
    generationConfig: { responseModalities: ['TEXT'] },
  };
}

/** OpenAI 兼容 Chat Completions 请求体：图片走 image_url + data URI，文字指令放在同一条 user message 末尾。 */
function buildOpenAiChatAnalysisRequestBody(imageParts: ContentPart[], analysisPrompt: string, realModel: string) {
  const imageContentItems = imageParts
    .filter(part => part.inlineData)
    .map(part => ({ type: 'image_url', image_url: { url: `data:${part.inlineData!.mimeType};base64,${part.inlineData!.data}` } }));
  return {
    model: realModel,
    messages: [{ role: 'user', content: [...imageContentItems, { type: 'text', text: analysisPrompt }] }],
  };
}

function extractOpenAiChatAnalysisText(data: Record<string, unknown>): string {
  const choices = data.choices as Array<{ message?: { content?: unknown } }> | undefined;
  const content = choices?.[0]?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
}

/**
 * 用 gemini-3.1-flash-lite 分析参考图，返回一段中文款式描述文本（图生文，非生图）。
 * 复用生图路径的请求/日志骨架，但 responseModalities:['TEXT']，只解析 candidate.content.parts[].text。
 * 按传入渠道顺序兜底：任一渠道成功即返回；全部失败抛最后一次 ApiCallError（由调用方决定降级）。
 */
export async function analyzeImageStyle(
  imageParts: ContentPart[],
  analysisPrompt: string,
  channels: StyleAnalysisChannel[],
  timeoutMs = 120_000,
): Promise<StyleAnalysisResult> {
  const usable = channels.filter(c => c.apiKey.trim());
  if (usable.length === 0) throw new Error('STYLE_ANALYSIS_NO_CHANNEL');

  let lastError: unknown = new Error('STYLE_ANALYSIS_NO_CHANNEL');
  let chainedLog: EmbeddedApiLog | undefined;
  let chainedLabel = '';
  for (let i = 0; i < usable.length; i += 1) {
    const ch = usable[i];
    const label = `${ch.provider}/${ch.realModel}`;
    const useOpenAiChat = OPENAI_CHAT_ANALYSIS_PROVIDERS.has(ch.provider);
    const endpoint = useOpenAiChat
      ? `${(ch.baseURL || '').replace(/\/+$/, '')}/chat/completions`
      : analysisEndpointForProvider(ch.provider, ch.realModel);
    const requestBody = useOpenAiChat
      ? buildOpenAiChatAnalysisRequestBody(imageParts, analysisPrompt, ch.realModel)
      : buildGeminiAnalysisRequestBody(imageParts, analysisPrompt);
    const requestBodyForLog = formatJsonRequestBodyForLog(requestBody);
    const metadataForLog = formatCallMetadataForLog({
      provider: ch.provider,
      upstreamModel: ch.realModel,
      requestBodySource: 'exact-json-body',
      functionName: 'style-analysis',
    });
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const startTime = Date.now();
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${ch.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const durationMs = Date.now() - startTime;

      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiCallError({
          url: endpoint, method: 'POST', requestBody: requestBodyForLog, metadata: metadataForLog,
          statusCode: response.status, responseBody: sanitizeResponseTextForStorage(errorText), durationMs,
          success: false, error: `HTTP ${response.status}: ${errorText.substring(0, 200)}`,
        }, `分析请求失败 (${response.status}): ${errorText}`);
      }

      const data = await response.json();
      if (data.error) {
        const errMessage = typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error));
        const errCode = typeof data.error === 'object' && data.error ? data.error.code : undefined;
        throw new ApiCallError({
          url: endpoint, method: 'POST', requestBody: requestBodyForLog, metadata: metadataForLog,
          statusCode: response.status, responseBody: JSON.stringify(sanitizeForStorage(data), null, 2), durationMs,
          success: false, error: `API Error${errCode ? ` (${errCode})` : ''}: ${errMessage}`,
        }, `分析 API 错误${errCode ? ` (${errCode})` : ''}: ${errMessage}`);
      }

      let text = '';
      let usage: { promptTokens: number; completionTokens: number } | undefined;
      if (useOpenAiChat) {
        text = extractOpenAiChatAnalysisText(data);
        if (data.usage) {
          usage = { promptTokens: data.usage.prompt_tokens, completionTokens: data.usage.completion_tokens };
        }
      } else {
        const candidate = data.candidates?.[0];
        for (const part of candidate?.content?.parts || []) {
          if (part.thought) continue;
          if (part.text) text += part.text;
        }
        text = text.trim();
        if (data.usageMetadata) {
          usage = { promptTokens: data.usageMetadata.promptTokenCount, completionTokens: data.usageMetadata.candidatesTokenCount };
        }
      }
      if (!text) {
        throw new ApiCallError({
          url: endpoint, method: 'POST', requestBody: requestBodyForLog, metadata: metadataForLog,
          statusCode: response.status, responseBody: JSON.stringify(sanitizeForStorage(data), null, 2), durationMs,
          success: false, error: '分析响应中未找到文本',
        }, '分析响应中未找到文本');
      }

      const apiLog: EmbeddedApiLog = {
        url: endpoint, method: 'POST', requestBody: requestBodyForLog, metadata: metadataForLog,
        statusCode: response.status, responseBody: JSON.stringify(sanitizeForStorage(data), null, 2), durationMs,
        success: true,
      };
      const chainedApiLog = i === 0
        ? apiLog
        : buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), apiLog);

      return {
        text,
        provider: ch.provider,
        upstreamModel: ch.realModel,
        familyKey: ch.familyKey,
        usage,
        apiLog: chainedApiLog,
      };
    } catch (error) {
      clearTimeout(timeoutId);
      const durationMs = Date.now() - startTime;
      const attemptError = error instanceof ApiCallError
        ? error
        : new ApiCallError({
          url: endpoint,
          method: 'POST',
          requestBody: requestBodyForLog,
          metadata: metadataForLog,
          statusCode: null,
          responseBody: '',
          durationMs,
          success: false,
          error: error instanceof DOMException && error.name === 'AbortError'
            ? `分析请求超时（${Math.round(timeoutMs / 1000)}秒）`
            : getErrorMessage(error),
        }, error instanceof DOMException && error.name === 'AbortError'
          ? `分析请求超时（${Math.round(timeoutMs / 1000)}秒）`
          : getErrorMessage(error));
      if (i === 0) {
        lastError = attemptError;
        chainedLog = getErrorApiLog(attemptError);
        chainedLabel = label;
        continue;
      }
      const failLog = getErrorApiLog(attemptError);
      chainedLog = failLog
        ? buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), failLog)
        : chainedLog;
      lastError = attemptError;
      chainedLabel = `${chainedLabel} -> ${label}`;
      // 继续尝试下一个渠道
    }
  }
  if (chainedLog) {
    throw new ApiCallError(chainedLog, chainedLog.error || getErrorMessage(lastError));
  }
  throw lastError;
}

/** 由后台渠道配置解析出的一个 banana 生图渠道（顺序即后台 order）。 */
export interface ResolvedGenerationChannel {
  id: string;
  provider: string;
  realModel: string;
  baseURL: string;
  apiKey: string;
  /** 后台可编辑的「超时(秒)」，作为该渠道超时的**上限**（见 generateWithBananaChannel）：真实生效，不再是摆设。 */
  timeoutMs: number;
  /** 后台可编辑的软错误重试次数；硬错误不重试，直接切下一渠道。 */
  maxRetries: number;
}

function seedreamEndpointFromChannel(baseURL: string): string {
  const base = baseURL.trim().replace(/\/+$/, '');
  if (/\/images\/generations$/i.test(base)) return base;
  if (/\/api\/v3$/i.test(base)) return `${base}/images/generations`;
  return `${base}/api/v3/images/generations`;
}

function normalizeSeedreamSize(imageSize: string): string {
  return normalizeImageSize(imageSize) === '1K' ? '1K' : '2K';
}

function normalizeSeedreamOutputFormat(outputFormat: OutputFormat): 'png' | 'jpeg' {
  return outputFormat === 'jpeg' ? 'jpeg' : 'png';
}

function seedreamImageInput(images: InlineData[]): string | string[] | undefined {
  if (images.length === 0) return undefined;
  const values = images.slice(0, 10).map(image => (
    image.sourceUrl || `data:${image.mimeType};base64,${image.data}`
  ));
  return values.length === 1 ? values[0] : values;
}

interface SeedreamRequestTarget {
  apiKey: string;
  endpoint: string;
  provider: string;
  upstreamModel: string;
  timeoutMs: number;
}

async function generateWithSeedreamChannel(
  target: SeedreamRequestTarget,
  parts: ContentPart[],
  imageSize: string,
  outputFormat: OutputFormat,
  watermark: boolean = false,
): Promise<GenerationResult> {
  if (!target.apiKey.trim()) {
    throw new Error(`渠道「${target.provider}」未配置 API Key（对应环境变量为空），请在 .env.local 配置后重试。`);
  }

  const { prompt, images } = collectPromptAndImages(parts);
  const size = normalizeSeedreamSize(imageSize);
  const effectiveOutputFormat = normalizeSeedreamOutputFormat(outputFormat);
  const image = seedreamImageInput(images);
  const requestBody = {
    model: target.upstreamModel,
    prompt,
    image,
    size,
    output_format: effectiveOutputFormat,
    response_format: 'url',
    watermark,
  };
  const requestBodyForLog = formatJsonRequestBodyForLog(requestBody);
  const metadataForLog = formatCallMetadataForLog({
    provider: target.provider,
    upstreamModel: target.upstreamModel,
    requestBodySource: image ? 'exact-json-body-with-image-urls' : 'exact-json-body',
    requestedImageSize: imageSize,
    actualImageSize: size,
    requestedOutputFormat: outputFormat,
    actualOutputFormat: effectiveOutputFormat,
    referenceImageCount: images.length,
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), target.timeoutMs);
  const startTime = Date.now();

  try {
    const response = await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${target.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    const durationMs = Date.now() - startTime;
    const responseText = await response.text();

    const buildApiLog = (statusCode: number | null, responseBody: string, success: boolean, error?: string): EmbeddedApiLog => ({
      url: target.endpoint,
      method: 'POST',
      requestBody: requestBodyForLog,
      metadata: metadataForLog,
      statusCode,
      responseBody,
      durationMs,
      success,
      error,
    });

    if (!response.ok) {
      const friendlyMessage = normalizeApiErrorMessage(response.status, responseText);
      throw new ApiCallError(buildApiLog(response.status, sanitizeResponseTextForStorage(responseText), false, friendlyMessage), friendlyMessage);
    }

    const data = tryParseJson(responseText);
    if (!data) {
      throw new ApiCallError(
        buildApiLog(response.status, sanitizeResponseTextForStorage(responseText), false, 'API 返回了无法解析的 JSON'),
        'API 返回了无法解析的响应，请打开 API 日志查看原始内容。',
      );
    }
    if (data.error) {
      const friendlyMessage = normalizeApiErrorMessage(response.status, responseText);
      throw new ApiCallError(buildApiLog(response.status, JSON.stringify(sanitizeForStorage(data), null, 2), false, friendlyMessage), friendlyMessage);
    }

    const parsedImage = await parseGptImage2VipImageResponse(data, effectiveOutputFormat);
    return {
      imageBase64: parsedImage.imageBase64,
      mimeType: parsedImage.mimeType,
      results: parsedImage.results,
      text: parsedImage.text,
      usage: data.usage ? {
        promptTokens: data.usage.input_tokens ?? data.usage.prompt_tokens ?? 0,
        completionTokens: data.usage.output_tokens ?? data.usage.completion_tokens ?? 0,
      } : undefined,
      apiLog: buildApiLog(response.status, JSON.stringify(sanitizeForStorage(data), null, 2), true),
    };
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof ApiCallError) throw error;
    const durationMs = Date.now() - startTime;
    const message = error instanceof DOMException && error.name === 'AbortError'
      ? `请求超时（${Math.round(target.timeoutMs / 1000)}秒）`
      : getErrorMessage(error);
    throw new ApiCallError({
      url: target.endpoint,
      method: 'POST',
      requestBody: requestBodyForLog,
      metadata: metadataForLog,
      statusCode: null,
      responseBody: '',
      durationMs,
      success: false,
      error: message,
    }, message);
  }
}

async function generateSeedreamWithChannels(
  channels: ResolvedGenerationChannel[],
  parts: ContentPart[],
  imageSize: string,
  outputFormat: OutputFormat,
  watermark: boolean = false,
): Promise<GenerationResult> {
  if (channels.length === 0) {
    throw new Error('NO_ENABLED_CHANNEL:当前模型族没有「已启用且配置了 Key」的渠道，请在后台渠道配置启用并在 .env.local 配置对应 Key。');
  }

  let lastError: unknown;
  let chainedLog: EmbeddedApiLog | undefined;
  let chainedLabel = '';

  for (let i = 0; i < channels.length; i += 1) {
    const ch = channels[i];
    const label = `${ch.provider}/${ch.realModel}`;
    const target: SeedreamRequestTarget = {
      apiKey: ch.apiKey,
      endpoint: seedreamEndpointFromChannel(ch.baseURL),
      provider: ch.provider,
      upstreamModel: ch.realModel,
      timeoutMs: ch.timeoutMs,
    };
    try {
      const result = await runBananaChannelWithRetry(
        () => generateWithSeedreamChannel(target, parts, imageSize, outputFormat, watermark),
        ch.maxRetries,
      );
      if (i === 0) return result;
      const combined = buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), result.apiLog);
      return { ...result, apiLog: combined };
    } catch (error) {
      if (i === 0) {
        lastError = error;
        chainedLog = getErrorApiLog(error);
        chainedLabel = label;
        continue;
      }
      const failLog = getErrorApiLog(error);
      chainedLog = failLog
        ? buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), failLog)
        : chainedLog;
      lastError = error;
      chainedLabel = `${chainedLabel} -> ${label}`;
    }
  }

  if (chainedLog) {
    throw new ApiCallError(chainedLog, chainedLog.error || getErrorMessage(lastError));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** 由后台渠道配置解析出的一个 image2 生图渠道（顺序即后台 order）。 */
export interface ResolvedImage2Channel {
  id: string;
  timeoutMs: number;
}

/**
 * Gemini 图像模型以无 `-preview` 名称为主请求；仅当上游明确返回 404/模型不存在时，
 * 才在同一渠道尝试兼容别名。这样不会让已废弃的预览名长期成为主配置，也不会在
 * 鉴权、限流或内容安全错误时误切模型掩盖真实故障。
 */
function previewAliasForImageModel(realModel: string): string | undefined {
  if (realModel === 'gemini-3.1-flash-image') return 'gemini-3.1-flash-image-preview';
  if (realModel === 'gemini-3-pro-image') return 'gemini-3-pro-image-preview';
  return undefined;
}

function isUpstreamModelNotFound(error: unknown): boolean {
  const apiLog = getErrorApiLog(error);
  const text = `${getErrorMessage(error)} ${apiLog?.error || ''} ${apiLog?.responseBody || ''}`.toLowerCase();
  return apiLog?.statusCode === 404
    || /model[_ -]?not[_ -]?found|model[^\n]{0,80}not found|找不到[^\n]{0,40}模型|模型[^\n]{0,40}不存在/.test(text);
}

/**
 * banana2 / banana2pro 兜底链：**完全由后台渠道配置驱动**。
 * channels 已是 registry 解析的「启用 + 有 Key」渠道，按后台 order 排序。
 * 每个渠道用其 provider/baseURL/realModel/apiKey 发实际请求;软错误重试 + 逐个兜底。
 * 无可用渠道直接抛错（不发任何上游请求，不回退硬编码默认）。
 */
async function generateBananaWithChannels(
  channels: ResolvedGenerationChannel[],
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  model: GenerationModel,
): Promise<GenerationResult> {
  if (channels.length === 0) {
    throw new Error('NO_ENABLED_CHANNEL:当前模型族没有「已启用且配置了 Key」的渠道，请在后台渠道配置启用并在 .env.local 配置对应 Key。');
  }

  let lastError: unknown;
  let chainedLog: EmbeddedApiLog | undefined;
  let chainedLabel = '';

  for (let i = 0; i < channels.length; i += 1) {
    const ch = channels[i];
    let label = `${ch.provider}/${ch.realModel}`;
    const runModel = (realModel: string) => {
      const target: BananaRequestTarget = {
        apiKey: ch.apiKey,
        endpoint: bananaEndpointFromChannel(ch.baseURL, realModel),
        provider: ch.provider,
        upstreamModel: realModel,
        timeoutMs: ch.timeoutMs,
      };
      return runBananaChannelWithRetry(
        () => generateWithBananaChannel(target, parts, aspectRatio, imageSize, model),
        ch.maxRetries,
      );
    };
    try {
      let result: GenerationResult;
      try {
        result = await runModel(ch.realModel);
      } catch (primaryError) {
        const previewAlias = previewAliasForImageModel(ch.realModel);
        if (!previewAlias || !isUpstreamModelNotFound(primaryError)) throw primaryError;
        const previewLabel = `${ch.provider}/${previewAlias}`;
        try {
          const previewResult = await runModel(previewAlias);
          result = {
            ...previewResult,
            apiLog: buildFallbackApiLog(label, previewLabel, primaryError, previewResult.apiLog),
          };
          label = `${label} -> ${previewLabel}`;
        } catch (previewError) {
          const previewLog = getErrorApiLog(previewError);
          if (!previewLog) throw previewError;
          throw new ApiCallError(
            buildFallbackApiLog(label, previewLabel, primaryError, previewLog),
            getErrorMessage(previewError),
          );
        }
      }
      if (i === 0) return result;
      const combined = buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), result.apiLog);
      return { ...result, apiLog: combined };
    } catch (error) {
      // 注意：不做 image2 那种「param 错误短路」——banana2/pro 各渠道可配不同 realModel，
      // 某渠道的「model not found」（分类为 param）不代表其他渠道的 realModel 也无效，
      // 必须继续尝试下一渠道，否则等于变相恢复了已删除的「NB2 双模型名重试」缺陷的反面（该错就切）。
      if (i === 0) {
        lastError = error;
        chainedLog = getErrorApiLog(error);
        chainedLabel = label;
        continue;
      }
      // failLog 理论上不该是 undefined 了：generateWithBananaChannel 内部所有失败分支（含超时/安全拦截/
      // 网关坏 JSON）现在都统一抛 ApiCallError 并带上真实 apiLog（2026-07-02 修复），getErrorApiLog 基本
      // 总能拿到值——之前这里在 failLog 缺失时会静默丢弃这一次中间渠道的失败记录，现在这个分支应该只在
      // 极端边缘情况（比如渠道压根没配 Key，理论上会被上游 resolveUsableChannels 提前过滤掉）才会触发。
      const failLog = getErrorApiLog(error);
      chainedLog = failLog
        ? buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), failLog)
        : chainedLog;
      lastError = error;
      chainedLabel = `${chainedLabel} -> ${label}`;
    }
  }

  if (chainedLog) {
    throw new ApiCallError(chainedLog, chainedLog.error || getErrorMessage(lastError));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

interface OpenAiImageRequestConfig {
  apiKey: string;
  endpoint: string;
  imageSize: string;
  timeoutLabel: string;
  allowOutputFormat: boolean;
  outputFormat: OutputFormat;
  requestMetadataLog: Record<string, unknown>;
  getRequestBodyLog: () => string;
  createRequestBody: () => BodyInit | Promise<BodyInit>;
  retryWithoutOutputFormat: () => Promise<GenerationResult>;
  /** 不传则用 getTimeoutMs('image2', imageSize) 的默认值；兜底链里非最后一个渠道会传入更短的快速失败超时。 */
  timeoutMs?: number;
}

/**
 * OpenAI Images 兼容渠道（API易 gpt-image-2 / BananaRouter / MtuO）的统一请求执行器。
 * 三个渠道此前各自维护一份几乎逐行相同的重试循环，这里收敛为单一实现，
 * 差异（endpoint、超时标签、请求体、元数据、output_format 兜底递归）通过 config 注入。
 */
async function runOpenAiImageRequestWithRetry(config: OpenAiImageRequestConfig): Promise<GenerationResult> {
  const { apiKey, endpoint, imageSize, timeoutLabel, allowOutputFormat, outputFormat, requestMetadataLog, getRequestBodyLog, createRequestBody, retryWithoutOutputFormat } = config;
  const effectiveTimeoutMs = config.timeoutMs ?? getTimeoutMs('image2', imageSize);
  const startTime = Date.now();
  const retryHistory: RetryAttemptLog[] = [];

  const buildApiLog = (statusCode: number | null, responseBody: string, success: boolean, error?: string): EmbeddedApiLog => ({
    url: endpoint,
    method: 'POST',
    requestBody: getRequestBodyLog(),
    metadata: formatCallMetadataForLog(requestMetadataLog, retryHistory),
    statusCode,
    responseBody,
    durationMs: Date.now() - startTime,
    success,
    error,
  });

  for (let attempt = 1; attempt <= GPT_IMAGE_2_VIP_MAX_ATTEMPTS; attempt += 1) {
    const attemptStartedAt = Date.now();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), effectiveTimeoutMs);
    try {
      const requestBody = await createRequestBody();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: requestBody instanceof FormData
          ? { 'Authorization': `Bearer ${apiKey}` }
          : { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const responseText = await response.text();
      const attemptDurationMs = Date.now() - attemptStartedAt;
      const requestId = response.headers.get('request-id') || response.headers.get('x-request-id') || undefined;

      if (!response.ok) {
        if (allowOutputFormat && isOutputFormatUnsupported(responseText)) {
          return retryWithoutOutputFormat();
        }

        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
        retryHistory.push({
          attempt,
          statusCode: response.status,
          durationMs: attemptDurationMs,
          requestId,
          error: normalizeApiErrorMessage(response.status, responseText),
          retryAfterMs: retryAfterMs || undefined,
        });

        if (attempt < GPT_IMAGE_2_VIP_MAX_ATTEMPTS && isRetryableGptImage2VipStatus(response.status)) {
          await wait(getBackoffDelayMs(attempt, retryAfterMs));
          continue;
        }

        const friendlyMessage = normalizeApiErrorMessage(response.status, responseText);
        throw new ApiCallError(buildApiLog(response.status, sanitizeResponseTextForStorage(responseText), false, `${friendlyMessage}（已重试 ${retryHistory.length - 1} 次）`));
      }

      const data = tryParseJson(responseText);
      if (!data) {
        throw new ApiCallError(
          buildApiLog(response.status, sanitizeResponseTextForStorage(responseText), false, 'API 返回了无法解析的 JSON'),
          'API 返回了无法解析的响应，请打开 API 日志查看原始内容。',
        );
      }
      if (data.error) {
        const friendlyMessage = normalizeApiErrorMessage(response.status, responseText);
        throw new ApiCallError(buildApiLog(response.status, JSON.stringify(sanitizeForStorage(data), null, 2), false, friendlyMessage));
      }

      const parsedImage = await parseGptImage2VipImageResponse(data, allowOutputFormat ? outputFormat : 'png');
      return {
        imageBase64: parsedImage.imageBase64,
        mimeType: parsedImage.mimeType,
        results: parsedImage.results,
        text: parsedImage.text,
        usage: data.usage ? {
          promptTokens: data.usage.input_tokens ?? data.usage.prompt_tokens ?? 0,
          completionTokens: data.usage.output_tokens ?? data.usage.completion_tokens ?? 0,
        } : undefined,
        apiLog: buildApiLog(response.status, JSON.stringify(sanitizeForStorage(data), null, 2), true),
      };
    } catch (error) {
      clearTimeout(timeoutId);
      const attemptDurationMs = Date.now() - attemptStartedAt;
      const isTimeout = error instanceof DOMException && error.name === 'AbortError';
      const message = isTimeout ? `请求超时（${timeoutLabel} ${Math.round(effectiveTimeoutMs / 1000)}秒）` : error instanceof Error ? error.message : String(error);
      if (error instanceof ApiCallError) throw error;

      retryHistory.push({ attempt, statusCode: null, durationMs: attemptDurationMs, error: message });
      // 2026-07-02：超时不再在同一渠道内部重试——已经等满了完整超时时长才触发的失败，重试只是让用户
      // 再等一次同样长的超时，同一个道理见 src/server/providers/errors.ts 里 classifyError 的调整。
      // 这里只保留 isRetryableGptImage2VipStatus（429/5xx）那类真正可能因为限流/瞬时抖动重试就好的场景。
      throw new ApiCallError(buildApiLog(null, message, false, `${message}（已重试 ${retryHistory.length - 1} 次）`));
    }
  }

  throw new Error(`${timeoutLabel} 请求失败，请稍后重试`);
}

async function generateWithGptImage2(
  apiKey: string,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  channel: GptImage2Channel,
  allowOutputFormat: boolean = true,
  timeoutMsOverride?: number,
  requestProfile?: 'official',
  maskInlineData?: InlineData,
): Promise<GenerationResult> {
  if (!apiKey.trim()) throw new Error('请先在设置中填写 APIYI API Key。');
  const { prompt, images } = collectPromptAndImages(parts);
  const effectiveChannel = isSmartAspectRatio(aspectRatio) ? 'vip' : channel;
  const modelId = requestProfile === 'official' ? 'gpt-image-2' : GPT_IMAGE_2_MODEL_BY_CHANNEL[effectiveChannel];
  const imageFieldName = requestProfile === 'official' ? 'image[]' : 'image';
  const resolvedSize = effectiveChannel === 'vip' ? resolveGptImage2RequestSize(aspectRatio, imageSize, images, true) : undefined;
  const size = resolvedSize?.size;
  const endpoint = images.length > 0 ? GPT_IMAGE_2_EDITS_ENDPOINT : GPT_IMAGE_2_GENERATIONS_ENDPOINT;
  const includeOutputFormat = effectiveChannel === 'vip' && allowOutputFormat;
  const requestMetadataLog = {
    provider: 'apiyi',
    channel: requestProfile === 'official' ? 'official' : effectiveChannel,
    aspectRatioMode: resolvedSize?.aspectRatioMode || 'fixed',
    sourceImageSize: resolvedSize?.sourceImageSize,
    requestedSmartSize: resolvedSize?.requestedSmartSize,
    actualFallbackSize: resolvedSize?.actualFallbackSize,
    sizeWarnings: resolvedSize?.sizeWarnings,
    requestBodySource: images.length > 0 ? 'exact-multipart-fields-with-redacted-files' : 'exact-json-body',
  };

  const mask = images.length > 0 ? maskInlineData : undefined;

  const getRequestBodyLog = () => {
    if (images.length === 0) {
      const payload: Record<string, string> = { model: modelId, prompt };
      if (size) payload.size = size;
      if (includeOutputFormat) payload.output_format = outputFormat;
      return formatJsonRequestBodyForLog(payload);
    }
    return formatMultipartRequestBodyForLog({
      model: modelId,
      prompt,
      size,
      output_format: includeOutputFormat ? outputFormat : undefined,
    }, mask ? [...images, mask] : images, imageFieldName);
  };

  const createRequestBody = async (): Promise<BodyInit> => {
    if (images.length === 0) {
      const payload: Record<string, string> = { model: modelId, prompt };
      if (size) payload.size = size;
      if (includeOutputFormat) payload.output_format = outputFormat;
      return JSON.stringify(payload);
    }
    const formData = new FormData();
    formData.append('model', modelId);
    formData.append('prompt', prompt);
    if (size) formData.append('size', size);
    if (includeOutputFormat) formData.append('output_format', outputFormat);
    const files = await Promise.all(images.map(inlineDataToFile));
    files.forEach(file => {
      formData.append(imageFieldName, file);
    });
    // GPT-Image-2 原生蒙版编辑：透明区域=待编辑区域，与本项目蒙版约定一致；多图输入时应用于首张图。
    if (mask) formData.append('mask', await inlineDataToFile(mask, images.length));
    return formData;
  };

  return runOpenAiImageRequestWithRetry({
    apiKey,
    endpoint,
    imageSize,
    timeoutLabel: 'API易',
    allowOutputFormat,
    outputFormat,
    requestMetadataLog,
    getRequestBodyLog,
    createRequestBody,
    retryWithoutOutputFormat: () => generateWithGptImage2(apiKey, parts, aspectRatio, imageSize, outputFormat, channel, false, timeoutMsOverride, requestProfile, maskInlineData),
    timeoutMs: timeoutMsOverride,
  });
}

async function generateWithBananaRouterGptImage2(
  apiKey: string,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  allowOutputFormat: boolean = true,
  timeoutMsOverride?: number,
  maskInlineData?: InlineData,
): Promise<GenerationResult> {
  if (!apiKey.trim()) throw new Error('请先在设置中填写 BananaRouter API Key。');
  const { prompt, images } = collectPromptAndImages(parts);
  const mask = images.length > 0 ? maskInlineData : undefined;
  const normalizedSize = normalizeImageSize(imageSize);
  const resolvedSize = resolveGptImage2RequestSize(aspectRatio, normalizedSize, images, false);
  const size = resolvedSize.size;
  const endpoint = images.length > 0 ? BANANA_ROUTER_GPT_IMAGE_2_EDITS_ENDPOINT : BANANA_ROUTER_GPT_IMAGE_2_GENERATIONS_ENDPOINT;
  const quality = GPT_IMAGE_2_QUALITY;
  const requestMetadataLog = {
    provider: 'bananarouter',
    upstreamModel: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
    keyGroup: normalizedSize === '1K' ? 'bananaRouter1k' : 'bananaRouter',
    aspectRatioMode: resolvedSize.aspectRatioMode,
    sourceImageSize: resolvedSize.sourceImageSize,
    requestedSmartSize: resolvedSize.requestedSmartSize,
    sizeWarnings: resolvedSize.sizeWarnings,
    requestBodySource: images.length > 0 ? 'exact-multipart-fields-with-redacted-files' : 'exact-json-body',
  };

  const getRequestBodyLog = () => {
    if (images.length === 0) {
      return formatJsonRequestBodyForLog({
        model: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
        prompt,
        n: 1,
        moderation: 'auto',
        size,
        quality,
        output_format: allowOutputFormat ? outputFormat : undefined,
      });
    }
    return formatMultipartRequestBodyForLog({
      model: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
      prompt,
      size,
      quality,
      moderation: 'auto',
      output_format: allowOutputFormat ? outputFormat : undefined,
    }, mask ? [...images, mask] : images, 'image[]');
  };

  const createRequestBody = async (): Promise<BodyInit> => {
    if (images.length === 0) {
      const payload: Record<string, string | number> = {
        model: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
        prompt,
        n: 1,
        moderation: 'auto',
      };
      payload.size = size;
      payload.quality = quality;
      if (allowOutputFormat) payload.output_format = outputFormat;
      return JSON.stringify(payload);
    }
    const formData = new FormData();
    formData.append('model', BANANA_ROUTER_GPT_IMAGE_2_MODEL);
    formData.append('prompt', prompt);
    formData.append('size', size);
    formData.append('quality', quality);
    formData.append('moderation', 'auto');
    if (allowOutputFormat) formData.append('output_format', outputFormat);
    const files = await Promise.all(images.map(inlineDataToFile));
    files.forEach(file => {
      formData.append('image[]', file);
    });
    if (mask) formData.append('mask', await inlineDataToFile(mask, images.length));
    return formData;
  };

  return runOpenAiImageRequestWithRetry({
    apiKey,
    endpoint,
    imageSize,
    timeoutLabel: 'BananaRouter',
    allowOutputFormat,
    outputFormat,
    requestMetadataLog,
    getRequestBodyLog,
    createRequestBody,
    retryWithoutOutputFormat: () => generateWithBananaRouterGptImage2(apiKey, parts, aspectRatio, imageSize, outputFormat, false, timeoutMsOverride, maskInlineData),
    timeoutMs: timeoutMsOverride,
  });
}

/**
 * MtuO 兜底渠道：官转 gpt-image-2 五折成本，OpenAI Images API 兼容。
 * 在 BananaRouter 与 APIYI gpt-image-2-vip 都失败时作为 Demo 末层兜底（线上业务后续可再加 APIYI 官转兜底）。
 */
async function generateWithMtuoGptImage2(
  apiKey: string,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  allowOutputFormat: boolean = true,
  timeoutMsOverride?: number,
  maskInlineData?: InlineData,
): Promise<GenerationResult> {
  if (!apiKey.trim()) throw new Error('请先在设置中填写 MtuO API Key。');
  const { prompt, images } = collectPromptAndImages(parts);
  const mask = images.length > 0 ? maskInlineData : undefined;
  const resolvedSize = resolveGptImage2RequestSize(aspectRatio, imageSize, images, false);
  const size = resolvedSize.size;
  const endpoint = images.length > 0 ? MTUO_GPT_IMAGE_2_EDITS_ENDPOINT : MTUO_GPT_IMAGE_2_GENERATIONS_ENDPOINT;
  const requestMetadataLog = {
    provider: 'mtuo',
    upstreamModel: MTUO_GPT_IMAGE_2_MODEL,
    aspectRatioMode: resolvedSize.aspectRatioMode,
    sourceImageSize: resolvedSize.sourceImageSize,
    requestedSmartSize: resolvedSize.requestedSmartSize,
    sizeWarnings: resolvedSize.sizeWarnings,
    requestBodySource: images.length > 0 ? 'exact-multipart-fields-with-redacted-files' : 'exact-json-body',
  };

  const getRequestBodyLog = () => {
    if (images.length === 0) {
      return formatJsonRequestBodyForLog({
        model: MTUO_GPT_IMAGE_2_MODEL,
        prompt,
        size,
        quality: GPT_IMAGE_2_QUALITY,
        output_format: allowOutputFormat ? outputFormat : undefined,
      });
    }
    return formatMultipartRequestBodyForLog({
      model: MTUO_GPT_IMAGE_2_MODEL,
      prompt,
      size,
      quality: GPT_IMAGE_2_QUALITY,
      output_format: allowOutputFormat ? outputFormat : undefined,
    }, mask ? [...images, mask] : images, 'image');
  };

  const createRequestBody = async (): Promise<BodyInit> => {
    if (images.length === 0) {
      const payload: Record<string, string> = { model: MTUO_GPT_IMAGE_2_MODEL, prompt, size, quality: GPT_IMAGE_2_QUALITY };
      if (allowOutputFormat) payload.output_format = outputFormat;
      return JSON.stringify(payload);
    }
    const formData = new FormData();
    formData.append('model', MTUO_GPT_IMAGE_2_MODEL);
    formData.append('prompt', prompt);
    formData.append('size', size);
    formData.append('quality', GPT_IMAGE_2_QUALITY);
    if (allowOutputFormat) formData.append('output_format', outputFormat);
    const files = await Promise.all(images.map(inlineDataToFile));
    files.forEach(file => {
      formData.append('image', file);
    });
    if (mask) formData.append('mask', await inlineDataToFile(mask, images.length));
    return formData;
  };

  return runOpenAiImageRequestWithRetry({
    apiKey,
    endpoint,
    imageSize,
    timeoutLabel: 'Mtu',
    allowOutputFormat,
    outputFormat,
    requestMetadataLog,
    getRequestBodyLog,
    createRequestBody,
    retryWithoutOutputFormat: () => generateWithMtuoGptImage2(apiKey, parts, aspectRatio, imageSize, outputFormat, false, timeoutMsOverride, maskInlineData),
    timeoutMs: timeoutMsOverride,
  });
}

const BAIDU_GPT_IMAGE_2_GENERATIONS_ENDPOINT = 'https://vod.bj.baidubce.com/v3/aigc/v1/images/generations';
const BAIDU_GPT_IMAGE_2_EDITS_ENDPOINT = 'https://vod.bj.baidubce.com/v3/aigc/v1/images/edits';
const BAIDU_GPT_IMAGE_2_MODEL = 'gpt-image-2';

/**
 * 百度云 gpt-image-2（Phase 3B）：Bearer 鉴权，文生图 JSON / 编辑 multipart(image[])，
 * 响应 data[].b64_json + usage，与 OpenAI Images 兼容，复用统一执行器解析。百度不传 output_format。
 */
async function generateWithBaiduGptImage2(
  apiKey: string,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  timeoutMsOverride?: number,
  maskInlineData?: InlineData,
): Promise<GenerationResult> {
  if (!apiKey.trim()) throw new Error('请先配置百度云 BAIDU_API_KEY。');
  const { prompt, images } = collectPromptAndImages(parts);
  const mask = images.length > 0 ? maskInlineData : undefined;
  const normalizedSize = normalizeImageSize(imageSize);
  const resolvedSize = resolveGptImage2RequestSize(aspectRatio, normalizedSize, images, false);
  const size = resolvedSize.size;
  const endpoint = images.length > 0 ? BAIDU_GPT_IMAGE_2_EDITS_ENDPOINT : BAIDU_GPT_IMAGE_2_GENERATIONS_ENDPOINT;
  const quality = GPT_IMAGE_2_QUALITY;
  const requestMetadataLog = {
    provider: 'baidu',
    upstreamModel: BAIDU_GPT_IMAGE_2_MODEL,
    aspectRatioMode: resolvedSize.aspectRatioMode,
    sourceImageSize: resolvedSize.sourceImageSize,
    requestedSmartSize: resolvedSize.requestedSmartSize,
    sizeWarnings: resolvedSize.sizeWarnings,
    requestBodySource: images.length > 0 ? 'exact-multipart-fields-with-redacted-files' : 'exact-json-body',
  };
  const getRequestBodyLog = () => {
    if (images.length === 0) {
      return formatJsonRequestBodyForLog({ model: BAIDU_GPT_IMAGE_2_MODEL, prompt, n: 1, size, quality });
    }
    return formatMultipartRequestBodyForLog({ model: BAIDU_GPT_IMAGE_2_MODEL, prompt, n: 1, size, quality }, mask ? [...images, mask] : images, 'image[]');
  };
  const createRequestBody = async (): Promise<BodyInit> => {
    if (images.length === 0) {
      return JSON.stringify({ model: BAIDU_GPT_IMAGE_2_MODEL, prompt, n: 1, size, quality });
    }
    const formData = new FormData();
    formData.append('model', BAIDU_GPT_IMAGE_2_MODEL);
    formData.append('prompt', prompt);
    formData.append('n', '1');
    formData.append('size', size);
    formData.append('quality', quality);
    const files = await Promise.all(images.map(inlineDataToFile));
    files.forEach(file => formData.append('image[]', file));
    if (mask) formData.append('mask', await inlineDataToFile(mask, images.length));
    return formData;
  };
  return runOpenAiImageRequestWithRetry({
    apiKey,
    endpoint,
    imageSize,
    timeoutLabel: '百度云',
    allowOutputFormat: false,
    outputFormat,
    requestMetadataLog,
    getRequestBodyLog,
    createRequestBody,
    retryWithoutOutputFormat: () => generateWithBaiduGptImage2(apiKey, parts, aspectRatio, imageSize, outputFormat, timeoutMsOverride, maskInlineData),
    timeoutMs: timeoutMsOverride,
  });
}

/**
 * Image2 模型三层兜底链：
 *  1. BananaRouter gpt-image-2（按 imageSize 切换 Pro/普通档，8 分钟上游超时）
 *  2. API易 gpt-image-2-vip
 *  3. MtuO 官转 gpt-image-2（五折成本）
 * 若 provider 设置为 apiyi，则跳过第 1 步直接从 APIYI 当前渠道起跳。
 * Demo 不实现第 4 层（APIYI 官转）兜底——按文档为线上业务才考虑。
 */
async function generateImage2WithFallback(
  auth: string | ModelAuth,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  image2Channels?: ResolvedImage2Channel[],
  maskInlineData?: InlineData,
): Promise<GenerationResult> {
  const apiYiKey = resolveApiYiKey(auth);
  const bananaRouterKey = normalizeImageSize(imageSize) === '1K' ? resolveBananaRouter1kKey(auth) : resolveBananaRouterKey(auth);
  const mtuoKey = resolveMtuoKey(auth);
  const baiduKey = (typeof process !== 'undefined' ? (process.env.BAIDU_API_KEY || '') : '').trim();

  type Attempt = { label: string; timeoutMs?: number; run: (timeoutMsOverride?: number) => Promise<GenerationResult> };

  // 各渠道构造器：按 channel.id 映射到对应 run。兜底顺序与超时由后台 config 注入，
  // 不传时回退默认顺序（与历史行为一致）。无 Key 的渠道自动跳过。
  // 之前曾把非最后渠道硬编码为 15 秒快速失败，实际生图经常超过 15 秒，导致健康渠道被误判失败。
  const builders: Record<string, (timeoutMs?: number) => Attempt | null> = {
    'mtuo': (timeoutMs) => mtuoKey.trim() ? { label: 'MtuO gpt-image-2', timeoutMs, run: (t) => generateWithMtuoGptImage2(mtuoKey, parts, aspectRatio, imageSize, outputFormat, true, t, maskInlineData) } : null,
    'baidu-cloud': (timeoutMs) => baiduKey ? { label: '百度 gpt-image-2', timeoutMs, run: (t) => generateWithBaiduGptImage2(baiduKey, parts, aspectRatio, imageSize, outputFormat, t, maskInlineData) } : null,
    'apiyi-official': (timeoutMs) => apiYiKey.trim() ? { label: 'API易 gpt-image-2', timeoutMs, run: (t) => generateWithGptImage2(apiYiKey, parts, aspectRatio, imageSize, outputFormat, 'vip', false, t, 'official', maskInlineData) } : null,
    'apiyi-vip': (timeoutMs) => apiYiKey.trim() ? { label: 'API易 gpt-image-2-vip', timeoutMs, run: (t) => generateWithGptImage2(apiYiKey, parts, aspectRatio, imageSize, outputFormat, 'vip', false, t, undefined, maskInlineData) } : null,
    'bananarouter': (timeoutMs) => bananaRouterKey.trim() ? { label: 'BananaRouter gpt-image-2', timeoutMs, run: (t) => generateWithBananaRouterGptImage2(bananaRouterKey, parts, aspectRatio, imageSize, outputFormat, true, t, maskInlineData) } : null,
  };

  const order = image2Channels && image2Channels.length
    ? image2Channels
    : ['bananarouter', 'apiyi-official', 'mtuo'].map(id => ({ id, timeoutMs: 0 }));
  const attempts: Attempt[] = [];
  for (const channel of order) {
    const build = builders[channel.id];
    if (!build) continue;
    const attempt = build(channel.timeoutMs);
    if (attempt) attempts.push(attempt);
  }

  if (attempts.length === 0) {
    throw new Error('未配置任何 Image2 渠道 Key。请在设置中至少填写 BananaRouter / API易 / MtuO / 百度 其中之一。');
  }

  let lastError: unknown;
  let chainedLog: EmbeddedApiLog | undefined;
  let chainedLabel = '';

  for (let i = 0; i < attempts.length; i += 1) {
    const { label, run } = attempts[i];
    const timeoutMsOverride = attempts[i].timeoutMs && attempts[i].timeoutMs > 0 ? attempts[i].timeoutMs : undefined;
    try {
      const result = await runWithSoftRetry(() => run(timeoutMsOverride));
      if (i === 0) return result;
      const combined = buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), result.apiLog);
      return { ...result, apiLog: combined };
    } catch (error) {
      // 参数错误不盲目切渠道，直接返回可定位错误，避免掩盖配置问题（如 realModel 拼错）。
      if (classifyError(error) === 'param') throw error instanceof Error ? error : new Error(String(error));
      if (i === 0) {
        lastError = error;
        chainedLog = getErrorApiLog(error);
        chainedLabel = label;
        continue;
      }
      const failLog = getErrorApiLog(error);
      const combined = failLog
        ? buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), failLog)
        : chainedLog;
      lastError = error;
      chainedLog = combined;
      chainedLabel = `${chainedLabel} -> ${label}`;
    }
  }

  if (chainedLog) {
    throw new ApiCallError(chainedLog, chainedLog.error || getErrorMessage(lastError));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function wrapErrorWithLog(error: unknown, log: EmbeddedApiLog | undefined): unknown {
  if (!log) return error;
  return new ApiCallError(log, log.error || getErrorMessage(error));
}
