import { isSsAdminAuthed } from '../../../server/auth/session';
import { getConfig, getConfigMeta } from '../../../server/config/configStore';
import { getPricingMeta } from '../../../server/pricing/pricingStore';
import { DATA_DIR } from '../../../server/lib/atomicJson';
import { maskEditPromptFilePath } from '../../../server/promptCatalog';
import SSAdminLogin from '../SSAdminLogin';
import { Badge, InfoBar } from '../AdminUI';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  const meta = getConfigMeta();
  const pricingMeta = getPricingMeta();
  const config = getConfig();
  const families = Object.keys(config.families).length;
  const channels = Object.values(config.families).reduce((sum, family) => sum + family.channels.length, 0);
  const enabledChannels = Object.values(config.families).reduce((sum, family) => sum + family.channels.filter(channel => channel.enabled).length, 0);

  return (
    <div>
      <h1 className="ss-page-title">全局设置</h1>
      <InfoBar>当前页面只展示已接入的真实运行配置；未提供后端写接口的设置不会显示为可编辑项。</InfoBar>

      <div className="ss-two-col" style={{ alignItems: 'start' }}>
        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">配置来源</h2>
          <dl className="ss-kv">
            <dt>渠道配置来源</dt><dd><Badge tone={meta.source === 'file' ? 'success' : 'warning'}>{meta.source === 'file' ? '文件' : '默认配置'}</Badge></dd>
            <dt>渠道配置版本</dt><dd>v{meta.version}</dd>
            <dt>渠道配置文件</dt><dd><code>{meta.filePath}</code></dd>
            <dt>Prompt 配置文件</dt><dd><code>{maskEditPromptFilePath()}</code></dd>
            <dt>数据目录</dt><dd><code>{DATA_DIR}</code></dd>
          </dl>
        </section>

        <section className="ss-card ss-card-pad">
          <h2 className="ss-card-title">运行状态</h2>
          <dl className="ss-kv">
            <dt>模型族数量</dt><dd>{families}</dd>
            <dt>渠道数量</dt><dd>{channels}</dd>
            <dt>启用渠道</dt><dd>{enabledChannels}</dd>
            <dt>后台账号变量</dt><dd><Badge tone={process.env.SSADMIN_USER ? 'success' : 'warning'}>{process.env.SSADMIN_USER ? '已配置' : '使用默认值'}</Badge></dd>
            <dt>后台密码变量</dt><dd><Badge tone={process.env.SSADMIN_PASSWORD ? 'success' : 'warning'}>{process.env.SSADMIN_PASSWORD ? '已配置' : '使用默认值'}</Badge></dd>
            <dt>运行环境</dt><dd><Badge tone="success">本地服务端</Badge></dd>
          </dl>
        </section>
      </div>

      <section className="ss-card ss-card-pad" style={{ marginTop: 18 }}>
        <h2 className="ss-card-title">已接入的后台写入能力</h2>
        <div className="ss-table-wrap">
          <table className="ss-table">
            <thead><tr><th>模块</th><th>能力</th><th>落盘位置</th><th>状态</th></tr></thead>
            <tbody>
              <tr><td>模型渠道配置</td><td>新增、编辑、启停、排序、保存</td><td><code>{meta.filePath}</code></td><td><Badge tone="success">已接入</Badge></td></tr>
              <tr><td>Prompt 配置</td><td>主 Prompt、AI 整段分析元指令、选项 Prompt 片段增删改</td><td><code>{maskEditPromptFilePath()}</code></td><td><Badge tone="success">已接入</Badge></td></tr>
              <tr><td>队列参数</td><td>最大并发、排队上限、超时在线修改</td><td>-</td><td><Badge tone="neutral">未接入</Badge></td></tr>
              <tr><td>成本 / 积分单价维护</td><td>模型族×供应商×分辨率的成本¥与积分定价（PricingEditor 在线编辑、保存）</td><td><code>{pricingMeta.filePath}</code></td><td><Badge tone="success">已接入</Badge></td></tr>
              <tr><td>扣费 / 退还流水</td><td>用户余额、扣费流水、退还规则、账户体系</td><td>-</td><td><Badge tone="neutral">未接入</Badge></td></tr>
              <tr><td>Prompt 版本历史</td><td>版本记录、Diff、回滚</td><td>-</td><td><Badge tone="neutral">未接入</Badge></td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
