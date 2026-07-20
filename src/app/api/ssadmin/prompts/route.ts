import { NextResponse } from 'next/server';
import { requireSsAdmin } from '../../../../server/auth/guard';
import { getSsAdminIdentity } from '../../../../server/auth/session';
import { getPromptHistory, getPromptOptionEntries, getReferenceSlotEntries, maskEditPromptFilePath, maskEditPromptHistoryFilePath, readMaskEditPromptConfig, restoreMaskEditPromptVersion, saveMaskEditPromptConfig } from '../../../../server/promptCatalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const config = readMaskEditPromptConfig();
  return NextResponse.json({
    success: true,
    config,
    optionGroups: getPromptOptionEntries(config),
    referenceSlots: getReferenceSlotEntries(config),
    history: getPromptHistory(),
    meta: { filePath: maskEditPromptFilePath(), historyFilePath: maskEditPromptHistoryFilePath() },
  });
}

export async function PUT(request: Request) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const body = await request.json().catch(() => null) as { config?: unknown; reason?: unknown; copiedFromVersion?: unknown } | null;
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ success: false, message: 'invalid body' }, { status: 400 });
  }
  try {
    const actor = await getSsAdminIdentity();
    if (!actor) return NextResponse.json({ success: false, message: '未授权' }, { status: 401 });
    const result = saveMaskEditPromptConfig(body.config, {
      authorId: actor.id,
      authorName: actor.name,
      reason: typeof body.reason === 'string' ? body.reason : '',
      copiedFromVersion: Number.isFinite(Number(body.copiedFromVersion)) ? Number(body.copiedFromVersion) : undefined,
    });
    return NextResponse.json({
      success: true,
      savedAt: result.savedAt,
      config: result.config,
      optionGroups: getPromptOptionEntries(result.config),
      referenceSlots: getReferenceSlotEntries(result.config),
      history: result.history,
      meta: { filePath: result.filePath, historyFilePath: maskEditPromptHistoryFilePath() },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ success: false, message: 'invalid body' }, { status: 400 });
  }
  try {
    const version = Number((body as Record<string, unknown>).version);
    const actor = await getSsAdminIdentity();
    if (!actor) return NextResponse.json({ success: false, message: '未授权' }, { status: 401 });
    const result = restoreMaskEditPromptVersion(version, {
      authorId: actor.id,
      authorName: actor.name,
      reason: typeof (body as Record<string, unknown>).reason === 'string' ? String((body as Record<string, unknown>).reason) : '',
      copiedFromVersion: version,
    });
    return NextResponse.json({
      success: true,
      savedAt: result.savedAt,
      restoredFromVersion: result.restoredFromVersion,
      config: result.config,
      optionGroups: getPromptOptionEntries(result.config),
      referenceSlots: getReferenceSlotEntries(result.config),
      history: result.history,
      meta: { filePath: result.filePath, historyFilePath: maskEditPromptHistoryFilePath() },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
