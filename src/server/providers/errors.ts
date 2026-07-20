/**
 * errors.ts — 统一错误分类与软错误重试（Phase 3C，需求第十章）。
 *
 * 软错误：当前渠道按指数退避重试，再切下一渠道（429 / 网络抖动 / 空响应）。
 * 硬错误：不在当前渠道反复重试，直接切下一渠道（502/503/504 / 余额不足 / 网关页 / 非 JSON / 超时）。
 * 参数错误：不盲目切渠道，返回可定位错误（prompt 空 / size 非法 / 模型名错 / 不支持字段）。
 *   其中 model not found 由 NB2 双模型名兼容单独处理。
 *
 * ⚠️ 2026-07-02：超时（timeout/超时/etimedout）从「软错误」改判为「硬错误」——超时是已经等满了配置的
 * 完整超时时长才触发的，不是 429/网络抖动那种「一瞬间的抖动，等一下重试大概率就好」的场景，在同一渠道原地
 * 重试一次只是让用户再等一次同样长的超时，没有意义，只会让「切到下一渠道」这件事被延后一倍的时间。
 *
 * 无 node 依赖（纯函数），可被前后端共用的 geminiApi 安全 import。
 */
export type ErrorClass = 'soft' | 'hard' | 'param';

export interface SoftRetryEvent {
  attempt: number;
  nextAttempt: number;
  delayMs: number;
  error: unknown;
  errorClass: ErrorClass;
}

export interface SoftRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  onRetry?: (event: SoftRetryEvent) => void;
}

function statusOf(error: unknown, msg: string): number | null {
  const e = error as { statusCode?: number; status?: number; apiLog?: { statusCode?: number | null } } | null;
  if (typeof e?.statusCode === 'number') return e.statusCode;
  if (typeof e?.status === 'number') return e.status;
  if (typeof e?.apiLog?.statusCode === 'number') return e.apiLog.statusCode;
  const m = msg.match(/\b(4\d\d|5\d\d)\b/);
  return m ? Number(m[1]) : null;
}

export function classifyError(error: unknown): ErrorClass {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  const status = statusOf(error, msg);

  if (
    /model not found|invalid model|model_not_found|api_key_missing|invalid_image_file|unsupported_resolution|resolution_aspect|prompt.*(empty|required)|invalid.*size|mask|input_fidelity|不支持的字段/.test(msg)
    || status === 400
  ) {
    return 'param';
  }
  if (
    status === 429
    || /econnreset|dns|temporarily|empty reply|socket hang|network|抖动/.test(msg)
  ) {
    return 'soft';
  }
  if (
    (status !== null && [502, 503, 504].includes(status))
    || /余额|insufficient|quota|资源不足|resource|busy|繁忙|server error|bad gateway|<html|gateway|非 json|invalid json|unexpected token|etimedout|timeout|超时/.test(msg)
  ) {
    return 'hard';
  }
  return 'hard';
}

function normalizeRetryOptions(options?: number | SoftRetryOptions): Required<Omit<SoftRetryOptions, 'onRetry'>> & Pick<SoftRetryOptions, 'onRetry'> {
  if (typeof options === 'number') {
    return { maxRetries: 1, baseDelayMs: options, maxDelayMs: 30_000, onRetry: undefined };
  }
  return {
    maxRetries: Math.max(0, Math.floor(options?.maxRetries ?? 1)),
    baseDelayMs: Math.max(0, options?.baseDelayMs ?? 800),
    maxDelayMs: Math.max(0, options?.maxDelayMs ?? 30_000),
    onRetry: options?.onRetry,
  };
}

function retryDelayMs(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  return Math.min(maxDelayMs, baseDelayMs * (2 ** Math.max(0, attempt - 1)));
}

/** 软错误指数退避重试；非软错误直接抛（交由上层切渠道或返回）。maxRetries 是“首轮失败后的额外重试次数”。 */
export async function runWithSoftRetry<T>(run: () => Promise<T>, options?: number | SoftRetryOptions): Promise<T> {
  const retry = normalizeRetryOptions(options);
  let attempt = 1;
  while (true) {
    try {
      return await run();
    } catch (error) {
      const errorClass = classifyError(error);
      if (errorClass !== 'soft' || attempt > retry.maxRetries) throw error;
      const delayMs = retryDelayMs(attempt, retry.baseDelayMs, retry.maxDelayMs);
      retry.onRetry?.({ attempt, nextAttempt: attempt + 1, delayMs, error, errorClass });
      await new Promise(r => setTimeout(r, delayMs));
      attempt += 1;
    }
  }
}
