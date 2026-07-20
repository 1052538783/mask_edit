import type { NextConfig } from 'next';

// 上游网关全部由服务端（taskStore → geminiApi）按渠道配置直连，
// 浏览器不再直接调用任何上游，历史遗留的 /api/* rewrites 代理已移除。
const nextConfig: NextConfig = {
  allowedDevOrigins: [
    'localhost',
    '127.0.0.1',
    '*.local',
    '192.168.*.*',
    '10.*.*.*',
    '172.*.*.*',
  ],
};

export default nextConfig;