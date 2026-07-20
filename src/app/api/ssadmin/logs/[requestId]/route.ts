import { NextResponse } from 'next/server';
import { requireSsAdmin } from '../../../../../server/auth/guard';
import { getLogById } from '../../../../../server/logging/logQuery';

export const runtime = 'nodejs';

/** 单条日志：用于查看与下载 JSON。 */
export async function GET(_request: Request, { params }: { params: Promise<{ requestId: string }> }) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const { requestId } = await params;
  const log = getLogById(requestId);
  if (!log) return NextResponse.json({ success: false, message: 'not found' }, { status: 404 });
  return NextResponse.json({ success: true, log });
}
