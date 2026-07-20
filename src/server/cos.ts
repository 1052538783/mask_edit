/**
 * cos.ts — 腾讯云 COS 图片上传（避免生图结果流量经过服务器公网带宽）。
 *
 * AI 生图完成后把图片 Buffer 上传到 COS，返回可直连的 cosUrl，前端直接展示 COS 地址。
 * 所有配置从环境变量读取，绝不写死 Key：
 *   TENCENT_SECRET_ID / TENCENT_SECRET_KEY / COS_BUCKET / COS_REGION / COS_DOMAIN(可选,自定义/CDN 域名)
 * 未配置时 isCosConfigured() 返回 false；调用方应显式报错，避免静默走服务器图片流量。
 */
import COS from 'cos-nodejs-sdk-v5';
import { randomBytes } from 'node:crypto';

interface CosConfig {
  secretId: string;
  secretKey: string;
  bucket: string;
  region: string;
  domain?: string;
  /** 对象 Key 前缀（如只有 renjp/ 子目录权限时，所有对象放在该前缀下）。 */
  keyPrefix: string;
}

function readCosConfig(): CosConfig | null {
  const secretId = (process.env.TENCENT_SECRET_ID || '').trim();
  const secretKey = (process.env.TENCENT_SECRET_KEY || '').trim();
  const rawBucket = (process.env.COS_BUCKET || '').trim();
  const region = (process.env.COS_REGION || '').trim();
  const domain = (process.env.COS_DOMAIN || '').trim();
  // COS_BUCKET 支持 "名称-APPID" 或 "名称-APPID/前缀"：第一段是真正的 Bucket，其余作为对象 Key 前缀
  // （例如只有 renjp/ 子目录权限时，填 temp-1375644169/renjp，对象会上传到 renjp/ 下）。
  const bucketParts = rawBucket.split('/').filter(Boolean);
  const bucket = bucketParts[0] || '';
  const keyPrefix = bucketParts.slice(1).join('/');
  if (!secretId || !secretKey || !bucket || !region) return null;
  return { secretId, secretKey, bucket, region, domain: domain || undefined, keyPrefix };
}

/** COS 是否已完整配置（缺任一必填项即未配置）。 */
export function isCosConfigured(): boolean {
  return readCosConfig() !== null;
}

const globalCos = globalThis as typeof globalThis & { __cosClient?: COS };

function getClient(config: CosConfig): COS {
  if (!globalCos.__cosClient) {
    globalCos.__cosClient = new COS({ SecretId: config.secretId, SecretKey: config.secretKey });
  }
  return globalCos.__cosClient;
}

function extFromMime(mimeType: string): string {
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  return 'png';
}

type CosObjectKind = 'generated' | 'references';

/** 对象 Key：generated/YYYY/MM/DD/时间戳-随机字符串.ext 或 references/YYYY/MM/DD/... */
function buildKey(config: CosConfig, ext: string, kind: CosObjectKind): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = randomBytes(6).toString('hex');
  const base = `${kind}/${yyyy}/${mm}/${dd}/${now.getTime()}-${rand}.${ext}`;
  return config.keyPrefix ? `${config.keyPrefix}/${base}` : base;
}

function buildUrl(config: CosConfig, key: string): string {
  if (config.domain) {
    const base = config.domain.replace(/\/+$/, '');
    const withScheme = /^https?:\/\//i.test(base) ? base : `https://${base}`;
    return `${withScheme}/${key}`;
  }
  return `https://${config.bucket}.cos.${config.region}.myqcloud.com/${key}`;
}

/**
 * 上传图片 Buffer 到 COS。返回 { cosUrl, cosKey, key }。
 * 未配置 COS 抛 COS_NOT_CONFIGURED；上传失败抛 COS_UPLOAD_FAILED:<原因>（不静默失败）。
 */
export async function uploadImageToCos(buffer: Buffer, mimeType: string, kind: CosObjectKind = 'generated'): Promise<{ cosUrl: string; cosKey: string; key: string }> {
  const config = readCosConfig();
  if (!config) throw new Error('COS_NOT_CONFIGURED');
  const key = buildKey(config, extFromMime(mimeType), kind);
  try {
    await getClient(config).putObject({
      Bucket: config.bucket,
      Region: config.region,
      Key: key,
      Body: buffer,
      ContentType: mimeType,
    });
  } catch (error) {
    throw new Error(`COS_UPLOAD_FAILED:${error instanceof Error ? error.message : String(error)}`);
  }
  return { cosUrl: buildUrl(config, key), cosKey: key, key };
}
