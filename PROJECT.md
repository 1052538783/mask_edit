# PROJECT.md · 三笙AI 生图工作台 mask-editor（Next.js 底座 + 局部编辑）

> 这是一份**持续更新的活文档**。目标是让任何人（或任何一次新的 AI 会话）只读这一份文档，就能理解整个项目的运作逻辑。
>
> **维护约定**：改动了 `src/`、`config/`、`scripts/`、渠道配置或环境变量等影响项目行为的内容，必须在同一次改动中同步更新本文档对应章节，并在文末「最近更新」区追加一行。纯文案/样式微调不强制。
>
> 2026-07-17 重大变更：项目底座由「原生 Node/Express + 静态页」切换为 Next.js 16 + React 19 + TypeScript（原「生图通用demo」上移为主项目）。旧版全部代码与旧版 PROJECT.md 归档于 `legacy/`，不参与运行。

---

## 1. 项目是什么

一个 Next.js 单进程应用（品牌：三笙AI），包含三大块：

1. **AI 创作工作台**（首页 `App.tsx`）：文生图/参考图生图，多模型并行、结果对比、生成记录。
2. **局部编辑**（首页侧栏「局部重绘」视图，`src/components/MaskStudio/`）：**顶部按模型切换 Tab**，不同模型编辑方式完全不同，不共用一套交互：
   - `image2` → **画笔涂抹蒙版**（`MaskPaintPanel.tsx`）：上传图片 → 画笔涂抹 → 提示词原文直发 → 服务端强制合成，**Mask 之外的像素保证逐字节零改动**；蒙版原生转发给模型做编辑引导（GPT-Image-2 支持 `mask` 参数）。
   - `banana2` / `banana2pro` → **多颜色区域标注**（`RegionAnnotationPanel.tsx` + `regionAnnotation.ts`）：多个区域各标一种颜色，分别配置移除/替换要求，模型同时参考原图与彩色标注图，服务端再按标注生成的 Mask 做严格合成。
   - `seedream5pro` → **点选 / 框选交互编辑**（`PointBoxPanel.tsx`）：点击或拖框选定编辑位置，坐标归一化（0~999）后拼进 Prompt 文本（`<point>x y</point>` / `<bbox>x1 y1 x2 y2</bbox>`），无蒙版图片、无本地强制合成，完全靠模型自身理解坐标语义。
3. **SSAdmin 运营后台**（`/SSAdmin`）：渠道、模型、定价/积分、Prompt、日志、任务管理，全部持久化在 `data/` 下的 JSON。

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

```bash
npm install
# .env 已含各渠道 Key（变量名见 .env.example）
npm run dev        # http://localhost:6767
npm run test:mask  # Mask 管线像素级回归（纯本地，不发请求）
npm run typecheck && npm run build
```

SSAdmin 本地登录：账号/密码见 `.env` 的 `SSADMIN_USER` / `SSADMIN_PASSWORD`。

## 3. 目录结构

```
src/
  App.tsx                    主工作台（创作/局部编辑/生成记录 三视图）
  components/MaskStudio/     局部编辑工作台（顶部模型 Tab 外壳 + 三套编辑面板）
    index.tsx                  Tab 外壳：按 activeModel 选择渲染哪个面板
    MaskPaintPanel.tsx          画笔蒙版面板（仅 image2，自 legacy public/app.js 移植）
    RegionAnnotationPanel.tsx   多颜色区域标注面板（banana2/banana2pro）
    regionAnnotation.ts         区域标注相关辅助逻辑
    PointBoxPanel.tsx           点选/框选面板（seedream5pro，坐标拼进 Prompt）
  components/RecordsView/    生成记录视图
  app/                       Next.js App Router（页面 + API 路由）
    task/submit, task/query  异步生图任务提交/轮询
    api/frontend-config      前端可用模型配置（后台驱动）
    api/records[/id]         生成记录
    api/uploads/reference    参考图直传 COS
    api/prompts/*            提示词目录/预览（产品重拍体系保留）
    api/ssadmin/*            后台接口（登录态 Cookie 保护）
    SSAdmin/                 运营后台页面
  server/
    taskStore.ts             任务队列 + 生图编排 + Mask 管线接入点
    mask/banana2Mask.ts      Mask 强制合成管线（prepare/finalize，像素级回归覆盖）
    config|models|pricing|logging|auth|tasks  后台配置/日志/鉴权体系
    cos.ts                   腾讯云 COS 上传
  services/
    geminiApi.ts             服务端多渠道上游调用（仅服务端运行）
    taskApi.ts               前端任务提交/轮询封装（含 maskBase64 字段）
config/prompts/              产品重拍 Prompt 配置（运营后台可编辑）
data/                        渠道/模型/定价/日志/任务 JSON 持久化（勿提交真实数据）
scripts/mask-pipeline-check.ts  Mask 管线像素级回归测试
legacy/                      旧版（Express server.js + 静态前端）整体归档，仅备查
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

### 4.x COS 上传开关（画笔蒙版 / 交互编辑面板共用，仅控制「输入图」）

两个局部编辑面板都有「提交前先把输入图传到 COS」勾选框（默认勾选）。**这个开关只影响提交给模型的输入图，不影响输出**：

- **输出（模型生成结果）永远强制走 COS**，不受任何开关控制——`taskStore.runGenerationTask` 里的 COS 上传循环是无条件执行的，未配置 COS 直接任务失败（`COS_NOT_CONFIGURED`），不会静默回退 base64。这是不可关闭的硬约束。
- **输入（提交给模型的原图/参考图）由开关控制是否先走 COS**：勾选时，客户端在调用 `submitGenerationTask` 之前先用 `uploadReferenceToCos`（复用主创作台参考图上传的同一个 `/api/uploads/reference` 接口）把图片传到 COS，拿到的 `cosUrl`/`cosKey` 随 `ecommerce[]` 条目一起提交；`taskStore.normalizeReference` 会保留这个 `cosUrl`，`buildContentPartsFromPrompt` 据此把 `sourceUrl: img.cosUrl` 写进 ContentPart——对 Seedream 等按 URL 取图的渠道，模型直接用这个 COS 链接，不再需要内联 base64。不勾选时跳过这一步，直接把 base64 内联提交（旧行为）。
- **踩过的坑**：最初把这个开关接反了——挂在了"结果要不要上传 COS"上（`useCos=false` 时跳过输出上传），被指出这不对："开关控制的应该是输入给模型的图，模型返回的结果必须始终走 COS"；同时发现开关勾选后输入图其实并没有走 COS（因为压根没有触发任何上传，只是单纯跳过了输出上传）。修正后 `useCos` 字段从 `taskStore.TaskSubmitBody` / `taskApi.ts` 请求体里整体移除（服务端不再需要感知这个开关，纯粹是两个面板各自在提交前决定要不要预先上传）。

#### ⚠️ 重要认知：勾选 COS 之后，输入图是否真的以「URL」而非 base64 发给上游模型——取决于模型的上游协议，不是我们代码能单方面决定的

这条不是本项目的代码限制，是各家上游生图 API 协议本身的能力差异。踩过一次坑（以为是 bug，实际是协议不支持）之后专门记下来，避免以后又当成 bug 去排查：

| 模型 | 上游协议 | COS 开关勾选后，真正发给上游的是 |
| --- | --- | --- |
| `seedream5pro` | 火山方舟 Seedream JSON API，`image` 字段官方就支持传 URL 字符串 | **真的是 COS URL**。链路：`taskStore.buildContentPartsFromPrompt` 写入 `sourceUrl: img.cosUrl` → `geminiApi.ts` 的 `seedreamImageInput()` 优先取 `sourceUrl`（`image.sourceUrl \|\| data:...`）。 |
| `banana2` / `banana2pro` | Gemini 兼容协议，图片字段是 `inlineData: { mimeType, data }` | **始终是 base64**，协议里根本没有"传 URL"这个字段（`geminiApi.ts` 的 `toGeminiRequestParts()` 只组装 `data`，不管 `sourceUrl`）。COS 开关在这里只影响「浏览器 → 我们自己服务器」这一段的传输体积，到「我们服务器 → 上游 Gemini 兼容渠道」这一跳，不可能是 URL。 |
| `image2` | OpenAI 风格 `images/edits`，要求 `multipart/form-data` 里塞真实文件字节 | **始终是文件字节**，同样没有 URL 参数；`geminiApi.ts` 的 `inlineDataToFile()` 即使拿到 `sourceUrl` 也是在**我们自己的服务器**上把 COS 文件下载下来再重新封装成 multipart 文件，本质上还是把字节传给上游，只是「下载」这一步从"解码 base64"换成了"抓 COS URL"。 |

一句话总结：**COS 开关能不能让"发给模型的是 URL"这件事成立，只对 Seedream 生效；banana2/banana2pro/image2 因为上游协议本身不接受 URL，COS 开关在那几个模型上只优化了浏览器到我们服务器这一段的传输量，改变不了我们服务器到上游那一跳的传输形态。** 不要在这几个模型上再去找"为什么没走 URL"的 bug——这是协议能力边界，不是代码遗漏。

### 4.2 交互编辑模式（seedream5pro，`PointBoxPanel.tsx`）

实现了 Seedream 5.0 Pro 官方文档列出的全部交互编辑能力（不含官方明确「不支持」的联网搜索/流式输出/fast 提示词优化）：

- **精准坐标**：点选（`图N<point>x y</point>`）/ 框选（`图N<bbox>x1 y1 x2 y2</bbox>`），坐标相对图片渲染框归一化到 0~999（左上角 0,0）；`图N` 按图片当前顺序动态计算（不写死编号，避免删图后错位）。
  - **提示词输入 = 原生 `<textarea>`，无隐藏拼接**：点选/框选会立刻把真正的坐标 token（如 `图1<point>321 443</point>`）原样写进输入框光标处，所见即所提交——没有占位符、没有提交时才生效的替换逻辑，`finalPrompt` 只做基础空白清理。`图N` 按标注所在图片在当前顺序里的序号算（第几张图，标注就写第几个"图N"）。
    - **踩过的两个坑**：① 最初按官方 demo 的 `appendAnnotationChip`/`walk` 思路做成 `contentEditable` + Range/Selection API 手动插入内联 chip 节点，结果在中文输入法组字过程中和浏览器的 IME 合成状态打架，出现过打字内容被吃掉/替换成别的字的问题（截图复现：输入框显示"你妍"，内部状态却是"你好"）——遂放弃 `contentEditable`，改回原生 `<textarea>`（`promptText` 受控 state，天然对任何输入法零风险）。② 又改成"占位符 `[N]` + 提交时正则替换"的中间层，被要求去掉——用户明确不需要任何隐藏拼接，标注要在输入框里直接显示成最终会提交的样子；遂再次简化为创建标注时直接把 token 文本写进光标处，`promptText` 本身就是（清理空白后的）最终 Prompt。
    - **编号**：每个标注创建时分配一个本组件实例内自增的全局序号（`annotationSeqRef`，与图片 id 计数器 `imageSeqRef` 是两套独立计数器——早前共用一套时，传一张图就会消耗一个号，导致第一个标注不是从 1 开始，也已修复），画布上的标记（点的圆点 / 框的角标）显示这个编号，纯粹作为"你点过哪里"的视觉参考。
    - **画布标记与文字不双向同步**：删除画布标记只清掉视觉标记，不会去改已经写进输入框的文字；反过来，用户在文字里增删内容也不会影响画布标记。两者创建时对齐一次（token 文本 = 标记当时的坐标+图片序号），之后各自独立、互不联动，这是"没有隐藏逻辑"的直接代价，也是符合直觉的行为。
- **任意标记（涂鸦）**：画笔在图片像素上直接画可见红色标记（非 alpha 蒙版），每张图各自一个 native 分辨率涂鸦画布（`doodleMapRef`，切换聚焦图时自动存取），提交时把标记「烧录」进该图自身像素再上传——模型据此识别标记区域编辑，不需要坐标 token。
- **多图输入（最多 10 张）**：缩略图条添加/删除/切换聚焦；支持跨图标注（如「图1 的主体放到图2 位置」）与纯文字多图融合（不加标注、仅在 Prompt 里引用图1/图2）。上限对齐官方文档（`FILE_RULES.maxFileCount` 已从 8 调到 10）。
- **输出规格**：分辨率仅 1K/2K（Pro 不支持 4K，已从选项移除）、输出格式 png/jpeg、水印开关（`watermark` 字段贯穿 `taskApi → /task/submit → taskStore → generateContentFromParts → generateSeedreamWithChannels → generateWithSeedreamChannel`，默认不加水印）。
- **提交**：`submitGenerationTask` 走普通生图路径（无 `maskBase64`），`taskStore.runGenerationTask` 不触发 `prepareMaskPipeline`，直接走 `generateSeedreamWithChannels`；无本地强制合成，模型输出即最终结果。
- **明确不实现**（官方文档标注 Seedream 5.0 Pro 不支持）：联网搜索（`tools.web_search`）、流式输出（`stream`）、`optimize_prompt_options.mode: "fast"`（Pro 仅支持 standard）。
- **明确未做**（范围裁剪，非模型限制）：自定义任意宽高像素值（方式1，如 `2048x1152`）——仅提供 1K/2K 档位（方式2），已覆盖主要场景；涂鸦标记不支持逐笔撤销，仅提供「清空本图涂鸦」。

### 4.3 顶部模型切换（`MaskStudio/index.tsx`）

按 `/api/frontend-config` 返回的已启用模型渲染 Tab；点击 Tab 切换 `activeModel`：`seedream5pro` → `PointBoxPanel`，`banana2`/`banana2pro` → `RegionAnnotationPanel`，其余（`image2`）→ `MaskPaintPanel`（均用 `key={activeModel}` 强制切换时重置画布/标注状态，模型间互不干扰）。

## 5. 模型渠道与环境变量

渠道启停/顺序/Key 指向全部由 SSAdmin「渠道管理」驱动（存 `data/channel-config.json`），代码内置渠道实现：BananaRouter、API易、MtuO、百度云（GPT-Image-2 族）、火山方舟（Seedream）、DashScope/豆包（分析族）。

`.env` 关键变量（完整见 `.env.example`）：
- `SSADMIN_USER` / `SSADMIN_USER_ID` / `SSADMIN_PASSWORD`：后台登录
- `BANANA_ROUTER_API_KEY`、`APIYI_API_KEY`、`MTUO_API_KEY`、`BAIDU_API_KEY`、`ARK_API_KEY`、`DASHSCOPE_API_KEY`：各渠道 Key
- `TENCENT_SECRET_ID/KEY`、`COS_BUCKET`、`COS_REGION`、`COS_DOMAIN`：COS（结果图必须上传 COS，未配置任务会失败）

> 2026-07-17 迁移映射：旧 `BANANAROUTER_API_KEY`→`BANANA_ROUTER_API_KEY`，旧 `BAIDU_IMAGE_API_KEY`→`BAIDU_API_KEY`；旧 `PORT`/`API_DEBUG_ENABLED`/`BANANAROUTER_MODEL` 不再使用（端口固定 6767）。

## 6. 已知待办 / 注意事项

- `COS_BUCKET=temp-1375644169/renjp` 带路径后缀，新 `cos.ts` 是否兼容待实测确认（首次真实生图时观察）。
- 「产品重拍」体系（`config/prompts/`、`api/prompts/*`、SSAdmin Prompt 后台、`promptAnalysis`）**完整保留**：局部重绘不使用它，但普通创作台/后台仍依赖；如确认不再需要可整体下线。
- 端到端真实生图（消耗 Key）由用户手动验证，自动化测试不发真实 API 请求。

## 7. 最近更新

- 2026-07-17 · 项目底座切换为 Next.js（生图通用demo上移），旧版归档 legacy/ · 全部章节
- 2026-07-17 · Mask 强制合成管线移植进 taskStore（prepare/finalize + 提交校验 + 错误码40006） · §1 §4
- 2026-07-17 · MaskStudio 涂抹编辑器 React 化并接入工作台（局部重绘视图） · §3 §4
- 2026-07-17 · 清理死代码：src/devtools、geminiApi 浏览器代理分支、next.config rewrites · §3
- 2026-07-17 · 新增 npm run test:mask 像素级回归（scripts/mask-pipeline-check.ts） · §4
- 2026-07-17 · 修复 MaskStudio 画布高度未限制导致工具栏被挤出屏幕（新增 .ms-image-layer max-height:65vh） · §4
- 2026-07-17 · 局部编辑改为顶部模型 Tab 切换：拆分 MaskPaintPanel（image2/banana2/banana2pro 画笔蒙版）+ 新增 PointBoxPanel（seedream5pro 点选/框选）；image2 额外原生转发蒙版给 GPT-Image-2（geminiApi.ts 四个子渠道 builder 加 mask 字段） · §1 §3 §4
- 2026-07-17 · PointBoxPanel 补齐 Seedream 5.0 Pro 全部交互编辑能力：任意标记（涂鸦烧录）、多图输入/跨图标注（上限10张，FILE_RULES.maxFileCount 8→10）、水印开关（贯穿 geminiApi/taskStore/taskApi）、分辨率档位收窄为 1K/2K、输出格式 png/jpeg 可选 · §4
- 2026-07-17 · PointBoxPanel 提示词框改为 contentEditable，标注变成带编号（画布标记与内联 chip 同编号）的内联 token、可与文字任意混排，对齐官方 demo 的 appendAnnotationChip/walk 交互；删除三处同步（画布/chip/输入框直接编辑） · §4
- 2026-07-17 · 修复 contentEditable 提示词框与中文输入法冲突导致打字内容被吃掉/替换的 bug：改回原生 textarea + 纯文本占位符 `[N]`（提交时正则替换成坐标 token），彻底不碰 Range/Selection API · §4
- 2026-07-17 · 修复 PointBoxPanel 标注编号不从 1 开始的 bug：图片 id 和标注编号原来共用一个计数器，传图会白白消耗号段；拆成 annotationSeqRef / imageSeqRef 两套独立计数器 · §4
- 2026-07-17 · PointBoxPanel 提示词去掉「占位符 [N] + 提交时替换」的隐藏拼接层：标注创建时直接把真正的坐标 token 写进输入框光标处，所见即所提交；画布标记与文字创建时对齐一次后各自独立，不再双向同步 · §4
- 2026-07-17 · 局部编辑两个面板新增「使用 COS 上传结果图」开关（默认开）：关闭时跳过 COS 上传，结果以 base64 直接返回，字段贯穿 taskApi → /task/submit → taskStore · §4
- 2026-07-17 · 修正 COS 开关语义：改为只控制「提交给模型的输入图」是否先经 COS（客户端 uploadReferenceToCos，勾选后带 cosUrl 提交），输出结果改回无条件强制走 COS；taskStore/taskApi 的 useCos 字段整体移除（服务端不再需要感知） · §4
- 2026-07-20 · 项目品牌与业务键统一改名：项目根目录/包名/pm2/openapi/release 产物由 product-retake(-reference) 改为 mask-editor；业务场景键 product_retake/productRetake 改为 mask_edit/maskEdit（含 config/prompts、data/prompt-history 配套文件改名，LogsViewer 保留对历史日志值的兼容展示） · §1 §4
- 2026-07-17 · 沉淀重要认知：COS 开关勾选后是否真发 URL 给上游取决于模型协议（仅 seedream5pro 支持；banana2/banana2pro/image2 上游协议不接受 URL，只能传 base64/文件字节），补充能力矩阵表；同步修正 banana2/banana2pro 已改用 RegionAnnotationPanel 而非 MaskPaintPanel 的过时描述 · §1 §3 §4
