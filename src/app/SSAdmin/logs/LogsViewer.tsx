'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Icon, InfoBar } from '../AdminUI';

interface ProviderAttempt {
  provider: string;
  status: string;
  errorClass?: string;
  errorMessage?: string;
  statusCode?: number | null;
  durationMs?: number;
  url?: string;
}
interface LogRow {
  requestId: string; taskId?: string; status: string; functionName?: string;
  realModelName?: string; modelFamily?: string; provider?: string; finalProvider?: string;
  providerDisplayName?: string; providerAttempts?: ProviderAttempt[];
  inputTokens?: number; outputTokens?: number; totalTokens?: number; latencyMs?: number;
  providerRequestMs?: number; createdAt: string; errorMessage?: string; errorClass?: string;
  fallbackOrder?: string[]; finalPrompt?: string; finalPromptHash?: string;
  analysisRequestPrompt?: string; analysisRequestPromptHash?: string;
  apiRequest?: string; apiResponse?: string; apiMetadata?: string;
  referenceImageUrls?: string[]; imageUrls?: string[];
  [k: string]: unknown;
}

const emptyFilters = { requestId: '', taskId: '', model: '', provider: '', status: '' };

function statusTone(status: string): 'success' | 'danger' | 'warning' | 'info' {
  if (status === 'success') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'fallback') return 'warning';
  return 'info';
}

function compactId(id?: string) {
  return id ? `${id.slice(0, 18)}${id.length > 18 ? '...' : ''}` : '-';
}

function functionLabel(fn?: string): string {
  if (fn === 'style-analysis') return '款式分析';
  if (fn === 'pro-prompt-analysis') return '专业提示词分析';
  if (fn === 'mask_edit' || fn === 'product_retake') return '局部编辑'; // product_retake 为改名前的历史日志值，仍需兼容展示
  return fn || '-';
}

function resolvedProviderAttempts(row: LogRow): ProviderAttempt[] {
  if (row.providerAttempts?.length) return row.providerAttempts;
  return (row.fallbackOrder || []).map(provider => ({ provider, status: provider === row.finalProvider ? 'success' : 'failed' }));
}

function attemptDetailText(attempt: ProviderAttempt): string {
  const details: string[] = [];
  if (attempt.statusCode === null) details.push('无 HTTP 响应');
  else if (typeof attempt.statusCode === 'number') details.push(`HTTP ${attempt.statusCode}`);
  if (typeof attempt.durationMs === 'number') details.push(`耗时 ${(attempt.durationMs / 1000).toFixed(2)} s`);
  if (attempt.errorClass) details.push(`类型 ${attempt.errorClass}`);
  if (attempt.errorMessage) details.push(attempt.errorMessage);
  if (attempt.status !== 'success' && details.length === 0) return '未记录具体失败原因（历史日志仅保存了失败状态）';
  return details.join(' · ');
}

export default function LogsViewer() {
  const [filters, setFilters] = useState<Record<string, string>>(emptyFilters);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [selected, setSelected] = useState<LogRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');

  const query = useCallback(async (nextFilters: Record<string, string>) => {
    setLoading(true);
    setMsg('');
    const qs = new URLSearchParams();
    Object.entries(nextFilters).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const r = await fetch(`/api/ssadmin/logs?${qs.toString()}`);
    if (!r.ok) {
      setMsg('未授权或查询失败');
      setLoading(false);
      return;
    }
    const d = await r.json();
    const rows = d.logs || [];
    setLogs(rows);
    setSelected(current => current && rows.some((row: LogRow) => row.requestId === current.requestId) ? current : rows[0] || null);
    setMsg(`共 ${d.count} 条`);
    setLoading(false);
  }, []);

  useEffect(() => { query(emptyFilters); }, [query]);

  const providerOptions = useMemo(() => Array.from(new Set(logs.map(log => log.providerDisplayName || log.finalProvider || log.provider).filter(Boolean))) as string[], [logs]);

  function reset() {
    setFilters(emptyFilters);
    query(emptyFilters);
  }

  function download(row: LogRow) {
    const blob = new Blob([JSON.stringify(row, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${row.requestId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportAll() {
    const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ssadmin-api-logs-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="ss-logs-page">
      <h1 className="ss-page-title">API日志中心</h1>
      <InfoBar>查看完整上游 API 请求、响应、Tokens、耗时及兜底链路；密钥已脱敏，图片 base64 以占位显示。</InfoBar>

      <div className="ss-logs-layout">
        <section className="ss-logs-list-pane">
          <div className="ss-card ss-card-pad ss-logs-filter-card">
            <div className="ss-logs-filter-grid">
              <label className="ss-label">requestId<input className="ss-input" placeholder="请输入 requestId" value={filters.requestId} onChange={e => setFilters({ ...filters, requestId: e.target.value })} /></label>
              <label className="ss-label">taskId<input className="ss-input" placeholder="请输入 taskId" value={filters.taskId} onChange={e => setFilters({ ...filters, taskId: e.target.value })} /></label>
              <label className="ss-label">模型<input className="ss-input" placeholder="全部" value={filters.model} onChange={e => setFilters({ ...filters, model: e.target.value })} /></label>
              <label className="ss-label">供应商
                <input className="ss-input" list="ss-provider-options" placeholder="全部" value={filters.provider} onChange={e => setFilters({ ...filters, provider: e.target.value })} />
                <datalist id="ss-provider-options">{providerOptions.map(provider => <option key={provider} value={provider} />)}</datalist>
              </label>
              <label className="ss-label">状态
                <select className="ss-select" value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}>
                  <option value="">全部</option>
                  <option value="success">成功</option>
                  <option value="failed">失败</option>
                </select>
              </label>
              <div className="ss-logs-filter-actions">
                <button className="ss-btn primary" disabled={loading} onClick={() => query(filters)}>{loading ? '查询中...' : '查询'}</button>
                <button className="ss-btn" onClick={reset}>重置</button>
                <button className="ss-btn" onClick={exportAll} disabled={logs.length === 0}><Icon name="download" size={18} />导出JSON</button>
                <span className="ss-muted ss-small">{msg}</span>
              </div>
            </div>
          </div>

          <div className="ss-card ss-table-wrap ss-logs-table-card">
            <table className="ss-table ss-logs-table">
              <thead>
                <tr>
                  <th>类型</th>
                  <th>requestId</th>
                  <th>taskId</th>
                  <th>模型</th>
                  <th>最终供应商</th>
                  <th>状态</th>
                  <th>总Tokens</th>
                  <th>耗时</th>
                  <th>创建时间</th>
                </tr>
              </thead>
              <tbody>
                {logs.map(row => (
                  <tr key={row.requestId} className={selected?.requestId === row.requestId ? 'selected' : ''} style={{ cursor: 'pointer' }} onClick={() => setSelected(row)} title="点击查看详情">
                    <td>{functionLabel(row.functionName)}</td>
                    <td><span className="ss-link ss-logs-id" title={row.requestId}>{compactId(row.requestId)}</span></td>
                    <td><span className="ss-logs-id" title={row.taskId || undefined}>{compactId(row.taskId)}</span></td>
                    <td><span className="ss-logs-cell-clip" title={row.realModelName || row.modelFamily || undefined}>{row.realModelName || row.modelFamily || '-'}</span></td>
                    <td><span className="ss-logs-cell-clip" title={row.providerDisplayName || row.finalProvider || row.provider || undefined}>{row.providerDisplayName || row.finalProvider || row.provider || '-'}</span></td>
                    <td><Badge tone={statusTone(row.status)}><span className={`ss-dot ${row.status === 'failed' ? 'danger' : ''}`} />{row.status}</Badge></td>
                    <td>{row.totalTokens ?? '-'}</td>
                    <td>{row.latencyMs ? `${(row.latencyMs / 1000).toFixed(2)} s` : '-'}</td>
                    <td>{row.createdAt ? new Date(row.createdAt).toLocaleString('zh-CN') : '-'}</td>
                  </tr>
                ))}
                {logs.length === 0 && <tr><td colSpan={9} className="ss-muted">暂无日志（先发起一次生图，或调整过滤条件）</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="ss-grid ss-logs-detail-pane">
          <section className="ss-card ss-card-pad">
            <div className="ss-logs-card-head">
              <h2 className="ss-card-title" style={{ margin: 0 }}>日志详情</h2>
              {selected && <button className="ss-btn" onClick={() => download(selected)}><Icon name="download" size={18} />下载</button>}
            </div>
            {selected ? (
              <dl className="ss-kv">
                <dt>功能</dt><dd>{functionLabel(selected.functionName)}</dd>
                <dt>requestId</dt><dd>{selected.requestId}</dd>
                <dt>taskId</dt><dd>{selected.taskId || '-'}</dd>
                <dt>模型</dt><dd>{selected.realModelName || selected.modelFamily || '-'}</dd>
                <dt>最终供应商</dt><dd>{selected.providerDisplayName || selected.finalProvider || selected.provider || '-'}</dd>
                <dt>创建时间</dt><dd>{selected.createdAt ? new Date(selected.createdAt).toLocaleString('zh-CN') : '-'}</dd>
              </dl>
            ) : <div className="ss-muted">请选择一条日志</div>}
          </section>

          {selected && (
            <>
              {selected.functionName === 'pro-prompt-analysis' && (
                <section className="ss-card ss-card-pad">
                  <h2 className="ss-card-title">分析模型输入（元指令 + 基础模板 + 参考图用途 + 已选选项 + 补充要求）</h2>
                  <div className="ss-code ss-logs-prompt-box">{selected.analysisRequestPrompt || selected.analysisRequestPromptHash || '暂无输入记录（该日志早于本功能上线）'}</div>
                </section>
              )}
              <section className="ss-card ss-card-pad">
                <h2 className="ss-card-title">
                  {selected.functionName === 'style-analysis'
                    ? '款式分析结果（参考图 → 款式描述）'
                    : selected.functionName === 'pro-prompt-analysis'
                      ? '分析模型输出（六段完整提示词，将作为下一步生图 Prompt）'
                      : '最终提示词（发送给生图模型）'}
                </h2>
                <div className="ss-code ss-logs-prompt-box">{selected.finalPrompt || selected.finalPromptHash || '暂无 Prompt 摘要'}</div>
              </section>

              <section className="ss-card ss-card-pad">
                <h2 className="ss-card-title">参考图（模型输入，COS 链接）</h2>
                {Array.isArray(selected.referenceImageUrls) && selected.referenceImageUrls.length ? (
                  <div className="ss-logs-media-list">
                    {(selected.referenceImageUrls as string[]).map((url, index) => (
                      <div key={`ref-${url}`} className="ss-logs-media-item">
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          <img src={url} alt={`参考图 ${index + 1}`} />
                        </a>
                        <a className="ss-link" href={url} target="_blank" rel="noopener noreferrer">{`参考图 ${index + 1}：${url}`}</a>
                      </div>
                    ))}
                  </div>
                ) : <div className="ss-muted">无（该日志早于本功能上线，或本次调用未附带参考图）</div>}
              </section>

              <section className="ss-card ss-card-pad">
                <h2 className="ss-card-title">生成图片（模型输出，COS 链接）</h2>
                {Array.isArray(selected.imageUrls) && selected.imageUrls.length ? (
                  <div className="ss-logs-media-list">
                    {(selected.imageUrls as string[]).map((url, index) => (
                      <div key={url} className="ss-logs-media-item">
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          <img src={url} alt={`结果 ${index + 1}`} />
                        </a>
                        <a className="ss-link" href={url} target="_blank" rel="noopener noreferrer">{`图 ${index + 1}：${url}`}</a>
                      </div>
                    ))}
                  </div>
                ) : <div className="ss-muted">无（该日志早于本功能上线，或任务未产图）</div>}
              </section>

              <section className="ss-card ss-card-pad">
                <h2 className="ss-card-title">渠道兜底链路</h2>
                <div className="ss-alert-list">
                  {resolvedProviderAttempts(selected).map((attempt, index) => (
                    <div key={`${attempt.provider}-${index}`} className="ss-alert-line" style={{ alignItems: 'flex-start', gap: 12 }}>
                      <div style={{ minWidth: 0 }}>
                        <div><span className={`ss-dot ${attempt.status === 'success' ? '' : 'danger'}`} />&nbsp; {attempt.provider}</div>
                        {attempt.status !== 'success' && (
                          <div className="ss-muted ss-small" style={{ marginTop: 4, paddingLeft: 16, wordBreak: 'break-word' }}>
                            {attemptDetailText(attempt)}
                          </div>
                        )}
                      </div>
                      <Badge tone={attempt.status === 'success' ? 'success' : 'danger'}>{attempt.status}</Badge>
                    </div>
                  ))}
                  {resolvedProviderAttempts(selected).length === 0 && <div className="ss-muted">暂无兜底记录</div>}
                </div>
              </section>

              <div className="ss-two-col">
                <section className="ss-card ss-card-pad">
                  <h2 className="ss-card-title">Tokens与耗时</h2>
                  <dl className="ss-kv">
                    <dt>Prompt Tokens</dt><dd>{selected.inputTokens ?? '-'}</dd>
                    <dt>Completion Tokens</dt><dd>{selected.outputTokens ?? '-'}</dd>
                    <dt>总Tokens</dt><dd>{selected.totalTokens ?? '-'}</dd>
                    <dt>总耗时</dt><dd>{selected.latencyMs ? `${(selected.latencyMs / 1000).toFixed(2)} s` : '-'}</dd>
                    <dt>上游耗时</dt><dd>{selected.providerRequestMs ? `${(selected.providerRequestMs / 1000).toFixed(2)} s` : '-'}</dd>
                  </dl>
                </section>
                <section className="ss-card ss-card-pad">
                  <h2 className="ss-card-title">错误信息</h2>
                  <dl className="ss-kv">
                    <dt>错误码</dt><dd>{selected.errorClass || '-'}</dd>
                    <dt>错误消息</dt><dd>{selected.errorMessage || '-'}</dd>
                  </dl>
                </section>
              </div>

              {selected.apiMetadata && (
                <section className="ss-card ss-card-pad">
                  <h2 className="ss-card-title">API 调用元数据</h2>
                  <pre className="ss-code ss-logs-json-box">{selected.apiMetadata}</pre>
                </section>
              )}

              <section className="ss-card ss-card-pad">
                <h2 className="ss-card-title">完整 API 请求（Key 脱敏 / 图片 base64 占位）</h2>
                <pre className="ss-code ss-logs-api-box">{selected.apiRequest || '暂无 API 请求记录（该日志早于本功能上线，或本次失败未生成上游请求）'}</pre>
              </section>

              <section className="ss-card ss-card-pad">
                <h2 className="ss-card-title">完整 API 响应（Key 脱敏 / 图片 base64 占位）</h2>
                <pre className="ss-code ss-logs-api-box">{selected.apiResponse || '暂无 API 响应记录（请求超时、网络失败或该日志早于本功能上线）'}</pre>
              </section>

              <section className="ss-card ss-card-pad">
                <h2 className="ss-card-title">日志摘要 JSON（已脱敏 / base64 截断，非未脱敏原始数据）</h2>
                <pre className="ss-code ss-logs-json-box">{JSON.stringify(selected, null, 2)}</pre>
              </section>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
