/**
 * recordStatus.ts — 生成记录的三态判定（纯函数，便于单测）。
 *
 * 关键：**缺少 apiLog 不能当成功**。历史记录未落 apiLog 时判为 unknown（未知/无日志），
 * 只有明确 success===false 才判 failed，其余（有日志且未标失败）才判 success。
 */
export type RecordStatus = 'success' | 'failed' | 'unknown';

export function deriveRecordStatus(apiLog?: { success?: boolean } | null): RecordStatus {
  if (!apiLog) return 'unknown';
  return apiLog.success === false ? 'failed' : 'success';
}

export function recordStatusLabel(status: RecordStatus): string {
  return status === 'success' ? '成功' : status === 'failed' ? '失败' : '未知（无日志）';
}

export function recordStatusClass(status: RecordStatus): string {
  return status === 'success' ? 'ok' : status === 'failed' ? 'bad' : 'unknown';
}
