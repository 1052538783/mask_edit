# 更新日志

## 2026-07-20

- 项目品牌统一改为 `mask-editor`：包名、pm2 配置、release 产物名、openapi 标题、项目根目录、文档标题全部从 `product-retake(-reference)` 改过来；业务键 `product_retake`/`productRetake` 改为 `mask_edit`/`maskEdit`。
- 删除 `legacy/`（旧版 Express + 静态页归档），不再保留备查副本。
- 整体下线创作台「Prompt 辅助体系」（配置化提示词模板、多参考图角色槽位、选项库、AI 整段分析、SSAdmin Prompt 编辑器/版本历史）：确认其核心「整段分析」链路已因更早一次改动（提交时强制要求 `prompt` 原文非空）变成永远不可达的死代码，且与「局部编辑」核心功能完全无关，是产品重拍时代的历史残留。创作台改为「用户提示词原文 → 生图」的纯透传路径，参考图简化为单一通用槽位（上限 6 张）。
- 全项目未使用代码/文件审计并清理：孤儿组件、未使用导出、未使用 public 资源。
- 重写 README.md / PROJECT.md，移除全部「产品重拍」措辞，准确反映当前局部编辑（mask-editor）定位。

## 2026-07-17

- 项目底座由「原生 Node/Express + 静态页」切换为 Next.js 16 + React 19 + TypeScript。
- Mask 强制合成管线移植进 `taskStore`（prepare/finalize + 提交校验 + 错误码 40006）。
- `MaskStudio` 涂抹编辑器 React 化并接入工作台（局部编辑视图）。
- 局部编辑改为顶部模型 Tab 切换：`MaskPaintPanel`（image2 画笔蒙版）、`RegionAnnotationPanel`（banana2/banana2pro 多颜色区域标注）、`PointBoxPanel`（seedream5pro 点选/框选）。
- `PointBoxPanel` 补齐 Seedream 5.0 Pro 全部交互编辑能力：任意标记（涂鸦烧录）、多图输入/跨图标注（上限 10 张）、水印开关、分辨率档位收窄为 1K/2K、输出格式 png/jpeg 可选。
- 局部编辑两个面板新增「使用 COS 上传结果图」开关，随后修正语义为只控制「提交给模型的输入图」是否先经 COS，输出结果始终无条件强制走 COS。
- 新增 `npm run test:mask` 像素级回归（`scripts/mask-pipeline-check.ts`）。

## 2026-07-14

OpenAPI 契约版本：`2026-07-14.2`。

### 稳定性

- 修复非终态任务 30 分钟到期后被直接删除：现在转为 `failed/TASK_TIMEOUT`，终态保留 24 小时。
- 增加终态保护，防止超时/重启已失败的任务被迟到回调覆盖为成功。
- 前端轮询改为墙钟 deadline；提交/查询的 `fetch + response.json()` 共用单请求超时和取消信号。
- 修复任务索引为 `success` 但结果明细缺失时返回"成功无图"：现在转为 `failed/TASK_RESULT_MISSING`。

### 生图渠道契约

- 修复智能比例取错参考图的问题；生图适配层不再机械取请求数组第一张图。
- 将"无图才 generations，任意参考图必须 edits multipart"固化为百度 GPT-Image-2 契约和回归断言。
- 统一检查 data URL/base64/URL 参考图；URL 必须先安全下载为文件再拼 multipart，并增加 SSRF 相关校验。
- Nano Banana 默认改用无 `-preview` 模型名；只有同一渠道明确返回 404/模型不存在时才尝试预览兼容别名。

### 运营后台

- `image2` 默认状态调整为停用，仍可由模型配置后台重新启用。
- 前端每 5 秒同步一次模型启停配置；全部模型停用时前端不再暗中回退到 `banana2`，明确显示"暂无可用模型"。
- 新增前端模型配置后台：启停、排序、展示名、短名、说明、默认分辨率/比例。
- 渠道配置增加拖拽排序、原因、作者、diff、历史恢复、URL 能力、成本说明与近期日志成功率。

### 交付与安全

- 移除未使用依赖，升级 Next.js、腾讯 COS SDK，覆盖安全版 PostCSS。
- 新增白名单源码打包脚本和密钥/历史预检（`scripts/security-preflight.mjs`）。
- 生产后台不再允许缺省账号密码；渠道保存增加 provider→HTTPS host→API Key 环境变量白名单，阻止运营配置把任意服务端密钥发送到任意 URL。

## 2026-07-13 及之前

完成早期前端原型、Prompt 分析/生图两阶段流程、多渠道兜底、COS 结果存储、日志、成本与基础 SSAdmin 原型（相关的 Prompt 分析体系已于 2026-07-20 下线，详见上文）。
