/**
 * atomicJson.ts — 配置/状态文件的原子读写公共工具（Phase 1B 抽出）。
 *
 * 写入走「临时文件 → rename」覆盖，避免半写损坏；读取容错（缺文件/坏 JSON 返回 null）。
 * taskRepo 与 configStore 共用，保证全项目持久化一致。
 */
import { mkdirSync, writeFileSync, renameSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

/** 运行期持久化根目录（已在 .gitignore 忽略）。 */
export const DATA_DIR = path.join(process.cwd(), 'data');

/** 原子写 JSON：建父目录 → 写临时文件 → rename 覆盖。失败直接抛，调用方决定是否吞。 */
export function atomicWriteJson(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), 'utf8');
  renameSync(tmp, file);
}

/** 容错读 JSON：文件不存在或解析失败返回 null，不抛。 */
export function readJsonFile<T>(file: string): T | null {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/**
 * 把损坏/校验不过的配置文件重命名备份为 `<file>.corrupt-<时间戳>`，保留现场、不丢数据。
 * 返回备份路径（成功）或 null（文件不存在/重命名失败）。任何异常都被吞，绝不影响服务启动。
 */
export function backupCorruptFile(file: string): string | null {
  try {
    if (!existsSync(file)) return null;
    const backup = `${file}.corrupt-${Date.now()}`;
    renameSync(file, backup);
    return backup;
  } catch (error) {
    console.error('[atomicJson] 备份损坏文件失败。', error);
    return null;
  }
}
