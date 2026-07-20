# Gemini 3.1 Flash Lite 多模态兜底与智能比例核对

本文档补充现有 `GPT-Image-2 多渠道重构与兜底设计` 与 `SPEC-GPT-Image-2多渠道重构与E2E`，用于约束两个容易被混淆的点：

1. `gemini-3.1-flash-lite` 作为多模态分析模型时的渠道兜底顺序。
2. `GPT-image-2` 与 `Nano Banana 2` 在单参考图生图场景下的“智能比例”处理差异。

## 1. gemini-3.1-flash-lite 多模态分析兜底

`gemini-3.1-flash-lite` 是分析 / 理解图片的多模态模型，不属于 GPT-image-2 生图渠道，也不能复用 GPT-image-2 的 MtuO、百度云、API Yi Official 生图队列。

### 1.1 默认渠道顺序

多模态分析请求必须按以下顺序尝试：

```text
gemini-3.1-flash-lite
  -> BananaRouter
  -> API易
```

要求：

- 第一优先级使用 BananaRouter。
- BananaRouter 不可用、超时、限流、返回不可解析内容或业务失败时，切换到 API易兜底。
- API易仅作为兜底渠道，不应在默认配置中排到 BananaRouter 前面。
- 该兜底队列只服务多模态分析，不改变 Nano Banana 2 / Nano Banana Pro 的生图队列，也不改变 GPT-image-2 的生图队列。

### 1.2 建议配置结构

如果项目已有统一渠道配置，应单独为分析模型保留模型族或用途字段，避免把分析模型写进生图模型的配置数组。

```json
{
  "version": 1,
  "analysisModels": {
    "gemini-3.1-flash-lite": [
      {
        "id": "bananarouter",
        "enabled": true,
        "timeoutMs": 120000,
        "note": "Gemini 3.1 Flash Lite 多模态分析默认渠道"
      },
      {
        "id": "apiyi-gemini",
        "enabled": true,
        "timeoutMs": 120000,
        "note": "Gemini 3.1 Flash Lite 多模态分析兜底渠道"
      }
    ]
  }
}
```

如果现有代码已经使用其他 provider id，应保留现有 id，不要为了文档重命名线上配置；但语义必须保持“BananaRouter 在前，API易在后”。

### 1.3 兜底触发规则

多模态分析请求建议沿用现有多渠道错误分类，但要保证一次失败不会直接让用户任务失败：

- 软错误：HTTP 429、临时网络错误、连接重置、DNS 临时失败。当前渠道最多退避重试 1 次，仍失败后切换下一渠道。
- 硬错误：HTTP 502 / 503 / 504、余额不足、资源耗尽、返回 HTML 网关页、返回乱码、返回结构无法解析。不要在当前渠道反复重试，直接切换下一渠道。
- 参数错误：请求体缺少图片、图片格式不支持、提示词为空、模型名被改错等客户端错误，不应盲目切渠道，应返回可定位的参数错误。

### 1.4 日志与验收

每次分析调用至少记录以下字段，便于确认兜底是否真的生效：

- 模型名：`gemini-3.1-flash-lite`。
- 渠道尝试顺序：例如 `bananarouter -> apiyi-gemini`。
- 每个渠道的耗时、HTTP 状态、错误分类和最终命中渠道。
- 输入图片数量、图片来源类型、图片尺寸读取结果。日志中不得完整打印 base64 图片内容。

验收标准：

1. 正常情况下，`gemini-3.1-flash-lite` 首先命中 BananaRouter。
2. 临时关闭或填错 BananaRouter Key 后，同一个分析请求能自动切到 API易。
3. API易兜底成功时，返回的分析结果保持同一业务结构，前端无需感知渠道变化。
4. 生图模型的渠道顺序不因该分析模型配置发生变化。

## 2. 智能比例模型差异

“智能比例”不能做成所有模型共用的一段参数拼装逻辑。`GPT-image-2` 与 `Nano Banana 2` 的上游要求不同，单参考图场景必须分支处理。具体智能比例算法以 [GPT-image-2智能比例制作文档.md](相关渠道开发文档/GPT-image-2智能比例制作文档.md) 为准。

### 2.1 GPT-image-2：实时计算并传递明确尺寸

在单参考图生图 / 改图场景下，如果用户选择 `GPT-image-2` 且比例模式为“智能比例”，输出尺寸应根据参考图实时计算出来。

处理要求：

- 只有 1 张参考图时，使用该参考图的宽高计算目标输出比例。
- multipart 文件、base64 data URL、本地已读取文件等可获取尺寸的输入，应在提交前或服务端接收后读取宽高。
- 根据参考图比例和当前启用的分辨率档位，计算出 GPT-image-2 支持的具体 `size`，再传给 Server / 上游。
- 不能把“智能比例”原样作为字符串传给 GPT-image-2 上游；上游应收到已经计算完成的尺寸参数。
- 多参考图按智能比例制作文档处理：默认读取第一张主参考图；如果产品支持主图标记，则读取用户指定主图。

示例：

```json
{
  "model": "gpt-image-2",
  "prompt": "保留主体与构图，替换背景为现代室内场景",
  "image": ["data:image/png;base64,<截断>"],
  "size": "1536x1024",
  "quality": "high"
}
```

验收重点：选择 `GPT-image-2` + 单参考图 + 智能比例时，最终请求体里必须出现计算后的明确 `size`，并且该尺寸与参考图比例匹配。

### 2.2 Nano Banana 2：单参考图智能比例不传长宽比字段

`Nano Banana 2` 的智能比例逻辑与 `GPT-image-2` 完全不同。为了保证输出图跟随单张参考图的长宽比，单参考图生图时不传长宽比字段；但分辨率档位可以继续传递，用于提升生成图片分辨率，例如 `1K` / `2K` / `4K`。

强制要求：

- 适用条件：`model = Nano Banana 2`，且参考图数量为 1，且用户选择“智能比例”。
- 前端提交给 Server 时，不应携带长宽比字段，但可以携带分辨率档位字段。
- 服务端请求映射时也要做一次兜底清理，避免旧前端或外部调用者传入残留长宽比字段。
- 不要传 `aspect_ratio`。
- 不要传 `aspectRatio`。
- 不要传 `imageConfig.aspectRatio`。
- 不要传 `image_config.aspect_ratio`。
- 可以传 `imageSize` / `image_size` / `imageConfig.imageSize` / `resolution` / `outputResolution` 这类项目内用于表达分辨率档位的字段。
- 不要用 `null`、空字符串、`auto`、`same_as_input` 等值占位长宽比；正确行为是长宽比字段不存在。

正确提交体示例：

```json
{
  "model": "nano-banana-2",
  "prompt": "保留服装和人物姿态，替换为自然光棚拍背景",
  "image": ["https://global.sanshengai.net/cases/input.webp"],
  "imageSize": "2K"
}
```

错误提交体示例：

```json
{
  "model": "nano-banana-2",
  "prompt": "保留服装和人物姿态，替换为自然光棚拍背景",
  "image": ["https://global.sanshengai.net/cases/input.webp"],
  "aspect_ratio": "auto",
  "resolution": "2K"
}
```

验收重点：选择 `Nano Banana 2` + 单参考图 + 智能比例时，前端到 Server 的请求体以及 Server 到上游的请求体都不能出现长宽比字段；如果用户选择了 `2K` / `4K` 等分辨率档位，请求体应继续携带对应分辨率字段。日志里应能看到长宽比字段不存在，而不是存在但值为空。

### 2.3 分支矩阵

| 模型 | 场景 | 智能比例处理 | 向 Server 传参规则 |
| --- | --- | --- | --- |
| `GPT-image-2` | 单参考图 | 读取参考图宽高，实时计算具体 `size` | 是，传计算后的明确尺寸 |
| `GPT-image-2` | 多参考图 | 按智能比例制作文档读取第一张主参考图或用户指定主图 | 传计算后的明确尺寸 |
| `Nano Banana 2` | 单参考图 | 不传长宽比，依赖上游跟随参考图比例；分辨率档位可继续生效 | 不传长宽比；可传分辨率档位 |
| `Nano Banana 2` | 多参考图 | 没有唯一原图比例，按产品规则或显式尺寸处理 | 按产品规则处理，不套用单图红线 |

## 3. 开发检查清单

实现或复核时按以下顺序检查：

1. `gemini-3.1-flash-lite` 的分析调用入口是否走独立分析模型路由。
2. 分析模型默认渠道是否为 BananaRouter 第一、API易第二。
3. BananaRouter 分析失败时，API易是否能接住同一请求并返回同结构结果。
4. `GPT-image-2` 单参考图智能比例是否能从参考图实时计算出明确 `size`。
5. `Nano Banana 2` 单参考图智能比例是否在前端提交体中彻底移除长宽比字段，同时保留分辨率档位字段。
6. 服务端是否二次清理 `Nano Banana 2` 单参考图智能比例残留的长宽比字段。
7. 日志是否能展示最终请求体摘要，用来证明 GPT-image-2 是“计算后传尺寸”，Nano Banana 2 是“不传长宽比但可传分辨率”。

## 4. 最小验收用例

### 4.1 多模态分析兜底

1. 准备一张真实参考图。
2. 调用 `gemini-3.1-flash-lite` 分析入口，确认默认命中 BananaRouter。
3. 临时让 BananaRouter 返回 401、429、502 或超时。
4. 重试同一分析请求，确认请求切到 API易并得到可用分析结果。
5. 检查日志中渠道尝试顺序为 `BananaRouter -> API易`。

### 4.2 GPT-image-2 智能比例

1. 上传 1 张非正方形参考图，例如 1536x1024。
2. 选择 `GPT-image-2` 与“智能比例”。
3. 提交生成请求。
4. 检查最终请求体包含按参考图比例计算出的明确 `size`。
5. 检查输出图比例与参考图比例一致或落在项目定义的允许误差内。

### 4.3 Nano Banana 2 智能比例

1. 上传 1 张非正方形参考图，例如 1536x1024。
2. 选择 `Nano Banana 2` 与“智能比例”。
3. 提交生成请求。
4. 检查前端到 Server 的请求体中不存在 `aspect_ratio`、`aspectRatio`、`imageConfig.aspectRatio`、`image_config.aspect_ratio` 等长宽比字段。
5. 如果用户选择了 `2K` / `4K`，检查前端到 Server 的请求体中仍携带 `imageSize` / `image_size` / `resolution` 等项目实际使用的分辨率档位字段。
6. 检查 Server 到上游的请求体中同样不存在长宽比字段，并保留合法分辨率档位字段。
7. 检查输出图与原参考图保持相同比例，并按所选分辨率档位提升清晰度。

## 5. 常见错误

- 把 `gemini-3.1-flash-lite` 放进 GPT-image-2 生图渠道队列，导致分析失败时切到错误 provider。
- 把 Nano Banana 2 的“智能比例”当成 GPT-image-2 一样计算 `size` 后传参，导致上游不再按原参考图比例和分辨率出图。
- 把 Nano Banana 2 的分辨率档位字段也误删，导致智能比例只能跟随画幅但无法提升出图分辨率。
- 只把长宽比字段设为 `auto`、`null` 或空字符串，而不是彻底删除字段。
- 只在前端删除长宽比字段，服务端没有兜底清理，外部 OpenAPI 调用仍可能把错误字段传给上游。
- 多参考图场景没有主参考图规则或用户标记时随意取图，造成不可解释的裁切或拉伸。