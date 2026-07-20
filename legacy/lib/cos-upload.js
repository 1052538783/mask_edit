import COS from "cos-nodejs-sdk-v5";
import { randomBytes } from "node:crypto";

const secretId = process.env.TENCENT_SECRET_ID;
const secretKey = process.env.TENCENT_SECRET_KEY;
const region = process.env.COS_REGION;
const customDomain = process.env.COS_DOMAIN;

// 腾讯云存储桶名称本身不允许包含 "/"，必须是 "名称-APPID" 格式。
// 兼容 COS_BUCKET 写成 "bucket-appid/前缀" 的习惯写法（例如从 S3 风格配置迁移过来）：
// "/" 之后的部分当作对象 Key 前缀，不属于真正的 Bucket 名称。
const BUCKET_FORMAT = /^[a-z0-9][a-z0-9-]*-\d+$/;

function splitBucket(rawValue) {
  if (!rawValue) return { bucket: "", keyPrefix: "" };
  const slashIndex = rawValue.indexOf("/");
  if (slashIndex === -1) return { bucket: rawValue, keyPrefix: "" };
  return {
    bucket: rawValue.slice(0, slashIndex),
    keyPrefix: rawValue.slice(slashIndex + 1).replace(/^\/+|\/+$/g, ""),
  };
}

const { bucket, keyPrefix } = splitBucket(process.env.COS_BUCKET);

function detectConfigError() {
  const missing = [
    !secretId && "TENCENT_SECRET_ID",
    !secretKey && "TENCENT_SECRET_KEY",
    !bucket && "COS_BUCKET",
    !region && "COS_REGION",
  ].filter(Boolean);
  if (missing.length > 0) {
    // 四个变量全都没配，属于"这个功能压根没启用"，不当作错误提示。
    if (missing.length === 4) return null;
    return `COS 配置不完整，缺少 ${missing.join(", ")}`;
  }
  if (!BUCKET_FORMAT.test(bucket)) {
    return `COS_BUCKET 中的存储桶名称 "${bucket}" 格式不正确，腾讯云存储桶必须是"名称-APPID"格式（例如 examplebucket-1250000000）；如果想在桶内使用子路径，请写成 "examplebucket-1250000000/子路径"`;
  }
  return null;
}

export const cosConfigError = detectConfigError();
export const cosConfigured = Boolean(secretId && secretKey && bucket && region) && !cosConfigError;

if (cosConfigError) {
  console.warn(`[COS] ${cosConfigError}；/api/edit 会在生成前直接报错，请修正 .env 配置。`);
} else if (cosConfigured && keyPrefix) {
  console.log(`[COS] COS_BUCKET 中检测到子路径 "${keyPrefix}"，将作为对象 Key 前缀使用（实际 Bucket：${bucket}）。`);
}

let cosClient = null;
function getClient() {
  if (!cosClient) {
    cosClient = new COS({ SecretId: secretId, SecretKey: secretKey });
  }
  return cosClient;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function buildKey(extension) {
  const now = new Date();
  const datePath = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())}`;
  const random = randomBytes(8).toString("hex");
  const base = `generated/${datePath}/${Date.now()}-${random}.${extension}`;
  return keyPrefix ? `${keyPrefix}/${base}` : base;
}

function buildUrl(key) {
  if (customDomain) {
    const host = customDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return `https://${host}/${key}`;
  }
  return `https://${bucket}.cos.${region}.myqcloud.com/${key}`;
}

/**
 * 把生成结果的图片 Buffer 上传到腾讯云 COS，返回可直接访问的 URL。
 * 上传失败时抛出错误（status=502），调用方不应静默吞掉。
 */
export async function uploadImageToCos(
  buffer,
  { extension = "png", contentType = "image/png", downloadFilename } = {},
) {
  if (!cosConfigured) {
    throw new Error(cosConfigError || "COS 未配置，无法上传");
  }

  const key = buildKey(extension);
  const client = getClient();

  try {
    await new Promise((resolve, reject) => {
      client.putObject(
        {
          Bucket: bucket,
          Region: region,
          Key: key,
          Body: buffer,
          ContentType: contentType,
          // <a download> 属性对跨域链接不可靠，改由 COS 对象自带
          // Content-Disposition 保证浏览器点击「下载」时确实触发下载。
          ContentDisposition: downloadFilename
            ? `attachment; filename="${downloadFilename}"`
            : undefined,
        },
        (error, data) => {
          if (error) reject(error);
          else resolve(data);
        },
      );
    });
  } catch (error) {
    const wrapped = new Error(
      `[COS 上传] ${error?.message || error?.error?.Message || "上传失败"}`,
      { cause: error },
    );
    wrapped.status = 502;
    wrapped.cosError = {
      code: error?.code || error?.error?.Code,
      requestId: error?.headers?.["x-cos-request-id"] || error?.RequestId,
    };
    throw wrapped;
  }

  return { key, cosUrl: buildUrl(key) };
}
