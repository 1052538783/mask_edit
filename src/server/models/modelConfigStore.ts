import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson, DATA_DIR, readJsonFile } from '../lib/atomicJson';
import { DEFAULT_MODEL_DISPLAY_CONFIG } from './defaults';
import { validateModelDisplayConfigFile, type ModelDisplayConfigFile } from './schema';
import type { GenerationModel } from '../../services/database';

interface ModelConfigVersion {
  id: string;
  version: number;
  createdAt: string;
  authorId: string;
  authorName: string;
  reason: string;
  diff: Array<{ modelKey: string; before: unknown; after: unknown }>;
  config: ModelDisplayConfigFile;
}

interface ModelConfigHistoryFile { versions: ModelConfigVersion[] }

const CONFIG_FILE = path.join(DATA_DIR, 'model-display-config.json');
const HISTORY_FILE = path.join(DATA_DIR, 'model-display-config-history.json');

export interface ConfigActor { id: string; name: string }

export function validateChangeReason(reason: unknown): string {
  const value = typeof reason === 'string' ? reason.trim() : '';
  const chineseChars = value.match(/[\u3400-\u9fff]/g)?.length || 0;
  if (chineseChars < 4) throw new Error('CHANGE_REASON_INVALID:修改原因至少包含 4 个汉字');
  return value;
}

export function getModelDisplayConfig(): ModelDisplayConfigFile {
  const stored = readJsonFile<ModelDisplayConfigFile>(CONFIG_FILE);
  if (!stored) return structuredClone(DEFAULT_MODEL_DISPLAY_CONFIG);
  try { return validateModelDisplayConfigFile(stored); }
  catch { return structuredClone(DEFAULT_MODEL_DISPLAY_CONFIG); }
}

function buildDiff(before: ModelDisplayConfigFile, after: ModelDisplayConfigFile): ModelConfigVersion['diff'] {
  const keys = new Set([...before.models.map(m => m.modelKey), ...after.models.map(m => m.modelKey)]);
  return [...keys].flatMap(modelKey => {
    const oldValue = before.models.find(m => m.modelKey === modelKey) || null;
    const newValue = after.models.find(m => m.modelKey === modelKey) || null;
    return JSON.stringify(oldValue) === JSON.stringify(newValue) ? [] : [{ modelKey, before: oldValue, after: newValue }];
  });
}

export function saveModelDisplayConfig(input: unknown, actor: ConfigActor, reasonInput: unknown): ModelDisplayConfigFile {
  const reason = validateChangeReason(reasonInput);
  const before = getModelDisplayConfig();
  const validated = validateModelDisplayConfigFile(input);
  const next: ModelDisplayConfigFile = {
    ...validated,
    version: before.version + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
    models: [...validated.models].sort((a, b) => a.sortOrder - b.sortOrder),
  };
  atomicWriteJson(CONFIG_FILE, next);
  const history = readJsonFile<ModelConfigHistoryFile>(HISTORY_FILE) || { versions: [] };
  atomicWriteJson(HISTORY_FILE, { versions: [{ id: randomUUID(), version: next.version, createdAt: next.updatedAt, authorId: actor.id, authorName: actor.name, reason, diff: buildDiff(before, next), config: next }, ...history.versions] });
  return next;
}

export function getModelConfigHistory() {
  return (readJsonFile<ModelConfigHistoryFile>(HISTORY_FILE)?.versions || []).map(version => ({
    id: version.id,
    version: version.version,
    createdAt: version.createdAt,
    authorId: version.authorId,
    authorName: version.authorName,
    reason: version.reason,
    diff: version.diff,
  }));
}

export function isModelEnabled(model: GenerationModel): boolean {
  return getModelDisplayConfig().models.some(item => item.modelKey === model && item.enabled);
}
