# mask-editor · 三笙AI 生图工作台（Next.js + 局部编辑）

一个 Next.js 单进程应用：首页是「AI 创作台」（文生图 / 参考图生图）+「局部编辑」（三套蒙版/标注/坐标编辑方式）+「生成记录」，另附 SSAdmin 运营后台（渠道、模型、成本、日志、任务管理）。

项目全貌、架构细节与维护约定见 `PROJECT.md`（活文档，改动代码时请优先阅读并同步更新）。

## 快速开始

```bash
npm install
cp .env.example .env.local   # 按需填写各渠道 Key，见下方「环境变量」
npm run dev                  # http://localhost:6767
```

```bash
npm run typecheck            # TypeScript 类型检查
npm run lint                 # ESLint
npm run test:mask            # 局部编辑蒙版合成管线的像素级回归（纯本地计算，不发网络请求）
npx tsx test/verify-fixes.ts # 其余功能点的最小回归脚本（同样不发真实上游请求）
npm run build && npm start   # 生产构建 / 启动
```

SSAdmin 后台地址 `/SSAdmin`，本地登录账号密码见 `.env` 的 `SSADMIN_USER` / `SSADMIN_PASSWORD`。

## 环境变量

复制 `.env.example` 为 `.env.local` 后按需填写。关键分组：

- `SSADMIN_USER` / `SSADMIN_USER_ID` / `SSADMIN_PASSWORD`：后台登录，生产环境必须显式配置。
- `BANANA_ROUTER_API_KEY`、`BANANA_ROUTER_1K_API_KEY`、`MTUO_API_KEY`、`BAIDU_API_KEY`、`APIYI_API_KEY`：GPT-Image-2 / Gemini 系渠道 Key（BananaRouter、MtuO、百度云、API易）。
- `ARK_API_KEY`：火山方舟 Seedream 5 Pro 生图 + 豆包图像分析渠道。
- `DASHSCOPE_API_KEY`：阿里云百炼 / DashScope 图像分析渠道（Qwen3.5-flash）。
- `TENCENT_SECRET_ID` / `TENCENT_SECRET_KEY` / `COS_BUCKET` / `COS_REGION` / `COS_DOMAIN`：腾讯云 COS，生成结果图与参考图的持久化存储；**生产环境必须配置**，未配置任务会直接失败（不静默回退 base64）。
- `RECORDS_DIR`：可选，生成记录落盘目录，默认 `./generated-records`，必须挂持久卷且不得提交 Git。

渠道启停、顺序、Key 指向由 SSAdmin「模型渠道配置」页驱动，存于 `data/channel-config.json`（运行时产物，不提交 Git）。

## 目录速览

```
src/
  App.tsx                 首页三视图（创作台 / 局部编辑 / 生成记录）外壳
  components/MaskStudio/  局部编辑工作台（按模型切换的三套编辑面板）
  components/RecordsView/ 生成记录视图
  app/                    Next.js App Router：页面 + API 路由 + SSAdmin 后台页面
  server/                 任务编排（taskStore.ts）、蒙版合成管线（mask/banana2Mask.ts）、
                           渠道/模型/成本配置、日志、鉴权
  services/                前端调用后端的封装（taskApi.ts 等，仅浏览器侧）
data/                     渠道/模型/成本/日志/任务 JSON 持久化（运行时产物，已 gitignore）
generated-records/        生成记录落盘目录（运行时产物，已 gitignore）
scripts/                  构建发布、安全预检、蒙版管线回归测试脚本
```

## 测试与验证约定

自动化测试（`test:mask`、`verify-fixes.ts`）不发真实上游 API 请求，不消耗付费 Key。端到端真实生图效果由人工手动验证。
