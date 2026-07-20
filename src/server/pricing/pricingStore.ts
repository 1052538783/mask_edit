/**
 * pricing/pricingStore.ts — 定价配置持久化（镜像 configStore.ts）。
 *
 * **永远以磁盘 data/pricing-config.json 为准，不做内存缓存**（同 configStore：避免缓存与磁盘不一致）。
 * 保存：校验 → 原子写盘。你提交什么就存什么，无版本锁。
 */
import path from 'node:path';
import { atomicWriteJson, readJsonFile, backupCorruptFile, DATA_DIR } from '../lib/atomicJson';
import { DEFAULT_PRICING } from './defaults';
import { validatePricingConfigFile, type PricingConfigFile } from './schema';

const PRICING_FILE = path.join(DATA_DIR, 'pricing-config.json');

/** 取当前生效定价——永远读磁盘。 */
export function getPricing(): PricingConfigFile {
  const onDisk = readJsonFile<PricingConfigFile>(PRICING_FILE);
  if (!onDisk) return structuredClone(DEFAULT_PRICING);
  try {
    return validatePricingConfigFile(onDisk);
  } catch (error) {
    const backup = backupCorruptFile(PRICING_FILE);
    console.error(`[pricingStore] 定价配置校验失败，已备份并回退默认。备份：${backup || '(失败)'}`, error);
    return structuredClone(DEFAULT_PRICING);
  }
}

/** 保存定价：校验 → 原子写盘。无版本锁，提交即生效。 */
export function savePricing(next: PricingConfigFile): { version: number; savedAt: string } {
  const validated = validatePricingConfigFile(next);
  const onDisk = readJsonFile<PricingConfigFile>(PRICING_FILE);
  const payload: PricingConfigFile = {
    ...validated,
    version: ((onDisk?.version) || 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(PRICING_FILE, payload);
  return { version: payload.version, savedAt: payload.updatedAt };
}

/** 恢复默认定价（同样走 save，自增版本并落盘）。 */
export function resetPricing(): { version: number; savedAt: string } {
  return savePricing(structuredClone(DEFAULT_PRICING));
}

/** 后台「查看配置来源」用：持久化文件路径 + 当前来源 + 版本。 */
export function getPricingMeta(): { filePath: string; source: 'file' | 'defaults'; version: number } {
  const onDisk = readJsonFile<PricingConfigFile>(PRICING_FILE);
  return { filePath: PRICING_FILE, source: onDisk ? 'file' : 'defaults', version: getPricing().version };
}
