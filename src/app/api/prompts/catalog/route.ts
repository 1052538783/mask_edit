import { NextResponse } from 'next/server';
import { getFrontendPromptCatalog, readMaskEditPromptConfig } from '../../../../server/promptCatalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const config = readMaskEditPromptConfig();
    return NextResponse.json({ success: true, code: 0, message: 'ok', data: getFrontendPromptCatalog(config) });
  } catch (error) {
    return NextResponse.json({ success: false, code: 40000, message: error instanceof Error ? error.message : String(error), data: null }, { status: 400 });
  }
}
