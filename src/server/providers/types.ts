/**
 * types.ts — 渠道 adapter 抽象（Phase 3A）。
 *
 * 现阶段先定义"解析后的渠道"结构与 adapter 接口；geminiApi 的兜底顺序将改由
 * registry 按 config 解析（取代硬编码 providerOrder）。底层各渠道的 generate 实现
 * 在 3A 接入时复用现有 geminiApi（runOpenAiImageRequestWithRetry 等），3B 起新增百度。
 */
import type { ChannelConfig } from '../config/schema';

/** 由 config 解析出的、按 order 排好序的启用渠道（含运行期 Key 状态）。 */
export interface ResolvedChannel {
  channel: ChannelConfig;
  /** 从 channel.apiKeyEnv 解析到的 Key（空串表示当前环境无此 Key）。 */
  apiKey: string;
  hasKey: boolean;
}

/** 生图统一请求参数（3A 接入兜底时使用）。 */
export interface GenerateInput {
  parts: unknown[];
  aspectRatio: string;
  imageSize: string;
  outputFormat: string;
}
