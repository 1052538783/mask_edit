import { NextResponse } from 'next/server';
import { requireSsAdmin } from '../../../../server/auth/guard';
import { queryLogs } from '../../../../server/logging/logQuery';

export const runtime = 'nodejs';

/** 日志列表查询：?requestId=&taskId=&functionName=&provider=&model=&status=&limit= */
export async function GET(request: Request) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const url = new URL(request.url);
  const q = url.searchParams;
  const logs = queryLogs({
    requestId: q.get('requestId') || undefined,
    taskId: q.get('taskId') || undefined,
    functionName: q.get('functionName') || undefined,
    provider: q.get('provider') || undefined,
    model: q.get('model') || undefined,
    status: q.get('status') || undefined,
    limit: q.get('limit') ? Number(q.get('limit')) : undefined,
  });
  return NextResponse.json({ success: true, count: logs.length, logs });
}
