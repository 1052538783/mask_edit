/**
 * schema.ts — 渠道配置的类型定义与手写校验（Phase 1B，零依赖，不引 zod）。
 */

export type InputForm = 'text' | 'file' | 'base64' | 'url' | 'multipart';

export interface ChannelConfig {
  id: string;
  provider: string;
  providerDisplayName: string;
  frontendName: string;
  realModel: string;
  baseURL: string;
  apiKeyEnv: string;
  enabled: boolean;
  isDefault: boolean;
  order: number;
  timeoutMs: number;
  maxRetries: number;
  inputForms: InputForm[];
  outputFormats: string[];
  supportsSmartRatio: boolean;
  note: string;
  costDescription: string;
  disabledReason: string;
}

export interface FamilyConfig {
  frontendName: string;
  channels: ChannelConfig[];
  /** 族的用途标记：'analysis' 表示可参与 analysisModelOrder 的图生文分析模型；缺省按 'generation'（生图模型）处理。 */
  role?: 'generation' | 'analysis';
}

export interface ChannelConfigFile {
  version: number;
  updatedAt: string;
  families: Record<string, FamilyConfig>;
  /**
   * 分析模型（role:'analysis' 的族）之间的兜底顺序，数组下标即优先级，下标 0 为当前实际使用的主选模型。
   * 未出现在数组里的分析族不参与调用。缺失/为空时由调用方回退到仅使用 'gemini-3.1-flash-lite-analysis'，
   * 以兼容本字段引入前保存的旧配置文件。
   */
  analysisModelOrder?: string[];
}

const PROVIDER_RUNTIME_POLICY: Record<string, { hosts: string[]; apiKeyEnvs: string[] }> = {
  bananarouter: { hosts: ['api.bananarouter.com'], apiKeyEnvs: ['BANANA_ROUTER_API_KEY', 'BANANA_ROUTER_1K_API_KEY'] },
  apiyi: { hosts: ['api.apiyi.com', 'vip.apiyi.com'], apiKeyEnvs: ['APIYI_API_KEY'] },
  mtuo: { hosts: ['api.mtuo.ai'], apiKeyEnvs: ['MTUO_API_KEY'] },
  baidu: { hosts: ['vod.bj.baidubce.com'], apiKeyEnvs: ['BAIDU_API_KEY'] },
  volcengine: { hosts: ['ark.cn-beijing.volces.com'], apiKeyEnvs: ['ARK_API_KEY'] },
  dashscope: { hosts: ['dashscope.aliyuncs.com'], apiKeyEnvs: ['DASHSCOPE_API_KEY'] },
};

function fail(reason: string): never {
  throw new Error(`CONFIG_INVALID:${reason}`);
}

/** 手写 schema 校验：校验失败抛 `CONFIG_INVALID:...`。仅校验运行所需的关键字段与唯一性。 */
export function validateChannelConfigFile(data: unknown): ChannelConfigFile {
  if (!data || typeof data !== 'object') fail('root must be an object');
  const file = data as Record<string, unknown>;
  if (!file.families || typeof file.families !== 'object') fail('families missing');

  for (const [familyKey, fam] of Object.entries(file.families as Record<string, unknown>)) {
    if (!fam || typeof fam !== 'object') fail(`family ${familyKey} must be an object`);
    const channels = (fam as Record<string, unknown>).channels;
    if (!Array.isArray(channels)) fail(`family ${familyKey} channels must be an array`);

    const ids = new Set<string>();
    for (const ch of channels as unknown[]) {
      const c = (ch && typeof ch === 'object' ? ch : {}) as Record<string, unknown>;
      if (typeof c.id !== 'string' || !c.id) fail(`${familyKey}: channel id must be a non-empty string`);
      if (ids.has(c.id)) fail(`${familyKey}: duplicate channel id "${c.id}"`);
      ids.add(c.id);
      if (typeof c.provider !== 'string' || !c.provider) fail(`${familyKey}.${c.id}: provider required`);
      const policy = PROVIDER_RUNTIME_POLICY[c.provider];
      if (!policy) fail(`${familyKey}.${c.id}: provider is not registered`);
      if (typeof c.realModel !== 'string' || !c.realModel.trim()) fail(`${familyKey}.${c.id}: realModel required`);
      if (typeof c.apiKeyEnv !== 'string' || !policy.apiKeyEnvs.includes(c.apiKeyEnv)) fail(`${familyKey}.${c.id}: apiKeyEnv is not allowed for provider ${c.provider}`);
      let baseUrl: URL;
      try { baseUrl = new URL(String(c.baseURL || '')); }
      catch { fail(`${familyKey}.${c.id}: baseURL invalid`); }
      if (baseUrl.protocol !== 'https:' || baseUrl.username || baseUrl.password || (baseUrl.port && baseUrl.port !== '443') || !policy.hosts.includes(baseUrl.hostname.toLowerCase())) {
        fail(`${familyKey}.${c.id}: baseURL is not allowed for provider ${c.provider}`);
      }
      if (typeof c.enabled !== 'boolean') fail(`${familyKey}.${c.id}: enabled must be boolean`);
      if (typeof c.order !== 'number' || !Number.isFinite(c.order)) fail(`${familyKey}.${c.id}: order must be a number`);
      if (typeof c.timeoutMs !== 'number' || !Number.isFinite(c.timeoutMs) || c.timeoutMs < 1_000 || c.timeoutMs > 30 * 60 * 1000) fail(`${familyKey}.${c.id}: timeoutMs out of range`);
      if (typeof c.maxRetries !== 'number' || !Number.isInteger(c.maxRetries) || c.maxRetries < 0 || c.maxRetries > 5) fail(`${familyKey}.${c.id}: maxRetries out of range`);
    }
  }

  if (file.analysisModelOrder !== undefined) {
    if (!Array.isArray(file.analysisModelOrder)) fail('analysisModelOrder must be an array');
    const order = file.analysisModelOrder as unknown[];
    const seen = new Set<string>();
    for (const key of order) {
      if (typeof key !== 'string' || !key) fail('analysisModelOrder entries must be non-empty strings');
      if (seen.has(key)) fail(`analysisModelOrder: duplicate entry "${key}"`);
      seen.add(key);
      if (!(file.families as Record<string, unknown>)[key]) fail(`analysisModelOrder: unknown family "${key}"`);
    }
  }

  return data as ChannelConfigFile;
}
