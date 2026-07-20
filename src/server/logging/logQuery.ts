/**
 * logQuery.ts — 后台日志检索（Phase 2B）。读取 data/api-logs/*.jsonl，按条件过滤。
 * 倒序遍历（新日期/新行在前），命中 limit 即停，避免全量加载。
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../lib/atomicJson';
import { loadDetail } from '../tasks/taskRepo';
import { redactKey, type ApiLogEntry } from './apiLog';
import { extractProviderLogFields } from './providerMeta';

const LOGS_DIR = path.join(DATA_DIR, 'api-logs');

export interface LogFilter {
  requestId?: string;
  taskId?: string;
  functionName?: string;
  provider?: string;
  model?: string;
  status?: string;
  limit?: number;
}

function isTruncatedString(value: unknown): boolean {
  return typeof value === 'string' && /…\[truncated \d+ chars\]$/.test(value);
}

function enrichStoredLogFields(entry: ApiLogEntry): ApiLogEntry {
  if (!entry.taskId) return entry;
  const detail = loadDetail(entry.taskId);
  const embeddedApiLog = detail?.apiLog;
  const providerFields = detail?.apiLog ? extractProviderLogFields(detail.apiLog) : {};
  const fullPrompt = entry.functionName === 'mask_edit' && isTruncatedString(entry.finalPrompt) && detail?.prompt
    ? redactKey(detail.prompt)
    : entry.finalPrompt;
  return {
    ...entry,
    provider: entry.provider || providerFields.provider,
    providerDisplayName: entry.providerDisplayName || providerFields.providerDisplayName,
    providerAttempts: providerFields.providerAttempts?.length ? providerFields.providerAttempts : entry.providerAttempts,
    finalProvider: entry.finalProvider || providerFields.finalProvider,
    fallbackOrder: providerFields.fallbackOrder?.length ? providerFields.fallbackOrder : entry.fallbackOrder,
    finalPrompt: fullPrompt,
    apiRequest: entry.apiRequest || embeddedApiLog?.requestBody,
    apiResponse: entry.apiResponse || embeddedApiLog?.responseBody,
    apiMetadata: entry.apiMetadata || embeddedApiLog?.metadata,
  };
}

function textMatches(value: unknown, query: string): boolean {
  return typeof value === 'string' && value.toLowerCase().includes(query.toLowerCase());
}

function providerMatches(entry: ApiLogEntry, provider: string): boolean {
  return [
    entry.provider,
    entry.providerDisplayName,
    entry.finalProvider,
    ...(entry.fallbackOrder || []),
    ...(entry.providerAttempts || []).map(attempt => attempt.provider),
  ].some(value => textMatches(value, provider));
}

export function queryLogs(filter: LogFilter = {}): ApiLogEntry[] {
  if (!existsSync(LOGS_DIR)) return [];
  const files = readdirSync(LOGS_DIR).filter(f => f.endsWith('.jsonl')).sort().reverse();
  const limit = filter.limit ?? 200;
  const out: ApiLogEntry[] = [];

  for (const file of files) {
    const lines = readFileSync(path.join(LOGS_DIR, file), 'utf8').trim().split('\n').reverse();
    for (const line of lines) {
      if (!line) continue;
      let e: ApiLogEntry;
      try { e = JSON.parse(line) as ApiLogEntry; } catch { continue; }
      if (filter.requestId && e.requestId !== filter.requestId) continue;
      if (filter.taskId && e.taskId !== filter.taskId) continue;
      if (filter.functionName && e.functionName !== filter.functionName) continue;
      e = enrichStoredLogFields(e);
      if (filter.provider && !providerMatches(e, filter.provider)) continue;
      if (filter.model && e.realModelName !== filter.model && e.modelFamily !== filter.model) continue;
      if (filter.status && e.status !== filter.status) continue;
      out.push(e);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function getLogById(requestId: string): ApiLogEntry | null {
  return queryLogs({ requestId, limit: 1 })[0] || null;
}
