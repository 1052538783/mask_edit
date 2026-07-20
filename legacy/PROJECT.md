# PROJECT.md · 多渠道 Mask 局部编辑 Demo 全项目说明

> 这是一份**持续更新的活文档**。它的目标是让任何人（或任何一次新的 AI 会话）只读这一份文档，就能理解整个项目的运作逻辑，不必重新通读全部源码。
>
> **维护约定**：只要改动了 `server.js`、`lib/`、`public/`、`scripts/`、渠道配置或环境变量等影响项目行为的内容，就必须在同一次改动中同步更新本文档对应章节，并在文末「最近更新」区追加一行记录。纯文案/样式微调、临时调试代码不强制要求更新。

---

## 1. 项目是什么

一个**前后端分离职责、但可用单个 Node.js 进程运行**的图片局部重绘 Demo（品牌：三笙AI）：

- 用户在浏览器里上传一张图片，用画笔涂抹出"希望模型修改的区域"（Mask）；
- 浏览器把原图 + Mask（都是同尺寸 PNG）+ 提示词发给 Node.js 后端；
- 后端集中保管各渠道 API Key，按用户选择的模型渠道（BananaRouter / 百度 VOD / Banana 2 / Seedream 5.0 Pro）转发请求；
- 对于原生不支持 mask 参数的渠道（Banana 2、Seedream），后端会在拿到模型结果后，**用原始 Mask 强制合成**，确保 Mask 之外的像素不被模型污染；
- 页面上有一个"API 请求检查器"调试面板，展示脱敏后的真实请求、参数、响应和中间产物图片，方便排查渠道行为。

一句话概括数据流：

```
浏览器（画 Mask，可选上传参考图）→ POST /api/edit（image + mask + prompt + provider + 可选 reference）
  → Node.js 校验 PNG/Alpha → 按渠道分发请求 → （Banana2/Seedream 时）服务端强制合成
  → 返回结果图 → 浏览器展示对比 + 调试信息
```

从 2026-07-15 起，还支持上传一张**参考图**（实验功能，见第 8 节），让模型尝试把参考图的内容/风格融合进 Mask 编辑区域；四个渠道都已接入，具体效果需要用户自行实测判断。

## 2. 快速运行

详细步骤见 `README.md`；这里只列最短路径：

```bash
npm install
cp .env.example .env   # 填入至少一个渠道的 API Key
npm run dev             # 修改 server.js / lib / .env 会自动重启
```

浏览器打开 <http://localhost:3000>，右上角"设置"可按浏览器切换模型渠道（只影响当前浏览器，不改服务端环境变量）。

## 3. 整体架构

```
┌─────────────────────────── 浏览器 (public/) ───────────────────────────┐
│ index.html 页面结构                                                    │
│ app.js：5 层 Canvas 编辑 Mask、渠道设置、Mask 预览、调试面板、提交表单     │
└───────────────────────────────┬────────────────────────────────────────┘
                                 │ POST /api/edit  (multipart/form-data)
                                 │ image, mask, prompt, quality, provider,
                                 │ 可选 reference（第 8 节），
                                 │ banana2ImageSize / banana2AlphaThreshold
┌────────────────────────────────▼───────────────────────────────────────┐
│ server.js (Express)                                                    │
│  1. multer 接收 image/mask 两个必需 PNG 文件 + 可选 reference（内存存储， │
│     单文件 ≤50MB）                                                      │
│  2. inspectUploadPair()：手写 PNG 头解析 + zlib inflate 还原 alpha 通道， │
│     校验原图/Mask 同尺寸、Mask 必须 8-bit RGBA、必须存在透明编辑区域       │
│  3. 按 providerConfigs 里的 provider.transport 分四条路径：              │
│     - openai-sdk        → BananaRouter（OpenAI 兼容 SDK）               │
│     - baidu-native       → 百度 VOD（原生 multipart 接口）               │
│     - gemini-native-mask-pipeline → Banana 2（见第 6 节专门管线）        │
│     - seedream-native-mask-pipeline → Seedream（JSON + 服务端合成）      │
│  4. addDebugRequest() 记录请求快照（内存 Map，最多 5 条，进程重启即清空）  │
│  5. 结果图上传腾讯云 COS（见 5.7 节），不经服务器带宽回传给浏览器          │
│  6. 统一错误处理中间件，把渠道错误/校验错误映射成合适的 HTTP 状态码        │
└───────────────────────────────┬───────────────────────────────────────┘
                                 │ 返回 { cosUrl, key, provider, model, debugId, ... }
                                 ▼
                        浏览器直接从 COS 加载结果图 + 拉取调试日志
```

关键源文件：

| 文件 | 职责 |
| --- | --- |
| `server.js` | Express 路由、渠道配置、PNG/Alpha 校验、Debug 日志、渠道请求分发 |
| `lib/banana2-mask.js` | 服务端蒙版管线的裁剪与最终像素合成逻辑（Banana 2、Seedream 共用） |
| `lib/seedream.js` | Seedream 输入校验、编辑提示词、JSON 请求体和响应图片提取 |
| `lib/cos-upload.js` | 生成结果图上传腾讯云 COS，返回可直接访问的 URL（见 5.7 节） |
| `public/index.html` | 页面结构、两个 `<dialog>`（Mask 预览 / 设置渠道） |
| `public/app.js` | 前端全部交互逻辑：Canvas 编辑、渠道切换、提交、调试面板渲染 |
| `public/styles.css` | 样式（未在本文档展开，纯视觉不影响逻辑） |
| `scripts/banana2-pipeline-check.mjs` | Banana 2 管线的像素级回归测试 |
| `scripts/seedream-pipeline-check.mjs` | Seedream JSON 协议与严格 Mask 合成回归测试 |
| `scripts/baidu-channel-probe.mjs` | 百度渠道探针，验证文档未列出但实测可用的 `mask` 参数 |

## 4. 前端逻辑详解（`public/app.js` + `index.html`）

### 4.0 页面布局（对齐 `my/UI/UI设计.html` 设计规范）

- **App bar**：品牌 + 模式切换导航（`.mode-switch`，见 12.5 节）+ 渠道状态胶囊（`#apiStatus`，点击打开渠道设置）+ 主题切换 + "API 日志"（打开调试抽屉）+ 设置。
- **工作台**（`.workspace`）：按设计规范的 ToolWorkspaceLayout——左侧 400px 固定参数栏（`.sidebar`，sticky，含渠道选择、提示词、参考图、质量、服务端蒙版管线选项、生成按钮），右侧自适应主区（`.main-col`，画布卡片 + 生成后出现的结果卡）。窄屏（≤1080px）时单列堆叠且画布在前。
- 字号体系：正文/输入 14px、标签 13px、辅助说明 12px（对应设计规范的 0.875/0.8125/0.75rem）。

### 4.1 五层 Canvas

前端维护 5 个 Canvas，职责严格分离（`README.md` 中也有描述，这里补充实现细节）：

1. **`imageCanvas`**：加载用户图片后画上去的原图，尺寸 = 图片原始像素尺寸。也是最终导出给后端的"原图 PNG"来源。
2. **`selectionCanvas`**：叠在 `imageCanvas` 上层，只用于给用户看的半透明红色涂抹可视化（`rgba(255, 67, 42, 0.58)`），不参与上传。
3. **`maskBaseCanvas`**（离屏，不在 DOM 里）：每次载入新图片时由 `resetSelection()` 生成——复制原图 RGB，但把所有像素的 alpha 强制设为 255。它是"保留区"的兜底底图，擦除笔刷时会从这里取像素"画回去"。
4. **`maskCanvas`**（离屏）：真正提交给后端的 Mask。初始等于 `maskBaseCanvas`（全 alpha=255，即"全部保留"）。画笔模式下用 `globalCompositeOperation = "destination-out"` 把涂抹处挖成 alpha=0（"要编辑"）；擦除模式下用 `source-over` 以 `maskBaseCanvas` 为纹理画回不透明。
5. **`maskPreviewCanvas`** + 离屏 `maskWhiteOverlayCanvas`：仅用于"预览当前 Mask"弹窗——先画原图，再按 `maskCanvas` 的 alpha 反向叠加白色（`alpha = 255 - maskAlpha`），让用户直观看到"白色 = 待编辑区"。不影响下载/上传的真实 Mask。

**Alpha 语义**（贯穿全项目）：Mask 中 **alpha=255 表示保留**，**alpha 越接近 0 表示越希望模型编辑**。

核心画线逻辑（`drawLine()`，`app.js:648`）同时在 `selectionCanvas`（可视化）和 `maskCanvas`（真实数据）上各画一笔，两者的合成模式相反，保证视觉与数据一致。

### 4.2 交互功能

- **画笔/擦除模式切换**（`paintButton` / `eraseButton`）、笔刷粗细（`brushSize`，8~180px，按 Canvas 与显示尺寸的缩放比换算实际线宽）。
- **笔刷光标**（`#brushCursor`）：悬停画布时显示一个与笔刷同直径的圆圈跟随指针（擦除模式为虚线圈），画布本身 `cursor: none`；触摸设备不显示。
- **撤销/重做栈**（`undoStack` / `redoStack`，上限 `maxUndoSteps = 20`）：每次落笔前 `saveUndoState()` 把 `selectionCanvas` 和 `maskCanvas` 的 `ImageData` 整份存起来并清空重做栈；`undo()`/`redo()` 在两个栈间互相搬运（`captureCanvasState()`/`restoreCanvasState()`）。
- **键盘快捷键**（输入框聚焦或弹窗打开时不触发）：`B` 标记 / `E` 擦除 / `[` `]` 步进 8px 调整笔刷 / `⌘Z` 撤销 / `⇧⌘Z` 重做。
- **粘贴上传**：`⌘V` 粘贴剪贴板图片直接载入为原图（焦点在文本框时不拦截）。
- **清空**：回到"全保留"状态（等价于重新画一次 `maskBaseCanvas`）。
- **Mask 预览弹窗**（`previewMaskButton` → `maskPreviewDialog`）：调用 `analyzeMask()` 遍历一次 `maskCanvas` 像素，统计透明/半透明/不透明像素数、编辑区域占比、编辑区域坐标包围盒，同时生成白色叠加层。弹窗内可以直接下载真实 `mask.png`（`downloadMaskButton`）。

### 4.3 渠道设置

- `checkApiStatus()` 启动时调用 `GET /api/status`，拿到 `providers` 列表和服务端默认渠道。
- 用户选择的渠道存在 `localStorage`（key: `sansheng-mask-provider`），只影响当前浏览器，每次提交时作为 `provider` 字段随请求发送，**不修改服务端环境变量**。
- 主题（亮/暗）同样存在 `localStorage`（key: `sansheng-mask-theme`）。
- 选中带 `capabilities.syntheticMask=true` 的渠道（Banana 2 或 Seedream）时，`applyProviderSelection()` 会显示 `#banana2Options` 服务端蒙版面板，并用 `capabilities.pipelineDefaults` 回填 Alpha 阈值、输出分辨率默认值；Seedream 会额外禁用 4K。**"局部裁剪""边缘模式""输出比例"这三项曾经存在的配置在 2026-07-16 被用户明确要求去掉**（见 8.7 节），现在面板里只剩 Alpha 阈值和输出分辨率两个可调项。
- 生成质量下拉框（`quality`）会根据渠道支持的 `qualities` 数组禁用不支持的选项（`updateQualityOptions()`）。

### 4.4 提交流程（`form` 的 `submit` 事件，`app.js:751` 附近）

1. 前置校验：必须已加载图片、必须涂抹过（`selectionChanged`）、必须填提示词。
2. `imageCanvas` 和 `maskCanvas` 分别导出为 PNG Blob（`canvasToBlob`）；若上传过参考图（`referenceLoaded`），`referenceCanvas` 同样导出为 PNG Blob。
3. 组装 `FormData`：`image`、`mask`、`prompt`、`quality`、`provider`；有参考图时追加 `reference`（见第 8 节）；服务端蒙版渠道追加 `banana2ImageSize` / `banana2AlphaThreshold`。
4. 生成期间每秒刷新一次 `formMessage` 显示"已等待 N 秒"（`elapsedTimer`），完成消息里带总耗时。
5. `POST /api/edit`，成功后取响应里的 `data.cosUrl`（COS 图片地址，见 5.7 节）显示结果卡并**滚动到结果卡**；失败则自动打开 API 请求检查器抽屉，并把错误信息（含渠道 `requestId`）显示在 `formMessage`。
6. 无论成功失败，只要响应里带 `debugId`，都会调用 `loadDebugRequests(debugId)` 刷新调试面板（成功时静默刷新，不抢占滚动位置）。

### 4.4.1 结果对比与迭代编辑

- **滑块对比**（`#compareSlider`）：`beforeImage` 平铺在底层，`resultImage` 放在 `.compare-after` 绝对定位层里，用 `clip-path: inset(0 0 0 var(--compare-pos))` 按百分比裁剪；一个透明的全尺寸 `range` 输入（`#compareRange`）覆盖在最上层接收拖动，`input` 事件更新 `--compare-pos` 与分割线位置。每次新结果出来时重置回 50%。`resultImage.src`/`downloadButton.href` 现在都是 COS URL，不再是 base64 data URL。
- **用结果继续编辑**（`#continueEditButton`）：把 `resultImage` 当前的 COS URL 重新载入为原图（复用 `applySourceImage()`，与文件上传共用同一套"图片 → 三层 Canvas 初始化"逻辑），隐藏结果卡并滚回画布，支持多轮迭代修改。**这一步依赖 COS 图片能被跨域读取**：`new Image()` 设置了 `crossOrigin = "anonymous"`，如果 COS 存储桶没有在控制台开启 CORS，图片加载会直接失败并给出提示（而不是加载成功后在 `canvas.toDataURL()` 时才报 `SecurityError`）——仅展示 `<img>` 不受此限制，只有画进 Canvas 再导出才需要 CORS。

### 4.5 API 请求检查器（右侧 Sheet 抽屉）

调试面板不再是页面底部常驻卡片，而是**从右侧滑出的抽屉**（`#apiDebugCard.drawer` + 遮罩 `#debugOverlay`，宽 min(600px, 94vw)）：

- **打开时机**：App bar"API 日志"按钮手动打开；`/api/edit` 失败且带 `debugId` 时自动打开。关闭：Esc / 点击遮罩 / 关闭按钮。`API_DEBUG_ENABLED=false` 时"API 日志"按钮整体隐藏。
- **内部结构**：状态徽章（成功/失败/请求中）→ 历史请求下拉 + 刷新 → 元信息（接口/方法/耗时/Request ID，等宽字体）→ **五个标签页**（`switchDebugTab()`，`data-tab` 驱动）：
  - `处理流程`（**默认打开的标签页**）：见 4.5.1，服务端蒙版管线每一步的具体数值都摊开显示，不允许存在只有代码里才能看到的隐藏步骤；
  - `图片资产`：最多五张图（source / mask / reference / rawOutput / output），**无内容的项整体隐藏**（`setDebugAsset()` 同时切换 figure 的 hidden）；单张图最大展示到 460px 高、保持原始宽高比（不再强制挤进正方形缩略图），"查看大图"链接在新标签页打开原始分辨率图片（不再触发文件下载）；
  - `请求参数`：脱敏后的 headers/fields/files/校验结果 JSON；
  - `渠道响应`：响应或错误 JSON；
  - `cURL`：等价 curl 命令（从请求参数 JSON 中独立拆出，`#debugCurl`）。
- 数据来源不变：`GET /api/debug/requests`（列表）与 `GET /api/debug/requests/:id`（详情）驱动渲染（`renderDebugEntry()`），资源图通过 `/api/debug/requests/:id/:asset` 按需拉取并加时间戳防缓存。

### 4.5.1 「处理流程」标签页 —— 透明度是硬性要求

用户明确反馈过"非常讨厌黑盒系统，禁止背着我做一些悄咪咪的逻辑处理"。这条标签页是这条原则的具体落实：把服务端蒙版管线（Banana 2 / Seedream，见 5.7 节）从"分析 Mask"到"最终合成"的每一步都渲染成带编号的步骤列表（`renderPipelineSteps()`），每一步都带具体数字，不是抽象描述：

1. **分析 Mask**：原图尺寸、Alpha 阈值、编辑像素数与占比、编辑区域包围盒（`editBounds`，纯 Mask 范围）；
2. **发送给模型**：始终是完整原图（不裁剪，2026-07-16 起固定行为，见 8.7 节）、是否带参考图、目标宽高比/分辨率；
3. **模型返回原始结果**：`raw-output.png` 的实际尺寸——明确标注"此时还没有做任何合成，Mask 外的内容也可能被模型改动过"；
4. **缩放对齐**：模型返回尺寸如果和原图尺寸不一致，会用 `resizeBilinear()` 缩放，这一步用橙色高亮（`.pipeline-step.warn`）明确提示"可能带来轻微画质损失"；尺寸一致则明确说"跳过缩放，画质无损失"；
5. **合成回原图**：`output.png` 是怎么来的——始终严格模式（固定行为，见 8.7 节），"只有 Mask 精确标记的像素才替换，其余每一个字节都强制保留"。

对于原生支持 mask 的渠道（BananaRouter / 百度），这里只有一步："原生 Mask，原样直传"，明确说明服务器不做任何裁剪/缩放/合成。

数据来源：请求阶段就已算出的 `entry.request.fields.mask_pipeline`（`buildRequestMaskPipelineFields()`，即使请求最终失败也能看到算到哪一步）+ 响应阶段的 `entry.response.body.pipeline`（`buildPipelineMetadata()`，两处共享同一套字段命名，都在 `server.js`）。`lib/banana2-mask.js` 的 `prepareBanana2Inputs()` 相应新增了 `editBounds`（纯 Mask 包围盒）和 `originalSize`（原图尺寸）两个返回字段，专门为了让这个标签页能拿到数据，不是管线本身需要。

## 5. 后端逻辑详解（`server.js`）

### 5.1 渠道配置 `providerConfigs`

一个 `Map`，key 为渠道 id，四个渠道：

| id | name | transport | 说明 |
| --- | --- | --- | --- |
| `bananarouter` | BananaRouter | `openai-sdk` | OpenAI 兼容接口，用官方 `openai` SDK 的 `client.images.edit()`，原生支持 `mask` |
| `baidu` | 百度 VOD | `baidu-native` | 原生 multipart 接口，字段名是 `image[]`；`mask` 是文档未列出但实测可用（见 `scripts/baidu-channel-probe.mjs`） |
| `banana2` | Banana 2 | `gemini-native-mask-pipeline` | Gemini 原生 `generateContent`，没有 mask 参数，靠第 6 节的自建管线兜底 |
| `seedream` | Seedream 5.0 Pro | `seedream-native-mask-pipeline` | 火山方舟 `/images/generations` JSON 接口，没有 mask 参数，复用第 6 节的裁剪/合成核心 |

每个渠道配置对象包含：`apiKey`（从对应环境变量读取）、`keyName`（报错时提示用户去配哪个变量）、`baseURL`、`model`、`transport`、`imageField`（发给上游时图片字段名，仅用于展示/日志）、`qualities`（支持的质量档位数组）、`note`；Banana 2 额外有 `endpoint`（可选完整覆盖）；Banana 2 与 Seedream 都有 `timeoutMs`、`defaults` 蒙版管线参数。

**默认渠道选取逻辑**：`IMAGE_PROVIDER` 环境变量指定的渠道，若该渠道未配置 Key，则自动退化到"第一个已配置 Key 的渠道"（`effectiveDefaultProviderId`，`server.js:95`）。

**Banana 2 的 Key 兜底**：`BANANA2_API_KEY` 未设置时复用 `BANANAROUTER_API_KEY`（同一个 BananaRouter 账号通常两个模型都能用）。

**Seedream 的 Key 兜底**：优先使用 `SEEDREAM_API_KEY`，未设置时复用火山方舟通用的 `ARK_API_KEY`。

### 5.2 上传与校验

- `multer`：内存存储，最多 3 个文件（`image`/`mask` 必需，`reference` 可选，见第 8 节），单文件 ≤ 50MB，`fileFilter` 强制 `mimetype === "image/png"`。
- `inspectPng()`：手写解析 PNG 文件头（签名、宽高、位深、colorType），不依赖第三方库对上传文件做"轻量"校验。
- `analyzeRgbaAlpha()`：对 Mask 额外做重量级校验——手动解析 IDAT 数据块、`zlib.inflateSync` 解压，并按 PNG 的 4 种预测滤波器（None/Sub/Up/Average/Paeth 对应 filter 0~4）逐字节还原真实像素值，统计透明/半透明/不透明像素数量与编辑区域包围盒。这段代码是**不依赖 pngjs 的独立实现**，专门用于 `server.js` 的请求入口早期校验（`lib/banana2-mask.js` 里另有一套基于 `pngjs` 的解析，用于 Banana 2/Seedream 的像素裁剪和合成）。
- `maskValidationError()` 依次检查：两个文件都是合法 PNG → 原图与 Mask 尺寸一致 → Mask 必须是 8-bit RGBA（colorType 6）→ Mask 必须存在 alpha<255 的像素（否则没有可编辑区域）。任一失败直接返回 400，不会发给上游渠道。

### 5.3 `POST /api/edit` 主流程

1. 取出 `image`/`mask`/`prompt`/`quality`/`provider`，做基础存在性校验。
2. `normalizeQuality()`：请求的质量档位若不在渠道支持列表里，退化为 `medium`（若渠道也不支持 medium，退化为该渠道支持列表的第一个）。
3. `inspectUploadPair()` + `maskValidationError()`：见 5.2。
4. `outputSizeForProvider()`：目前只有百度渠道会按图片实际宽高拼一个 `size` 参数（要求 16 的倍数、总像素在 640K~8.3M 之间、长宽比 ≤3，否则用渠道默认尺寸）。
5. 若渠道是 `banana2` 或 `seedream`：调用 `normalizeBanana2Options()` 归一化前端传来的服务端蒙版参数，再调用 `prepareBanana2Inputs()` 完成编辑区计算与裁剪。`effectivePrompt` 直接等于用户输入的 `prompt`，不做任何拼接改写（见第 8.6 节）。Seedream 还按文档校验单图 ≤30MB、≤3600 万像素、宽高比 1:16~16:1。
6. `addDebugRequest()`：记录本次请求快照（含渠道特定的 headers/fields/等价 curl），加入 `debugRequests` Map，超过 5 条时淘汰最旧的一条。
7. `editWithProvider()`：按 `transport` 分发实际的上游请求（见 5.4）。
8. 成功：把结果写回 debug 日志（`status: "success"`、响应摘要、耗时、原始输出图/最终输出图资源），并把 `{ image, provider, model, requestId, debugId }` 返回给前端。
9. 失败：捕获异常，把 `status`/`message`/`type`/`code`/`param` 等信息写回 debug 日志，`next(error)` 交给统一错误处理中间件。

### 5.4 `editWithProvider()` 四条路径

- **`gemini-native-mask-pipeline`（Banana 2）**：手动 `fetch()` POST 到 `{baseURL}/v1beta/models/{model}:generateContent`（或 `BANANA2_ENDPOINT` 覆盖），body 是 Gemini 原生的 `contents/parts` 结构（文本 prompt + 裁剪原图 inlineData + 可选参考图 inlineData），`generationConfig.responseModalities: ["IMAGE"]`。不会生成或发送额外的区域图层。拿到结果后用 `extractBanana2Image()` 从 `candidates[].content.parts[].inlineData` 里找第一张图片，再用 `finalizeBanana2Output()` 强制合成回最终结果。超时用 `AbortSignal.timeout(providerConfig.timeoutMs)`（默认 360s）。
- **`seedream-native-mask-pipeline`（Seedream 5.0 Pro）**：手动 `fetch()` POST 到 `{baseURL}/images/generations`。请求是 JSON：`model`、`prompt`（用户原文，未改写）、`image`（裁剪原图副本；有参考图时为 `[原图, 参考图]`）、`size`（1K/2K）、`response_format: "b64_json"`、`output_format: "png"`、`watermark: false`。请求中没有 `mask` 字段。曾经的 `sequential_image_generation: "disabled"` 参数已删除——2026-07-16 实测发现当前 `doubao-seedream-5-0-pro-260628` 模型不支持这个参数，传了会直接 400，这是这次一并修复的一个独立 bug，与提示词改写无关。返回 PNG 经 `extractSeedreamImage()` 提取后复用 `finalizeBanana2Output()` 强制合成。
- **`openai-sdk`（BananaRouter）**：用 `openai` 包的 `client.images.edit()`，把 `mask` 通过 `toFile()` 包装成 `multipart/form-data`；`image` 无参考图时是单文件，有参考图时是 `[原图文件, 参考图文件]` 数组（OpenAI 规范：mask 作用于数组第一张），`response_format: "b64_json"`。
- **`baidu-native`（百度 VOD）**：手动拼 `FormData`（`model`/`prompt`/`n`/`quality`/`size?`/`imageField`/`mask`），有参考图时在主图之后再 `append` 一个同名 `imageField`（如 `image[]`）条目，`fetch()` POST 到 `{baseURL}/images/edits`，超时 240s。

四条路径是否接受参考图、参考图接入方式的调研依据见第 8 节。

### 5.5 Debug 日志系统

- 纯内存 `Map`（`debugRequests`），**不落盘**，进程重启即清空。
- 每条记录最多保留 5 条（`maxDebugRequests`），单个资源图超过 25MB（`maxDebugAssetBytes`）不缓存预览。
- `API_DEBUG_ENABLED`（默认 `true`）控制是否启用；关闭后 `/api/debug/*` 全部返回 404。
- Authorization 头在日志里永远显示为 `Bearer [REDACTED]`，不会泄露真实 Key。

### 5.6 统一错误处理中间件

- `multer.MulterError`：文件超限等，映射成 400。
- 其余错误：优先用 `error.status`；否则若 `error.stage` 是 `"输入解析"`、`"输入校验"` 或 `"蒙版校验"` → 400；有 `error.stage` 但不是这些输入类错误 → 502；都没有 → 500。
- 响应体统一包含 `error`（人类可读消息）、`requestId`（上游渠道的请求 ID，便于对接渠道方排查）、`debugId`（对应本地调试日志条目）。

### 5.7 结果图上传到腾讯云 COS（`lib/cos-upload.js`）

**背景**：Demo 部署在服务器上时，生成结果图若继续走"编码 base64 塞进 JSON 响应"的老路径，图片流量会完全占用服务器自己的公网带宽，加载很慢。现在改为：生成成功后服务端把结果图上传到腾讯云 COS，接口只返回 COS 的图片 URL，浏览器直接从 COS/CDN 拉图，不再经过 Node 进程中转。

- **强制前置检查**：`/api/edit` 里在检查完 `providerConfig.apiKey` 之后，紧接着检查 `cosConfigured`。**未配置或格式非法都会直接返回 500，在真正调用模型渠道之前就拦截**，不会浪费一次生成调用，也**不会静默退化成 base64**——这是与用户明确确认过的行为，不做兜底降级。
- **上传时机**：`editWithProvider()` 成功返回、且确认 `output.b64_json` 存在之后，`Buffer.from(output.b64_json, "base64")` 得到最终结果图的 Buffer，调用 `uploadImageToCos(outputBuffer, { downloadFilename: "image-mask-result.png" })`。当前四个 transport 都产出 `b64_json`；Seedream 请求端显式指定该返回格式。若未来某渠道只返回 `output.url`，会直接抛错而不会把短期外链透传给前端。
- **`lib/cos-upload.js` 关键实现**：
  - `splitBucket(rawValue)` + `cosConfigError`：腾讯云存储桶名称本身不允许包含 `/`，必须是 `名称-APPID` 格式（`BUCKET_FORMAT = /^[a-z0-9][a-z0-9-]*-\d+$/`）。`COS_BUCKET` 支持写成 `桶名-APPID/子路径` ——`/` 之后的部分会被当作对象 Key 前缀（`keyPrefix`），不传给 COS SDK 当桶名。四个变量全空视为"功能未启用"（`cosConfigured=false` 但不报错）；只要有一个非空但整体不完整、或桶名格式不对，都会生成具体的 `cosConfigError` 文案（例如"COS_BUCKET 中的存储桶名称 ... 格式不正确"），这个错误信息会原样透传给 `/api/edit` 的 500 响应，而不是让 COS SDK 自己那句英文报错（`Bucket should format as "test-1250000000".`）直接漏到用户面前。**教训**：早期实现只检查四个变量"是否非空"，没检查桶名格式是否合法，导致格式错误要等到生成成功、真正调用 `putObject` 时才会被 COS SDK 拒绝——等于白白浪费一次已经付费的生成调用；现在格式校验和"是否配置"校验合并成同一个前置检查，一次性拦住。
  - `buildKey(extension)`：生成对象路径 `{keyPrefix ? keyPrefix + "/" : ""}generated/YYYY/MM/DD/{Date.now()}-{8字节随机hex}.png`。
  - `buildUrl(key)`：配置了 `COS_DOMAIN` 时用自定义域名/CDN 域名拼 URL，否则用 COS 默认域名 `https://{Bucket}.cos.{Region}.myqcloud.com/{key}`（这里的 `Bucket` 是 `splitBucket` 拆出来的纯桶名，不含子路径）。
  - `uploadImageToCos(buffer, { extension, contentType, downloadFilename })`：调用 `cos.putObject()`（回调包一层 Promise）。传入 `downloadFilename` 时会通过 SDK 的 `ContentDisposition` 参数在对象上设置 `Content-Disposition: attachment; filename="..."` 响应头——因为 `<a download>` 属性对跨域链接不可靠，改由 COS 对象自带的响应头保证点击"下载 PNG"时确实触发下载（`<img>` 内嵌展示不受这个头影响，仍正常显示）。上传失败时抛出 `status=502` 的错误（带上 COS 返回的 `code`/`RequestId`），被 `/api/edit` 的统一 `try/catch` 捕获、写入 debug 日志、交给错误中间件——**不静默失败**。
- **响应结构变化**：成功时 `response.json()` 不再包含 `image: data:image/png;base64,...`，改为：
  ```json
  { "cosUrl": "...", "key": "generated/2026/07/15/....png", "provider": "...", "providerId": "...", "model": "...", "requestId": "...", "debugId": "..." }
  ```
- **Debug 日志**：成功时 `debugEntry.response.cos = { cosUrl, key }`，在调试抽屉"渠道响应"标签页可见；`debugEntry.assets.output` 仍然存本地 buffer 供调试抽屉预览（调试通道本身不接入 COS，见 5.5 节，属于低频开发期功能，不在这次"降低生产带宽"的范围内）。
- **启动日志**：`app.listen` 回调追加一行 `COS storage: configured` / `missing (...)`，与现有渠道状态日志风格一致。
- **CORS 是手动的基础设施配置，代码不会自动开启**：`uploadImageToCos` 只负责把对象传上去，**不会**调用 `putBucketCors` 之类的接口去改桶级 CORS 策略——那是共享基础设施的变更，需要用户自己去腾讯云控制台"安全管理 → 跨域访问 CORS 设置"里加一条规则，允许该 demo 的来源访问，否则"用结果继续编辑"功能会失败（见 4.4.1 节）。

## 6. 服务端蒙版管线详解（`lib/banana2-mask.js` + `lib/seedream.js`）

### 6.1 为什么需要这套管线

Banana 2 与 Seedream 5.0 Pro 都**没有原生 mask 参数**——无法像 OpenAI/百度那样直接把"要编辑的区域"传给模型。这套管线不把额外的区域图层发送给模型，而是在服务端完成区域计算和最终合成：

1. **完整输入**：始终把完整原图发送给模型，不做局部裁剪（2026-07-16 起固定行为，见 8.7 节）；Mask 本身不会发送给 Banana 2 或 Seedream。
2. **文本编辑**：`buildBanana2Prompt()`/`buildSeedreamPrompt()` 原样返回用户输入的提示词，不做任何拼接改写（见 8.6 节）。
3. **像素级强制约束**：服务端最终用**原始 Mask** 把模型输出合成回原图，Mask 之外的字节始终完全不动（严格模式，固定行为）。

### 6.2 处理步骤（对应 `prepareBanana2Inputs()` → 请求 → `finalizeBanana2Output()`）

```
原图 PNG + Mask PNG
   │  按 alphaThreshold 判定每个像素是否"要编辑"（mask alpha ≤ 阈值 → 编辑）
   ▼
editMask（与原图同尺寸的 0/1 数组）+ 编辑区域包围盒 editBounds
   │  crop 固定等于整张原图（不再有局部裁剪分支，见 8.7 节）
   ▼
sourceCropBuffer（原图重新编码后的完整副本）
   │  作为唯一必需的 inlineData 图片，随 buildBanana2Prompt()/buildSeedreamPrompt() 原样返回的用户提示词发给模型
   │  若用户上传参考图，再追加一张 reference inlineData
   ▼
模型返回一张图（分辨率由 imageSize/aspectRatio 决定，不一定等于原图尺寸）
   │  resizeBilinear() 双线性缩放回 crop.width × crop.height（即原图尺寸）
   ▼
finalizeBanana2Output()：
   只把 editMask 为 1 的像素的 RGB 替换成模型结果，alpha 沿用原图；
   Mask 之外的字节自始至终未被写入（可验证"字节级不变"，永远严格模式）
   ▼
最终结果 PNG（与原图同尺寸）
```

### 6.3 关键函数

| 函数 | 作用 |
| --- | --- |
| `normalizeBanana2Options()` | 归一化 `alphaThreshold`/`imageSize` 两个参数，缺省时落回渠道 `.env` 默认值（2026-07-16 起只剩这两个，见 8.7 节） |
| `prepareBanana2Inputs()` | 解码 PNG → 算编辑区包围盒 → 重新编码完整原图，返回 `prepared` 对象供后续复用 |
| `nearestAspectRatio()` | 根据**原图实际宽高比**，从 10 个预设比例（1:1、2:3、3:2、3:4、4:3、4:5、5:4、9:16、16:9、21:9）里选最接近的一个，结果永远用于请求（不再支持用户手动指定其他比例） |
| `buildBanana2Prompt(userPrompt)` | **原样返回 `userPrompt`，不做任何拼接/改写**（用户明确要求过不要替他写提示词，见第 8.6 节） |
| `extractBanana2Image()` | 从 Gemini 响应的 `candidates[].content.parts[]` 里提取第一张 `inlineData` 图片；找不到时把 `finishReason`/`blockReason` 一起报错，方便定位是被安全策略拦截还是模型没画图 |
| `resizeBilinear()` | 手写双线性插值缩放（把模型输出对齐回原图尺寸） |
| `finalizeBanana2Output()` | 永远严格模式，把模型结果合成回完整原图，返回最终 buffer + 尺寸信息 |
| `buildSeedreamPrompt(userPrompt)` | 同上，原样返回 `userPrompt`（`lib/seedream.js`） |

### 6.4 可调参数（前端 `#banana2Options` 面板 ↔ 这里的 `options`）

| 参数 | 含义 | 范围/默认 |
| --- | --- | --- |
| `alphaThreshold` | Mask alpha ≤ 此值视为"要编辑" | 0~254，默认 127（来自 `BANANA2_ALPHA_THRESHOLD`/`SEEDREAM_ALPHA_THRESHOLD`） |
| `imageSize` | 模型输出分辨率 | `1K`/`2K`/`4K`（Seedream 只支持 1K/2K），默认 `2K` |

`edgeMode`（曾经的严格/柔和边缘）、`localCrop`/`cropContext`（曾经的局部裁剪开关和上下文边距）、`aspectRatio`（曾经的输出比例选择）**已在 2026-07-16 被用户明确要求移除**，现在分别固定为"始终严格模式""始终完整原图，不裁剪""始终按原图实际比例自动匹配"，详见 8.7 节。

### 6.5 回归测试

`scripts/banana2-pipeline-check.mjs`（`npm run test:banana2`）对整套管线做像素级断言：`crop` 是否始终等于整张原图、`prepared` 只包含合成所需数据、`buildBanana2Prompt()` 原样返回用户输入、Mask 外像素是否与原图**逐字节相同**。**改动 `lib/banana2-mask.js` 后必须重跑这个脚本。**

`scripts/seedream-pipeline-check.mjs`（`npm run test:seedream`）额外验证 Seedream JSON 请求仅包含原图/参考图 Data URL、不包含 `mask` 字段、不包含 `sequential_image_generation` 字段（2026-07-16 修复的既有 bug，见 8.7 节）、`buildSeedreamPrompt()` 原样返回用户输入，固定请求 PNG Base64 输出，并用模拟模型结果验证严格 Mask 合成。

## 7. 四渠道对比表

| 渠道 id | 名称 | transport | Mask 支持方式 | 请求格式 | 特有参数 | 参考图（实验，见第 8 节） | 关键代码位置 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `bananarouter` | BananaRouter | `openai-sdk` | 原生 `mask` 字段 | OpenAI SDK `images.edit()`（multipart） | 无 | 已接入：`image` 传 `[原图, 参考图]` 数组，mask 仍作用于第一张；效果待实测 | `server.js` `editWithProvider()` 的 `openai-sdk` 分支 |
| `baidu` | 百度 VOD | `baidu-native` | 原生 `mask` 字段（文档未列出，实测可用） | 手写 `FormData` + `fetch` | `size`（按图片尺寸计算，见 `outputSizeForProvider()`） | 已接入：追加第 2 个 `image[]` 条目；效果待实测 | `server.js` `editWithProvider()` 的默认分支；`scripts/baidu-channel-probe.mjs` |
| `banana2` | Banana 2 | `gemini-native-mask-pipeline` | 无原生 mask；Mask 仅用于服务端强制合成（不再做裁剪计算，见 8.7 节） | Gemini 原生 `generateContent`（JSON + inlineData） | `alphaThreshold`/`imageSize` | 已接入：作为第 2 张 inlineData；提示词不追加任何措辞，原样发送用户输入（见 8.6 节） | `lib/banana2-mask.js` 全部；`server.js` `editWithProvider()` 的 `gemini-native-mask-pipeline` 分支 |
| `seedream` | Seedream 5.0 Pro | `seedream-native-mask-pipeline` | 无原生 mask；Mask 仅用于服务端强制合成（不再做裁剪计算，见 8.7 节） | 火山方舟 `images/generations`（JSON + PNG Data URL） | `alphaThreshold`/`imageSize`，输入图 ≤30MB/≤3600万像素 | 已接入：作为 `image` 数组第 2 项；提示词不追加任何措辞 | `lib/seedream.js`；`server.js` `seedream-native-mask-pipeline` 分支 |

> 四个渠道均已用真实 API Key 做过端到端验证（Seedream 首次真实验证于 2026-07-16，见 8.7 节，此前只完成过本地协议回归）。

## 8. 参考图输入（实验功能）

### 8.1 背景与目标

用户提出的测试思路：除了原图 + Mask + 文字提示词，再上传一张**参考图**，让模型把参考图里的内容/元素/风格融合进 Mask 标记的编辑区域（例如"把参考图里的台灯放进标记区域"）。这不是一个已验证的稳定功能，而是"先把能力接进 demo、再由用户逐渠道实测"的实验：四个渠道协议上都存在多图输入的口子，但**具体哪个渠道会真正因参考图产生预期效果，尚未验证**，前端 UI 也明确标注"实验"。

### 8.2 协议依据（接入前的调研结论）

- **BananaRouter（`openai-sdk`）**：官方 SDK 类型定义 `image: Uploadable | Array<Uploadable>`，最多 16 张；文档明确"如果提供了多张图片，mask 应用在第一张图片上"（见 `node_modules/openai/resources/images.d.ts` 的 `ImageEditParamsBase`）。
- **百度 VOD（`baidu-native`）**：官方文档的请求示例本身就是用重复的 `image[]` 字段传多张图（`my/dock/AI相关文档/image2/GPT-Image-2 多渠道重构与兜底设计/相关渠道开发文档/百度-gpt-image-2原生接口.md`）。
- **Banana 2（`gemini-native-mask-pipeline`）**：Gemini `generateContent` 原生按多个 `inlineData` part 传图；第一张是裁剪原图，上传参考图时追加为第二张。服务端强制合成只依赖模型返回图和原始 Mask。
- **Seedream 5.0 Pro（`seedream-native-mask-pipeline`）**：文档明确 `image` 可为最多 10 张图片的数组，并支持 `data:image/png;base64,...` 输入；本项目第一项放裁剪原图，第二项放参考图。

### 8.3 后端接入方式（`server.js`）

- `/api/edit` 新增可选文件字段 `reference`（`upload.fields` 里 `{ name: "reference", maxCount: 1 }`，`limits.files` 相应从 2 调到 3）。不上传时 `request.files.reference` 是 `undefined`，后续逻辑完全不变。
- 若上传：先用 `inspectPng()`（见 5.2）做基本校验，不是合法 PNG 直接 400，不发上游。
- 四条 transport 分支里 `reference` 的具体位置（详见 5.4）：
  - `gemini-native-mask-pipeline`：`contents[0].parts` 的第 3 个元素（第 2 张图），`buildBanana2Prompt(prompt, prepared, { hasReference: true })` 会把提示词改为"第二张图片是参考图……请参考其中的主体/材质/颜色/风格"。
  - `seedream-native-mask-pipeline`：JSON `image[1]`，`buildSeedreamPrompt()` 用“图一/图二”明确原图与参考图关系。
  - `openai-sdk`：`image` 从单文件变成 `[原图, 参考图]` 数组。
  - `baidu-native`：在主图之后再 `append` 一个同名 `imageField`（`image[]`）条目。
- Debug 面板包含 `reference` 资源（`files.reference`、`assets.reference`、`/api/debug/requests/:id/reference`），`referenceDebugField()` 会按渠道标注它实际被放进请求的哪个位置（如 `image[1]` / `contents[0].parts[2].inlineData` / `image[] (第 2 个)`），并附一句提示："是否真正被模型使用，需要对照渠道响应结果人工判断"。

### 8.4 前端交互（`public/app.js` + `index.html`）

- "创作设置"面板顶部新增独立的"参考图（可选 · 实验）"上传区，不属于某个渠道专属 UI，四个渠道都能用；带缩略图预览和移除按钮（DOM：`referenceInput`/`referenceThumb`/`removeReferenceButton`），支持点击选择或直接拖入图片（`#referenceUpload` 的 drag & drop）。
- 离屏 `referenceCanvas` 复用主图"任意格式图片 → canvas → 提交时导出 PNG blob"的处理方式（`loadReferenceFile()`），保证上传给后端的始终是合法 PNG。
- 用户可以在提示词里用"参考图"指代它（UI 提示文案里已写明示例）。
- 未上传参考图时，行为与本功能上线前完全一致（`reference` 字段不会出现在提交的 `FormData` 里）。

### 8.5 已知实测结论（持续补充）

- **2026-07-15**：用真实 API Key 对三个渠道分别发起过一次端到端请求（同一张原图 + Mask + 参考图 + 提示词），`bananarouter`/`baidu`/`banana2` 均返回 HTTP 200 并生成了结果图，说明三条接入路径在协议层都不会报错。**但这只验证了"请求没崩"，没有验证"参考图内容真的被模型采纳"**——后者需要人工对比参考图和结果图，通过 API 调试面板的 `reference.png` 资源与最终结果图自行判断，效果因渠道、模型版本、提示词写法而异，请勿把"HTTP 200"直接等同于"参考图生效"。
- **2026-07-15 Seedream**：本地回归已验证请求体形状、双图顺序、PNG Base64 响应提取与严格 Mask 合成。
- **2026-07-16**：用真实 `ARK_API_KEY` 对 Seedream 发起端到端请求验证通过，见 8.6 节。

### 8.6 提示词不做任何拼接改写——这是用户明确要求的硬性规则

早期实现里，`buildBanana2Prompt()`/`buildSeedreamPrompt()` 会在用户输入前后拼接一段"系统级说明"（解释两张输入图的角色、要求保持未涉及区域不变、禁止输出拼图/边框等）。用户在调试面板里看到 `effective_prompt` 和自己写的 `prompt` 不一致后明确反对："我不需要你帮我写这个说明给模型，修改，与此类似的操作也要修改"——这和第 4.5.1 节提到的"不允许黑盒/静默处理"是同一条原则在提示词这个环节的体现。

现状（2026-07-16 起）：

- `buildBanana2Prompt(userPrompt)` 和 `buildSeedreamPrompt(userPrompt)` **都只是原样返回 `userPrompt`**，不做任何拼接、改写或"帮忙补充系统说明"。`effective_prompt` 字段仍然保留在调试面板里，现在永远和 `prompt` 逐字相同——这本身就是"发的和你写的一模一样"的证明，不是多余字段。
- 连带**彻底移除了 Seedream 的"交互引导"功能**（`lib/seedream.js` 里原本的 `normalizeSeedreamGuideMode`/`renderSeedreamGuide` 以及一整套 `drawDisc`/`drawLine`/`drawRectangle`/`drawCoordinate`/`drawArrow` 像素绘制函数，约 180 行代码）：这个功能会在实际发给模型的裁剪图副本上画红色圆点/矩形框/箭头标出编辑位置，并且必须靠额外拼接的提示词告诉模型"这些红色标记只用于定位，最终要去掉"——两者是绑定的，去掉提示词拼接就必须连带去掉视觉标记，否则红色标记会直接出现在生成结果里。用户在两者之间选择了"彻底关闭"，不保留半成品。
  - 前端对应移除：`#seedreamGuideField`/`#seedreamGuideMode` 选择器、`seedreamGuideMode` 表单字段、调试面板"处理流程"标签页里的"交互引导模式"展示项。
  - 后端对应移除：`SEEDREAM_GUIDE_MODE` 环境变量、`providerConfig.defaults.guideMode`、请求体里的 `interactive_guide` 字段。
- **顺带修复的独立 bug**：验证时发现 Seedream 请求体里硬编码的 `sequential_image_generation: "disabled"` 参数被当前 `doubao-seedream-5-0-pro-260628` 模型拒绝（400 错误），已从 `buildSeedreamRequest()` 里删除。这个问题和提示词拼接无关，纯属之前没有用真实 Key 跑通过、没被发现的既有 bug（8.5 节提到 2026-07-15 那次验证受限于没配 Key）。
- `scripts/banana2-pipeline-check.mjs` / `scripts/seedream-pipeline-check.mjs` 的断言相应更新为"`buildXxxPrompt()` 返回值必须与输入逐字相等"，不再测试拼接后的措辞。

### 8.7 局部裁剪 / 边缘模式 / 输出比例——用户明确要求去掉的三个"臆想"配置项

2026-07-16，用户对服务端蒙版管线（Banana 2 / Seedream）里"启用局部裁剪""边缘模式""输出比例"这三个可调项明确表态：**"这个完全是一个没有用的功能，是你以及臆想出来的...这些都不是我的需求"**。这三个参数其实是项目更早期就存在的功能（`README.md` 最初版本就写了"可在前端调整...严格/柔和边缘、融合半径、是否局部裁剪...宽高比"），并非本轮对话新加，但用户的诉求很明确：不需要这些配置面，直接问清楚"去掉之后固定成什么行为"就动手改，而不是自己臆测。已确认的固定行为：

| 曾经的可配置项 | 现在固定为 |
| --- | --- |
| `localCrop`（是否只发送 Mask 附近区域） | **永远不裁剪，始终发送完整原图** |
| `cropContext`（裁剪上下文像素） | 连带删除，不再有意义 |
| `edgeMode`（严格/柔和边缘） | **永远严格模式**（Mask 外字节零改动） |
| `featherRadius`（柔和模式融合半径） | 连带删除，不再有意义 |
| `aspectRatio`（模型输出比例） | **永远 `auto`**，即 `nearestAspectRatio()` 按原图实际宽高比自动匹配最接近的预设比例 |

**代码改动范围**（这是一次贯穿前后端的联动改动，任何一处漏改都会导致字段不匹配报错）：

- `lib/banana2-mask.js`：`normalizeBanana2Options()` 只保留 `alphaThreshold`/`imageSize` 两个参数；`prepareBanana2Inputs()` 里 `crop` 不再按 Mask 包围盒 + 上下文计算，固定等于 `{x:0, y:0, width:image.width, height:image.height}`，因此原来"裁剪一小块再编码"的 `cropPng()` 步骤被删除，直接对完整 `image` 调用 `encodePng()`；`fullEditMask`/`cropEditMask` 两个字段（此前永远相等，因为 cropEditMask 只是 fullEditMask 在裁剪范围内的子集视图）合并成一个 `editMask`；`finalizeBanana2Output()` 不再接收 `options` 参数，直接按严格模式合成，`blurMask()` 函数整体删除（无调用方）。
- `server.js`：两个渠道的 `providerConfig.defaults` 只剩 `alphaThreshold`/`imageSize`；`publicProvider()` 的 `capabilities` 去掉 `aspectRatios` 字段；`buildRequestMaskPipelineFields()`/`buildPipelineMetadata()` 里 `edge_mode`/`edgeMode` 固定输出说明性字符串（如 `"strict（Mask 外字节零改动，固定不可调）"`），不再是可变枚举值；`sent_to_model`/`sentToModel` 字段的值现在恒等于原图尺寸（附带"（完整原图，不裁剪）"字样）。调试资源文件名 `source-crop.png` 顺带改回 `source.png`——既然不再裁剪，继续叫"crop"本身就是一种误导性命名，属于同一条透明度原则的延伸。
- `public/index.html` + `public/app.js`：`#banana2Options` 面板只剩"模型输出分辨率"和"Alpha 阈值"两个控件，移除边缘模式、融合半径、局部裁剪开关、裁剪上下文、输出比例共 5 个控件及其所有关联的 DOM 引用、事件监听、默认值回填、表单字段。调试抽屉"处理流程"标签页从 6 步精简为 5 步（删掉了"裁剪"这一步，因为裁剪范围现在永远是常量，不再是一个值得单独展示的决策点），第 6 步"合成"文案不再有严格/柔和的三元判断。
- `scripts/banana2-pipeline-check.mjs` / `scripts/seedream-pipeline-check.mjs`：断言更新为 `crop` 恒等于整图尺寸、`Object.keys(prepared)` 列表同步改名、不再测试柔和模式分支。

**验证**：`npm run check` + 两个回归测试全部通过；用真实 Key 分别对 Banana 2（贴纸生成）和 Seedream（贴纸生成）各跑了一次真实生成，结果图干净、无接缝伪影，`sent_to_model` 确认等于原图完整尺寸（如 `1024x1024（完整原图，不裁剪）`）。**已知的、如实告知用户的代价**：不做局部裁剪意味着模型要在完整大图里自己找到 Mask 标记的小区域，定位精度可能不如裁剪后再发送——实测中 Seedream 的贴纸位置比 Banana 2 更明显偏离 Mask 中心，这是用户已经知情并接受的取舍，不是新出现的 bug。

## 9. 环境变量清单（对照 `.env.example`）

| 变量 | 用途 | 默认值 / 兜底规则 |
| --- | --- | --- |
| `BANANAROUTER_API_KEY` | BananaRouter 渠道 Key | 无默认，未配置则该渠道不可用 |
| `BANANAROUTER_BASE_URL` | BananaRouter 接口地址 | `https://api.bananarouter.com/v1` |
| `BANANAROUTER_MODEL` | BananaRouter 使用的模型名 | `gpt-image-2` |
| `BANANA2_API_KEY` | Banana 2 渠道 Key | 未设置时复用 `BANANAROUTER_API_KEY` |
| `BANANA2_BASE_URL` | Banana 2 接口 base | `https://api.bananarouter.com` |
| `BANANA2_MODEL` | Banana 2 模型名 | `gemini-3.1-flash-image-preview` |
| `BANANA2_ENDPOINT` | 完整覆盖 Banana 2 的请求地址（切换其他渠道商时用） | 未设置时按 `{baseURL}/v1beta/models/{model}:generateContent` 拼接 |
| `BANANA2_IMAGE_SIZE` | Banana 2 默认输出分辨率 | `2K` |
| `BANANA2_ALPHA_THRESHOLD` | Banana 2 蒙版管线默认 alpha 阈值 | `127` |
| `BANANA2_TIMEOUT_MS` | Banana 2 请求超时（毫秒） | `360000` |
| `ARK_API_KEY` | 火山方舟通用 API Key | 无默认；`SEEDREAM_API_KEY` 未设置时使用 |
| `SEEDREAM_API_KEY` | Seedream 独立 API Key | 未设置时复用 `ARK_API_KEY` |
| `SEEDREAM_BASE_URL` | 火山方舟 API base | `https://ark.cn-beijing.volces.com/api/v3` |
| `SEEDREAM_MODEL` | Seedream 模型名 | `doubao-seedream-5-0-pro-260628` |
| `SEEDREAM_IMAGE_SIZE` | Seedream 默认输出分辨率 | `2K`；只允许 `1K`/`2K` |
| `SEEDREAM_ALPHA_THRESHOLD` | Seedream 服务端蒙版 alpha 阈值 | `127` |
| `SEEDREAM_TIMEOUT_MS` | Seedream 请求超时（毫秒） | `360000` |
| `IMAGE_PROVIDER` | 服务端默认渠道 | `bananarouter`；也可设为 `baidu`/`banana2`/`seedream`，未配置 Key 时退化到第一个已配置渠道 |
| `BAIDU_IMAGE_API_KEY` | 百度 VOD 渠道 Key（也用于 `npm run probe:baidu`） | 无默认 |
| `BAIDU_IMAGE_BASE_URL` | 百度 VOD 接口地址 | `https://vod.bj.baidubce.com/v3/aigc/v1` |
| `BAIDU_IMAGE_MODEL` | 百度 VOD 模型名 | `gpt-image-2` |
| `API_DEBUG_ENABLED` | 是否启用内存调试日志 + 调试面板 | 默认启用（只有显式设为 `"false"` 才关闭）；部署到公网前建议关闭 |
| `PORT` | 服务监听端口 | `3000` |
| `TENCENT_SECRET_ID` | 腾讯云 COS 密钥 ID（见 5.7 节） | 无默认；与其余 3 个必需 COS 变量任一缺失，`/api/edit` 直接 500，不做 base64 兜底 |
| `TENCENT_SECRET_KEY` | 腾讯云 COS 密钥 Key | 无默认 |
| `COS_BUCKET` | COS 存储桶名，必须是 `名称-APPID` 格式；也支持 `名称-APPID/子路径` 写法，`/` 之后的部分会当作对象 Key 前缀（见 5.7 节 `splitBucket`） | 无默认 |
| `COS_REGION` | COS 地域代码 | 无默认，如 `ap-guangzhou` |
| `COS_DOMAIN` | 自定义域名/CDN 域名（可选，不含协议头） | 未设置时用 COS 默认域名 `{Bucket}.cos.{Region}.myqcloud.com` |

## 10. 脚本与自测（`package.json` scripts）

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | `node --watch` 监听 `server.js`/`lib`/`.env` 变化自动重启，本地开发用 |
| `npm start` | 直接启动，不带热重载 |
| `npm run check` | 对服务端、两个管线库、前端和三个脚本逐个跑 `node --check`（语法检查，不执行） |
| `npm run test:banana2` | 运行 `scripts/banana2-pipeline-check.mjs`，Banana 2 管线的像素级回归测试 |
| `npm run test:seedream` | 运行 `scripts/seedream-pipeline-check.mjs`，Seedream JSON 协议与严格 Mask 合成回归测试 |
| `npm run probe:baidu` | 运行 `scripts/baidu-channel-probe.mjs`，验证百度渠道的文生图 + 无 Mask 编辑 + 有 Mask 编辑三种请求；`-- --reuse-source` 可复用已保存的 `test-output/baidu-source.png` 跳过文生图步骤 |

`scripts/baidu-channel-probe.mjs` 存在的意义：百度官方文档只列出了 `image[]` 图片编辑参数，没有提到 `mask`；这个探针实测验证了传入 `mask` 参数确实能生效（对比"有 Mask/无 Mask"两次编辑在 Mask 区域内外的像素差异），为 `server.js` 里 `baidu` 渠道支持 mask 提供依据。产出的对照图保存在 `test-output/`。

## 11. 已知限制 / 安全注意事项

（详见 `README.md` 的「注意」章节，这里只列要点，避免重复维护同一段文字）

- 官方文档说明 mask 是对模型的引导，边界不保证像传统图像软件一样像素级精确（Banana 2/Seedream 管线通过服务端强制合成规避了这个问题，但 BananaRouter/百度两个渠道仍依赖模型自身遵循 mask）。
- 图片与 mask 必须同格式、同尺寸，且各自小于 50MB；mask 必须带 alpha 通道。
- API Key 只能放在服务端环境变量里，绝不能出现在 `public/` 下的前端代码中。
- BananaRouter 文档存在"示例传 mask 但参数表标注暂未支持"的冲突，本项目按示例传入。
- `API_DEBUG_ENABLED=true` 会把最近请求的图片明文保存在 Node.js 进程内存中，部署到公网前应关闭。
- 当前没有登录鉴权、限流、用量控制、内容安全策略、持久化存储——这些是生产化前必须补的部分。
- 腾讯云 COS 的 `SecretId`/`SecretKey` 是永久密钥（未使用 STS 临时密钥方案），需要妥善保管 `.env`，不要提交到版本库。COS 存储桶需要自行做生命周期管理（当前代码不会自动清理旧的生成图，会一直堆积）。
- **本地开发排查提示**：`npm run dev` 用的是 `node --watch`，每次改代码会重启进程但不会自动杀掉之前手动起的 `node server.js`/旧版 `npm run dev` 残留进程。如果改了代码但行为看起来像是"没生效"（比如报 `xxx is not defined` 这种明明代码里有定义的错误），先 `lsof -i :3000` 确认真正监听端口的是哪个进程、`ps aux | grep server.js` 看是否有多个残留实例，清干净再重启，不要怀疑代码本身。

## 12. Seedream 5.0 Pro 交互编辑（独立原型，`public/seedream-interactive.html`）

### 12.1 这是什么、为什么独立存在

火山方舟官方文档《Seedream 5.0 pro 交互编辑指南》描述了一种与"画笔涂抹 Mask"完全不同的编辑范式：用户在图片上点选一个点或框选一个矩形区域，前端把该区域换算成 **0~999 归一化坐标**（左上角 `0,0`，右下角 `999,999`），以 `<point>x y</point>` / `<bbox>x1 y1 x2 y2</bbox>` **纯文本 token** 的形式写进 Prompt（例如 `图1<point>520 460</point>位置换成皇冠`），原图不做任何裁剪或视觉标记，直接和这段 Prompt 一起发给模型，由模型自己按坐标语义完成局部编辑——**不涉及 Mask，也不需要服务端强制合成**。

这与主 app（`index.html`/`app.js`/`/api/edit`）的核心范式是两套并行、互不依赖的东西，因此按"先把每个模型的原生能力各自最佳还原，暂不做跨模型统一抽象"的既定方向（用户 2026-07-16 明确的优先级），把它做成一个**完全独立的原型页面**：不链接自 `index.html`，不复用 `app.js`/`styles.css`，只在需要时手动访问 `http://localhost:6100/seedream-interactive.html`。**支持多图**（最多 10 张，火山方舟文档限制）：图片按添加顺序平铺并排展示，各自独立点选/框选，对应 Prompt 里的 图1、图2……

### 12.2 前端（`public/seedream-interactive.html` + `public/seedream-interactive.js`）

- 上传区支持一次或多次添加多张图片（点击/拖拽/粘贴），每张图对应一个独立的 `.image-tile`（自己的 `base-canvas` + `overlay-canvas`），沿用 `app.js` 的既有约定：canvas 的 `width`/`height` 属性始终等于图片原始像素尺寸，CSS 只做视觉缩放，鼠标坐标按 `canvas.width / rect.width` 换算回原始像素坐标，再归一化到 0~999；所有图片平铺并排展示（`#imagesRow` flex-wrap），互不干扰。
- 点选/框选两种模式（`pointerdown`/`pointermove`/`pointerup`，事件绑定在每张图各自的 `overlay-canvas` 上），点选生成 `图N<point>x y</point>`，框选生成 `图N<bbox>x1 y1 x2 y2</bbox>`，`N` 是该图片当前的顺序号。
- **图号会随增删动态重算**（`relabelImages()`）：删除中间某张图后，后面图片的顺序号依次前移，且已经写进 Prompt 文本框里的旧 token（如 `图3<point>...`）会被同步替换成新图号（如 `图2<point>...`），避免留下引用错误图号的"僵尸 token"。
- **坐标 token 以纯文本插入到 Prompt 文本框的光标处**，不是隐藏字段或自动拼接——用户可见、可编辑、可删除，延续"不允许黑盒/悄悄处理"的项目原则（见 4.5.1 节）。
- 红色圆点/矩形框只画在每张图各自独立的 `overlay-canvas` 叠加层上，**从不合成进上传给模型的图片**——`base-canvas`（真正导出为 PNG 上传的那张）从头到尾未被写入任何标记。这是刻意的设计：项目在 2026-07-16 才因为"红色标记必须靠拼接提示词告诉模型忽略、且两者强绑定无法只删一半"而彻底移除了 Banana2/Seedream 的"交互引导"视觉标记功能（见 8.6 节），这次要避免重蹈同样的覆辙。
- 提交时按 `images` 数组当前顺序（与图号顺序一致）依次导出各图的 PNG Blob，追加进同一个 `images` 表单字段；生成后展示所有输入图缩略图 + 结果图，以及一个"请求详情"面板，原样展示发给模型的 `model`/`prompt`/`size`/`response_format`/`output_format`/`watermark`（图片数据本身用占位字符串说明已省略，不在页面上铺开大段 base64）。

### 12.3 后端（`server.js` 新增 `POST /api/seedream-interactive/generate`）

- `upload.array("images", 10)` 接收多张 PNG（数组顺序即模型理解的 图1/图2/... 顺序）；`prompt`（已包含坐标 token，原样使用，不做任何拼接改写）、`size`（`1K`/`2K`，复用 `normalizeSeedreamSize()`）。全局 `upload` 实例的 `limits.files` 相应从 3 调到 10（`/api/edit` 最多用 3 个文件，交互编辑原型最多 10 张图，取二者上限）。
- 复用 `providerConfigs.get("seedream")` 的渠道配置（Key、baseURL、model、timeoutMs）与 `providerEndpoint()`、`inspectPng()`；每张图都跑一遍 `lib/seedream.js` 的 `validateSeedreamImage()`（30MB/3600万像素/宽高比校验）。`lib/seedream.js` 新增 `buildSeedreamMultiImageRequest({model, prompt, buffers, size})` 处理任意数量（1~10 张）图片，原有的 `buildSeedreamRequest()`（面向 `/api/edit` 的 source+reference 两张图场景）改为调用这个新函数的薄封装，行为不变——`npm run test:seedream` 验证过重构后请求体形状未变。
- **两处与 `/api/edit` 的明显不同、且都是刻意选择**：
  1. **不强制要求 COS 配置**：直接把生成结果的 base64 放进 JSON 响应返回给前端。这是因为这是一个独立原型/调试工具，不是生产 `/api/edit` 那条"结果图必须经 COS 分发、不做 base64 兜底"的强约束路径（该约束的理由见 5.7 节，仅适用于主编辑流程）。
  2. **不接入 `debugRequests` 内存调试系统**：响应体自己直接携带发给模型的关键字段（`model`/`prompt`/`size`/图片张数等），前端页面自己展示，不复用 API 请求检查器抽屉。
- 错误处理沿用与 `/api/edit` 相同的模式（超时映射 504、上游非 2xx 映射对应状态码、`request_id` 尽量提取回传），交给同一个统一错误处理中间件。

### 12.4 已知限制（如实记录）

- 最多 10 张图（火山方舟文档限制），超出直接 400。
- 没有做像素级效果验证："坐标标记是否真的被模型采纳、跨图编辑（如把图1的主体放到图2指定位置）是否符合预期"需要用户自己在页面上实测判断，与项目里"参考图输入"实验功能（8.5 节）遇到的情况类似：协议层能跑通不等于语义上生效。

### 12.5 顶部导航栏（两个页面互相可达）

`index.html` 与 `seedream-interactive.html` 各自的 App bar 里都加了一个胶囊状 `.mode-switch` 导航（两个链接："画笔编辑" → `/`，"交互编辑（坐标标注）" → `/seedream-interactive.html"`，当前所在页面对应链接带 `.is-active`），点击是**整页跳转**，不是 SPA 无刷新切换。

这是刻意的最小改动：两个页面仍然是完全独立的 HTML/JS（`app.js` 与 `seedream-interactive.js` 互不知道对方存在），也没有统一两套 CSS 变量体系——`index.html` 的导航栏样式写进 `styles.css`，复用其已有变量（`--surface-soft`/`--border`/`--muted`/`--fg`/`--surface`/`--shadow-sm`，深色模式走既有的 `:root.dark` class 切换）；`seedream-interactive.html` 的导航栏样式写在它自己的内联 `<style>` 里，复用它自己的局部变量（`--panel`/`--border`/`--muted`/`--text`，深色模式走它自己的 `prefers-color-scheme` 媒体查询）。两套变量语义不同（例如两边的 `--accent` 含义完全不一样），没有做跨页面统一，只是让导航栏在各自页面里视觉上融入。`server.js` 不需要改动——两个链接指向的都是 `express.static("public")` 已经在服务的静态路径。

## 13. 最近更新

> 每次同步更新本文档时，在这里追加一行：`YYYY-MM-DD · 一句话摘要 · 涉及章节`。

- 2026-07-15 · 文档首次生成，覆盖全部现有逻辑（前端 5 层 Canvas、后端三渠道分发、Banana 2 蒙版管线、环境变量、脚本） · 全部章节
- 2026-07-15 · 新增"参考图输入（实验功能）"：三渠道均接入可选 `reference` 图片，让模型尝试把参考图内容融合进 Mask 区域；已用真实 Key 做过冒烟测试确认三渠道请求不报错，但融合效果仍需人工实测判断 · 第 3/4/5/6/7 节 + 新增第 8 节（原 8~11 节顺延为 9~12 节）
- 2026-07-15 · 前端 UX 大版本优化：笔刷光标预览、撤销+重做栈、键盘快捷键（B/E/[/]/⌘Z/⇧⌘Z）、⌘V 粘贴上传、参考图拖入、生成中实时计时、结果改为拖动滑块对比、新增"用结果继续编辑"迭代流、成功后滚动到结果卡（原来错误地滚到调试面板）；已用 Playwright 驱动真实浏览器做了 17 项端到端交互验证全部通过 · 第 4 节
- 2026-07-15 · 整体 UI 重构对齐 `my/UI/UI设计.html` 设计规范：删除 hero 区、改为左侧 400px 参数栏 + 右侧画布主区、字号体系上调至 12-14px、设计 token 统一；**API 请求检查器重构为右侧 Sheet 抽屉 + 四标签页（图片资产/请求参数/渠道响应/cURL）**，失败时自动弹出、空资产隐藏；Playwright 23 项回归全部通过（浅色/深色截图核验） · 第 4 节（新增 4.0，改写 4.5）
- 2026-07-15 · 生成结果图接入腾讯云 COS：新增 `lib/cos-upload.js`，`/api/edit` 成功后把结果图上传 COS 并只返回 `cosUrl`/`key`（不再返回 base64 `image` 字段），不经服务器公网带宽回传，降低生产环境图片加载延迟；COS 四个必需变量未配置时接口在调用渠道前直接 500，不做静默降级（已与用户确认此行为）；前端"用结果继续编辑"改为跨域加载 COS 图片（`crossOrigin="anonymous"`），依赖 COS 桶自行开启 CORS；下载按钮改由 COS 对象的 `Content-Disposition` 头保证跨域仍能触发下载。已验证：未配置 COS 时接口在触达任何渠道前就报错（零 debug 日志、零 API 花费）；真实上传成功的正向路径待用户提供 COS 凭证后联调 · 新增 5.7 节，改写第 3/4/9/11 节
- 2026-07-15 · 彻底移除 Banana 2 额外区域图层链路：不再生成、发送、缓存或展示这类图片，提示词删除相关颜色与区域描述；Mask 只在服务端用于局部裁剪计算和最终强制合成，参考图顺移为第 2 张输入 · 第 4/5/6/7/8/10 节
- 2026-07-15 · 接入 Seedream 5.0 Pro（`doubao-seedream-5-0-pro-260628`）：新增火山方舟 JSON transport、PNG Data URL 单图/双图输入、1K/2K 与宽高比限制、PNG Base64 输出、服务端 Mask 强制合成、前端渠道选择、调试日志、环境变量及本地回归脚本；未配置真实方舟 Key，因此只完成本地协议/像素验证 · 第 1/3/4/5/6/7/8/9/10/11 节
- 2026-07-15 · 增强 Seedream 交互编辑：依据官方”视觉信号控制区域”机制，从现有 Mask 自动计算中心坐标与包围框，支持坐标点、矩形框、箭头、智能组合及关闭模式；引导只绘制在唯一上游原图副本中，不生成第二张区域图片，最终继续按原始 Mask 强制合成 · 第 4/5/6/9/10 节
- 2026-07-15 · 修复 COS 上传 Bug：`COS_BUCKET` 若写成非法格式（如带 `/` 的 `桶名-APPID/子路径`），此前要等一次生成成功、真正调用 `putObject` 时才被 COS SDK 拒绝（报英文错误 `Bucket should format as “test-1250000000”.`），白白浪费一次已付费的生成调用。现在 `lib/cos-upload.js` 新增 `splitBucket()`：把 `/` 之后的部分识别为对象 Key 前缀而非桶名的一部分，并在请求最开始（调用渠道之前）就校验桶名格式，格式不对直接返回具体中文错误。已用真实 COS 凭证做端到端验证：直接调用上传函数成功、真实 `/api/edit` 全流程生成+上传成功，两次返回的 COS URL 都用 curl 确认 HTTP 200 可公开访问 · 改写 5.7 节、第 9 节 `COS_BUCKET` 行
- 2026-07-15 · 用户明确反馈”非常讨厌黑盒系统，禁止悄悄处理逻辑”（已存入长期 feedback 记忆），因此新增调试抽屉「处理流程」标签页并设为默认打开：把服务端蒙版管线从”分析 Mask”到”最终合成”的每一步（包围盒、裁剪范围、发送尺寸、模型返回尺寸、是否缩放、合成模式）都渲染成带具体数字的步骤列表，不再需要靠猜或问我才能理解 raw-output.png 和 output.png 的关系；`lib/banana2-mask.js` 的 `prepareBanana2Inputs()` 新增 `editBounds`/`originalSize` 返回字段支撑这个视图。顺带修复”图片资产”标签页的显示问题：图片不再被强制挤进小正方形缩略图（现在单列展示、最高 460px、保持原始宽高比），”查看大图”链接改为新标签页打开而不是强制下载文件。已用真实 Banana 2 生成（含严格/柔和两种边缘模式）截图核验步骤列表和图片展示均正确渲染 · 新增 4.5.1 节，改写 4.5 节，`server.js` 新增 `buildPipelineMetadata()`/`buildRequestMaskPipelineFields()`
- 2026-07-16 · 同一条”不允许黑盒”原则延伸到提示词：用户发现 `effective_prompt` 和自己输入的 `prompt` 不一致后明确要求”不需要你帮我写这个说明给模型”，`buildBanana2Prompt()`/`buildSeedreamPrompt()` 改为原样返回用户输入，不再做任何拼接改写；连带彻底移除 Seedream 的”交互引导”功能（红色圆点/矩形框/箭头视觉标记 + 配套说明文字，两者强绑定，只删文字会导致红色标记直接出现在结果图里，用户选择两个一起删），`lib/seedream.js` 删除约 180 行绘制代码，前后端相关 UI/字段/环境变量（`SEEDREAM_GUIDE_MODE` 等）一并移除。验证时顺带发现并修复一个无关的既有 bug：Seedream 请求体里的 `sequential_image_generation: “disabled”` 参数被当前模型拒绝，导致该渠道此前每次请求必然 400——已从 `buildSeedreamRequest()` 删除该参数。均已用真实 Key 端到端验证：Banana 2 的 `effective_prompt` 与 `prompt` 逐字相同、Seedream 生成成功且结果图无残留红色标记 · 新增 8.6 节，改写第 4/5/6/9 节
- 2026-07-16 · 用户进一步指出”局部裁剪””边缘模式””输出比例”这三个配置项”完全是没有用的功能，是你以及臆想出来的”：确认固定行为后（永远不裁剪发完整原图、永远严格模式、输出比例永远 auto），删除 `lib/banana2-mask.js` 里的裁剪计算/柔和边缘融合逻辑（`cropPng()`/`blurMask()` 整体移除，`fullEditMask`/`cropEditMask` 合并为 `editMask`），`normalizeBanana2Options()`/`finalizeBanana2Output()` 大幅精简；`server.js` 两个渠道的 `defaults` 只剩 `alphaThreshold`/`imageSize`；前端 `#banana2Options` 面板从 7 个控件精简到 2 个；调试抽屉”处理流程”从 6 步精简为 5 步；调试资源 `source-crop.png` 改回 `source.png`（不再裁剪，继续叫 crop 是误导性命名）。README.md 里此前遗漏未更新的”Seedream 交互编辑引导”整节说明也一并清理（那是上一条改动就该删但漏删的）。两个回归测试脚本、`.env.example` 同步更新。已用真实 Key 对 Banana 2 和 Seedream 各跑一次真实生成验证，结果干净无接缝；如实记录了已知代价：不裁剪意味着模型定位精度可能下降，Seedream 那次测试贴纸位置确实比 Banana 2 更偏离 Mask 中心，用户已知情接受 · 新增 8.7 节，改写第 3/4/6/7/9 节
- 2026-07-16 · 按官方《Seedream 5.0 pro 交互编辑指南》新增独立原型页面 `public/seedream-interactive.html`/`.js`：点选生成 `<point>`、框选生成 `<bbox>` 归一化坐标（0~999）文本 token，插入到用户可编辑的 Prompt 光标处，不做任何拼接改写；红色标记只画在独立叠加 Canvas，从不合成进上传图片。`server.js` 新增 `POST /api/seedream-interactive/generate`，复用 `lib/seedream.js` 既有的 `buildSeedreamRequest()`/`extractSeedreamImage()`/`validateSeedreamImage()`，不涉及 Mask、不强制走 COS（直接返回 base64），因为这是独立原型而非生产 `/api/edit` 流程。按用户明确的优先级（"先把每个模型原生能力各自最佳还原，暂不做跨模型统一抽象"）不接入主 app，只做单图点选/框选，不做跨图编辑。`node --check` 语法验证通过；真实调用验证由用户自行在浏览器手测 · 新增第 12 节（原第 12 节"最近更新"顺延为第 13 节）
- 2026-07-16 · 用户指出官方文档本身支持多图跨图编辑，随即把上一条刚做的单图原型扩展为多图：前端 `seedream-interactive.js` 改为 `images` 数组管理任意数量图片，平铺并排展示，各自独立的 `overlay-canvas` 点选/框选，图号随增删动态重算并同步替换 Prompt 里已插入的旧 token（`relabelImages()`）；`lib/seedream.js` 新增 `buildSeedreamMultiImageRequest({model, prompt, buffers, size})` 支持任意数量（1~10 张）图片，原 `buildSeedreamRequest()` 改为薄封装，`npm run test:seedream` 验证行为未变；`server.js` 路由从 `upload.single("image")` 改为 `upload.array("images", 10)`，全局 multer `limits.files` 从 3 调到 10。`node --check` 与 `npm run test:seedream` 均通过；真实多图调用效果由用户自行在浏览器手测 · 改写第 12 节
- 2026-07-17 · 用户要求把两种编辑模式"合并到一个网站上，通过一个导航栏切换"：在 `index.html`（`.app-bar` 内，写进 `styles.css`）和 `seedream-interactive.html`（内联 `<style>`）各自顶部加一条视觉一致的 `.mode-switch` 胶囊导航（"画笔编辑" ↔ "交互编辑（坐标标注）"，当前页面高亮），点击是整页跳转。刻意保留两个页面完全独立的 HTML/JS/CSS 变量体系不做合并（不做单页 SPA、不统一变量语义），延续"先各自最佳还原、暂不做跨模型统一抽象"的既定方向；`server.js` 无需改动，两个链接都指向 `express.static` 已经在服务的既有路径 · 新增 12.5 节，改写 4.0 节
