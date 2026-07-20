# 百度\-gpt\-image\-2原生接口

# gpt\-image\-2 接口文档

## 鉴权方式

所有接口使用 Bearer Token 鉴权，在请求 Header 中添加：

Authorization: Bearer \<your\-api\-key\>

---

## 图片生成（Image Generations）

根据文本 prompt 生成图片。

### 请求信息

|项目|说明|
|---|---|
|URL|[https://vod\.bj\.baidubce\.com/v3/aigc/v1/images/generations](https://vod.bj.baidubce.com/v3/aigc/v1/images/generations)|
|Method|POST|
|Content\-Type|application/json|

### 请求参数

|参数|类型|必填|说明|
|---|---|---|---|
|model|string|是|模型名称，目前仅支持 gpt\-image\-2|
|prompt|string|是|图片描述文本|
|n|integer|否|生成图片数量，范围 1～10，默认 1|
|size|string|否|图片分辨率。支持任意分辨率，要求：<br>1\. 两边必须是 16 像素的倍数；<br>2\. 长边最高可达 3,840 像素（4K）；<br>3\. 长宽比最高可达 3:1,示例：1024x1024;<br>4\. 总像素在655,360\~8,294,400之间;<br>5\. 超过2560x1440\(3,686,400像素\)为实验性功能，可能不稳定;<br>常用尺寸参考:1024x1024 \(正方\)、1536x1024\(横屏HD\)、1024x1536\(竖屏HD\)、2560x1440\(QHD，推荐上限\)|
|quality|string|否|图片质量，可选值：low、medium、high|
|output\_compression|integer|否|压缩级别，仅对 JPEG/WebP 有效。|
|moderation|string|否|内容审核级别。low 放宽过滤，auto（默认） 为标准过滤。|

### 请求示例

```Plain Text
curl --location --request POST 'https://vod.bj.baidubce.com/v3/aigc/v1/images/generations' \
--header 'Authorization: Bearer <your-api-key>' \
--header 'Content-Type: application/json' \
--data-raw '{
  "model": "gpt-image-2",
  "prompt": "一只猫",
  "n": 1,
  "size": "1024x1024",
  "quality": "low"
}'
```

### 响应参数

|参数|类型|说明|
|---|---|---|
|created|integer|响应创建时间戳（秒）|
|background|string|背景类型，如 opaque|
|data|array|生成的图片数据列表|
|data\[\]\.b64\_json|string|图片的 Base64 编码数据|
|output\_format|string|输出图片格式，如 png|
|quality|string|图片质量|
|size|string|图片分辨率|
|usage|object|Token 用量信息|
|usage\.input\_tokens|integer|输入 token 总数|
|usage\.input\_tokens\_details|object|输入 token 明细|
|usage\.input\_tokens\_details\.image\_tokens|integer|图片输入 token 数|
|usage\.input\_tokens\_details\.text\_tokens|integer|文本输入 token 数<br>|
|usage\.output\_tokens|integer|输出 token 数|
|usage\.total\_tokens|integer|总 token 数|

### 响应示例

```JSON
{
    "created": 1778487970,
    "background": "opaque",
    "data": [
        {
            "b64_json": "iVBORw0KG...tAAAAAElFTkSuQmCC"
        }
    ],
    "output_format": "png",
    "quality": "low",
    "size": "1024x1024",
    "usage": {
        "input_tokens": 9,
        "input_tokens_details": {
            "image_tokens": 0,
            "text_tokens": 9
        },
        "output_tokens": 196,
        "total_tokens": 205
    }
}
```

---

## 图片编辑（Image Edits）

基于已有图片和文本 prompt 进行图片编辑。

### 请求信息

|项目|说明|
|---|---|
|URL|[https://vod\.bj\.baidubce\.com/v3/aigc/v1/images/edits](https://vod.bj.baidubce.com/v3/aigc/v1/images/edits)|
|Method|POST|
|Content\-Type|multipart/form\-data|

### 请求参数

|参数|类型|必填|说明|
|---|---|---|---|
|model|string|是|模型名称，目前仅支持 gpt\-image\-2|
|prompt|string|是|图片编辑描述文本|
|image|file\[\]|是|需要编辑的原始图片文件<br>大小限制：单张图片最大50M，总图片最大为500M|
|n|integer|否|生成图片数量，范围 1～10，默认 1|
|size|string<br>|否|图片分辨率。支持任意分辨率，要求：<br>1\. 两边必须是 16 像素的倍数；<br>2\. 长边最高可达 3,840 像素（4K）；<br>3\. 长宽比最高可达 3:1,示例：1024x1024;<br>4\. 总像素在655,360\~8,294,400之间;<br>5\. 超过2560x1440\(3,686,400像素\)为实验性功能，可能不稳定;<br>常用尺寸参考:1024x1024 \(正方\)、1536x1024\(横屏HD\)、1024x1536\(竖屏HD\)、2560x1440\(QHD，推荐上限\)|
|quality|string|否|图片质量，可选值：low、medium、high|
|output\_compression|integer|否|压缩级别，仅对 JPEG/WebP 有效。|
|moderation|string|否|内容审核级别。low 放宽过滤，auto （默认）为标准过滤。|

### 请求示例

```Plain Text
curl --location --request POST 'https://vod.bj.baidubce.com/v3/aigc/v1/images/edits' \
--header 'Authorization: Bearer <your-api-key>' \
--form 'model="gpt-image-2"' \
--form 'prompt="一只猫"' \
--form 'n="1"' \
--form 'size="1024x1024"' \
--form 'quality="low"' \
--form 'image[]=@"/path/to/your/image1.png"'
--form 'image[]=@"/path/to/your/image2.png"'
```

### 响应参数

|参数|类型|说明|
|---|---|---|
|created|integer|响应创建时间戳（秒）|
|background|string|背景类型，如 opaque|
|data|array|生成的图片数据列表|
|data\[\]\.b64\_json|string<br>|图片的 Base64 编码数据<br>大小限制：单张图片最大50M，总图片最大为500M|
|output\_format|string|输出图片格式，如 png|
|quality|string|图片质量|
|size|string|图片分辨率|
|usage|object|Token 用量信息|
|usage\.input\_tokens|integer|输入 token 总数|
|usage\.input\_tokens\_details|object|输入 token 明细|
|usage\.input\_tokens\_details\.image\_tokens|integer|图片输入 token 数|
|usage\.input\_tokens\_details\.text\_tokens|integer|文本输入 token 数|
|usage\.output\_tokens|integer|输出 token 数|
|usage\.total\_tokens|integer|总 token 数|

### 响应示例

```JSON
{
    "created": 1778487970,
    "background": "opaque",
    "data": [
        {
            "b64_json": "iVBORw0KG...tAAAAAElFTkSuQmCC"
        }
    ],
    "output_format": "png",
    "quality": "low",
    "size": "1024x1024",
    "usage": {
        "input_tokens": 9,
        "input_tokens_details": {
            "image_tokens": 0,
            "text_tokens": 9
        },
        "output_tokens": 196,
        "total_tokens": 205
    }
}
```

## 报错说明

|code|说明|
|---|---|
|502|服务器问题，稍后重试|
|429|资源不足，稍后重试|
|408|请求超时，当前资源紧张|
|413|请求体过大|
|400|客户端问题\(参数错误\)|
|1033|Unknown error，联系技术同学查询|

