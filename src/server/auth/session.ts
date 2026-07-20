/**
 * session.ts — 依赖 Next 请求上下文（next/headers）的会话校验，与纯逻辑 ssadmin.ts 分离，
 * 便于纯函数脱离 Next runtime 单测。
 */
import { cookies } from 'next/headers';
import { SSADMIN_COOKIE, verifySessionToken, sessionUserFromToken } from './ssadmin';

/** 服务端校验当前请求是否已登录（读 cookie）。供页面与 /api/ssadmin/* 守卫使用。 */
export async function isSsAdminAuthed(): Promise<boolean> {
  const store = await cookies();
  try { return verifySessionToken(store.get(SSADMIN_COOKIE)?.value); }
  catch { return false; }
}

export async function getSsAdminIdentity(): Promise<{ id: string; name: string } | null> {
  const store = await cookies();
  const token = store.get(SSADMIN_COOKIE)?.value;
  try { if (!verifySessionToken(token)) return null; }
  catch { return null; }
  const name = sessionUserFromToken(token);
  if (!name) return null;
  return { id: process.env.SSADMIN_USER_ID || name, name };
}
