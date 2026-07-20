/**
 * defaults.ts — 渠道默认配置（Phase 1B）。
 *
 * 来源：当前生产配置 data/channel-config.json 的兜底快照。
 * apiKeyEnv 指向 .env.local / 服务器环境变量中的变量名，运行时按名取 Key。
 */
import type { ChannelConfig, ChannelConfigFile, FamilyConfig, InputForm } from './schema';

const ALL_FORMS: InputForm[] = ['text', 'file', 'base64', 'url', 'multipart'];

function channel(partial: Partial<ChannelConfig> & Pick<ChannelConfig, 'id' | 'provider' | 'baseURL' | 'apiKeyEnv' | 'realModel' | 'order'>): ChannelConfig {
  return {
    providerDisplayName: partial.provider,
    frontendName: '',
    enabled: true,
    isDefault: false,
    timeoutMs: 360000,
    maxRetries: 1,
    inputForms: ALL_FORMS,
    outputFormats: ['png', 'jpeg', 'webp'],
    supportsSmartRatio: true,
    note: '',
    costDescription: '',
    disabledReason: '',
    ...partial,
  };
}

function family(frontendName: string, channels: ChannelConfig[], role?: FamilyConfig['role']): FamilyConfig {
  return { frontendName, channels, ...(role ? { role } : {}) };
}

export const DEFAULT_CHANNEL_CONFIG: ChannelConfigFile = {
  version: 29,
  updatedAt: '2026-07-02T07:05:29.353Z',
  analysisModelOrder: ['gemini-3.1-flash-lite-analysis', 'qwen3.5-flash-analysis', 'doubao-seed-lite-analysis'],
  families: {
    'gpt-image-2': family('智能模型2', [
      channel({ id: 'bananarouter', provider: 'bananarouter', providerDisplayName: 'BananaRouter', frontendName: 'GPT Image 2', realModel: 'gpt-image-2', baseURL: 'https://api.bananarouter.com', apiKeyEnv: 'BANANA_ROUTER_API_KEY', order: 1, enabled: true, disabledReason: '默认禁用，按需启用' }),
      channel({ id: 'mtuo', provider: 'mtuo', providerDisplayName: 'MtuO', frontendName: 'GPT Image 2', realModel: 'gpt-image-2', baseURL: 'https://api.mtuo.ai', apiKeyEnv: 'MTUO_API_KEY', order: 2, isDefault: true }),
      channel({ id: 'baidu-cloud', provider: 'baidu', providerDisplayName: '百度云', frontendName: 'GPT Image 2', realModel: 'gpt-image-2', baseURL: 'https://vod.bj.baidubce.com/v3/aigc/v1', apiKeyEnv: 'BAIDU_API_KEY', order: 3 }),
      channel({ id: 'apiyi-official', provider: 'apiyi', providerDisplayName: 'API易 Official', frontendName: 'GPT Image 2', realModel: 'gpt-image-2', baseURL: 'https://api.apiyi.com/v1', apiKeyEnv: 'APIYI_API_KEY', order: 4 }),
      channel({ id: 'apiyi-vip', provider: 'apiyi', providerDisplayName: 'API易 VIP', frontendName: 'GPT Image 2', realModel: 'gpt-image-2', baseURL: 'https://api.apiyi.com/v1', apiKeyEnv: 'APIYI_API_KEY', order: 5, enabled: false, disabledReason: '默认禁用，按需启用' }),
    ]),
    'nano-banana-2': family('全能模型2', [
      channel({ id: 'bananarouter', provider: 'bananarouter', providerDisplayName: 'BananaRouter', frontendName: 'Nano Banana 2', realModel: 'gemini-3.1-flash-image', baseURL: 'https://api.bananarouter.com', apiKeyEnv: 'BANANA_ROUTER_API_KEY', order: 1, isDefault: true, timeoutMs: 600_000 }),
      channel({ id: 'apiyi-gemini', provider: 'apiyi', providerDisplayName: 'API易 Gemini', frontendName: 'Nano Banana 2', realModel: 'gemini-3.1-flash-image', baseURL: 'https://api.apiyi.com/v1', apiKeyEnv: 'APIYI_API_KEY', order: 2, timeoutMs: 600_000 }),
    ]),
    'nano-banana-pro': family('全能模型Pro', [
      channel({ id: 'bananarouter', provider: 'bananarouter', providerDisplayName: 'BananaRouter', frontendName: 'Nano Banana Pro', realModel: 'gemini-3-pro-image', baseURL: 'https://api.bananarouter.com', apiKeyEnv: 'BANANA_ROUTER_API_KEY', order: 1, isDefault: true, timeoutMs: 600_000 }),
      channel({ id: 'apiyi-gemini', provider: 'apiyi', providerDisplayName: 'API易 Gemini', frontendName: 'Nano Banana Pro', realModel: 'gemini-3-pro-image', baseURL: 'https://api.apiyi.com/v1', apiKeyEnv: 'APIYI_API_KEY', order: 2, timeoutMs: 600_000 }),
    ]),
    'seedream-5-pro': family('Seedream 5 Pro', [
      channel({ id: 'volcengine-ark', provider: 'volcengine', providerDisplayName: '火山方舟', frontendName: 'Seedream 5 Pro', realModel: 'doubao-seedream-5-0-pro-260628', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', apiKeyEnv: 'ARK_API_KEY', order: 1, isDefault: true, timeoutMs: 600_000, outputFormats: ['png', 'jpeg'], supportsSmartRatio: false }),
    ]),
    'gemini-3.1-flash-lite-analysis': family('图像分析', [
      channel({ id: 'bananarouter', provider: 'bananarouter', providerDisplayName: 'BananaRouter', frontendName: '图像分析', realModel: 'gemini-3.1-flash-lite', baseURL: 'https://api.bananarouter.com', apiKeyEnv: 'BANANA_ROUTER_API_KEY', order: 1, isDefault: true, supportsSmartRatio: false }),
      channel({ id: 'apiyi-gemini', provider: 'apiyi', providerDisplayName: 'API易 Gemini', frontendName: '图像分析', realModel: 'gemini-3.1-flash-lite', baseURL: 'https://api.apiyi.com/v1', apiKeyEnv: 'APIYI_API_KEY', order: 2, supportsSmartRatio: false }),
    ], 'analysis'),
    'qwen3.5-flash-analysis': family('图像分析(Qwen)', [
      channel({ id: 'dashscope', provider: 'dashscope', providerDisplayName: '阿里云百炼', frontendName: '图像分析', realModel: 'qwen3.5-flash', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKeyEnv: 'DASHSCOPE_API_KEY', order: 1, isDefault: true, supportsSmartRatio: false }),
    ], 'analysis'),
    'doubao-seed-lite-analysis': family('图像分析(豆包)', [
      channel({ id: 'volcengine-ark', provider: 'volcengine', providerDisplayName: '火山方舟', frontendName: '图像分析', realModel: 'doubao-seed-2-0-lite-260428', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', apiKeyEnv: 'ARK_API_KEY', order: 1, isDefault: true, supportsSmartRatio: false }),
    ], 'analysis'),
  },
};
