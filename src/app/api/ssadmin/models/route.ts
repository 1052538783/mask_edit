import { NextResponse } from 'next/server';
import { requireSsAdmin } from '../../../../server/auth/guard';
import { getSsAdminIdentity } from '../../../../server/auth/session';
import { getModelConfigHistory, getModelDisplayConfig, saveModelDisplayConfig } from '../../../../server/models/modelConfigStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  return NextResponse.json({ success: true, config: getModelDisplayConfig(), history: getModelConfigHistory() });
}

export async function PUT(request: Request) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const actor = await getSsAdminIdentity();
  const body = await request.json().catch(() => null) as { config?: unknown; reason?: unknown } | null;
  if (!actor || !body) return NextResponse.json({ success: false, message: 'invalid request' }, { status: 400 });
  try {
    const config = saveModelDisplayConfig(body.config, actor, body.reason);
    return NextResponse.json({ success: true, config, history: getModelConfigHistory() });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
