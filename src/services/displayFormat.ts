import type { GenerationModel } from './database';

export const MODEL_OPTIONS: Array<{ value: GenerationModel; label: string }> = [
  { value: 'image2', label: 'Image2' },
  { value: 'banana2', label: 'Banana2' },
  { value: 'banana2pro', label: 'Banana Pro' },
  { value: 'seedream5pro', label: 'Seedream 5 Pro' },
];

// 后台可配的模型显示名（family.frontendName）在前端加载时经 applyModelLabels 注入，覆盖上面的硬编码默认。
// 用模块级 override 让 App 与 RecordsView 两处 getModelLabel 都生效，免逐层透传。
const modelLabelOverrides: Partial<Record<GenerationModel, string>> = {};

/** 前端拉到 /api/frontend-config 后调用，注入后台配置的模型显示名。 */
export function applyModelLabels(labels: Partial<Record<GenerationModel, string>>): void {
  for (const [key, value] of Object.entries(labels)) {
    if (value && value.trim()) modelLabelOverrides[key as GenerationModel] = value.trim();
  }
}

export function getModelLabel(model?: GenerationModel): string {
  if (model && modelLabelOverrides[model]) return modelLabelOverrides[model] as string;
  return MODEL_OPTIONS.find(item => item.value === model)?.label || 'Image2';
}

/** 供下拉渲染：取当前生效的模型标签（含 override）。 */
export function getModelOptions(): Array<{ value: GenerationModel; label: string }> {
  return MODEL_OPTIONS.map(option => ({ value: option.value, label: getModelLabel(option.value) }));
}

export function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs}ms`;
  const seconds = Math.round(durationMs / 1000);
  return seconds < 60 ? `${seconds}秒` : `${Math.floor(seconds / 60)}分${String(seconds % 60).padStart(2, '0')}秒`;
}

export function formatAspectRatioLabel(value: string): string {
  return value === 'smart' || value === 'auto' ? '智能比例' : value;
}

export function formatResolutionLabel(value: string): string {
  return value === 'auto' ? '自动' : value;
}
