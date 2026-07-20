/**
 * bananaEndpoint.ts — 由后台渠道配置拼 Gemini generateContent 上游地址（纯函数，便于单测）。
 *
 * 只取 baseURL 的 origin（协议+host），路径固定 /v1beta/models/{realModel}:generateContent。
 * 这样：① realModel 改动会直接反映到 URL；② 避免 apiyi 配置里的 /v1 与实际 /v1beta 冲突
 * （apiyi 渠道 baseURL 常配为 https://api.apiyi.com/v1，但 Gemini 路径在 /v1beta 下）。
 */
export function bananaEndpointFromChannel(baseURL: string, realModel: string): string {
  let origin: string;
  try { origin = new URL(baseURL).origin; } catch { origin = baseURL.replace(/\/+$/, ''); }
  return `${origin}/v1beta/models/${encodeURIComponent(realModel)}:generateContent`;
}
