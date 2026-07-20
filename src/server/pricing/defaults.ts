/**
 * pricing/defaults.ts — 当前生产定价配置的兜底快照。
 *
 * 运行时仍以 data/pricing-config.json 为准；这里用于配置文件缺失或损坏时保持展示/计费口径一致。
 */
import type { PricingConfigFile } from './schema';

/** 不纳入图片定价的模型族（图像分析类，不产图）。 */
export const NON_IMAGE_FAMILIES = new Set(['gemini-3.1-flash-lite-analysis', 'qwen3.5-flash-analysis', 'doubao-seed-lite-analysis']);

export const DEFAULT_PRICING: PricingConfigFile = {
  version: 7,
  updatedAt: '2026-07-02T02:01:00.054Z',
  currency: 'CNY',
  families: {
    'gpt-image-2': {
      providers: {
        mtuo: {
          '1K': { cost: 0.45, credits: 10 },
          '2K': { cost: 1.19, credits: 20 },
          '4K': { cost: 2.8, credits: 30 },
        },
        baidu: {
          '1K': { cost: 0.3445, credits: 10 },
          '2K': { cost: 0.91, credits: 20 },
          '4K': { cost: 21385, credits: 30 },
        },
        apiyi: {
          '1K': { cost: 0.424, credits: 10 },
          '2K': { cost: 1.12, credits: 20 },
          '4K': { cost: 2.632, credits: 30 },
        },
        bananarouter: {
          '1K': { cost: 0.12, credits: 10 },
          '2K': { cost: 0.12, credits: 20 },
          '4K': { cost: 0.12, credits: 30 },
        },
      },
    },
    'nano-banana-2': {
      providers: {
        bananarouter: {
          '1K': { cost: 0.12, credits: 10 },
          '2K': { cost: 0.15, credits: 10 },
          '4K': { cost: 0.18, credits: 15 },
        },
        apiyi: {
          '1K': { cost: 0.385, credits: 10 },
          '2K': { cost: 0.385, credits: 10 },
          '4K': { cost: 0.385, credits: 15 },
        },
      },
    },
    'nano-banana-pro': {
      providers: {
        bananarouter: {
          '1K': { cost: 0.24, credits: 10 },
          '2K': { cost: 0.19, credits: 10 },
          '4K': { cost: 0.36, credits: 15 },
        },
        apiyi: {
          '1K': { cost: 0.63, credits: 10 },
          '2K': { cost: 0.63, credits: 10 },
          '4K': { cost: 0.63, credits: 15 },
        },
      },
    },
    'seedream-5-pro': {
      providers: {
        volcengine: {
          '1K': { cost: 0.3, credits: 10 },
          '2K': { cost: 0.6, credits: 20 },
          '4K': { cost: 0.6, credits: 20 },
        },
      },
    },
  },
};
