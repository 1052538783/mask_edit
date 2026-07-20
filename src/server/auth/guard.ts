/**
 * guard.ts — /api/ssadmin/* 统一鉴权守卫（Phase 2A）。
 * 用法：在每个后台 API handler 开头 `const denied = await requireSsAdmin(); if (denied) return denied;`
 */
import { NextResponse } from 'next/server';
import { isSsAdminAuthed } from './session';

export async function requireSsAdmin(): Promise<NextResponse | null> {
  if (await isSsAdminAuthed()) return null;
  return NextResponse.json({ success: false, message: '未授权，请先登录 SSAdmin' }, { status: 401 });
}
