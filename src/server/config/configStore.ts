/**
 * configStore.ts — 渠道运行配置的服务端持久化与内存快照（Phase 1B）。
 *
 * 真值落盘在 data/channel-config.json；内存快照挂在 globalThis，避免 HMR/多次 import 丢失。
 * 保存流程：校验 → 原子写文件 → 自增版本 → 更新内存快照 → 返回版本与时间。
 * 写失败直接抛（atomicWriteJson 抛），不会更新内存——避免「看似生效，重启丢失」的假成功。
 */
import path from 'node:path';
import { atomicWriteJson, readJsonFile, backupCorruptFile, DATA_DIR } from '../lib/atomicJson';
import { DEFAULT_CHANNEL_CONFIG } from './defaults';
import { validateChannelConfigFile, type ChannelConfigFile } from './schema';
import { randomUUID } from 'node:crypto';
import { validateChangeReason, type ConfigActor } from '../models/modelConfigStore';

const CONFIG_FILE = path.join(DATA_DIR, 'channel-config.json');
const HISTORY_FILE = path.join(DATA_DIR, 'channel-config-history.json');

interface ChannelConfigVersion {
  id: string;
  version: number;
  createdAt: string;
  authorId: string;
  authorName: string;
  reason: string;
  restoredFromVersion?: number;
  diff: Array<{ family: string; before: unknown; after: unknown }>;
  config: ChannelConfigFile;
}
interface ChannelHistoryFile { versions: ChannelConfigVersion[] }

/**
 * 读当前生效配置——**永远以磁盘为准，不做内存缓存**。
 * 之前用 globalThis 永久缓存：一旦首读时文件恰好缺失就把默认值缓存住、永不重读，
 * 导致「读到默认值 → 编辑器加载默认 → 保存把默认写回磁盘」的数据丢失。直接读盘杜绝此类不一致。
 */
export function getConfig(): ChannelConfigFile {
  const onDisk = readJsonFile<ChannelConfigFile>(CONFIG_FILE);
  if (!onDisk) return structuredClone(DEFAULT_CHANNEL_CONFIG); // 首次启动 / data 被清才会到这
  try {
    return validateChannelConfigFile(onDisk);
  } catch (error) {
    // 存在但校验不过：备份坏文件为 .corrupt-<ts> 保留现场 + 报错，再回退默认保证服务可用。
    const backup = backupCorruptFile(CONFIG_FILE);
    console.error(`[configStore] 渠道配置校验失败，已备份并回退默认。备份：${backup || '(失败)'}`, error);
    return structuredClone(DEFAULT_CHANNEL_CONFIG);
  }
}

/** 保存配置：校验 → 原子写盘（磁盘即真值）。返回生效版本与时间。你提交什么就存什么，无版本锁。 */
export function saveConfig(next: ChannelConfigFile, actor: ConfigActor, reasonInput: unknown, restoredFromVersion?: number): { version: number; savedAt: string } {
  const reason = validateChangeReason(reasonInput);
  const validated = validateChannelConfigFile(next);
  const onDisk = readJsonFile<ChannelConfigFile>(CONFIG_FILE);
  const payload: ChannelConfigFile = {
    ...validated,
    version: ((onDisk?.version) || 0) + 1, // 版本仅作递增计数展示，不参与校验/拦截
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(CONFIG_FILE, payload); // 抛错则保存失败，磁盘不变
  const history = readJsonFile<ChannelHistoryFile>(HISTORY_FILE) || { versions: [] };
  const familyKeys = new Set([...Object.keys(onDisk?.families || {}), ...Object.keys(payload.families)]);
  const diff: Array<{ family: string; before: unknown; after: unknown }> = [...familyKeys].flatMap(familyKey => {
    const before = onDisk?.families?.[familyKey] || null;
    const after = payload.families[familyKey] || null;
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ family: familyKey, before, after }];
  });
  const analysisOrderBefore = onDisk?.analysisModelOrder || null;
  const analysisOrderAfter = payload.analysisModelOrder || null;
  if (JSON.stringify(analysisOrderBefore) !== JSON.stringify(analysisOrderAfter)) {
    diff.push({ family: '__analysisModelOrder__', before: analysisOrderBefore, after: analysisOrderAfter });
  }
  atomicWriteJson(HISTORY_FILE, { versions: [{ id: randomUUID(), version: payload.version, createdAt: payload.updatedAt, authorId: actor.id, authorName: actor.name, reason, restoredFromVersion, diff, config: payload }, ...history.versions] });
  return { version: payload.version, savedAt: payload.updatedAt };
}

export function getConfigHistory() {
  return (readJsonFile<ChannelHistoryFile>(HISTORY_FILE)?.versions || []).map(version => ({
    id: version.id,
    version: version.version,
    createdAt: version.createdAt,
    authorId: version.authorId,
    authorName: version.authorName,
    reason: version.reason,
    restoredFromVersion: version.restoredFromVersion,
    diff: version.diff,
  }));
}

export function restoreConfig(version: number, actor: ConfigActor, reason: unknown) {
  const target = readJsonFile<ChannelHistoryFile>(HISTORY_FILE)?.versions.find(item => item.version === version);
  if (!target) throw new Error(`CHANNEL_CONFIG_VERSION_NOT_FOUND:${version}`);
  return saveConfig(target.config, actor, reason, version);
}

/** 后台「查看配置来源」用：持久化文件路径 + 当前来源（file/defaults）。 */
export function getConfigMeta(): { filePath: string; source: 'file' | 'defaults'; version: number } {
  const onDisk = readJsonFile<ChannelConfigFile>(CONFIG_FILE);
  return { filePath: CONFIG_FILE, source: onDisk ? 'file' : 'defaults', version: getConfig().version };
}
