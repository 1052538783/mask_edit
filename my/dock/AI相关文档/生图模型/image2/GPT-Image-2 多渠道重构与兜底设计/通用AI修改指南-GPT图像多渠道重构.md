# 通用 AI 修改指南：GPT 图像多渠道重构、URL 传图、压缩与部署

更新时间：2026-06-26  
适用对象：AI Code / 编程助手 / 开发工程师  
适用场景：任何需要把图像生成项目改造成“多渠道可配置、OpenAPI URL 传图、真实 E2E、Sharp 跨平台部署”的项目

> 这是一份通用修改文档，不绑定具体项目路径。AI Code 接手其他项目时，可以按本文流程审查、规划、修改和验证。

## 1. 工作原则

AI Code 在开始改代码前必须先完成：

1. 备份项目。
2. 安装依赖。
3. 扫描项目结构与核心调用链。
4. 阅读用户提供的渠道文档、部署文档、历史踩坑文档。
5. 先写 SPEC / 实施计划，确认后再改业务代码。
6. 每一类改动都必须有可执行验证，不允许只凭推测完成。

必须避免：

- 删除旧渠道实现。
- 把运行时配置只存在前端本地存储。
- 把 URL 图片无脑下载成 base64 再转发。
- 把不同供应商的“兼容接口”想当然统一成同一种请求体。
- 为了通过测试使用 mock 或假成功。
- 生产构建包含 DEV 调试页面或测试隧道代码。

## 2. 前置审查清单

检查：

- 是否有 `package.json`、锁文件、启动脚本。
- 是否已有 `.env` / `.env.local`。
- 是否有 server route / backend API。
- 是否有图像上传、图像压缩、base64、URL 传图逻辑。
- 是否使用 `sharp` 或其他原生依赖。
- 是否已有 E2E / 测试报告。

建议命令：

```bash
npm ci
npm run typecheck
npm run build
```

如果项目不是 npm，按项目实际包管理器替换。

## 3. 代码搜索关键词

AI Code 应搜索：

```text
gpt-image
images/generations
images/edits
b64_json
image_url
image[]
base64
data:image
fetch(url)
sharp
cloudflared
trycloudflare
fallback
provider
apiyi
mtuo
baidu
banana
nano-banana
gemini
```

目标是定位：

- 生图主入口。
- 上游 provider adapter。
- 兜底策略。
- 错误分类。
- 图片上传/压缩。
- OpenAPI 路由。
- 日志与调试工具。

## 4. SPEC 必须覆盖的内容

SPEC 至少包含：

1. 当前实现差距。
2. 目标渠道顺序。
3. 每个渠道的实际请求格式。
4. URL 传图规则。
5. base64 / multipart 图片规则。
6. 错误分类与重试策略。
7. 配置后台设计。
8. 配置持久化与热更新。
9. DEV 调试隔离。
10. Sharp 跨平台部署方案。
11. E2E 测试计划。
12. 验收标准。

不要只写“实现多渠道兜底”这种大话；必须写清楚每个渠道的端点、字段、限制。

## 5. 多渠道配置后台通用设计

真实运行配置必须在服务端，不能只存在前端 IndexedDB。

推荐结构：

```text
server/config/defaults.ts       默认配置
server/config/configStore.ts    读取/写入/热更新
server/providers/*              各渠道 adapter
admin 页面                      配置 UI
admin API                       GET/PUT/RESET
```

运行逻辑：

```text
服务启动
  -> 读取持久化配置文件
  -> 合并默认值
  -> 写入 Node.js 内存快照

Admin 保存
  -> 校验 schema
  -> 写临时文件
  -> 原子 rename
  -> 更新内存快照
```

如果写文件失败，不能只更新内存，否则会出现“当前生效但重启丢失”的假成功。

配置文件示例：

```json
{
  "version": 1,
  "families": {
    "gpt-image-2": [
      { "id": "mtuo", "enabled": true, "timeoutMs": 480000, "note": "MtuO 官方转发" },
      { "id": "baidu-cloud", "enabled": true, "timeoutMs": 480000, "note": "百度云" },
      { "id": "apiyi-official", "enabled": true, "timeoutMs": 480000, "note": "API Yi 官方中转" },
      { "id": "bananarouter", "enabled": false, "timeoutMs": 480000, "note": "旧逆向渠道" },
      { "id": "apiyi-vip", "enabled": false, "timeoutMs": 480000, "note": "旧 VIP 逆向渠道" }
    ],
    "nano-banana-pro": [
      { "id": "bananarouter", "enabled": false, "timeoutMs": 480000, "note": "Nano Banana Pro，默认禁用，后续测试或恢复时由 Admin 启用" },
      { "id": "apiyi-gemini", "enabled": false, "timeoutMs": 480000, "note": "Nano Banana Pro 备用渠道，默认禁用" }
    ]
  }
}
```

后台 UI 至少支持：排序、启用/禁用、备注、超时、保存、恢复默认、显示当前配置来源和持久化文件路径。

如果项目原先已有 Nano Banana Pro，不要为了临时下线而删除 provider、路由或前端入口；应将它纳入服务端配置模型和 Admin 后台，默认 `enabled: false`。以后需要测试或恢复 Nano Banana Pro 时，只通过 Admin 启用、排序和保存配置，不再重新改代码和打包，降低运营和回滚成本。

如果项目存在复杂提示词，Admin 还应提供 Prompt 配置后台：

- 全局 Prompt 模板可编辑。
- 风格/业务变量可编辑。
- 保存后服务端实时生效。
- 重启后从持久化文件恢复。
- 前端首页应提供进入“API 配置”和“Prompt 配置”的按钮，避免手动输入后台 URL。

如果项目部署到内网，可以不加密码；如果可能暴露公网，必须加鉴权。

## 6. 渠道请求形态不要想当然统一

同样叫“OpenAI 兼容”，不同供应商可能只兼容一部分。AI Code 必须用真实 E2E 验证每个渠道的请求格式。

### 6.1 MtuO 常见形态

文生图：

```http
POST {base}/v1/images/generations
Content-Type: application/json
```

URL 图生图如果是官方新版 Images API，应优先测试：

```http
POST {base}/v1/images/edits
Content-Type: application/json
```

```json
{
  "model": "gpt-image-2",
  "prompt": "...",
  "images": [
    { "image_url": "https://example.com/ref.jpg" }
  ],
  "size": "1024x1024",
  "quality": "medium",
  "output_format": "jpeg"
}
```

不要假设 `{ "image": ["https://..."] }` 在 MtuO 一定可用。它在一些供应商可用，在另一些会 500。

MtuO 还应做节点测速：

```http
GET {node}/v1/models
```

选择最快健康节点，短时间缓存。

### 6.2 API Yi 常见形态

API Yi 可能支持扩展格式：

```http
POST {base}/v1/images/generations
Content-Type: application/json
```

```json
{
  "model": "gpt-image-2",
  "prompt": "...",
  "image": ["https://example.com/ref.jpg"],
  "size": "1024x1024"
}
```

但它不一定接受官方 JSON edits URL 形态。必须实测。

### 6.3 百度云常见形态

百度云可能使用私有接口：

```http
POST https://vod.bj.baidubce.com/v3/aigc/v1/images/generations
Content-Type: application/json
```

```json
{
  "model": "gpt-image-2",
  "prompt": "...",
  "image": ["https://example.com/ref.jpg"],
  "n": 1,
  "size": "1024x1024",
  "quality": "medium"
}
```

百度返回通常是 `data[].b64_json`，必须做 Base64 截断展示，避免日志 OOM。

## 7. URL 传图规则

OpenAPI 收到 URL 图片时，不要默认下载。

正确做法：

```text
URL 输入
  -> 按渠道规则规范化 URL
  -> 作为 URL 字段传给上游
```

只有以下场景才允许下载：

- 用户明确上传的是文件或 base64。
- 某个内部素材化流程必须把已知可信 URL 转成 bytes。
- 下载域名在白名单内，且有内网低成本域名可用。

如果项目有三笙图片域名，转换规则示例：

1. 用 JavaScript 正则匹配 host、process、path。
2. 匹配则输出：

```text
https://global.sanshengai.net{path}?imageMogr2/format/webp
```

3. 不匹配则原样传。
4. 如果是 bytes/base64 素材化，下载时使用：

```text
https://sansheng-1375644169.cos.ap-nanjing.myqcloud.com{path}
```

不要把这个规则套到所有渠道，除非用户明确要求。某些渠道只需要原始 URL。

## 8. 图片压缩通用要求

### 8.1 前端上传压缩

规则：

1. 单张原图超过 20MB，拒绝。
2. 默认等比压缩到最长边不超过 4095px。
3. 输出 WebP。
4. 质量 90%。
5. 如果所有图片合计超过 20MB，把全部已选图片再次压缩到 2048px WebP 90%。
6. 如果压缩后单图仍超过 10MB，拒绝。
7. 如果压缩后总请求仍超过 20MB，拒绝。

### 8.2 服务端兜底压缩

前端压缩不够，OpenAPI multipart 也绕过前端，因此服务端必须再做一次兜底。

推荐用 Sharp：

```text
非 URL 图片
  -> Sharp rotate
  -> resize fit inside maxEdge
  -> webp quality 90
  -> 如果总请求仍大，降低 maxEdge
  -> 如果上游拒绝 WebP，转 JPEG 90 再试一次
```

请求大小估算必须包含：

```text
Prompt UTF-8 字节数 + 图片字节数
```

### 8.3 WebP 不支持时降级

如果上游错误信息包含 `webp unsupported`、`not support webp`、`invalid webp`、`不支持 webp` 等，应对本地图片转 JPEG 90 重新请求一次。不要无限重试。

## 9. 错误分类与兜底

软错误：429、临时网络波动、ECONNRESET、ETIMEDOUT、偶发空响应、未知 transient error。

处理：当前渠道指数退避重试 1 次，仍失败切下一个渠道。

硬错误：超时、502/503/504、余额不足、资源不足、明确 server error、HTML、乱码、非 JSON、按渠道契约无法解析。

处理：不重试，立即切下个渠道。

鉴权错误：401/403/API key 缺失/权限不足。不要盲目重试当前渠道，可按业务决定是否切其它渠道。

## 10. DEV 调试工具隔离

Prompt 调试台和日志大浮层不能进入生产构建。

推荐做法：

- Prompt 调试台做成独立脚本或只在 development 动态加载。
- `/api/logs` 生产环境返回 404。
- 生产构建后 grep 关键字确认调试代码不在 bundle 中。

日志应包含：参考图数量、参考图顺序、参考图类型和体积、分辨率、估算输入 token、估算成本、原始请求摘要、上游响应摘要、耗时、tokens、失败原因、Base64 截断。

## 11. Sharp 跨平台部署规则

如果项目使用 Sharp，并且要在 Windows/macOS 构建 Linux standalone 产物，必须注意：

1. 生产构建使用 webpack，不要用 Turbopack。
2. `next.config` 使用 `output: 'standalone'`。
3. 打包脚本显式安装 Linux sharp runtime。
4. 复制 Linux `@img/sharp-*` 包进入 standalone。
5. 删除 win32/darwin native 包。
6. 校验无软链、无 `sharp-<hash>` 引用、有 `@img/sharp-linux-x64`、有 `@img/sharp-libvips-linux-x64`。

不要指望服务器上 `npm install sharp` 修复 standalone 产物。

## 12. 真实 E2E 要求

必须真实调用上游，不 mock。

流程：

1. 启动本地服务。
2. 启动本地静态测试图片服务。
3. 用 `cloudflared tunnel --url <local>` 获取 trycloudflare 公网 URL。
4. 临时只启用一个渠道。
5. 对每个目标模型族和每个目标渠道分别调用 OpenAPI URL 图生图。
6. 额外调换渠道顺序并再次真实生图，验证运行时配置顺序确实生效。
7. 记录请求、响应、耗时、生成图片。
8. 恢复渠道配置。
9. 输出 HTML 报告。

HTML 报告至少包含：模型族、渠道名、场景类型、HTTP 状态、成功/失败、耗时、真实图片、请求体摘要、响应摘要、Base64 截断。

如果需求包含 Nano Banana，E2E 不能只测 GPT-image-2；必须逐个测试 Nano Banana 的目标渠道，例如 BananaRouter 和 API Yi Gemini。若项目原先已有 Nano Banana Pro，还必须验证默认配置下 Nano Banana Pro 处于禁用状态，并通过 Admin 启用后能被真实 E2E 选中调用，测试完成后再恢复为禁用。

真实 E2E 的理想统计应能说明：

```text
HTTP 200: 目标用例总数
成功: 目标用例总数
失败: 0
```

## 13. 必跑验证命令

修改前先建立基线：

```bash
npm run typecheck
npm run build
```

涉及 Sharp、图片压缩、server route、部署脚本时：

```bash
npm run build:linux
```

涉及渠道、OpenAPI、URL 传图、兜底逻辑时：

```bash
npm run e2e:real
```

修改脚本时：

```bash
node --check scripts/e2e-real-generation.mjs
node --check scripts/dev-prompt-console.mjs
```

## 14. 常见坑

1. 把 MtuO URL 图生图写成 `generations + image`，上游 500。应使用 `edits + images[].image_url`。
2. 把 API Yi Official 改成 MtuO 的 `images[].image_url`，可能返回 `Content-Type isn't multipart/form-data`。应实测保留它可用的格式。
3. 把百度 JSON URL 传图打到 `/images/edits`，可能报 `Content-Type application/json is not supported`。应打到百度 generations 接口。
4. 把三笙 URL 规则套到所有渠道，可能导致不必要的 URL 改写。应仅在明确需要的渠道应用。
5. 只做前端压缩，OpenAPI multipart 仍可绕过。服务端必须兜底。
6. 生产构建误带 DEV 调试台，会泄漏调试接口和增加包体。
7. Windows PowerShell 读写 UTF-8 文件可能导致中文注释乱码。
8. Windows 中文路径下直接用 tar 写绝对 zip 路径可能失败，改用相对路径。
9. TypeScript 中 `??` 不能和 `||` / `&&` 不加括号混用。
10. 不要用 mock E2E 骗过“真实上游”要求。

## 15. 给后续 AI Code 的执行顺序

接手其它项目时：

1. 备份。
2. 安装依赖。
3. 跑基线验证。
4. 搜索 provider / image / base64 / sharp / OpenAPI 相关代码。
5. 读用户渠道文档。
6. 写 SPEC。
7. 先做配置模型和后台。
8. 再做 provider adapter。
9. 再做 OpenAPI URL 传图。
10. 再做压缩和 Sharp。
11. 再做 DEV 调试隔离。
12. 最后做真实 E2E 和部署包。

每一步都要跑对应验证，不要攒到最后一次性修。
