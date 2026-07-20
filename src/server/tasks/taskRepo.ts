/**
 * taskRepo.ts — 生图任务的服务端持久化层（Phase 1A）。
 *
 * 拆成两层文件，避免把几 MB 的 base64 写进索引：
 *  - data/task-store.json            轻量索引：每任务一条状态元数据（无 base64）。全量原子写。
 *  - data/task-results/<taskId>.json 明细：图片结果 / apiLog / usage / prompt。仅终态写，查询时懒加载。
 *
 * 设计约束：
 *  - 不 import taskStore，避免循环依赖（MemoryImageResult 在此定义并导出，taskStore 复用）。
 *  - 所有写入走「临时文件 → rename」原子覆盖，避免半写。
 *  - 持久化异常向调用方抛出；调用方必须阻止任务启动或阻止状态进入 success，不能假成功。
 */

import { rmSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteJson, readJsonFile, DATA_DIR } from '../lib/atomicJson';
import type { StandaloneTaskStatus } from '../standaloneApiConfig';
import type { EmbeddedApiLog, GenerationModel } from '../../services/database';
import type { GenerationResult } from '../../services/geminiApi';

export interface MemoryImageResult {
  mimeType: string;
  fileName: string;
  base64: string;
  width?: number;
  height?: number;
  sizeBytes: number;
  /** 上传到腾讯云 COS 后的直连地址与对象 Key（配置 COS 后才有）。 */
  cosUrl?: string;
  cosKey?: string;
  key?: string;
}

/** 索引条目：只保留查询所需的非图片字段，文件因此始终很小。 */
export interface PersistedTaskMeta {
  taskId: string;
  status: StandaloneTaskStatus;
  progress: number;
  createdAt: number;
  updatedAt: number;
  model: GenerationModel;
  requestId?: string;
  taskType: string;
  promptKey: string;
  error?: string;
  errorCode?: string;
  apiLogId?: string;
}

/** 明细文件：含 base64 图片与较大的 apiLog，按需懒加载。 */
export interface PersistedTaskDetail {
  memoryResults?: MemoryImageResult[];
  apiLog?: EmbeddedApiLog | null;
  usage?: GenerationResult['usage'];
  prompt?: string;
  consumedCredits?: number;
}

interface TaskIndexFile {
  version: number;
  updatedAt: number;
  tasks: PersistedTaskMeta[];
}

const INDEX_FILE = path.join(DATA_DIR, 'task-store.json');
const RESULTS_DIR = path.join(DATA_DIR, 'task-results');

function resultFile(taskId: string): string {
  // taskId 是 randomUUID，无路径分隔符；仍做一次 basename 兜底防穿越。
  return path.join(RESULTS_DIR, `${path.basename(taskId)}.json`);
}

/** 全量原子写索引。metas 应为当前内存中全部任务的轻量快照。 */
export function saveIndex(metas: PersistedTaskMeta[]) {
  const payload: TaskIndexFile = { version: 1, updatedAt: Date.now(), tasks: metas };
  atomicWriteJson(INDEX_FILE, payload);
}

/** 启动恢复：读取索引；文件不存在或损坏时返回空数组，不抛。 */
export function loadIndex(): PersistedTaskMeta[] {
  const parsed = readJsonFile<TaskIndexFile>(INDEX_FILE);
  return Array.isArray(parsed?.tasks) ? parsed.tasks : [];
}

export function saveDetail(taskId: string, detail: PersistedTaskDetail) {
  atomicWriteJson(resultFile(taskId), detail);
}

export function loadDetail(taskId: string): PersistedTaskDetail | null {
  return readJsonFile<PersistedTaskDetail>(resultFile(taskId));
}

export function removeDetail(taskId: string) {
  try {
    rmSync(resultFile(taskId), { force: true });
  } catch {
    /* 清理失败可忽略，下次 TTL 仍会尝试 */
  }
}
