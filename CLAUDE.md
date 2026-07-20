# 项目说明

本项目根目录下的 `PROJECT.md` 是一份**持续更新的整体说明文档**，覆盖前端（`src/App.tsx`、`src/components/`）、后端（`src/app/` 路由 + `src/server/`）、Mask 强制合成管线（`src/server/mask/banana2Mask.ts`）、SSAdmin 运营后台、各渠道配置、环境变量、脚本等全部逻辑，供人和 AI 快速理解整个项目。

> 2026-07-17 起项目底座为 Next.js 16 + React 19 + TypeScript；旧版（Express `server.js` + 静态 `public/`）已整体归档于 `legacy/`，仅备查、不运行、不维护。

**强制规则**：只要在本次会话中修改了以下内容，必须在同一次改动里同步更新 `PROJECT.md` 的对应章节，并在文末「最近更新」区追加一行（格式：`YYYY-MM-DD · 一句话摘要 · 涉及章节`）：

- `src/server/` 下任意文件（尤其是 `taskStore.ts` 生图编排与 `mask/banana2Mask.ts` 蒙版管线）
- `src/app/` 下的 API 路由（`task/*`、`api/*`）
- `src/components/MaskStudio/`、`src/App.tsx` 等影响交互逻辑的改动（纯样式微调不强制）
- `scripts/` 下的脚本
- 新增/删除模型渠道，或改动 `.env.example` 里的环境变量含义与默认值

以下情况**不需要**更新 `PROJECT.md`：纯文案/样式调整、临时调试代码、`data/`（运行时产物）变化。

修改 `src/server/mask/banana2Mask.ts` 后，必须重跑 `npm run test:mask` 确认像素级回归测试仍然通过。提交前建议 `npm run typecheck`。

**验证约定**：自动化测试不发真实上游 API 请求（消耗付费 Key）；端到端真实生图由用户手动验证。
