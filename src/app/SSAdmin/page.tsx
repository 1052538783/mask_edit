import { isSsAdminAuthed } from '../../server/auth/session';
import { getConfig, getConfigMeta } from '../../server/config/configStore';
import { queryLogs } from '../../server/logging/logQuery';
import { loadIndex } from '../../server/tasks/taskRepo';
import SSAdminLogin from './SSAdminLogin';
import { Badge, InfoBar, StatCard } from './AdminUI';

export const dynamic = 'force-dynamic';

function fmt(n: number) {
  return n.toLocaleString('en-US');
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function lastNDays(days: number) {
  const now = new Date();
  return Array.from({ length: days }, (_item, index) => {
    const date = new Date(now);
    date.setDate(now.getDate() - (days - index - 1));
    return dateKey(date);
  });
}

function LineChart({ values, labels }: { values: number[]; labels: string[] }) {
  const max = Math.max(...values, 1);
  const points = values.map((v, i) => {
    const x = 34 + i * (410 / Math.max(values.length - 1, 1));
    const y = 190 - (v / max) * 145;
    return `${x},${y}`;
  }).join(' ');
  return (
    <svg className="ss-chart" viewBox="0 0 500 230" role="img" aria-label="最近请求趋势">
      {[0, 1, 2, 3, 4].map(i => <line key={i} x1="34" x2="470" y1={45 + i * 36} y2={45 + i * 36} stroke="#e2e8f0" strokeDasharray="4 4" />)}
      <polyline points={points} fill="none" stroke="#15dbb0" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
      <polygon points={`34,190 ${points} 470,190`} fill="rgba(21,219,176,0.12)" />
      {values.map((v, i) => {
        const x = 34 + i * (410 / Math.max(values.length - 1, 1));
        const y = 190 - (v / max) * 145;
        return <circle key={i} cx={x} cy={y} r="5" fill="#fff" stroke="#15dbb0" strokeWidth="3" />;
      })}
      {labels.map((label, i) => <text key={label} x={34 + i * (410 / Math.max(labels.length - 1, 1))} y="216" fill="#64748b" fontSize="12" textAnchor="middle">{label.slice(5)}</text>)}
    </svg>
  );
}

export default async function SSAdminHome() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;

  const config = getConfig();
  const meta = getConfigMeta();
  const logs = queryLogs({ limit: 200 });
  const tasks = loadIndex();
  const families = Object.entries(config.families);
  const channels = families.flatMap(([family, fam]) => fam.channels.map(channel => ({ family, channel })));
  const enabledChannels = channels.filter(({ channel }) => channel.enabled);
  const successLogs = logs.filter(log => log.status === 'success');
  const totalTokens = logs.reduce((sum, log) => sum + (log.totalTokens || 0), 0);
  const totalCost = logs.reduce((sum, log) => sum + (log.actualCost || 0), 0);
  const totalCredits = logs.reduce((sum, log) => sum + (log.actualCredits || 0), 0);
  const successRate = logs.length ? successLogs.length / logs.length * 100 : 0;
  const days = lastNDays(7);
  const trend = days.map(day => logs.filter(log => (log.createdAt || '').slice(0, 10) === day).length);
  const recentTasks = tasks.slice(-5).reverse();
  const runningTasks = tasks.filter(task => task.status === 'pending' || task.status === 'processing').length;
  const modelCounts = new Map<string, number>();
  logs.forEach(log => {
    const model = log.realModelName || log.modelFamily || '未知模型';
    modelCounts.set(model, (modelCounts.get(model) || 0) + 1);
  });
  // 按「模型族 + 供应商」聚合日志耗时（不再只按 provider 串，避免把不同模型族混在一起）。
  // 日志未写入 channelId，无法精确到单渠道；同族同供应商的多渠道（如 apiyi-official/vip）会合并，列头已据实标注。
  const latencyKey = (family?: string, provider?: string) => `${family || ''}|${provider || ''}`;
  const channelLatency = new Map<string, { total: number; count: number }>();
  logs.forEach(log => {
    const provider = log.finalProvider || log.provider;
    if (!provider || !log.modelFamily || !log.latencyMs) return;
    const key = latencyKey(log.modelFamily, provider);
    const current = channelLatency.get(key) || { total: 0, count: 0 };
    current.total += log.latencyMs;
    current.count += 1;
    channelLatency.set(key, current);
  });

  return (
    <div>
      <h1 className="ss-page-title">AI生图后台总览</h1>
      <InfoBar>本页仅展示当前配置、任务索引和 API 日志中可读取到的真实数据；未接入的数据不会用示例值填充。</InfoBar>

      <div className="ss-grid ss-stats">
        <StatCard icon="cube" label="模型族数量" value={String(families.length)} delta={<span>来自渠道配置</span>} />
        <StatCard icon="database" label="启用渠道数" value={String(enabledChannels.length)} delta={<span>共 {channels.length} 个渠道</span>} tone="green" />
        <StatCard icon="chart" label="最近日志数" value={fmt(logs.length)} delta={<span>最多读取最近 200 条</span>} tone="purple" />
        <StatCard icon="coins" label="配置计费成本" value={`¥${totalCost.toFixed(2)}`} delta={<span>本系统定价×张数，非供应商账单</span>} tone="orange" />
        <StatCard icon="coins" label="配置积分消耗" value={fmt(totalCredits)} delta={<span>本系统定价，非供应商账单</span>} tone="cyan" />
        <StatCard icon="chart" label="日志 Tokens" value={fmt(totalTokens)} delta={<span>来自日志 usage；缺失不计入</span>} tone="purple" />
        <StatCard icon="check" label="成功率" value={logs.length ? `${successRate.toFixed(2)}%` : '-'} delta={<span>{successLogs.length}/{logs.length} 成功</span>} />
      </div>

      <div className="ss-grid" style={{ gridTemplateColumns: '1.1fr 1fr 1.25fr', marginBottom: 18 }}>
        <section className="ss-card ss-card-pad">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 className="ss-card-title">最近7天请求趋势</h2>
            <Badge tone="neutral">真实日志</Badge>
          </div>
          <LineChart values={trend} labels={days} />
        </section>

        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">模型使用分布（按请求数）</h2>
          <div style={{ display: 'grid', gap: 12 }}>
            {Array.from(modelCounts.entries()).map(([model, count]) => (
              <div key={model} style={{ display: 'flex', justifyContent: 'space-between', gap: 20, fontSize: 14 }}>
                <span>{model}</span>
                <strong>{count}</strong>
              </div>
            ))}
            {modelCounts.size === 0 && <div className="ss-muted">暂无日志数据</div>}
          </div>
        </section>

        <section className="ss-card ss-card-pad">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <h2 className="ss-card-title">渠道状态</h2>
            <a className="ss-link" href="/SSAdmin/channels">查看全部</a>
          </div>
          <div className="ss-table-wrap">
            <table className="ss-table">
              <thead><tr><th>渠道名称</th><th>所属模型</th><th>配置状态</th><th title="按模型族+供应商聚合；同族同供应商多渠道会合并">同族·供应商均耗</th></tr></thead>
              <tbody>
                {channels.slice(0, 5).map(({ family, channel }) => {
                  const latency = channelLatency.get(latencyKey(family, channel.provider));
                  return (
                    <tr key={`${family}-${channel.id}`}>
                      <td>{channel.providerDisplayName}</td>
                      <td>{config.families[family].frontendName}</td>
                      <td><Badge tone={channel.enabled ? 'success' : 'neutral'}>{channel.enabled ? '已启用' : '已禁用'}</Badge></td>
                      <td>{latency?.count ? `${(latency.total / latency.count / 1000).toFixed(2)} s` : '-'}</td>
                    </tr>
                  );
                })}
                {channels.length === 0 && <tr><td colSpan={4} className="ss-muted">暂无渠道配置</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="ss-two-col">
        <section className="ss-card ss-card-pad">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <h2 className="ss-card-title">最近任务</h2>
            <a className="ss-link" href="/SSAdmin/tasks">查看全部</a>
          </div>
          <div className="ss-table-wrap">
            <table className="ss-table">
              <thead><tr><th>任务ID</th><th>模型</th><th>状态</th><th>更新时间</th><th>日志</th></tr></thead>
              <tbody>
                {recentTasks.map(task => (
                  <tr key={task.taskId}>
                    <td>{task.taskId.slice(0, 18)}</td>
                    <td>{task.model}</td>
                    <td><Badge tone={task.status === 'success' ? 'success' : task.status === 'failed' ? 'danger' : 'info'}>{task.status}</Badge></td>
                    <td>{new Date(task.updatedAt).toLocaleString('zh-CN')}</td>
                    <td>{task.apiLogId ? <a className="ss-link" href="/SSAdmin/logs">查看</a> : '-'}</td>
                  </tr>
                ))}
                {recentTasks.length === 0 && <tr><td colSpan={5} className="ss-muted">暂无任务</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="ss-card ss-card-pad">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <h2 className="ss-card-title">系统状态</h2>
            <Badge tone="success">v{meta.version} 已生效</Badge>
          </div>
          <div className="ss-grid ss-three-col" style={{ marginBottom: 16 }}>
            <div><div className="ss-muted ss-small">配置来源</div><div style={{ marginTop: 8, fontSize: 18, fontWeight: 800 }}>{meta.source === 'file' ? '持久化文件' : '内置默认'}</div></div>
            <div><div className="ss-muted ss-small">进行中任务</div><div style={{ marginTop: 8, fontSize: 22, fontWeight: 800 }}>{runningTasks}</div></div>
            <div><div className="ss-muted ss-small">运行渠道</div><div style={{ marginTop: 8, fontSize: 22, fontWeight: 800 }}>{enabledChannels.length}/{channels.length}</div></div>
          </div>
          <div className="ss-alert-list">
            <div className="ss-alert-line"><span><span className="ss-dot info" />&nbsp; 配置文件：{meta.filePath}</span><span>只读展示</span></div>
            <div className="ss-alert-line"><span><span className="ss-dot" />&nbsp; 日志中心当前可查询 {logs.length} 条记录</span><span>真实数据</span></div>
          </div>
        </section>
      </div>
    </div>
  );
}
