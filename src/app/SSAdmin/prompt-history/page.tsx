import { statSync } from 'node:fs';
import { isSsAdminAuthed } from '../../../server/auth/session';
import { getPromptHistory, getPromptOptionEntries, maskEditPromptFilePath, maskEditPromptHistoryFilePath, readMaskEditPromptConfig } from '../../../server/promptCatalog';
import SSAdminLogin from '../SSAdminLogin';
import { Badge, Icon, InfoBar } from '../AdminUI';

export const dynamic = 'force-dynamic';

function fileMtime(filePath: string): string {
  try {
    return statSync(filePath).mtime.toLocaleString('zh-CN');
  } catch {
    return '-';
  }
}

function sourceLabel(source: string): string {
  if (source === 'seed') return '初始';
  if (source === 'restore') return '回滚';
  return '保存';
}

export default async function PromptHistoryPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  const filePath = maskEditPromptFilePath();
  const historyFilePath = maskEditPromptHistoryFilePath();
  const config = readMaskEditPromptConfig();
  const history = getPromptHistory();
  const optionCount = getPromptOptionEntries(config).reduce((sum, group) => sum + group.options.length, 0);

  return (
    <div>
      <h1 className="ss-page-title">Prompt版本历史</h1>
      <InfoBar>默认使用当前最新 Prompt。历史快照保存在 <code>{historyFilePath}</code>，需要回滚时请进入 Prompt 配置页右侧“版本记录 / 回滚”。</InfoBar>

      <section className="ss-card ss-card-pad" style={{ marginBottom: 18 }}>
        <div className="ss-toolbar" style={{ justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 className="ss-card-title" style={{ margin: 0 }}>当前 Prompt 文件</h2>
          <a className="ss-btn" href="/SSAdmin/prompt"><Icon name="eye" size={18} />查看当前配置</a>
        </div>
        <dl className="ss-kv">
          <dt>状态</dt><dd><Badge tone="success">当前生效</Badge></dd>
          <dt>文件路径</dt><dd><code>{filePath}</code></dd>
          <dt>历史文件路径</dt><dd><code>{historyFilePath}</code></dd>
          <dt>文件更新时间</dt><dd>{fileMtime(filePath)}</dd>
          <dt>Prompt 数量</dt><dd>{Object.keys(config.prompts || {}).length}</dd>
          <dt>选项 Prompt 数量</dt><dd>{optionCount}</dd>
          <dt>历史版本数</dt><dd>{history.length}</dd>
        </dl>
      </section>

      <div className="ss-panel-grid" style={{ alignItems: 'start' }}>
        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">版本记录</h2>
          <div className="ss-table-wrap">
            <table className="ss-table">
              <thead><tr><th>版本号</th><th>状态</th><th>更新时间</th><th>变更摘要</th><th>Prompt摘要</th><th>操作</th></tr></thead>
              <tbody>
                {history.map((entry, index) => (
                  <tr key={entry.id}>
                    <td>v{entry.version}</td>
                    <td>{index === 0 ? <Badge tone="success">当前</Badge> : <Badge tone="neutral">{sourceLabel(entry.source)}</Badge>}</td>
                    <td>{new Date(entry.createdAt).toLocaleString('zh-CN')}</td>
                    <td>{entry.summary}{entry.restoredFromVersion ? `（回滚自 v${entry.restoredFromVersion}）` : ''}</td>
                    <td className="ss-muted ss-small">
                      <div>主Prompt：{entry.proPromptPreview || '-'}</div>
                      <div>元指令：{entry.proAnalysisPromptPreview || '-'}</div>
                    </td>
                    <td><a className="ss-link" href="/SSAdmin/prompt">查看/回滚</a></td>
                  </tr>
                ))}
                {history.length === 0 && <tr><td colSpan={6} className="ss-muted">暂无历史版本记录。</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="ss-card ss-card-pad">
          <h2 className="ss-card-title">接入说明</h2>
          <div className="ss-alert-list">
            <div><span className="ss-dot info" />&nbsp; 每次保存会生成完整 Prompt 配置快照。</div>
            <div><span className="ss-dot info" />&nbsp; 回滚不会删除历史，会把选中的历史快照重新保存为最新版本。</div>
            <div><span className="ss-dot info" />&nbsp; 当前最多保留最近 100 个版本。</div>
          </div>
        </aside>
      </div>
    </div>
  );
}
