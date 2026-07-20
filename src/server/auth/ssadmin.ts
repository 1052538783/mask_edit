/**
 * ssadmin.ts — 内网配置后台鉴权（Phase 2A）。
 *
 * 默认账号 ssadmin / ssadmin123，可用环境变量 SSADMIN_USER / SSADMIN_PASSWORD 覆盖。
 * 会话用 HMAC 签名 cookie（密钥=当前密码，改密码即令旧 cookie 失效）。仅内网用途，够用。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SSADMIN_COOKIE = 'ss_admin';

export function getAdminCredentials(): { user: string; password: string } {
  if (process.env.NODE_ENV === 'production' && (!process.env.SSADMIN_USER || !process.env.SSADMIN_PASSWORD)) {
    throw new Error('SSADMIN_CREDENTIALS_NOT_CONFIGURED');
  }
  return {
    user: process.env.SSADMIN_USER || 'ssadmin',
    password: process.env.SSADMIN_PASSWORD || 'ssadmin123',
  };
}

function sign(payload: string, password: string): string {
  return createHmac('sha256', password).update(payload).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function verifyCredentials(user: string, password: string): boolean {
  const cred = getAdminCredentials();
  return safeEqual(user, cred.user) && safeEqual(password, cred.password);
}

export function makeSessionToken(): string {
  const { user, password } = getAdminCredentials();
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = `${encodeURIComponent(user)}.${expiresAt}`;
  return `${payload}.${sign(payload, password)}`;
}

export function verifySessionToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [encodedUser, expiresText, sig] = parts;
  const user = decodeURIComponent(encodedUser);
  const expiresAt = Number(expiresText);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  const { user: expectedUser, password } = getAdminCredentials();
  const payload = `${encodedUser}.${expiresText}`;
  return user === expectedUser && safeEqual(sig, sign(payload, password));
}

export function sessionUserFromToken(token: string | undefined | null): string | null {
  if (!verifySessionToken(token)) return null;
  return decodeURIComponent(token!.split('.')[0]);
}
