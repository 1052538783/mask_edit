import { NextResponse } from 'next/server';
import { requireSsAdmin } from '../../../../server/auth/guard';
import { getConfig, saveConfig, getConfigMeta, getConfigHistory, restoreConfig } from '../../../../server/config/configStore';
import { getSsAdminIdentity } from '../../../../server/auth/session';
import { queryLogs } from '../../../../server/logging/logQuery';
import type { ChannelConfigFile } from '../../../../server/config/schema';

export const runtime = 'nodejs';

function getKeyStatus(config: ChannelConfigFile) {
  return Object.fromEntries(Object.entries(config.families).map(([familyKey, family]) => [
    familyKey,
    Object.fromEntries(family.channels.map(channel => [
      channel.id,
      {
        apiKeyEnv: channel.apiKeyEnv,
        hasKey: Boolean((process.env[channel.apiKeyEnv] || '').trim()),
      },
    ])),
  ]));
}

/** 读取当前配置 + 元信息（来源/路径/版本）。 */
export async function GET() {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const config = getConfig();
  const health = Object.fromEntries(Object.entries(config.families).flatMap(([familyKey, family]) => family.channels.map(channel => {
    const logs = queryLogs({ provider: channel.provider, model: familyKey, limit: 100 });
    const success = logs.filter(log => log.status === 'success').length;
    const failed = logs.filter(log => log.status === 'failed').length;
    return [`${familyKey}:${channel.id}`, { sampleCount: logs.length, success, failed, successRate: logs.length ? success / logs.length : null, measuredAt: new Date().toISOString() }];
  })));
  return NextResponse.json({ success: true, config, meta: getConfigMeta(), keyStatus: getKeyStatus(config), history: getConfigHistory(), health });
}

/** 保存整份配置（前端提交编辑后的完整配置）。 */
export async function PUT(request: Request) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const body = await request.json().catch(() => null) as { config?: ChannelConfigFile; reason?: unknown } | null;
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ success: false, message: 'invalid body' }, { status: 400 });
  }
  try {
    const actor = await getSsAdminIdentity();
    if (!actor) return NextResponse.json({ success: false, message: '未授权' }, { status: 401 });
    const result = saveConfig(body.config as ChannelConfigFile, actor, body.reason);
    const config = getConfig();
    return NextResponse.json({ success: true, ...result, config, keyStatus: getKeyStatus(config) });
  } catch (error) {
    return NextResponse.json({ success: false, message: (error as Error).message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const denied = await requireSsAdmin();
  if (denied) return denied;
  const actor = await getSsAdminIdentity();
  const body = await request.json().catch(() => null) as { version?: unknown; reason?: unknown } | null;
  if (!actor || !body) return NextResponse.json({ success: false, message: 'invalid body' }, { status: 400 });
  try {
    const result = restoreConfig(Number(body.version), actor, body.reason);
    return NextResponse.json({ success: true, ...result, config: getConfig(), history: getConfigHistory() });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
