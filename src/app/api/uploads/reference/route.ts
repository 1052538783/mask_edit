import { NextRequest, NextResponse } from 'next/server';
import { uploadImageToCos } from '../../../../server/cos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function stripDataUrl(value: string): string {
  return value.replace(/^data:[^,]+,/, '').replace(/\s/g, '');
}

function errorResponse(code: number, message: string, status = 400) {
  return NextResponse.json({ success: false, code, message, data: null }, { status });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({})) as { base64?: string; mimeType?: string };
    const base64 = stripDataUrl(String(body.base64 || ''));
    const mimeType = String(body.mimeType || 'image/png');
    if (!base64) return errorResponse(40001, '参考图内容为空');
    if (!mimeType.startsWith('image/')) return errorResponse(40002, '参考图类型不支持');

    const buffer = Buffer.from(base64, 'base64');
    const uploaded = await uploadImageToCos(buffer, mimeType, 'references');
    return NextResponse.json({
      success: true,
      code: 0,
      message: 'uploaded',
      data: {
        cosUrl: uploaded.cosUrl,
        key: uploaded.key,
        cosKey: uploaded.cosKey,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('COS_NOT_CONFIGURED')) return errorResponse(50001, 'COS 未正确配置，请检查 TENCENT_SECRET_ID、TENCENT_SECRET_KEY、COS_BUCKET、COS_REGION', 500);
    if (message.includes('COS_UPLOAD_FAILED')) return errorResponse(50002, `参考图上传 COS 失败：${message.split('COS_UPLOAD_FAILED:')[1] || message}`, 500);
    return errorResponse(50000, message, 500);
  }
}
