import type { GenerationModel } from '../../services/database';

export interface ModelDisplayConfig {
  modelKey: GenerationModel;
  familyKey: string;
  displayName: string;
  shortName: string;
  description: string;
  enabled: boolean;
  sortOrder: number;
  defaultResolution: '1K' | '2K' | '4K';
  defaultAspectRatio: string;
}

export interface ModelDisplayConfigFile {
  version: number;
  updatedAt: string;
  updatedBy: string;
  models: ModelDisplayConfig[];
}

const MODEL_KEYS = new Set<GenerationModel>(['image2', 'banana2', 'banana2pro', 'seedream5pro']);
const ASPECT_RATIOS = new Set(['smart', '1:1', '3:4', '4:3', '2:3', '3:2', '4:5', '5:4', '9:16', '16:9', '21:9']);

function fail(message: string): never {
  throw new Error(`MODEL_CONFIG_INVALID:${message}`);
}

export function validateModelDisplayConfigFile(input: unknown): ModelDisplayConfigFile {
  if (!input || typeof input !== 'object') fail('root must be an object');
  const file = input as Partial<ModelDisplayConfigFile>;
  if (!Array.isArray(file.models)) fail('models must be an array');
  const seen = new Set<string>();
  for (const model of file.models) {
    if (!MODEL_KEYS.has(model?.modelKey)) fail(`unknown modelKey ${String(model?.modelKey)}`);
    if (seen.has(model.modelKey)) fail(`duplicate modelKey ${model.modelKey}`);
    seen.add(model.modelKey);
    if (!model.familyKey?.trim()) fail(`${model.modelKey}.familyKey required`);
    if (!model.displayName?.trim()) fail(`${model.modelKey}.displayName required`);
    if (!model.shortName?.trim()) fail(`${model.modelKey}.shortName required`);
    if (typeof model.enabled !== 'boolean') fail(`${model.modelKey}.enabled must be boolean`);
    if (!Number.isFinite(model.sortOrder)) fail(`${model.modelKey}.sortOrder must be a number`);
    if (!['1K', '2K', '4K'].includes(model.defaultResolution)) fail(`${model.modelKey}.defaultResolution invalid`);
    if (!ASPECT_RATIOS.has(model.defaultAspectRatio)) fail(`${model.modelKey}.defaultAspectRatio invalid`);
  }
  return input as ModelDisplayConfigFile;
}
