# 多渠道 Mask 局部编辑 Demo

这是一个前后端分离职责、但可用单个 Node.js 进程运行的最小 Demo：

- 浏览器：上传图片、Canvas 涂抹编辑区域、导出同尺寸 PNG 原图和带 alpha 通道的 PNG mask。
- Node.js：集中保管渠道 API Key，可选 BananaRouter GPT-Image-2、百度 VOD、Banana 2 或 Seedream 5.0 Pro。
- 调试面板：展示脱敏后的接口、参数、有效提示词、响应、耗时和请求图片；服务端蒙版管线还会展示模型原始结果与最终合成结果。
- 生成前预览：点击“预览当前 Mask（生成前）”可查看“原图 + 白色待编辑区域”的视觉预览、像素统计和坐标范围；下载的仍是最终透明 `mask.png`。

## 运行

需要 Node.js 20 或更高版本。

```bash
npm install
cp .env.example .env
```

编辑 `.env`，填入你的 BananaRouter API Key：

```env
BANANAROUTER_API_KEY=你的渠道密钥
BANANAROUTER_BASE_URL=https://api.bananarouter.com/v1
BANANAROUTER_MODEL=gpt-image-2
```

**还必须配置腾讯云 COS**（`TENCENT_SECRET_ID`、`TENCENT_SECRET_KEY`、`COS_BUCKET`、`COS_REGION`，可选 `COS_DOMAIN`）——生成结果图会自动上传到 COS 并返回 COS 地址，不再经服务器中转，未配置时 `/api/edit` 会直接报错。详见「生成结果图存储（腾讯云 COS）」一节。

使用 `npm run dev` 时，保存 `.env` 会自动重启服务并重新加载配置。

启动：

```bash
npm run dev
```

浏览器打开 <http://localhost:3000>。

页面右上角“设置”支持按当前浏览器选择模型渠道，选择值只作为每次请求的 `provider` 字段发送，不会修改服务端环境变量，也不会影响其他用户。服务端默认渠道可设为 `bananarouter`、`baidu`、`banana2` 或 `seedream`。

## Seedream 5.0 Pro

在 `.env` 中配置火山方舟 API Key：

```env
ARK_API_KEY=你的火山方舟 API Key
SEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
SEEDREAM_MODEL=doubao-seedream-5-0-pro-260628
```

也可以用 `SEEDREAM_API_KEY` 单独覆盖 `ARK_API_KEY`。该渠道调用 `/images/generations` JSON 接口，完整原图和可选参考图以 PNG Data URL 传入，输出固定请求 `b64_json + png`，再上传腾讯云 COS。

Seedream 没有原生 Mask 参数。发给模型的提示词就是你输入的原文，不做任何拼接改写；Mask 只在 Node.js 内用于最终强制合成，不会生成或发送额外的区域图层。支持 1K/2K，参考图作为 `image` 数组第二项发送。

本地协议与像素合成验收：

```bash
npm run test:seedream
```

官方资料：[图片生成 API 参考](https://console.volcengine.com/ark/region:cn-beijing/docs/82379/1541523?lang=zh)、[图片生成教程](https://console.volcengine.com/ark/region:cn-beijing/docs/82379/1824121?lang=zh)。

## Banana 2 蒙版编辑管线

Banana 2 没有原生 `mask` 参数，因此该渠道使用服务端蒙版管线：

1. 根据 Mask alpha 识别编辑区。
2. 将完整原图和编辑提示词作为 Gemini 原生 `generateContent` 请求发给 Banana 2；有参考图时只额外发送参考图。发给模型的提示词就是你输入的原文，不做任何拼接改写。
3. 返回图只是候选结果；服务端再按原始 Mask 与原图强制合成，Mask 外的 RGBA 字节零改动（严格模式，固定行为，不可调）。

始终发送完整原图（不做局部裁剪）、始终严格边缘合成——这两点是用户明确要求去掉的可配置项，现在是固定行为，界面上不再暴露”局部裁剪””边缘模式””输出比例”这几个选项。可调的只剩 Alpha 阈值和 1K/2K/4K 输出分辨率。模型接口、模型名称、超时及默认处理参数可在 `.env` 覆盖。

本地像素级管线验收：

```bash
npm run test:banana2
```

## 百度 VOD 渠道探针

在 `.env` 配置 `BAIDU_IMAGE_API_KEY` 后运行：

```bash
npm run probe:baidu
```

探针会依次验证低质量文生图、文档支持的 `image[]` 图片编辑，以及文档未列出但实测可用的 `mask` 图片编辑。请求日志只输出状态、耗时、Request ID、尺寸和 Token，不输出 Key 或图片 Base64；测试图片保存在 `test-output/`。

已有 `test-output/baidu-source.png` 时，可跳过文生图，只重跑无 Mask/有 Mask 对照：

```bash
npm run probe:baidu -- --reuse-source
```

## 生成结果图存储（腾讯云 COS）

生成结果不再由 Node.js 服务器直接把图片编码成 base64 塞进接口响应，而是上传到腾讯云 COS 后只返回 COS 图片地址，浏览器直接从 COS/CDN 拉图，避免图片流量占用服务器公网带宽。

`.env` 必须配置：

```env
TENCENT_SECRET_ID=你的密钥 ID
TENCENT_SECRET_KEY=你的密钥 Key
COS_BUCKET=examplebucket-1250000000
COS_REGION=ap-guangzhou
# 可选：自定义域名或 CDN 域名
COS_DOMAIN=
```

未配置齐全时，`/api/edit` 会在真正调用模型渠道之前直接返回 500 错误，不会浪费一次生成调用，也不会静默退化成 base64。

对象路径规则：`generated/YYYY/MM/DD/时间戳-随机字符串.png`。

**必须在腾讯云控制台为 COS 存储桶开启 CORS**（安全管理 → 跨域访问 CORS 设置），否则"用结果继续编辑"功能会因为跨域画布污染而失败——该功能需要把结果图重新画进 Canvas 并导出，浏览器要求跨域图片带 `Access-Control-Allow-Origin` 响应头。仅展示图片本身不受此限制。

## Mask 的关键点

前端内部维护三张 Canvas：

1. `imageCanvas`：原图，并统一导出为 PNG。
2. `selectionCanvas`：只用于给用户显示半透明红色选区。
3. `maskBaseCanvas`：复制原图 RGB，并把所有像素强制设为 alpha 255，作为可安全恢复的保留区底图。
4. `maskCanvas`：真正提交给 API 的 mask；保留区沿用 `maskBaseCanvas`，用户涂抹处通过 `destination-out` 变为 alpha 0。
5. `maskPreviewCanvas`：仅用于展示；先绘制原图，再根据 `maskCanvas` 的 alpha 反向生成白色编辑区，不参与上传或下载。

原图与 mask 的像素尺寸和格式完全相同，mask 是带 alpha 通道的 PNG。透明区域表示希望模型编辑的区域。
Node.js 服务端会在调用渠道前再次检查 PNG、像素尺寸、8-bit RGBA 和透明编辑区域；校验失败时会直接返回具体错误，不会发送给上游。

后端的核心调用在 `server.js`。OpenAI Node SDK 只作为兼容客户端使用，请求实际发送给 BananaRouter：

```js
const client = new OpenAI({
  apiKey: process.env.BANANAROUTER_API_KEY,
  baseURL: "https://api.bananarouter.com/v1",
});

const result = await client.images.edit({
  model: "gpt-image-2",
  image: await toFile(imageBuffer, "source.png", { type: "image/png" }),
  mask: await toFile(maskBuffer, "mask.png", { type: "image/png" }),
  prompt,
  quality: "medium",
  response_format: "b64_json",
});
```

## 注意

- 官方文档说明 mask 是对模型的引导，边界不保证像传统图像软件一样像素级精确。
- 图片与 mask 必须同格式、同尺寸，且各自小于 50MB；mask 必须带 alpha 通道。
- API Key 以及腾讯云 COS 的 SecretId/SecretKey 只能放在服务端，不能写入前端 JavaScript。
- BananaRouter 当前文档存在冲突：图像编辑示例传入了 `mask`，但参数表及“mask 要求”标题又标注“暂未支持该参数”。本 Demo 按示例传入 mask；如果接口返回 mask 不支持，需要联系渠道方确认或开通，前端代码无法补齐供应商缺少的服务端能力。
- `API_DEBUG_ENABLED=true` 会把最近 5 次请求的图片临时保存在 Node.js 内存中。日志里的 Authorization 永远脱敏；重启进程会清空日志。部署到公网前建议改为 `false`。
- 生产环境还应补充登录鉴权、限流、用量控制、内容安全策略和持久化存储。

BananaRouter 文档：<https://bananarouter.com/docs/gpt-image-2>
