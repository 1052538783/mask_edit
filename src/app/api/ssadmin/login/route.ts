import { NextResponse } from 'next/server';
import { verifyCredentials, makeSessionToken, SSADMIN_COOKIE } from '../../../../server/auth/ssadmin';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as { user?: string; password?: string };
  const user = String(body.user || '');
  const password = String(body.password || '');
  let valid = false;
  try { valid = verifyCredentials(user, password); }
  catch { return NextResponse.json({ success: false, message: '生产环境未配置后台账号密码' }, { status: 503 }); }
  if (!valid) {
    return NextResponse.json({ success: false, message: '账号或密码错误' }, { status: 401 });
  }
  const res = NextResponse.json({ success: true });
  res.cookies.set(SSADMIN_COOKIE, makeSessionToken(), {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
