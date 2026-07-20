import type { EmbeddedApiLog } from '../../services/database';
import type { ApiLogEntry } from './apiLog';

type ProviderLogFields = Pick<ApiLogEntry, 'provider' | 'providerDisplayName' | 'providerAttempts' | 'finalProvider' | 'fallbackOrder'>;
type ProviderAttempt = NonNullable<ApiLogEntry['providerAttempts']>[number];

interface RawTraceAttempt {
  url?: string;
  statusCode?: number | null;
  durationMs?: number;
  success?: boolean;
  error?: string;
  requestBody?: string;
}

interface FallbackTraceBody {
  __logType?: string;
  fallback?: {
    primaryProvider?: string;
    fallbackProvider?: string;
  };
  primaryAttempt?: RawTraceAttempt;
  fallbackAttempt?: RawTraceAttempt;
}

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  apiyi: 'API易',
  bananarouter: 'BananaRouter',
  mtuo: 'MtuO',
  baidu: '百度云',
};

function parseJsonObject(value?: string): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function statusCodeValue(value: unknown): number | null | undefined {
  if (value === null) return null;
  return numberValue(value);
}

function canonicalProvider(value?: string): string | undefined {
  if (!value) return undefined;
  const normalized = value.toLowerCase();
  if (normalized.includes('bananarouter') || normalized.includes('banana router')) return 'bananarouter';
  if (normalized.includes('apiyi') || normalized.includes('api易') || normalized.includes('api 易') || value.includes('API易')) return 'apiyi';
  if (normalized.includes('mtuo')) return 'mtuo';
  if (normalized.includes('baidu') || value.includes('百度')) return 'baidu';
  return value.trim();
}

function providerFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const normalized = url.toLowerCase();
  if (normalized.includes('bananarouter')) return 'bananarouter';
  if (normalized.includes('apiyi')) return 'apiyi';
  if (normalized.includes('mtuo')) return 'mtuo';
  if (normalized.includes('baidubce') || normalized.includes('baidu')) return 'baidu';
  return undefined;
}

function displayProvider(provider?: string, fallbackLabel?: string): string | undefined {
  if (!provider) return fallbackLabel;
  return PROVIDER_DISPLAY_NAMES[provider] || fallbackLabel || provider;
}

function parseProviderChain(value?: string): string[] {
  if (!value) return [];
  return value
    .split(/\s*->\s*/)
    .map(part => canonicalProvider(part))
    .filter((provider): provider is string => Boolean(provider));
}

function uniqueProviders(providers: string[]): string[] {
  return providers.filter((provider, index) => providers.indexOf(provider) === index);
}

function parseFallbackTraceBody(value?: string): FallbackTraceBody | null {
  const parsed = parseJsonObject(value);
  return parsed.__logType === 'fallback-attempt-trace' ? parsed as unknown as FallbackTraceBody : null;
}

function classifyAttempt(errorMessage?: string, statusCode?: number | null): string | undefined {
  if (!errorMessage && statusCode === undefined) return undefined;
  const message = (errorMessage || '').toLowerCase();
  if (statusCode === null || /timeout|timed out|超时|etimedout/.test(message)) return 'timeout';
  if (statusCode === 429 || /rate limit|too many|限流|频繁/.test(message)) return 'rate_limited';
  if (statusCode === 401 || statusCode === 403 || /api key|余额|insufficient|quota|权限|无效/.test(message)) return 'auth_or_balance';
  if (statusCode === 400 || /invalid|unsupported|不支持|参数/.test(message)) return 'param';
  if (typeof statusCode === 'number' && statusCode >= 500) return 'upstream_5xx';
  return undefined;
}

function compactErrorMessage(value?: string): string | undefined {
  const text = stringValue(value);
  if (!text) return undefined;
  return text.length > 500 ? `${text.slice(0, 500)}...` : text;
}

function attemptFromRaw(raw: RawTraceAttempt, providerLabel?: string): ProviderAttempt | null {
  const provider = providerFromUrl(raw.url) || canonicalProvider(providerLabel);
  if (!provider) return null;
  const status = raw.success ? 'success' : 'failed';
  const errorMessage = status === 'failed' ? compactErrorMessage(raw.error) : undefined;
  const statusCode = statusCodeValue(raw.statusCode);
  const durationMs = numberValue(raw.durationMs);
  return {
    provider,
    status,
    errorMessage,
    errorClass: status === 'failed' ? classifyAttempt(errorMessage, statusCode) : undefined,
    statusCode,
    durationMs,
    url: stringValue(raw.url),
  };
}

function attemptsFromRaw(raw?: RawTraceAttempt, providerLabel?: string): ProviderAttempt[] {
  if (!raw) return [];
  const nestedTrace = parseFallbackTraceBody(raw.requestBody);
  if (nestedTrace) return attemptsFromTrace(nestedTrace);
  const attempt = attemptFromRaw(raw, providerLabel);
  return attempt ? [attempt] : [];
}

function attemptsFromTrace(trace: FallbackTraceBody): ProviderAttempt[] {
  return [
    ...attemptsFromRaw(trace.primaryAttempt, stringValue(trace.fallback?.primaryProvider)),
    ...attemptsFromRaw(trace.fallbackAttempt, stringValue(trace.fallback?.fallbackProvider)),
  ];
}

function traceAttempts(apiLog: EmbeddedApiLog): ProviderAttempt[] {
  const trace = parseFallbackTraceBody(apiLog.requestBody);
  return trace ? attemptsFromTrace(trace) : [];
}

function mergeAttempts(order: string[], attempts: ProviderAttempt[], apiLog: EmbeddedApiLog, finalProvider?: string): ProviderAttempt[] {
  const remaining = [...attempts];
  const ordered = (order.length ? order : attempts.map(attempt => attempt.provider)).map((provider, index, orderedProviders) => {
    const foundIndex = remaining.findIndex(attempt => attempt.provider === provider);
    const traced = foundIndex >= 0 ? remaining.splice(foundIndex, 1)[0] : undefined;
    const inferredStatus = apiLog.success && provider === finalProvider && index === orderedProviders.length - 1 ? 'success' : 'failed';
    return {
      provider,
      status: traced?.status || inferredStatus,
      errorClass: traced?.errorClass,
      errorMessage: traced?.errorMessage,
      statusCode: traced?.statusCode,
      durationMs: traced?.durationMs,
      url: traced?.url,
    };
  });
  return [...ordered, ...remaining.filter(attempt => !ordered.some(item => item.provider === attempt.provider))];
}

export function extractProviderLogFields(apiLog?: EmbeddedApiLog | null): Partial<ProviderLogFields> {
  if (!apiLog) return {};

  const metadata = parseJsonObject(apiLog.metadata);
  const metadataProvider = canonicalProvider(stringValue(metadata.provider));
  const primaryProviderLabel = stringValue(metadata.primaryProvider);
  const fallbackProviderLabel = stringValue(metadata.fallbackProvider);
  const urlProvider = providerFromUrl(apiLog.url);
  const attempts = traceAttempts(apiLog);
  const traceOrder = attempts.map(attempt => attempt.provider);
  const tracedFinalProvider = [...attempts].reverse().find(attempt => attempt.status === 'success')?.provider;

  const fallbackOrder = uniqueProviders([
    ...parseProviderChain(primaryProviderLabel),
    ...parseProviderChain(fallbackProviderLabel),
    ...traceOrder,
    metadataProvider,
    urlProvider,
  ].filter((provider): provider is string => Boolean(provider)));

  const finalProvider = fallbackProviderLabel
    ? canonicalProvider(fallbackProviderLabel)
    : tracedFinalProvider || metadataProvider || urlProvider || fallbackOrder[fallbackOrder.length - 1];
  const provider = fallbackOrder[0] || finalProvider;
  if (!provider && !finalProvider) return {};

  const order = fallbackOrder.length ? fallbackOrder : [provider || finalProvider].filter((p): p is string => Boolean(p));
  return {
    provider,
    finalProvider: finalProvider || provider,
    providerDisplayName: displayProvider(finalProvider || provider, fallbackProviderLabel),
    fallbackOrder: order,
    providerAttempts: mergeAttempts(order, attempts, apiLog, finalProvider || provider),
  };
}
