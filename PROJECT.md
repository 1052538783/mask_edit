# PROJECT.md · mask-editor · 三笙AI 生图工作台（Next.js + 局部编辑）

> 这是一份**持续更新的活文档**。目标是让任何人（或任何一次新的 AI 会话）只读这一份文档，就能理解整个项目的运作逻辑。
>
> **维护约定**：改动了 `src/server/`、`src/app/` 下的 API 路由、`src/components/MaskStudio/`、`src/App.tsx`、`scripts/`、渠道配置或环境变量含义等影响项目行为的内容，必须在同一次改动中同步更新本文档对应章节，并在文末「最近更新」区追加一行。纯文案/样式微调不强制。
>
> 2026-07-20：项目品牌与业务标识统一改为 `mask-editor`；原从「产品重拍」demo 保留下来的创作台 Prompt 辅助体系（配置化的提示词模板/选项库/AI 整段分析/后台 Prompt 编辑器）已整体下线，创作台改为纯粹的「用户提示词原文 → 生图」路径。旧版 Express + 静态页归档（`legacy/`）已彻底删除，不再保留。

---

## 1. 项目是什么

一个 Next.js 单进程应用，包含三大块：

1. **AI 创作台**（首页 `App.tsx`，「创作」视图）：文生图 / 参考图生图，多模型并行、结果对比、生成记录。提交的提示词就是最终发给模型的文本，服务端不做任何拼接、不内置任何业务提示词。
2. **局部编辑**（首页「局部编辑」视图，`src/components/MaskStudio/`）：**顶部按模型切换 Tab**，不同模型编辑方式完全不同，不共用一套交互：
   - `image2` → **画笔涂抹蒙版**（`MaskPaintPanel.tsx`）：上传图片 → 画笔涂抹 → 提示词原文直发 → 服务端强制合成，**Mask 之外的像素保证逐字节零改动**；蒙版原生转发给模型做编辑引导（GPT-Image-2 支持 `mask` 参数）。
   - `banana2` / `banana2pro` → **多颜色区域标注**（`RegionAnnotationPanel.tsx` + `regionAnnotation.ts`）：多个区域各标一种颜色，分别配置移除/替换要求，模型同时参考原图与彩色标注图，服务端再按标注生成的 Mask 做严格合成。
   - `seedream5pro` → **点选 / 框选交互编辑**（`PointBoxPanel.tsx`）：点击或拖框选定编辑位置，坐标归一化（0~999）后拼进 Prompt 文本（`<point>x y</point>` / `<bbox>x1 y1 x2 y2</bbox>`），无蒙版图片、无本地强制合成，完全靠模型自身理解坐标语义。
3. **SSAdmin 运营后台**（`/SSAdmin`）：模型渠道配置、前端模型展示配置、成本/积分配置、任务队列、API 日志、全局设置，全部持久化在 `data/` 下的 JSON。

数据流（画笔蒙版模式，image2/banana2/banana2pro）：

```
浏览器（Canvas 涂抹出 Mask PNG）
  → POST /task/submit（JSON：prompt + images.ecommerce[0]=原图 base64 + maskBase64）
  → taskStore.runGenerationTask
      ① prepareMaskInputs：解码校验、算 editMask、按原图比例锁定 aspectRatio
      ② generateContentFromParts：按后台渠道配置多渠道兜底调用生图模型
         （taskModel==='image2' 时额外把蒙版原生转发：geminiApi.ts 的 4 个 gpt-image-2
           子渠道 builder 都会在 multipart 里附带 `mask` 字段）
      ③ finalizeMaskOutput：模型结果 resize 回原图尺寸，仅 editMask 像素替换 RGB
  → COS 上传 → 任务终态 → 前端轮询 GET /task/query 展示对比结果
```

数据流（点选/框选模式，seedream5pro）：

```
浏览器（PointBoxPanel：点击/拖框 → 归一化坐标 → 拼进 Prompt 文本）
  → POST /task/submit（JSON：prompt=用户文本+坐标 token + images.ecommerce[0]=原图，无 maskBase64）
  → taskStore.runGenerationTask（不触发 prepareMaskPipeline）→ generateSeedreamWithChannels
  → COS 上传 → 任务终态 → 前端轮询展示结果（无强制合成，模型输出即最终结果）
```

## 2. 快速运行

见 `README.md`「快速开始」。核心命令：`npm run dev`（http://localhost:6767）、`npm run test:mask`（蒙版管线像素级回归，纯本地）、`npm run typecheck && npm run build`。

## 3. 目录结构

```
src/
  App.tsx                    主工作台（创作/局部编辑/生成记录 三视图）
  components/MaskStudio/     局部编辑工作台（顶部模型 Tab 外壳 + 三套编辑面板）
    index.tsx                  Tab 外壳：按 activeModel 选择渲染哪个面板
    MaskPaintPanel.tsx          画笔蒙版面板（仅 image2）
    RegionAnnotationPanel.tsx   多颜色区域标注面板（banana2/banana2pro）
    regionAnnotation.ts         区域标注相关辅助逻辑
    PointBoxPanel.tsx           点选/框选面板（seedream5pro，坐标拼进 Prompt）
  components/RecordsView/    生成记录视图
  app/                       Next.js App Router（页面 + API 路由）
    task/submit, task/query  异步生图任务提交/轮询
    api/frontend-config      前端可用模型配置（后台驱动）
    api/records[/id]         生成记录
    api/uploads/reference    参考图直传 COS
    api/ssadmin/*            后台接口（登录态 Cookie 保护）
    SSAdmin/                 运营后台页面（概览/渠道/模型/成本/任务/日志/设置）
  server/
    taskStore.ts             任务队列 + 生图编排 + Mask 管线接入点
    mask/banana2Mask.ts      Mask 强制合成管线（prepare/finalize，像素级回归覆盖）
    standaloneApiConfig.ts   任务基础配置（分辨率档位、文件规则、TTL、JSON 配置文件读取）
    config|models|pricing|logging|auth|tasks  后台配置/日志/鉴权体系
    cos.ts                   腾讯云 COS 上传
  services/
    geminiApi.ts             服务端多渠道上游调用（仅服务端运行）
    taskApi.ts               前端任务提交/轮询封装（含 maskBase64 字段）
data/                        渠道/模型/定价/日志/任务 JSON 持久化（运行时产物，勿提交 Git）
scripts/mask-pipeline-check.ts  Mask 管线像素级回归测试
```

## 4. 局部编辑管线（核心，两套并存）

### 4.1 画笔蒙版模式（image2，`MaskPaintPanel.tsx`）

> banana2 / banana2pro 已改用独立的多颜色区域标注面板 `RegionAnnotationPanel.tsx`（+ `regionAnnotation.ts`），不再走本节这套蒙版管线；本节只覆盖 image2。

- **前端**（`MaskPaintPanel.tsx`）：三层 Canvas（原图/红色涂抹显示层/蒙版数据层）+ 离屏 maskBase；paint 用 `destination-out` 在蒙版上打透明洞，erase 用 maskBase pattern 恢复；undo/redo 20 步；快捷键 B/E/[/]/Cmd+Z；提交时导出原图 PNG + 蒙版 PNG（透明=重绘区）。
- **后端**（`src/server/mask/banana2Mask.ts` + `taskStore.ts`）：
  - `prepareMaskInputs`：PNG 解码、原图/Mask 尺寸一致校验、alpha ≤ 阈值(默认127)判定可编辑像素、无可编辑像素拒绝、`nearestAspectRatio` 锁定档位；
  - 任务带 `maskBase64` 时：提交即校验（无效 400，错误码 40006，不建任务）；执行时覆盖 `aspectRatio` 并把发送图替换为重编码原图；
  - `taskModel === 'image2'` 时额外构造 `maskInlineData` 传给 `generateContentFromParts`：`geminiApi.ts` 的四个 gpt-image-2 子渠道 builder（BananaRouter/APIYI/MtuO/百度）均在 `images.length>0` 时于 multipart 里追加 `mask` 字段原生转发给模型（GPT-Image-2 官方蒙版编辑，模型按蒙版做引导，非精确匹配）。
  - `finalizeMaskOutput`：不论模型是否理解蒙版，最终都在本地按蒙版强制合成——模型结果双线性 resize 回原图尺寸，仅 editMask 像素替换 RGB（alpha 保留原图），输出恒为 PNG，作为精度兜底；再走 COS 上传与记录落库。
- **回归**：`npm run test:mask` 断言编辑区替换正确 + Mask 外 4700 像素逐字节一致 + 异常输入拒绝。改动 `banana2Mask.ts` 后必须重跑。

### 4.2 COS 上传开关（画笔蒙版 / 交互编辑面板共用，仅控制「输入图」）

两个局部编辑面板都有「提交前先把输入图传到 COS」勾选框（默认勾选）。**这个开关只影响提交给模型的输入图，不影响输出**：

- **输出（模型生成结果）永远强制走 COS**，不受任何开关控制——`taskStore.runGenerationTask` 里的 COS 上传循环是无条件执行的，未配置 COS 直接任务失败（`COS_NOT_CONFIGURED`），不会静默回退 base64。这是不可关闭的硬约束。
- **输入（提交给模型的原图/参考图）由开关控制是否先走 COS**：勾选时，客户端在调用 `submitGenerationTask` 之前先用 `uploadReferenceToCos`（复用主创作台参考图上传的同一个 `/api/uploads/reference` 接口）把图片传到 COS，拿到的 `cosUrl`/`cosKey` 随 `ecommerce[]` 条目一起提交；`taskStore` 会保留这个 `cosUrl` 并写进 `ContentPart.inlineData.sourceUrl`——对 Seedream 等按 URL 取图的渠道，模型直接用这个 COS 链接，不再需要内联 base64。不勾选时跳过这一步，直接把 base64 内联提交。

#### ⚠️ 重要认知：勾选 COS 之后，输入图是否真的以「URL」而非 base64 发给上游模型——取决于模型的上游协议，不是我们代码能单方面决定的

这条不是本项目的代码限制，是各家上游生图 API 协议本身的能力差异：

| 模型 | 上游协议 | COS 开关勾选后，真正发给上游的是 |
| --- | --- | --- |
| `seedream5pro` | 火山方舟 Seedream JSON API，`image` 字段官方就支持传 URL 字符串 | **真的是 COS URL**。链路：`taskStore.buildContentPartsFromPrompt` 写入 `sourceUrl: img.cosUrl` → `geminiApi.ts` 的 `seedreamImageInput()` 优先取 `sourceUrl`。 |
| `banana2` / `banana2pro` | Gemini 兼容协议，图片字段是 `inlineData: { mimeType, data }` | **始终是 base64**，协议里根本没有"传 URL"这个字段。COS 开关在这里只影响「浏览器 → 我们自己服务器」这一段的传输体积，到「我们服务器 → 上游 Gemini 兼容渠道」这一跳，不可能是 URL。 |
| `image2` | OpenAI 风格 `images/edits`，要求 `multipart/form-data` 里塞真实文件字节 | **始终是文件字节**，同样没有 URL 参数；即使拿到 `sourceUrl` 也是在**我们自己的服务器**上把 COS 文件下载下来再重新封装成 multipart 文件。 |

一句话总结：**COS 开关能不能让"发给模型的是 URL"这件事成立，只对 Seedream 生效；banana2/banana2pro/image2 因为上游协议本身不接受 URL，COS 开关在那几个模型上只优化了浏览器到我们服务器这一段的传输量。**

### 4.3 交互编辑模式（seedream5pro，`PointBoxPanel.tsx`）

实现了 Seedream 5.0 Pro 官方文档列出的全部交互编辑能力（不含官方明确「不支持」的联网搜索/流式输出/fast 提示词优化）：

- **精准坐标**：点选（`图N<point>x y</point>`）/ 框选（`图N<bbox>x1 y1 x2 y2</bbox>`），坐标相对图片渲染框归一化到 0~999（左上角 0,0）；`图N` 按图片当前顺序动态计算。
- **提示词输入 = 原生 `<textarea>`，无隐藏拼接**：点选/框选会立刻把真正的坐标 token 原样写进输入框光标处，所见即所提交。
- **任意标记（涂鸦）**：画笔在图片像素上直接画可见红色标记，提交时把标记「烧录」进该图自身像素再上传。
- **多图输入（最多 10 张）**：支持跨图标注与纯文字多图融合。
- **输出规格**：分辨率仅 1K/2K、输出格式 png/jpeg、水印开关（默认不加水印）。
- **明确不实现**（官方文档标注 Seedream 5.0 Pro 不支持）：联网搜索、流式输出、`optimize_prompt_options.mode: "fast"`。

### 4.4 顶部模型切换（`MaskStudio/index.tsx`）

按 `/api/frontend-config` 返回的已启用模型渲染 Tab；点击 Tab 切换 `activeModel`：`seedream5pro` → `PointBoxPanel`，`banana2`/`banana2pro` → `RegionAnnotationPanel`，其余（`image2`）→ `MaskPaintPanel`（均用 `key={activeModel}` 强制切换时重置画布/标注状态）。

## 5. 创作台文生图链路（`taskStore.ts` 通用生图路径）

首页「创作」视图与局部编辑共用同一套任务提交/编排代码（`taskStore.ts`），但创作台不带 `maskBase64`，不会触发 `prepareMaskPipeline`。

- **提示词**：`buildPrompt()` 只透传请求体里的 `prompt`/`fixedPrompt` 原文，缺失直接在提交校验阶段（`validateTaskSubmission`）抛 `PROMPT_REQUIRED`（错误码 40005），任务都不会创建。服务端**不拼接、不内置任何业务提示词**。
- **参考图**：只有一个通用槽位（`REFERENCE_SLOT_KEY = 'main'`，`taskStore.ts`），最多 6 张（`normalizeReferenceSlotsForImages`），不区分「主商品图/场景图」等角色。智能比例（`smartAspectSource`）固定取第一张参考图。
- **历史沿革**：此前这里有一整套从「产品重拍」demo 移植保留的 Prompt 辅助体系——按 JSON 配置文件驱动的提示词模板、多参考图角色槽位、选项库（拍摄风格等）、AI「整段提示词分析」、SSAdmin 的 Prompt 编辑器/版本历史页面。2026-07-20 复查发现：其中的"整段分析"链路已被更早的一次改动（提交时强制要求 `prompt` 原文非空）变成永远不可达的死代码，模板配置也早已简化到形同虚设（生图模板就是 `"{{prompt}}"` 纯透传，参考图用途说明文案计算了但从未真正拼进请求）。已确认这套体系与「局部编辑」核心功能完全无关，且判断为过时的产品重拍时代残留后，整体下线：删除了 `config/prompts/`、`src/server/promptCatalog.ts`、`src/server/promptAnalysis.ts`、`src/server/promptTemplate.ts`、`/api/prompts/*` 路由、SSAdmin 的 Prompt 配置/版本历史页面。

## 6. 模型渠道与环境变量

渠道启停/顺序/Key 指向全部由 SSAdmin「模型渠道配置」驱动（存 `data/channel-config.json`），代码内置渠道实现：BananaRouter、API易、MtuO、百度云（GPT-Image-2 族）、火山方舟（Seedream）、DashScope/豆包（分析族）。

`.env` 关键变量（完整见 `.env.example`）：
- `SSADMIN_USER` / `SSADMIN_USER_ID` / `SSADMIN_PASSWORD`：后台登录
- `BANANA_ROUTER_API_KEY`、`APIYI_API_KEY`、`MTUO_API_KEY`、`BAIDU_API_KEY`、`ARK_API_KEY`、`DASHSCOPE_API_KEY`：各渠道 Key
- `TENCENT_SECRET_ID/KEY`、`COS_BUCKET`、`COS_REGION`、`COS_DOMAIN`：COS（结果图必须上传 COS，未配置任务会失败）

## 7. 已知待办 / 注意事项

- `COS_BUCKET=temp-1375644169/renjp` 带路径后缀，`cos.ts` 是否完全兼容待持续观察真实生图表现。
- `src/services/geminiApi.ts` 里的 `analyzeImageStyle`/`StyleAnalysisChannel`（款式分析底层调用）在第 5 节所述下线动作后已无任何调用方，但因该文件是核心生图渠道适配器、体量大且共享内部辅助函数，本次未一并清理，留作后续单独评估。
- 端到端真实生图（消耗 Key）由用户手动验证，自动化测试不发真实 API 请求。

## 8. 最近更新

- 2026-07-20 · 项目品牌与业务键统一改名：项目根目录/包名/pm2/openapi/release 产物由 product-retake(-reference) 改为 mask-editor；业务场景键 product_retake/productRetake 改为 mask_edit/maskEdit · §1 §6
- 2026-07-20 · 全项目死代码审计并清理：删除未使用文件（SSAdminLogout.tsx）、未使用导出（promptCatalog/standaloneApiConfig/promptAnalysis/providers/registry/services 若干函数）、未使用 public 资源（favicon.svg/icons.svg） · §3
- 2026-07-20 · 删除 legacy/ 旧版归档（Express + 静态页），不再保留备查副本 · §1 §3
- 2026-07-20 · 整体下线「创作台 Prompt 辅助体系」（config/prompts、promptCatalog.ts、promptAnalysis.ts、promptTemplate.ts、/api/prompts/*、SSAdmin Prompt 配置/版本历史页面）：确认其「整段提示词分析」链路已因更早的改动变成永远不可达的死代码，且与局部编辑核心功能无关，属产品重拍时代残留；taskStore.ts 改为参考图单槽位（硬编码 `main`，上限 6 张）+ 提示词原文纯透传 · §1 §5
- 2026-07-20 · 删除并重写 README.md/PROJECT.md/CHANGELOG.md，移除全部「产品重拍」措辞，准确反映当前局部编辑（mask-editor）定位 · 全部章节
