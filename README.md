# 三笙AI 生图工作台 mask-editor（Next.js + 局部编辑）

> 当前版本：2026-07-17。项目全貌与维护约定见 `PROJECT.md`（活文档，优先阅读）。本项目由「生图通用demo」升级为主项目，并移植了旧 mask demo 的涂抹局部重绘能力；旧版归档于 `legacy/`。

## 快速开始

```bash
npm install
npm run dev        # http://localhost:6767，SSAdmin 后台在 /SSAdmin
npm run test:mask  # Mask 强制合成管线像素级回归（纯本地）
```

## Mask 局部重绘

首页侧栏「局部重绘」：上传图片 → 画笔涂抹要修改的区域（B 画笔 / E 擦除 / [ ] 调笔刷 / Cmd+Z 撤销）→ 输入修改要求 → 提交。服务端在模型结果上按蒙版强制合成，**Mask 之外的像素逐字节保留原图**。

---

以下为原「产品重拍」参考文档（该业务体系仍保留在代码中）：

## 一句话理解项目

运营在前端上传商品主图（可再上传场景/构图图）并选择风格；系统通常先调用一次多模态文本模型理解参考图、写出最终生图提示词，再调用一次生图模型产出结果。如果用户直接编辑了最终提示词，则跳过第一轮理解，只调用生图模型。

```text
参考图 + 风格/角度/补充说明
          │
          ├─ 有手动最终 Prompt ─────────────────┐
          │                                      │
          └─ 无 → 多模态分析模型写最终 Prompt ───┘
                                                 │
                       生图模型（按渠道顺序兜底）
                                                 │
                               COS 结果 + 任务终态 + 日志
```

## 核心业务能力

- 产品重拍：保持主商品品类、颜色、花型、Logo/文字、材质、结构与套件关系，改变摆放、环境、构图与光影。
- 多参考图：`main` 主商品槽位最多 3 张，`scene` 场景+构图槽位默认 1 张；槽位、用途和上限由 Prompt 后台配置。
- 多模型/多渠道：按模型族的启用顺序调用，软错误退避重试，硬错误切下一渠道。
- 异步任务：`POST /task/submit` 返回 `taskId`，前端轮询 `GET /task/query`。
- 运营后台：Prompt、前端模型、渠道、成本/积分、日志和任务查看。
- 可观测：保存脱敏上游请求、响应摘要、兜底顺序、实际命中渠道、耗时、用量和错误分类。

## 模型与渠道

| 业务模型 | 实际模型名 | 代码中已实现的渠道 | 用途 |
|---|---|---|---|
| `image2` | `gpt-image-2` | 百度云、MtuO、API易、BananaRouter | 主商品编辑/重拍；当前默认停用，可在模型后台重新启用 |
| `banana2` | `gemini-3.1-flash-image` 系列 | BananaRouter、API易 | 通用图像生成/编辑 |
| `banana2pro` | `gemini-3-pro-image` 系列 | BananaRouter、API易 | 高质量生图 |
| `seedream5pro` | `doubao-seedream-5-0-pro-260628` | 火山方舟 | Seedream 生图 |
| Prompt 分析 | `gemini-3.1-flash-lite` | BananaRouter、API易 | 看图并输出最终生图 Prompt |

> 渠道已在代码中实现不等于生产全部启用。实际可用集合由 `data/channel-config.json` 和环境变量决定；交付代码不包含 `data/` 或真实 Key。

## Prompt 如何组装

真值文件是 `config/prompts/mask_edit.prompts.json`，主要由三层组成：

1. `prompts.mask_edit.pro`：静态业务基础模板。
2. `promptAssembly.*`：分析请求、生图请求、参考图用途、预设选项和自定义选项的拼装模板。
3. `optionGroups` / `referenceSlots`：运营可编辑的风格选项和参考图 AI 用途。

模板支持 `{{variable}}` 和 `{{#if variable}}...{{/if}}`。后端会拒绝未知变量、拼写错误和未闭合条件块。当前拼装变量包括：

- 分析：`metaInstruction`、`basePrompt`、`referenceUsage`、`selectedOptions`、`customOptions`、`userNote`。
- 生图：`prompt`、`referenceUsage`、`aspectRatio`、`outputSize`、`outputSpec`、`resolution`。
- 参考图：`index`、`slotLabel`、`slotKey`、`role`、`userNote`。
- 选项：`groupKey`、`groupLabel`、`optionKey`、`optionPrompt`、`customText`。

`aspectRatio`、`outputSize`、`outputSpec`、`resolution` 只在“生图模型完整请求模板”中可用，保存时会校验拼写；模板未引用时不会被无条件插入文本。`outputSpec` 是实际比例/分辨率档位的可读组合，C# 版应把这四项作为有类型的渲染上下文，不要依赖字符串猜测。

## 百度云 GPT-Image-2 硬契约

**证据边界**：下述是本项目已获得并实现的百度专属/`兼容接口契约`，不是当前百度公开文档可独立证实的通用契约。百度公开 [VOD 生图文档](https://cloud.baidu.com/doc/VOD/s/Zmj5q4qb3) 是 `/v2/aigc/image + JSON + BCE 签名`，公开 [千帆图像编辑文档](https://cloud.baidu.com/doc/qianfan-api/s/Rm9m76ekf) 是 `/v2/images/edits + JSON URL/Base64`，均不能证明本项目的 `/v3/aigc/v1/images/* + Bearer + gpt-image-2`。稳定版上线前必须将百度针对本账号的专属文档或工单确认件归档。

- 无参考图：`POST .../images/generations`，JSON body。
- 任意参考图（data URL、base64 或 URL）：必须 `POST .../images/edits`，`multipart/form-data`，图片按业务顺序以 `image[]` 文件上传。
- URL 不能作为字符串塞进文件字段；服务端要先做 SSRF/类型/大小/超时校验，下载为文件后再拼 multipart。
- 渠道兜底时必须重新按目标渠道的 adapter 组装 endpoint、header 和 body，不得复用上一渠道的 `Request`/`FormData`。

详细字段、安全下载规则和契约测试见 `docs/百度GPT-Image-2渠道契约.md`。

## 异步任务状态机

```text
pending → processing → success
                     └→ failed
pending/processing 超过 30 分钟 → failed(TASK_TIMEOUT)
服务重启时恢复到的非终态 → failed(TASK_INTERRUPTED)
终态保留 24 小时后才可清理
```

已做的保护：非终态 TTL 到期不直接删除；迟到的成功/失败不覆盖终态；前端使用墙钟 deadline，且单次查询的建连和 JSON body 读取共用超时信号；`success` 却缺少结果明细时转为 `failed/TASK_RESULT_MISSING`。

必须知道的原型边界：HTTP 返回后的生图仍由同一 Node 进程的后台回调执行，任务索引是单机 JSON 全量覆盖。它只能保证单进程 Demo 在重启后不继续“假装生成”，不能保证任务续跑或多实例一致。

C# 稳定版必须改为：

- 提交事务内写 `GenerationTask` + outbox，持久队列由独立 worker 消费。
- worker 认领/续租、幂等、有界重试，状态使用条件更新防止迟到覆盖。
- `Idempotency-Key` 唯一约束，提交超时重试返回原 `taskId`，不二次扣费。
- 状态、结果元数据和 outbox 在数据库事务内一致提交；图片放对象存储。

## 非 AI 处理与前端责任

不调用 AI 的处理包括：图片类型/大小/数量校验、前端压缩和缩略图、图像尺寸读取、参考图槽位排序、Prompt 模板渲染和变量校验、智能比例尺寸映射、错误分类、成本查表、COS 上传、轮询和记录展示。

### 审核、预处理与后处理边界

- 当前没有额外调用独立的实时内容审核模型，也没有接入 Qwen 审核链；请求依赖渠道自身的 safety/moderation 能力，并把渠道安全拒绝转换为明确失败。C# 稳定版若有合规要求，应在任务入队前接入公司的统一文本/图片审核服务。
- AI 前预处理：浏览器压缩图片、生成缩略图和读取尺寸；服务端再次校验 MIME、大小、数量、必填槽位、URL 安全、模型与渠道启用状态，再拼装最终 Prompt 和渠道请求。
- AI 后处理：解析渠道图片/错误/usage，验证结果格式和尺寸，上传 COS，固化成本、日志与任务终态。当前不会再调用第二个 AI 对结果图做质量评分或修图。
- 多模态理解阶段当前实际使用 `gemini-3.1-flash-lite`；项目没有接入 `Qwen3.5-flash`。用户手动覆盖最终 Prompt 时会完全跳过理解阶段。

前端必须：

- 只展示 `/api/frontend-config` 返回的已启用模型，并在配置刷新后清理本地已禁用选择。
- 在本地做体验型校验，但不代替服务端校验。
- 使用墙钟 deadline + 单请求超时 + `finally` 清理运行状态。
- 结果和参考图使用提交时快照关联，不使用完成顺序重排。

服务端必须重复执行文件、必填槽位、模型启用、渠道可用、Prompt 变量、URL 安全和请求参数校验。

## 管理后台完成度

| 模块 | 本参考已可用 | C# 生产版仍必须完成 |
|---|---|---|
| Prompt | 在线编辑、原因≥4汉字、作者、完整快照、变量、diff、复制草稿、回滚生新版 | 通用业务维度表、真正草稿/灰度/下线状态机、测试台、事务、乐观锁 |
| 前端模型 | 启停、排序、展示名/短名/说明/默认值、原因与 diff；主模型切换应用默认比例/分辨率；前后端禁用校验 | 数据库事务、历史 UI、乐观锁 |
| 渠道 | 模型族下启停/拖拽排序、备注、超时/重试、URL 能力、成本说明、原因、版本恢复、近期日志成功率、provider/host/密钥引用白名单 | 主动健康检查调度、快照表、数据库事务、连接级 DNS pinning |

推荐数据表和 API 见 `docs/CSharp稳定版重构设计.md`。

## 快速启动与验证

```bash
cp .env.example .env.local       # 只在本机填 Key，禁止提交
npm ci
npm run dev
npm run typecheck
npm run verify:fixes             # 不调用付费 API
npm run build
npm run security:preflight       # 交付前安全检查
npm run release:source           # 白名单源码包，排除密钥/任务/日志/缓存
```

Node 参考版要求 Node.js `>=20.9`，提交中包含锁文件，安装请使用 `npm ci`。

仓库不附带会调用真实付费渠道的临时 E2E/批量脚本。真实渠道验收应由测试环境使用专用低额度 Key，并按 `docs/CSharp稳定版重构设计.md` 的验收矩阵实施。

## 配置与安全

- 真实 Key 只能位于服务器密钥管理或 `.env.local`，文件权限建议 `600`。
- 生产必须显式设置 `SSADMIN_USER`、`SSADMIN_PASSWORD`、`SSADMIN_USER_ID`；未配置时后台登录会被拒绝。
- 参考实现的后台账号只适合内网演示。公司稳定版应接 SSO/OIDC + RBAC + CSRF/限流/操作审计。
- 本地旧开发历史曾包含带 `.env.local` 的归档，因此公司 Git 必须从不继承旧历史的干净根提交开始。若任何环境曾使用归档内凭证，仍必须轮换对应供应商和 COS Key。

## 交付物索引

- `openapi.yaml`：C# 版对外 API 契约。
- `CHANGELOG.md`：按日期倒序的可回滚变更记录。
- `docs/CSharp稳定版重构设计.md`：生产数据模型、队列、后台和发布设计。
- `docs/百度GPT-Image-2渠道契约.md`：百度与跨渠道图像请求契约。
