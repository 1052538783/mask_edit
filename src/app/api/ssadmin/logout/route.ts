import { NextResponse } from 'next/server';
import { SSADMIN_COOKIE } from '../../../../server/auth/ssadmin';

export const runtime = 'nodejs';

export async function POST() {
  const res = NextResponse.json({ success: true });
  res.cookies.set(SSADMIN_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
  return res;
}
