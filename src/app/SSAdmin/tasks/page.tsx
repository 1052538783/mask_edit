import { isSsAdminAuthed } from '../../../server/auth/session';
import { loadIndex } from '../../../server/tasks/taskRepo';
import SSAdminLogin from '../SSAdminLogin';
import { Badge, InfoBar, StatCard } from '../AdminUI';

export const dynamic = 'force-dynamic';

function tone(status: string): 'success' | 'danger' | 'warning' | 'info' | 'neutral' {
  if (status === 'success') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'expired') return 'warning';
  if (status === 'processing' || status === 'pending') return 'info';
  return 'neutral';
}

export default async function TasksPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  const tasks = loadIndex().slice().reverse();
  const pending = tasks.filter(t => t.status === 'pending').length;
  const running = tasks.filter(t => t.status === 'processing').length;
  const success = tasks.filter(t => t.status === 'success').length;
  const failed = tasks.filter(t => t.status === 'failed').length;
  const expired = tasks.filter(t => t.status === 'expired').length;
  const latestTask = tasks[0];

  return (
    <div>
      <h1 className="ss-page-title">任务队列</h1>
      <InfoBar>任务数据来自本地任务索引文件；当前页面不展示昨日对比、平均等待等未持久化统计。</InfoBar>

      <div className="ss-grid" style={{ gridTemplateColumns: 'repeat(5, minmax(160px, 1fr))', marginBottom: 18 }}>
        <StatCard icon="clock" label="排队中" value={String(pending)} delta={<span>当前索引状态</span>} />
        <StatCard icon="play" label="运行中" value={String(running)} delta={<span>当前索引状态</span>} tone="green" />
        <StatCard icon="check" label="已完成" value={String(success)} delta={<span>累计索引记录</span>} tone="orange" />
        <StatCard icon="x" label="失败任务" value={String(failed)} delta={<span>累计索引记录</span>} tone="red" />
        <StatCard icon="timer" label="已过期" value={String(expired)} delta={<span>累计索引记录</span>} tone="purple" />
      </div>

      <div className="ss-panel-grid" style={{ gridTemplateColumns: 'minmax(0, 1fr) 360px', alignItems: 'start' }}>
        <section>
          <div className="ss-card ss-card-pad" style={{ marginBottom: 18 }}>
            <div className="ss-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(130px, 1fr))' }}>
              <div><div className="ss-muted ss-small">任务总数</div><strong>{tasks.length}</strong></div>
              <div><div className="ss-muted ss-small">最新任务</div><strong>{latestTask ? latestTask.taskId.slice(0, 18) : '-'}</strong></div>
              <div><div className="ss-muted ss-small">最新状态</div>{latestTask ? <Badge tone={tone(latestTask.status)}>{latestTask.status}</Badge> : '-'}</div>
              <div><div className="ss-muted ss-small">最新更新时间</div><strong>{latestTask ? new Date(latestTask.updatedAt).toLocaleString('zh-CN') : '-'}</strong></div>
            </div>
          </div>

          <div className="ss-card ss-table-wrap">
            <table className="ss-table">
              <thead><tr><th>taskId</th><th>功能</th><th>模型</th><th>状态</th><th>进度</th><th>创建时间</th><th>更新时间</th><th>耗时</th><th>操作</th></tr></thead>
              <tbody>
                {tasks.slice(0, 12).map(task => (
                  <tr key={task.taskId}>
                    <td><span className="ss-link">{task.taskId.slice(0, 20)}...</span></td>
                    <td>{task.taskType}</td>
                    <td>{task.model}</td>
                    <td><Badge tone={tone(task.status)}>{task.status}</Badge></td>
                    <td>{task.progress}% <span className={`ss-progress ${task.status === 'processing' ? 'blue' : ''}`} style={{ display: 'inline-block', verticalAlign: 'middle', marginLeft: 8 }}><span style={{ width: `${task.progress}%` }} /></span></td>
                    <td>{new Date(task.createdAt).toLocaleString('zh-CN')}</td>
                    <td>{new Date(task.updatedAt).toLocaleString('zh-CN')}</td>
                    <td>{Math.max(0, Math.round((task.updatedAt - task.createdAt) / 1000))}s</td>
                    <td><a className="ss-link" href={task.apiLogId ? '/SSAdmin/logs' : '#'}>查看</a></td>
                  </tr>
                ))}
                {tasks.length === 0 && <tr><td colSpan={9} className="ss-muted">暂无任务</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="ss-grid">
          <section className="ss-card ss-card-pad">
            <h2 className="ss-card-title">任务状态说明</h2>
            <div className="ss-alert-list">
              {[
                ['Pending（准备中）', '任务已接收，正在进行前置校验或准备资源。'],
                ['Processing（运行中）', '任务正在执行中，可查看持久化进度。'],
                ['Success（成功）', '任务已成功完成。'],
                ['Failed（失败）', '任务执行失败，可查看错误原因。'],
                ['Expired（过期）', '任务超时未完成，已被系统过期终止。'],
              ].map(([title, desc], index) => <div key={title}><span className={`ss-dot ${index === 3 ? 'danger' : index === 4 ? 'warning' : index === 1 ? 'info' : ''}`} />&nbsp; <strong>{title}</strong><br /><span className="ss-muted ss-small" style={{ marginLeft: 16 }}>{desc}</span></div>)}
            </div>
          </section>
          <section className="ss-card ss-card-pad">
            <h2 className="ss-card-title">队列控制</h2>
            <dl className="ss-kv">
              <dt>可视化配置</dt><dd><Badge tone="neutral">未接入</Badge></dd>
              <dt>持久化来源</dt><dd>data/task-store.json</dd>
              <dt>任务明细目录</dt><dd>data/task-results</dd>
            </dl>
            <p className="ss-muted ss-small" style={{ lineHeight: 1.8 }}>当前后台只读取任务索引，不提供最大并发、排队上限、超时阈值的在线修改能力。</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
