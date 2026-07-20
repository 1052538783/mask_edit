# **Seedream 5.0 Pro**

面向高精度图片生成场景，提供更精准的位置与元素控制能力。支持文生图、单张图生图、多参考图生图。调用方式与 5.0 Lite 相同，替换 model 字段即可。

当前最新的**模型名**： `doubao-seedream-5-0-pro-260628`

**输入类型**：图片、文本

**输入参考图时的限制**：

- 单次生图最多支持传入 10 张参考图，但参考图超过1张时会增加成本。
- 宽高比（宽/高）范围：[1/16, 16]
- 宽高长度（px） \> 14

- 大小：不超过 30 MB

- 总像素：不超过 `6000x6000=36000000` px （对单张图宽度和高度的像素乘积限制，而不是对宽度或高度的单独值进行限制）

**输出类型**：图片

**分辨率**：1K, 2K

**输出格式**：png,jpeg

**生成数量**：仅支持生成单图;(Seedream 5.0 Pro 暂不支持一次生成多图，需要多图请并发请求)

## 模型定价

| 模型名称                | 输入图单价（元/张）     | 输出图单价（元/张）              |
| ----------------------- | ----------------------- | -------------------------------- |
| doubao-seedream-5-0-pro | 首张免费第 2 张起：0.02 | ≤ 236万像素：0.30236万像素：0.60 |

------

## 文生图（纯文本输入单图输出）

通过给模型提供清晰准确的文字指令，即可快速获得符合描述的高质量单张图片。

```
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-5-0-pro-260628",
    "prompt": "充满活力的特写编辑肖像，模特眼神犀利，头戴雕塑感帽子，色彩拼接丰富，眼部焦点锐利，景深较浅，具有Vogue杂志封面的美学风格，采用中画幅拍摄，工作室灯光效果强烈。",
    "size": "2K",
    "output_format":"png",
    "watermark": false
}'
```

## 图文生图（单图输入单图输出）

基于已有图片，结合文字指令进行图像编辑，包括图像元素增删、风格转化、材质替换、色调迁移、改变背景/视角/尺寸等。

```
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-5-0-pro-260628",
    "prompt": "保持模特姿势和液态服装的流动形状不变。将服装材质从银色金属改为完全透明的清水（或玻璃）。透过液态水流，可以看到模特的皮肤细节。光影从反射变为折射。",
    "image": "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_5_imageToimage.png",
    "size": "2K",
    "output_format":"png",
    "watermark": false
}'
```

## 多图融合（多图输入单图输出）

根据您输入的文本描述和多张参考图片，融合它们的风格、元素等特征来生成新图像。如衣裤鞋帽与模特图融合成穿搭图，人物与风景融合为人物风景图等。

```
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-5-0-pro-260628",
    "prompt": "将图1的服装换为图2的服装",
    "image": ["https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_imagesToimage_1.png", "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_5_imagesToimage_2.png"],
    "sequential_image_generation": "disabled",
    "size": "2K",
    "output_format":"png",
    "watermark": false
}'
```

------

## 交互编辑

> 仅 Seedream 5.0 Pro 支持该能力。通过在参考图上叠加标记（如坐标点、涂鸦、草图等），配合文本提示词精确指定编辑位置与内容。

### 精准坐标

在参考图上通过坐标点或标注建立位置对应关系，模型将按标记的坐标位置进行局部编辑，实现物品替换、元素定位等精细化操作。

------

Doubao Seedream 4.0\-5.0 原生支持文本、单图和多图输入，实现基于主体一致性的多图融合创作、图像编辑、组图生成等多样玩法，让图像创作更加自由可控。

<div data-tips="true" data-tips-type="tip" data-tips-is-title="true">新模型上线</div>


<div data-tips="true" data-tips-type="tip"><strong>Seedream 5.0 Pro</strong> （Model ID: <code>doubao-seedream-5-0-pro-260628</code>）已上线，面向高精度图片生成场景，提供更精准的位置与元素控制能力。支持文生图、单张图生图、多参考图生图。调用方式与 5.0 Lite 相同，替换 <code>model</code> 字段即可。</div>

------

# 进阶使用

<span id=".5Lqk5LqS57yW6L6R"></span>
## 交互编辑

> 仅 Seedream 5.0 Pro 支持该能力。通过在参考图上叠加标记（如坐标点、涂鸦、草图等），配合文本提示词精确指定编辑位置与内容。


<span id=".57K-5YeG5Z2Q5qCH"></span>
### 精准坐标

在参考图上通过坐标点或标注建立位置对应关系，模型将按标记的坐标位置进行局部编辑，实现物品替换、元素定位等精细化操作。


<span aceTableMode="list" aceTableWidth="1,1,1"></span>
| 提示词                                                       | 输入图                                                       | 输出                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 根据左侧拼图中的标记对应关系进行编辑：将上方图中标注的两个物品，分别替换到下方人物手中相同标记的位置。 | <span>![图片](https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input1.png) </span> | <span>![图片](https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_output1.png) </span> |



<Tabs>
<Tab zoneid="cEKkNKQbkW" title="Curl">
<TabTitle>Curl</TabTitle>

```Bash
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-5-0-pro-260628",
    "prompt": "根据左侧拼图中的标记对应关系进行编辑：将上方图中标注的两个物品，分别替换到下方人物手中相同标记的位置。",
    "image": "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input1.png",
    "size": "2K",
    "output_format":"png",
    "watermark": false
}'
```



* 您可按需替换 Model ID。Model ID 查询见 [模型列表](https://www.volcengine.com/docs/82379/1330310)。


</Tab>
<Tab zoneid="l9Anwarik2" title="Python">
<TabTitle>Python</TabTitle>

```Python
import os
# Install SDK:  pip install 'volcengine-python-sdk[ark]'
from volcenginesdkarkruntime import Ark 

client = Ark(
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
)
 
imagesResponse = client.images.generate( 
    # Replace with Model ID
    model="doubao-seedream-5-0-pro-260628", 
    prompt="根据左侧拼图中的标记对应关系进行编辑：将上方图中标注的两个物品，分别替换到下方人物手中相同标记的位置。",
    image="https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input1.png",
    size="2K",
    output_format="png",
    response_format="url",
    watermark=False
) 
 
print(imagesResponse.data[0].url)
```



</Tab>
<Tab zoneid="ntBMqVLSqa" title="Java">
<TabTitle>Java</TabTitle>

```Java
package com.ark.sample;


import com.volcengine.ark.runtime.model.images.generation.*;
import com.volcengine.ark.runtime.service.ArkService;
import okhttp3.ConnectionPool;
import okhttp3.Dispatcher;

import java.util.Arrays; 
import java.util.List; 
import java.util.concurrent.TimeUnit;

public class ImageGenerationsExample { 
    public static void main(String[] args) {
        String apiKey = System.getenv("ARK_API_KEY");
        ConnectionPool connectionPool = new ConnectionPool(5, 1, TimeUnit.SECONDS);
        Dispatcher dispatcher = new Dispatcher();
        ArkService service = ArkService.builder()
                .baseUrl("https://ark.cn-beijing.volces.com/api/v3") // The base URL for model invocation
                .dispatcher(dispatcher)
                .connectionPool(connectionPool)
                .apiKey(apiKey)
                .build();

        GenerateImagesRequest generateRequest = GenerateImagesRequest.builder()
                .model("doubao-seedream-5-0-pro-260628") // Replace with Model ID
                .prompt("根据左侧拼图中的标记对应关系进行编辑：将上方图中标注的两个物品，分别替换到下方人物手中相同标记的位置。")
                .image("https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input1.png")
                .size("2K")
                .outputFormat("png")
                .responseFormat(ResponseFormat.Url)
                .stream(false)
                .watermark(false)
                .build();
                
        ImagesResponse imagesResponse = service.generateImages(generateRequest);
        System.out.println(imagesResponse.getData().get(0).getUrl());

        service.shutdownExecutor();
    }
}
```



</Tab>
<Tab zoneid="utSlt24pWt" title="Go">
<TabTitle>Go</TabTitle>

```Go
package main

import (
    "context"
    "fmt"
    "os"
    
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime"
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime/model"
    "github.com/volcengine/volcengine-go-sdk/volcengine"
)

func main() {
    client := arkruntime.NewClientWithApiKey(
        os.Getenv("ARK_API_KEY"),
        // The base URL for model invocation
        arkruntime.WithBaseUrl("https://ark.cn-beijing.volces.com/api/v3"),
    )    
    ctx := context.Background()
    outputFormat := model.OutputFormatPNG

    generateReq := model.GenerateImagesRequest{
       Model:          "doubao-seedream-5-0-pro-260628",
       Prompt:         "根据左侧拼图中的标记对应关系进行编辑：将上方图中标注的两个物品，分别替换到下方人物手中相同标记的位置。",
       Image:          volcengine.String("https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input1.png"),
       Size:           volcengine.String("2K"),
       OutputFormat:   &outputFormat,
       ResponseFormat: volcengine.String("url"),
       Watermark:      volcengine.Bool(false),
    }

    imagesResponse, err := client.GenerateImages(ctx, generateReq)
    if err != nil {
       fmt.Printf("generate images error: %v\n", err)
       return
    }

    fmt.Printf("%s\n", *imagesResponse.Data[0].Url)
}
```



</Tab>
<Tab zoneid="wufgfbC1DW" title="OpenAI">
<TabTitle>OpenAI</TabTitle>

```Python
import os
from openai import OpenAI

client = OpenAI( 
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
) 

imagesResponse = client.images.generate( 
    model="doubao-seedream-5-0-pro-260628",
    prompt="根据左侧拼图中的标记对应关系进行编辑：将上方图中标注的两个物品，分别替换到下方人物手中相同标记的位置。",
    size="2K",
    output_format="png",
    response_format="url",
    extra_body = {
        "image": "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input1.png",
        "watermark": False
    }
) 

print(imagesResponse.data[0].url)
```



</Tab>
</Tabs>


<span id=".5Lu75oSP5qCH6K6w"></span>
### 任意标记

在参考图上通过手绘草图、涂鸦、圈选等任意标记指定编辑区域，模型将识别标记范围并在其中生成或替换内容，同时自然融入原有场景。


<span aceTableMode="list" aceTableWidth="1,1,1"></span>
| 提示词                                                       | 输入图                                                       | 输出                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 根据手绘草图对图像进行编辑。在左下角标记区域添加一叠真实的杂志或艺术画册，并在右侧标记区域添加一个带杯碟的陶瓷杯咖啡。移除所有草图线条。保持构图不变。让新添加的物体自然融入原有场景中。 | <span>![图片](https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input2.png) </span> | <span>![图片](https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_output2.png) </span> |



<Tabs>
<Tab zoneid="AzvNlWigzk" title="Curl">
<TabTitle>Curl</TabTitle>

```Bash
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-5-0-pro-260628",
    "prompt": "根据手绘草图对图像进行编辑。在左下角标记区域添加一叠真实的杂志或艺术画册，并在右侧标记区域添加一个带杯碟的陶瓷杯咖啡。移除所有草图线条。保持构图不变。让新添加的物体自然融入原有场景中。",
    "image": "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input2.png",
    "size": "2K",
    "output_format":"png",
    "watermark": false
}'
```



* 您可按需替换 Model ID。


</Tab>
<Tab zoneid="pga2xFp6YY" title="Python">
<TabTitle>Python</TabTitle>

```Python
import os
# Install SDK:  pip install 'volcengine-python-sdk[ark]'
from volcenginesdkarkruntime import Ark 

client = Ark(
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
)
 
imagesResponse = client.images.generate( 
    # Replace with Model ID
    model="doubao-seedream-5-0-pro-260628", 
    prompt="根据手绘草图对图像进行编辑。在左下角标记区域添加一叠真实的杂志或艺术画册，并在右侧标记区域添加一个带杯碟的陶瓷杯咖啡。移除所有草图线条。保持构图不变。让新添加的物体自然融入原有场景中。",
    image="https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input2.png",
    size="2K",
    output_format="png",
    response_format="url",
    watermark=False
) 
 
print(imagesResponse.data[0].url)
```



</Tab>
<Tab zoneid="IjIQ3w3EWI" title="Java">
<TabTitle>Java</TabTitle>

```Java
package com.ark.sample;


import com.volcengine.ark.runtime.model.images.generation.*;
import com.volcengine.ark.runtime.service.ArkService;
import okhttp3.ConnectionPool;
import okhttp3.Dispatcher;

import java.util.Arrays; 
import java.util.List; 
import java.util.concurrent.TimeUnit;

public class ImageGenerationsExample { 
    public static void main(String[] args) {
        String apiKey = System.getenv("ARK_API_KEY");
        ConnectionPool connectionPool = new ConnectionPool(5, 1, TimeUnit.SECONDS);
        Dispatcher dispatcher = new Dispatcher();
        ArkService service = ArkService.builder()
                .baseUrl("https://ark.cn-beijing.volces.com/api/v3") // The base URL for model invocation
                .dispatcher(dispatcher)
                .connectionPool(connectionPool)
                .apiKey(apiKey)
                .build();

        GenerateImagesRequest generateRequest = GenerateImagesRequest.builder()
                .model("doubao-seedream-5-0-pro-260628") // Replace with Model ID
                .prompt("根据手绘草图对图像进行编辑。在左下角标记区域添加一叠真实的杂志或艺术画册，并在右侧标记区域添加一个带杯碟的陶瓷杯咖啡。移除所有草图线条。保持构图不变。让新添加的物体自然融入原有场景中。")
                .image("https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input2.png")
                .size("2K")
                .outputFormat("png")
                .responseFormat(ResponseFormat.Url)
                .stream(false)
                .watermark(false)
                .build();
                
        ImagesResponse imagesResponse = service.generateImages(generateRequest);
        System.out.println(imagesResponse.getData().get(0).getUrl());

        service.shutdownExecutor();
    }
}
```



</Tab>
<Tab zoneid="z2aGBpOL7N" title="Go">
<TabTitle>Go</TabTitle>

```Go
package main

import (
    "context"
    "fmt"
    "os"
    
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime"
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime/model"
    "github.com/volcengine/volcengine-go-sdk/volcengine"
)

func main() {
    client := arkruntime.NewClientWithApiKey(
        os.Getenv("ARK_API_KEY"),
        // The base URL for model invocation
        arkruntime.WithBaseUrl("https://ark.cn-beijing.volces.com/api/v3"),
    )    
    ctx := context.Background()
    outputFormat := model.OutputFormatPNG

    generateReq := model.GenerateImagesRequest{
       Model:          "doubao-seedream-5-0-pro-260628",
       Prompt:         "根据手绘草图对图像进行编辑。在左下角标记区域添加一叠真实的杂志或艺术画册，并在右侧标记区域添加一个带杯碟的陶瓷杯咖啡。移除所有草图线条。保持构图不变。让新添加的物体自然融入原有场景中。",
       Image:          volcengine.String("https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input2.png"),
       Size:           volcengine.String("2K"),
       OutputFormat:   &outputFormat,
       ResponseFormat: volcengine.String("url"),
       Watermark:      volcengine.Bool(false),
    }

    imagesResponse, err := client.GenerateImages(ctx, generateReq)
    if err != nil {
       fmt.Printf("generate images error: %v\n", err)
       return
    }

    fmt.Printf("%s\n", *imagesResponse.Data[0].Url)
}
```



</Tab>
<Tab zoneid="n3FxL5wf0J" title="OpenAI">
<TabTitle>OpenAI</TabTitle>

```Python
import os
from openai import OpenAI

client = OpenAI( 
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
) 

imagesResponse = client.images.generate( 
    model="doubao-seedream-5-0-pro-260628",
    prompt="根据手绘草图对图像进行编辑。在左下角标记区域添加一叠真实的杂志或艺术画册，并在右侧标记区域添加一个带杯碟的陶瓷杯咖啡。移除所有草图线条。保持构图不变。让新添加的物体自然融入原有场景中。",
    size="2K",
    output_format="png",
    response_format="url",
    extra_body = {
        "image": "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream_50_pro_input2.png",
        "watermark": False
    }
) 

print(imagesResponse.data[0].url)
```



</Tab>
</Tabs>


<span id="4e1745fa"></span>
## 联网搜索

> Seedream 5.0 Pro 不支持该能力。


Seedream 5.0 Lite 支持调用联网搜索工具，通过配置 tools. **type** 参数为 `web_search` 即可开启联网搜索。


* 开启联网搜索后，模型会根据用户的提示词自主判断是否搜索互联网内容（如商品、天气等），提升生成图片的时效性，但也会增加一定的时延。

* 实际搜索次数可通过字段 usage.tool_usage. **web_search** 查询，如果为 **0** 表示未搜索。



<span aceTableMode="list" aceTableWidth="4,2"></span>
| 提示词                                                       | 输出                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ |
| 制作一张上海未来5日的天气预报图，采用现代扁平化插画风格，清晰展示每日天气、温度和穿搭建议。 整体为横向排版，标题为“上海未来5日天气预报”，包含5个等宽的垂直卡片，从左到右依次排列。 整体风格为现代、干净、友好的扁平化矢量插画风格，线条清晰，色彩柔和。人物形象采用年轻男女的卡通插画，表情自然，姿态放松，服装细节清晰。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/56e0e5cc24ff40559c9e934e5d744393~tplv-goo7wpa0wc-image.image) </span> |



<Tabs>
<Tab zoneid="WrRJk8bnOO" title="Curl">
<TabTitle>Curl</TabTitle>

```Bash
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-5-0-260128",
    "prompt": "制作一张上海未来5日的天气预报图，采用现代扁平化插画风格，清晰展示每日天气、温度和穿搭建议。整体为横向排版，标题为“上海未来5日天气预报”，包含5个等宽的垂直卡片，从左到右依次排列。 整体风格为现代、干净、友好的扁平化矢量插画风格，线条清晰，色彩柔和。人物形象采用年轻男女的卡通插画，表情自然，姿态放松，服装细节清晰。",
    "size": "2048x2048",
    "tools": [
      {
          "type": "web_search"
      }
  ],
    "output_format":"png",
    "response_format": "url",
    "watermark": false
}'
```



* 您可按需替换 Model ID。

</Tab>
<Tab zoneid="ME1USUpOAC" title="Python">
<TabTitle>Python</TabTitle>

```Python
import os
# Install SDK:  pip install 'volcengine-python-sdk[ark]' .
from volcenginesdkarkruntime import Ark 
from volcenginesdkarkruntime.types.images.images import ContentGenerationTool

client = Ark(
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
)

imagesResponse = client.images.generate(
    # Replace with Model ID
    model="doubao-seedream-5-0-260128",
    prompt="制作一张上海未来5日的天气预报图，采用现代扁平化插画风格，清晰展示每日天气、温度和穿搭建议。 整体为横向排版，标题为“上海未来5日天气预报”，包含5个等宽的垂直卡片，从左到右依次排列。 整体风格为现代、干净、友好的扁平化矢量插画风格，线条清晰，色彩柔和。人物形象采用年轻男女的卡通插画，表情自然，姿态放松，服装细节清晰。",
    size="2048x2048",
    output_format="png",
    response_format="url",
    tools=[ContentGenerationTool(type="web_search")],
    watermark=False,
    
)

print(imagesResponse.data[0].url)
```



</Tab>
<Tab zoneid="A7i6co1XcQ" title="Java">
<TabTitle>Java</TabTitle>

```Java
package com.ark.sample;


import com.volcengine.ark.runtime.model.images.generation.*;
import com.volcengine.ark.runtime.service.ArkService;
import okhttp3.ConnectionPool;
import okhttp3.Dispatcher;

import java.util.Arrays; 
import java.util.List; 
import java.util.concurrent.TimeUnit;

public class ImageGenerationsExample { 
    public static void main(String[] args) {
        // Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
        String apiKey = System.getenv("ARK_API_KEY");
        ConnectionPool connectionPool = new ConnectionPool(5, 1, TimeUnit.SECONDS);
        Dispatcher dispatcher = new Dispatcher();
        ArkService service = ArkService.builder()
                .baseUrl("https://ark.cn-beijing.volces.com/api/v3") // The base URL for model invocation
                .dispatcher(dispatcher)
                .connectionPool(connectionPool)
                .apiKey(apiKey)
                .build();
                
        // Create ContentGenerationTool
        GenerateImagesRequest.ContentGenerationTool contentGenerationTool = new GenerateImagesRequest.ContentGenerationTool();
        contentGenerationTool.setType("web_search");
        
        // Create list of tools
        List<GenerateImagesRequest.ContentGenerationTool> tools = Arrays.asList(contentGenerationTool);
        
        GenerateImagesRequest generateRequest = GenerateImagesRequest.builder()
                .model("doubao-seedream-5-0-260128") // Replace with Model ID
                .prompt("制作一张上海未来5日的天气预报图，采用现代扁平化插画风格，清晰展示每日天气、温度和穿搭建议。 整体为横向排版，标题为“上海未来5日天气预报”，包含5个等宽的垂直卡片，从左到右依次排列。 整体风格为现代、干净、友好的扁平化矢量插画风格，线条清晰，色彩柔和。人物形象采用年轻男女的卡通插画，表情自然，姿态放松，服装细节清晰。")
                .size("2048x2048")
                .outputFormat("png")
                .responseFormat("url")
                .watermark(false)
                .tools(tools)
                .build();

        ImagesResponse imagesResponse = service.generateImages(generateRequest);
        System.out.println(imagesResponse.getData().get(0).getUrl());

        service.shutdownExecutor();
    }
}
```



</Tab>
<Tab zoneid="QEbt8BBMr5" title="Go">
<TabTitle>Go</TabTitle>

```Go
package main

import (
    "context"
    "fmt"
    "os"
    
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime"
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime/model"
    "github.com/volcengine/volcengine-go-sdk/volcengine"
)

func main() {
    client := arkruntime.NewClientWithApiKey(
        // Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
        os.Getenv("ARK_API_KEY"),
        // The base URL for model invocation
        arkruntime.WithBaseUrl("https://ark.cn-beijing.volces.com/api/v3"),
    )    
    ctx := context.Background()
    outputFormat := model.OutputFormatPNG

    generateReq := model.GenerateImagesRequest{
        Model:          "doubao-seedream-5-0-260128", // Replace with Model ID
        Prompt:         "制作一张上海未来5日的天气预报图，采用现代扁平化插画风格，清晰展示每日天气、温度和穿搭建议。 整体为横向排版，标题为“上海未来5日天气预报”，包含5个等宽的垂直卡片，从左到右依次排列。 整体风格为现代、干净、友好的扁平化矢量插画风格，线条清晰，色彩柔和。人物形象采用年轻男女的卡通插画，表情自然，姿态放松，服装细节清晰。",
        Size:           volcengine.String("2048x2048"), 
        OutputFormat:   &outputFormat,
        ResponseFormat: volcengine.String("url"),     
        Watermark:      volcengine.Bool(false),
        Tools: []*model.ContentGenerationTool{
            {
                Type: model.ToolTypeWebSearch,
            },
        },
    }
    imagesResponse, err := client.GenerateImages(ctx, generateReq)
    if err != nil {
       fmt.Printf("generate images error: %v\n", err)
       return
    }

    fmt.Printf("%s\n", *imagesResponse.Data[0].Url)
}
```



</Tab>
</Tabs>


<span id="e5bef0d7"></span>
## 流式输出

> Seedream 5.0 Pro 不支持该能力。


模型支持流式图像生成，当生成完任一图片后即返回结果，让您能更快浏览到生成的图像，改善等待体验。

通过配置 **stream** 参数为`true`，即可开启流式输出模式。

<Tabs>
<Tab zoneid="uHoqSdWGrE" title="Curl">
<TabTitle>Curl</TabTitle>

```Bash
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-5-0-260128",
    "prompt": "参考图1，生成四图片，图中人物分别带着墨镜，骑着摩托，带着帽子，拿着棒棒糖",
    "image": "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_imageToimages_1.png",
    "sequential_image_generation": "auto",
    "sequential_image_generation_options": {
        "max_images": 4
    },
    "size": "2K",
    "stream": true,
    "output_format":"png",
    "watermark": false
}'
```



* 您可按需替换 Model ID。Model ID 查询见 [模型列表](https://www.volcengine.com/docs/82379/1330310)。


</Tab>
<Tab zoneid="zGV3gjWIdL" title="Python">
<TabTitle>Python</TabTitle>

```Python
import os
# Install SDK:  pip install 'volcengine-python-sdk[ark]'
from volcenginesdkarkruntime import Ark 
from volcenginesdkarkruntime.types.images.images import SequentialImageGenerationOptions

client = Ark(
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
) 

if __name__ == "__main__":
    stream = client.images.generate(
        # Replace with Model ID
        model="doubao-seedream-5-0-260128",
        prompt="参考图1，生成四图片，图中人物分别带着墨镜，骑着摩托，带着帽子，拿着棒棒糖",
        image="https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_imageToimages_1.png",
        size="2K",
        sequential_image_generation="auto",
        sequential_image_generation_options=SequentialImageGenerationOptions(max_images=4),
        output_format="png",
        response_format="url",
        stream=True,
        watermark=False
    )
    for event in stream:
        if event is None:
            continue
        if event.type == "image_generation.partial_failed":
            print(f"Stream generate images error: {event.error}")
            if event.error is not None and event.error.code.equal("InternalServiceError"):
                break
        elif event.type == "image_generation.partial_succeeded":
            if event.error is None and event.url:
                print(f"recv.Size: {event.size}, recv.Url: {event.url}")
        elif event.type == "image_generation.completed":
            if event.error is None:
                print("Final completed event:")
                print("recv.Usage:", event.usage)
        elif event.type == "image_generation.partial_image":
            print(f"Partial image index={event.partial_image_index}, size={len(event.b64_json)}")
```



</Tab>
<Tab zoneid="ISh48bPbrE" title="Java">
<TabTitle>Java</TabTitle>

```Java
package com.ark.sample;


import com.volcengine.ark.runtime.model.images.generation.*;
import com.volcengine.ark.runtime.service.ArkService;
import okhttp3.ConnectionPool;
import okhttp3.Dispatcher;

import java.util.Arrays; 
import java.util.List; 
import java.util.concurrent.TimeUnit;

public class ImageGenerationsExample { 
    public static void main(String[] args) {
        String apiKey = System.getenv("ARK_API_KEY");
        ConnectionPool connectionPool = new ConnectionPool(5, 1, TimeUnit.SECONDS);
        Dispatcher dispatcher = new Dispatcher();
        ArkService service = ArkService.builder()
                .baseUrl("https://ark.cn-beijing.volces.com/api/v3") // The base URL for model invocation
                .dispatcher(dispatcher)
                .connectionPool(connectionPool)
                .apiKey(apiKey)
                .build();
        
        GenerateImagesRequest.SequentialImageGenerationOptions sequentialImageGenerationOptions = new GenerateImagesRequest.SequentialImageGenerationOptions();
        sequentialImageGenerationOptions.setMaxImages(4);
        GenerateImagesRequest generateRequest = GenerateImagesRequest.builder()
                 .model("doubao-seedream-5-0-260128") //Replace with Model ID .
                 .prompt("参考图1，生成四图片，图中人物分别带着墨镜，骑着摩托，带着帽子，拿着棒棒糖")
                 .image("https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_imageToimages_1.png")
                 .size("2K")
                 .sequentialImageGeneration("auto")
                 .sequentialImageGenerationOptions(sequentialImageGenerationOptions)
                 .outputFormat("png")
                 .responseFormat(ResponseFormat.Url)
                 .stream(true)
                 .watermark(false)
                 .build();
        
        service.streamGenerateImages(generateRequest)
                .doOnError(Throwable::printStackTrace)
                .blockingForEach(
                        choice -> {
                            if (choice == null) return;
                            if ("image_generation.partial_failed".equals(choice.getType())) {
                                if (choice.getError() != null) {
                                    System.err.println("Stream generate images error: " + choice.getError());
                                    if (choice.getError().getCode() != null && choice.getError().getCode().equals("InternalServiceError")) {
                                        throw new RuntimeException("Server error, terminating stream.");
                                    }
                                }
                            }
                            else if ("image_generation.partial_succeeded".equals(choice.getType())) {
                                if (choice.getError() == null && choice.getUrl() != null && !choice.getUrl().isEmpty()) {
                                    System.out.printf("recv.Size: %s, recv.Url: %s%n", choice.getSize(), choice.getUrl());
                                }
                            }
                            else if ("image_generation.completed".equals(choice.getType())) {
                                if (choice.getError() == null && choice.getUsage() != null) {
                                    System.out.println("recv.Usage: " + choice.getUsage().toString());
                                }
                            }
                        }
                );
        service.shutdownExecutor();
    }
}
```



</Tab>
<Tab zoneid="WzKo0ExlFX" title="Go">
<TabTitle>Go</TabTitle>

```Go
package main

import (
    "context"
    "fmt"
    "io"
    "os"
    "strings"
    
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime"
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime/model"
    "github.com/volcengine/volcengine-go-sdk/volcengine"
)

func main() {
    client := arkruntime.NewClientWithApiKey(
        os.Getenv("ARK_API_KEY"),
        // The base URL for model invocation
        arkruntime.WithBaseUrl("https://ark.cn-beijing.volces.com/api/v3"),
    )    
    ctx := context.Background()
    outputFormat := model.OutputFormatPNG
    var sequentialImageGeneration model.SequentialImageGeneration = "auto"
    maxImages := 4
    
    generateReq := model.GenerateImagesRequest{
       Model:          "doubao-seedream-5-0-260128",
       Prompt:         "参考图1，生成四图片，图中人物分别带着墨镜，骑着摩托，带着帽子，拿着棒棒糖",
       Image:          volcengine.String("https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_imageToimages_1.png"),
       Size:           volcengine.String("2K"),
       OutputFormat:   &outputFormat,
       ResponseFormat: volcengine.String("url"),
       Watermark:      volcengine.Bool(false),
       SequentialImageGeneration: &sequentialImageGeneration,
       SequentialImageGenerationOptions: &model.SequentialImageGenerationOptions{
          MaxImages: &maxImages,
       },
    }
    
    stream, err := client.GenerateImagesStreaming(ctx, generateReq)
    if err != nil {
       fmt.Printf("call GenerateImagesStreaming error: %v\n", err)
       return
    }
    defer stream.Close()
    for {
       recv, err := stream.Recv()
       if err == io.EOF {
          break
       }
       if err != nil {
          fmt.Printf("Stream generate images error: %v\n", err)
          break
       }
       if recv.Type == "image_generation.partial_failed" {
          fmt.Printf("Stream generate images error: %v\n", recv.Error)
          if strings.EqualFold(recv.Error.Code, "InternalServiceError") {
             break
          }
       }
       if recv.Type == "image_generation.partial_succeeded" {
          if recv.Error == nil && recv.Url != nil {
             fmt.Printf("recv.Size: %s, recv.Url: %s\n", recv.Size, *recv.Url)
          }
       }
       if recv.Type == "image_generation.completed" {
          if recv.Error == nil {
             fmt.Printf("recv.Usage: %v\n", *recv.Usage)
          }
       }
    }
}
```



</Tab>
<Tab zoneid="JIT6QL0qli" title="OpenAI">
<TabTitle>OpenAI</TabTitle>

```Python
import os
from openai import OpenAI

client = OpenAI( 
    # The base URL for model invocation .
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
) 

if __name__ == "__main__":
    stream = client.images.generate(
        model="doubao-seedream-5-0-260128",
        prompt="参考图1，生成四图片，图中人物分别带着墨镜，骑着摩托，带着帽子，拿着棒棒糖",
        size="2K",
        output_format="png",
        response_format="b64_json",
        stream=True,
        extra_body={
            "image": "https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_imageToimages_1.png",
            "watermark": False,
            "sequential_image_generation": "auto",
            "sequential_image_generation_options": {
                "max_images": 4
            },
        },
    )
    for event in stream:
        if event is None:
            continue
        elif event.type == "image_generation.partial_succeeded":
            if event.b64_json is not None:
                print(f"size={len(event.b64_json)}, base_64={event.b64_json}")
        elif event.type == "image_generation.completed":
            if event.usage is not None:
                print("Final completed event:")
                print("recv.Usage:", event.usage)
```



</Tab>
</Tabs>


<span id="6b32fe21"></span>
## 提示词优化控制

通过设置 **optimize_prompt_options.mode** 参数，您可以在 `standard` 模式和 `fast` 模式之间进行选择，以根据自身对图片质量和生成速度的不同需求来优化提示词。


* 为平衡生成速度与图像质量，Seedream 4.0 支持将 **optimize_prompt_options.mode** 设置为 `fast` 模式以显著提升生成速度，但会在一定程度上牺牲图片质量。

* Seedream 5.0 Pro / 5.0 Lite / 4.5 专注于高质量图片输出，**仅支持** `standard` 模式。



<Tabs>
<Tab zoneid="oP9QNntTnF" title="Curl">
<TabTitle>Curl</TabTitle>

```Bash
curl https://ark.cn-beijing.volces.com/api/v3/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seedream-4-0-250828",
    "prompt": "生成一组共4张连贯插画，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围",
    "size": "2K",
    "sequential_image_generation": "auto",
    "sequential_image_generation_options": {
        "max_images": 4
    },
    "optimize_prompt_options": {
        "mode": "fast"
    },
    "stream": false,
    "output_format":"png",
    "response_format": "url",
    "watermark": false
}'
```



* 您可按需替换 Model ID。Model ID 查询见 [模型列表](https://www.volcengine.com/docs/82379/1330310)。


</Tab>
<Tab zoneid="ki4A0LL8jk" title="Python">
<TabTitle>Python</TabTitle>

```Python
import os
# Install SDK:  pip install 'volcengine-python-sdk[ark]'
from volcenginesdkarkruntime import Ark 
from volcenginesdkarkruntime.types.images.images import SequentialImageGenerationOptions
from volcenginesdkarkruntime.types.images.images import OptimizePromptOptions

client = Ark(
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
) 
 
imagesResponse = client.images.generate( 
    # Replace with Model ID
    model="doubao-seedream-4-0-250828", 
    prompt="生成一组共4张连贯插画，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围",
    size="2K",
    sequential_image_generation="auto",
    sequential_image_generation_options=SequentialImageGenerationOptions(max_images=4),
    optimize_prompt_options=OptimizePromptOptions(mode="fast"),
    output_format="png",
    response_format="url",
    watermark=False
) 
 
# Iterate through all image data
for image in imagesResponse.data:
    # Output the current image's URL and size
    print(f"URL: {image.url}, Size: {image.size}")
```



</Tab>
<Tab zoneid="YTW3Wj0ICb" title="Java">
<TabTitle>Java</TabTitle>

```Java
package com.ark.sample;


import com.volcengine.ark.runtime.model.images.generation.*;
import com.volcengine.ark.runtime.service.ArkService;
import okhttp3.ConnectionPool;
import okhttp3.Dispatcher;

import java.util.Arrays; 
import java.util.List; 
import java.util.concurrent.TimeUnit;

public class ImageGenerationsExample { 
    public static void main(String[] args) {
        String apiKey = System.getenv("ARK_API_KEY");
        ConnectionPool connectionPool = new ConnectionPool(5, 1, TimeUnit.SECONDS);
        Dispatcher dispatcher = new Dispatcher();
        ArkService service = ArkService.builder()
                .baseUrl("https://ark.cn-beijing.volces.com/api/v3") // The base URL for model invocation
                .dispatcher(dispatcher)
                .connectionPool(connectionPool)
                .apiKey(apiKey)
                .build();
        
        GenerateImagesRequest.SequentialImageGenerationOptions sequentialImageGenerationOptions = new GenerateImagesRequest.SequentialImageGenerationOptions();
        sequentialImageGenerationOptions.setMaxImages(4);
        GenerateImagesRequest.OptimizePromptOptions optimizePromptOptions = new GenerateImagesRequest.OptimizePromptOptions();
        optimizePromptOptions.setMode("fast");
        
        GenerateImagesRequest generateRequest = GenerateImagesRequest.builder()
                 .model("doubao-seedream-4-0-250828")  //Replace with Model ID
                 .prompt("生成一组共4张连贯插画，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围")
                 .size("2K")
                 .sequentialImageGeneration("auto")
                 .sequentialImageGenerationOptions(sequentialImageGenerationOptions)
                 .optimizePromptOptions(optimizePromptOptions)
                 .outputFormat("png")
                 .responseFormat(ResponseFormat.Url)
                 .stream(false)
                 .watermark(false)
                 .build();
        ImagesResponse imagesResponse = service.generateImages(generateRequest);
        // Iterate through all image data
        if (imagesResponse != null && imagesResponse.getData() != null) {
            for (int i = 0; i < imagesResponse.getData().size(); i++) {
                // Retrieve image information
                String url = imagesResponse.getData().get(i).getUrl();
                String size = imagesResponse.getData().get(i).getSize();
                System.out.printf("Image %d:%n", i + 1);
                System.out.printf("  URL: %s%n", url);
                System.out.printf("  Size: %s%n", size);
                System.out.println();
            }


            service.shutdownExecutor();
        }
    }
}
```



</Tab>
<Tab zoneid="XO6uFh7QPn" title="Go">
<TabTitle>Go</TabTitle>

```Go
package main

import (
    "context"
    "fmt"
    "os"
    
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime"
    "github.com/volcengine/volcengine-go-sdk/service/arkruntime/model"
    "github.com/volcengine/volcengine-go-sdk/volcengine"
)

func main() {
    client := arkruntime.NewClientWithApiKey(
        os.Getenv("ARK_API_KEY"),
        // The base URL for model invocation .
        arkruntime.WithBaseUrl("https://ark.cn-beijing.volces.com/api/v3"),
    )    
    ctx := context.Background()
    outputFormat := model.OutputFormatPNG
    var (
    sequentialImageGeneration model.SequentialImageGeneration = "auto"
    maxImages = 4
    mode model.OptimizePromptMode = model.OptimizePromptModeFast
    )
    
    generateReq := model.GenerateImagesRequest{
       Model:          "doubao-seedream-4-0-250828",
       Prompt:         "生成一组共4张连贯插画，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围",
       Size:           volcengine.String("2K"),
       OutputFormat:   &outputFormat,
       ResponseFormat: volcengine.String("url"),
       Watermark:      volcengine.Bool(false),
       SequentialImageGeneration: &sequentialImageGeneration,
       SequentialImageGenerationOptions: &model.SequentialImageGenerationOptions{
          MaxImages: &maxImages,
       },
       OptimizePromptOptions: &model.OptimizePromptOptions{
       Mode: &mode,
       },
    }

    resp, err := client.GenerateImages(ctx, generateReq)
    if err != nil {
        fmt.Printf("call GenerateImages error: %v\n", err)
        return
    }

    if resp.Error != nil {
        fmt.Printf("API returned error: %s - %s\n", resp.Error.Code, resp.Error.Message)
        return
    }

    // Output the generated image information
    fmt.Printf("Generated %d images:\n", len(resp.Data))
    for i, image := range resp.Data {
        var url string
        if image.Url != nil {
            url = *image.Url
        } else {
            url = "N/A"
        }
        fmt.Printf("Image %d: Size: %s, URL: %s\n", i+1, image.Size, url)
    }
}
```



</Tab>
<Tab zoneid="gqS0nlj3Jf" title="OpenAI">
<TabTitle>OpenAI</TabTitle>

```Python
import os
from openai import OpenAI

client = OpenAI( 
    # The base URL for model invocation
    base_url="https://ark.cn-beijing.volces.com/api/v3", 
    # Get API Key: https://console.volcengine.com/ark/region:ark+cn-beijing/apikey
    api_key=os.getenv('ARK_API_KEY'), 
) 
 
imagesResponse = client.images.generate( 
    model="doubao-seedream-4-0-250828",
    prompt="生成一组共4张连贯插画，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围",
    size="2K",
    output_format="png",
    response_format="url",
    extra_body={
        "watermark": False,
        "sequential_image_generation": "auto",
        "sequential_image_generation_options": {
            "max_images": 4
        },
        "optimize_prompt_options": {"mode": "fast"}
    },
) 
 
# Iterate through all image data
for image in imagesResponse.data:
    # Output the current image's URL and size
    print(f"URL: {image.url}, Size: {image.size}")
```



* 您可按需替换 Model ID。



## 自定义图片输出规格

您可以配置以下参数来控制图片输出规格：


* **size** ：指定输出图像的尺寸大小。

* **response_format** ：指定生成图像的返回格式。

* **output_format** ：指定生成图像的文件格式。

* **watermark** ：指定是否为输出图片添加水印。

    &nbsp;

### 图像输出尺寸

支持以下尺寸设置方式，不可混用。

**方式 1：指定宽高像素值（** **`宽x高`** **）** 

各模型参数约束：


|                | Seedream 5.0 Pro          | Seedream 5.0 Lite          | Seedream 4.5               | Seedream 4.0              |
| -------------- | ------------------------- | -------------------------- | -------------------------- | ------------------------- |
| 默认值         | `1024x1024`               | `2048x2048`                | `2048x2048`                | `2048x2048`               |
| 总像素取值范围 | [`1280x720`, `2048x2048`] | [`2560x1440`, `4096x4096`] | [`2560x1440`, `4096x4096`] | [`1280x720`, `4096x4096`] |
| 宽高比范围     | [1/16, 16]                | [1/16, 16]                 | [1/16, 16]                 | [1/16, 16]                |


**方式 2：指定分辨率档位**

在 prompt 中用自然语言描述图片宽高比、图片形状或图片用途，最终由模型判断生成图片的大小。各模型可选值：


* Seedream 5.0 Pro：`1K`、`2K`

* Seedream 5.0 Lite：`2K`、`3K`、`4K`

* Seedream 4.5：`2K`、`4K`

* Seedream 4.0：`1K`、`2K`、`4K`



| 方式1                                                        | 方式2                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------ |
| ```JSON```<br>```{```<br>```    "prompt": "生成一组共4张连贯插画，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围",```<br>``````<br>```    "size": "2048x2048"  // 通过参数 size 指定宽高像素值```<br>``````<br>```}```<br> | ```JSON```<br>```{```<br>```    "prompt": "生成一组共4张海报，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围", // prompt 中用自然语言描述图片宽高比、图片形状或图片用途```<br>``````<br>```    "size": "2K"  // 通过参数 size 指定分辨率档位```<br>``````<br>```}```<br> |


使用方式 2 并在 prompt 中描述特定宽高比时，模型实际映射的宽高像素值：



|                  | 1K                                                           | 2K                                                           | 3K   | 4K   |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------------ | ---- | ---- |
| Seedream 5.0 Pro | `1:1`：1024x1024<br><br>`4:3`：1152x864<br><br>`3:4`：864x1152<br><br>`16:9`：1312x736<br><br>`9:16`：736x1312<br><br>`3:2`：1248x832<br><br>`2:3`：832x1248<br><br>`21:9`：1568x672 | `1:1`：2048x2048<br><br>`4:3`：2304x1728<br><br>`3:4`：1728x2304<br><br>`16:9`：2848x1600<br><br>`9:16`：1600x2848<br><br>`3:2`：2496x1664<br><br>`2:3`：1664x2496<br><br>`21:9`：3136x1344 | —    | —    |



### 图像输出方式

通过设置 **response_format** 参数，可以指定生成图像的返回方式：


* `url`：返回图片下载链接。

* `b64_json`：以 Base64 编码字符串的 JSON 格式返回图像数据。


```JSON
{
    "response_format": "url"
}
```



### 图像文件格式

Seedream 4.5/4.0 生成的图像格式默认为`jpeg`，不支持自定义设置。

Seedream 5.0 Pro / 5.0 Lite 可通过设置 **output_format** 参数，指定生成图像文件的格式：


* `png`

* `jpeg`


```JSON
{
    "output_format": "png"
}
```



### 图像中添加水印

通过设置 **watermark** 参数，来控制是否在生成的图片中添加水印。


* `false`：不添加水印。

* `true`：在图片右下角添加“AI生成”字样的水印标识。


```JSON
{
    "watermark": true
}
```

------

# 使用限制

**图片传入限制**


* 图片格式：jpeg、png、webp、bmp、tiff、gif、heic、heif

* 图片传入方式：

   * 图片 URL：请确保图片 URL 可被访问。

      示例：`https://ark-project.tos-cn-beijing.volces.com/doc_image/seedream4_5_imageToimage.png`

   * Base64 编码：请遵循格式`data:image/<图片格式>;base64,<Base64编码>`。注意：`<图片格式>` 必须采用小写字母，例如 `data:image/png;base64,<base64_image>`。

      如需获得图片的 Base64 编码，可使用第三方工具，例如 https://base64.guru/converter/encode/image。

* 宽高比（宽/高）范围：[1/16, 16]

* 宽高长度（px） \> 14

* 大小：不超过 30 MB

* 总像素：不超过 `6000x6000=36000000` px （对单张图宽度和高度的像素乘积限制，而不是对宽度或高度的单独值进行限制）

* Seedream 5.0 Pro 最多支持传入 10 张参考图；Seedream 5.0 Lite / 4.5 / 4.0 最多支持传入 14 张参考图


**保存时间**

图片URL仅保留24小时，超时后会被自动清除。请您务必及时保存生成的图片。

**限流说明**


* RPM 限流：账号下同模型（区分模型版本）每分钟生成图片数量上限。若超过该限制，生成图片时会报错。

* 不同模型的限制值不同。

------

# 提示指引

介绍 Seedream 5.0 lite、4.5 和 4.0 的提示词（prompt）使用技巧，帮助您快速上手图片创作。

## **提示词建议**

- 建议用 **简洁连贯** 的自然语言写明 **主体 + 行为 + 环境** ，若对画面美学有要求，可用自然语言或短语补充 **风格** 、 **色彩** 、 **光影** 、 **构图** 等美学元素。

- 文本提示词（prompt）建议**不超过**300个汉字或600个英文单词。字数过多信息容易分散，模型可能因此忽略细节，只关注重点，造成图片缺失部分元素。

# 通用规则

Seedream 5.0 lite、4.5 和 4.0 支持文生图、图片编辑、参考图生图、组图生成等多样化任务。为了获得更理想的图像创作效果，建议在编写提示词时注意以下几点：


1. **用自然语言清晰描述画面**

   建议用**简洁连贯**的自然语言写明 **主体 + 行为 + 环境**，若对画面美学有要求，可用自然语言或短语补充 **风格**、**色彩**、**光影**、**构图** 等美学元素。

   * 示例：一个穿着华丽服装的女孩，撑着遮阳伞走在林荫道上，莫奈油画风格。

   * 避免：一个女孩，撑伞，林荫街道，油画般的细腻笔触。

2. **明确应用场景和用途**

   当有明确的应用场景时，推荐在文本提示中写明图像用途和类型。

   * 示例：设计一个游戏公司的 logo，主体是一只在用游戏手柄打游戏的狗，logo 上写有公司名 “PITBULL”。

   * 避免：一张抽象图片，狗拿着游戏手柄，狗狗上写 PITBULL。

3. **提升风格渲染效果**

   如果有明确的风格需求，使用精准的 **风格词** 或提供 **参考图像**，能获得更理想的效果。

4. **提高文本渲染准确度**

   建议将要生成的 **文字内容** 放在 **双引号** 中。

   * 示例：生成一张海报，标题为 “Seedream 4.5”

   * 避免：生成一张海报，标题为 Seedream 4.5

5. **明确图片编辑目标和希望保持不变的部分**

   使用 **简洁明确的指令**，说明需要修改或参考的对象及具体操作，避免使用指代模糊的代词；如果希望除了修改的内容都保持不变，则可以在 prompt 中强调。

   * 示例：让图中最高的那只熊猫穿上粉色的京剧服饰并戴上头饰，并保持动作不变。

   * 避免：让它穿上粉色衣服。



# 提示词秘籍

## 文生图

采用清晰明确的自然语言描述画面内容，对于细节比较丰富的图像，可通过详细的文本描述精准控制画面细节。

> Seedream 5.0 lite、4.5 和 4.0 对文本提示的理解能力更强，能够在较少描述的情况下生成符合预期的画面，且**画面不再泛白**，因此在使用该模型时采用简洁精确的提示通常优于重复堆叠华丽复杂的词汇。



| 输入                                                         | 输出                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ |
| **【prompt】** 一个凌乱的办公桌桌面。桌面上有一台开着的笔记本电脑，屏幕显示绿色代码；旁边一个马克杯，杯上写着“Developer”，杯口冒出热气；一本摊开的书，页面是维恩图，展示三个圆的嵌套关系，三个圆分别为灰色、蓝色和浅绿色；一个便签贴，上面画着一个思维导图，思维导图是上下结构，分为3层结构；一支钢笔，笔帽掉在旁边；钢笔旁边是一个手机，屏幕显示一条新消息通知，桌子角落是一小盆多肉植物。背景是模糊的书架。阳光从右侧照射，在桌上形成光影。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/216793277320424a90a06ee992ebd9ff~tplv-goo7wpa0wc-image.image) </span> |
| **【prompt】** 冰箱打开的内部视图：上层: 左边放着一盒牛奶，牛奶盒上绘制了三只大小不一的奶牛，在草原上吃草，右边是一个鸡蛋支架，里面放着八个鸡蛋。中层: 一个盘子，里面装着吃剩的烤鸡，烤鸡上插着一个红色的小旗帜，旁边是一个装满草莓的透明保鲜盒，盒子上绘制有菠萝、草莓和橙子的图案。 下层: 蔬菜抽屉里有生菜、胡萝卜和西红柿。冰箱门后面的置物架里放着番茄酱和蛋黄酱。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/b0ecb3ea9c644cbfa6bc3ecffcdd1ae7~tplv-goo7wpa0wc-image.image) </span> |


Seedream 5.0 lite、4.5 和 4.0 可将知识与推理结果转化为高密度图像内容，如公式、图表、教学插图等。在生成时应明确使用**专业术语**，确保知识点表达准确，并写清对生成图像的具体要求，如可视化形式、版式、风格等。

| 输入                                                         | 输出                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ |
| **【prompt】** 在黑板上画出下列二元一次方程组及其相应的解法步骤：5x + 2y = 26；2x \- y = 5。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/5542418531b54f068073d9ea7e2cf206~tplv-goo7wpa0wc-image.image) </span> |
| **【prompt】** 绘制一张信息图，展示通货膨胀的成因，每条成因独立呈现，并配有简洁图标。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/1fd2da22c89f4f528a1f0a505ef01e27~tplv-goo7wpa0wc-image.image) </span> |



## 图生图

Seedream 5.0 lite、4.5 和 4.0 支持结合文本与图片完成图像编辑和参考生成任务，并可通过**箭头**、**线框**、**涂鸦等视觉信号**控制画面区域，实现可控生成。


### 图像编辑

Seedream 5.0 lite、4.5 和 4.0 支持通过文本提示对画面进行**增加**、**删除**、**替换**、**修改**等编辑操作。

建议使用**简洁明确**的文字，**准确指示需要编辑的对象与变化要求**。



| 场景 | 输入                                                         | 输出                                                         |
| ---- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 增加 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/e08a8aa144d441e5932e15717a644eae~tplv-goo7wpa0wc-image.image) </span><br>> **prompt：** 给图中女生**增加相同款式的银色耳线和项链。** | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/5affde557c944cabb0e0a35bf011ae24~tplv-goo7wpa0wc-image.image) </span> |
| 删除 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/32abecfd1fd84e56b2e95379946783ab~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：去掉**女生的**帽子。** | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/96253cbc5d6942ce9c7cb4a5b55c2250~tplv-goo7wpa0wc-image.image) </span> |
| 替换 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/9652ed8ee1084b939a9fc39850224b9a~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 把最大的面包人**换成牛角包形象**，保持动作和表情不变。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/1281cd9f97154b25bc1266ddf7b1f366~tplv-goo7wpa0wc-image.image) </span> |
| 修改 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/17345381bde048f1b03c85f06ced3b7a~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 让图中三个机器人**变成透明水晶材质**，颜色从左到右分别变成红黄绿。并让绿色的机器人跑起来，黄色的走路，红色的站立。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/8cbeeaece36940d0b395311526267432~tplv-goo7wpa0wc-image.image) </span> |


**当画面内容比较复杂，难以通过文本准确描述编辑对象时，可采用箭头、线框、涂鸦等方式指明编辑对象和位置。** 


<span aceTableMode="list" aceTableWidth="1,3,3"></span>
| 场景 | 输入                                                         | 输出                                                         |
| ---- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 涂鸦 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/1da20e56baf64f2e94992b3eaa157cbb~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 将房间内**红色涂抹位置**放入电视，**蓝色涂抹位置**放入沙发，不改变其他布局，确保放入物体和整张图的原木风格一致。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/d08146660f894b0db00d3696b73a3d26~tplv-goo7wpa0wc-image.image) </span> |
| 线框 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/69b235500bdd47fe8abf3505c4d3a2cb~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 放大图中的标题**至红框大小**，并改成和萨克斯图案一样的颜色和字体风格。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/7ff2ba9212934e06af93e54c7f92b02c~tplv-goo7wpa0wc-image.image) </span> |



### 参考图生图

Seedream 5.0 lite、4.5 和 4.0 支持从参考图像中提取关键信息，如：人物形象、艺术风格、产品特征，完成角色创作、风格迁移与产品设计等任务。

当有明确需保持的特征（如角色形象、视觉风格、产品设计）时，可上传图像作为参考，以确保生成结果与期望保持一致。只需在文本提示中明确两部分内容：


* **指明参考对象**：清晰描述希望从参考图中提取并保留的元素，如：参考图中的人物形象、参考图中产品材质等。

* **描述生成画面**：具体说明希望生成的画面内容、场景等细节信息。



| 输入             | 输入                                                         | 输出                                                         |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 参考人物形象     | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/831a5653f6d04c0e98e59ecf7ec53533~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：参考图中的人物形象**，做一个动漫人物手办，放在桌上，后面放置一个印有角色图像的生日礼物包装盒，盒子下面有一本书，在包装盒前面，添加一个圆形塑料底座，角色手办站在上面，将场景设置在室内，尽可能真实；生成尺寸和现在图一样；手办在图片的左边；整个图片的风格和原始图一样，大片摄影感。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/24c2dd7e60b9466ca9878efdade45bcd~tplv-goo7wpa0wc-image.image) </span> |
| 参考风格         | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/134e11b52a344f69b95384366580a7df~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：参考图标的线性简约风格**，设计9个不同场景下的应用 icon，包括：音乐、天气、日历、相机、聊天、地图、闹钟、购物车、笔记本，保持一致的配色。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/aea5b230eb4c4bb0980c0c143303f6a5~tplv-goo7wpa0wc-image.image) </span> |
| 参考虚拟实体形象 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/ab24058e799f47148b25bf1d1e170132~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：图中的形象变成一个羊毛毡**，下面有个小支架使得它仍然维持这个姿势，放在一个深色的书桌上。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/9eed566012d14b7abe5abed039a06fe9~tplv-goo7wpa0wc-image.image) </span> |
| 参考款式         | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/f6beba8c063f4c718c9e7b443907019d~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 生成四件不同材质和颜色的上衣，**衣服款式与图中女生身上的衣服一致**，只要衣服，不要模特。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/74d10ac9223d4fa0b3dc121fcb44deec~tplv-goo7wpa0wc-image.image) </span> |


当需要根据设计草图（如平面图、线稿图、手绘原型）生成高保真效果图时，建议遵循如下指引：


1. **提供清晰的原始图片**，若图中有文字说明，则在文本提示中注明“遵循图中文字内容进行生成”。

2. **明确主体与要求**，如高保真 UI 界面、现代简约风格客厅实景图。

3. **明确指出需与参考图保持一致的关键要求**，如家具位置与参考图一致、按照原型图的布局等。



| 场景     | 输入                                                         | 输出                                                         |
| -------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 平面图   | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/40ee854a670a4e8790512881500a10b2~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt： 根据这张平面图**，生成 “现代简约风精装客厅 + 开放式餐厅”的实景图（房间布局、家具位置完全匹配例图）。地中海风格配色，空间结构和方向始终与例图一致。房间立体开阔（餐桌那边是阳光挑高），由近及远分别是沙发&绿植、电视、餐桌&椅子、落地窗（不需要体现文字和手绘边缘）。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/3c29067cac8e419c9c9360e30a1f2bea~tplv-goo7wpa0wc-image.image) </span> |
| 手绘原型 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/ddf2d38a48064f5589bd116591dcc021~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 这是一个 Web 端房屋租赁软件的详情页手绘图，**请根据图中文字示意**，将其**渲染成高保真的 UI 界面**，并在画廊区域增加一些示例图片，在房屋信息和预定信息区域增加一些示例的文字信息。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/46ab4bc54f7140c484044df24bc56c69~tplv-goo7wpa0wc-image.image) </span> |



## 多图输入

Seedream 5.0 lite、4.5 和 4.0 支持同时输入多张图像，完成**替换**、**组合**、**迁移**等复合编辑操作。使用该功能时，建议在文本提示中清楚指明不同图像需要编辑/参考的对象及操作，如：用**图一的人物**替换**图二的人物**，并参考**图三的风格**进行生成。



| 场景 | 输入                                                         | 输出                                                         |
| ---- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 替换 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/c4bdff18908040b7a0d3248b20700825~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 将**图一的主体**替换为**图二的主体。** | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/53a9e700c7364fbfb9676bbbc536bd11~tplv-goo7wpa0wc-image.image) </span> |
| 组合 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/54b6a31586be475fb22d79bb34f4f132~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 让**图一人物**穿上**图二的服装。** | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/b2be95beccef461f904747381ca3de99~tplv-goo7wpa0wc-image.image) </span> |
| 迁移 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/e97caaa8aa2047ae9e8a797b13be5c2b~tplv-goo7wpa0wc-image.image) </span><br><br>> **prompt：** 参考**图二的风格**，对图一进行风格转换。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/b38d0b74cfd642938ae43b20d4ef0497~tplv-goo7wpa0wc-image.image) </span> |



## 多图输出

Seedream 5.0 lite、4.5 和 4.0 支持生成角色连贯、风格统一的图像序列，适用于分镜、漫画创作，以及需要统一视觉风格的成套设计场景，如 IP 产品或表情包制作。

当有多图生成需求时，可以通过“一系列”、“一套”、“组图”等提示词触发模型生成组图，或采用具体数字表明图片数量。

| 输入                                                         | 输出                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ |
| <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/e4d6939a73f64cafb9bef358ee0b6452~tplv-goo7wpa0wc-image.image) </span><br><br>>  **【prompt】** 参考这个 LOGO，做一套户外运动品牌视觉设计，品牌名称为“GREEN”，包括包装袋、帽子、卡片、手环、纸盒、挂绳等。绿色视觉主色调，简约现代风格。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/5eddf0309b704151824b8d285b3fe8d1~tplv-goo7wpa0wc-image.image) </span> |
| **【prompt】** 生成四张图，影视分镜，分别对应：宇航员在空间站维修飞船、突然遇到陨石带袭击、宇航员紧急躲避、受伤后惊险逃回飞船。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/0534bec7063348b393d732034fd64879~tplv-goo7wpa0wc-image.image) </span> |
| **【prompt】** 生成周一到周日共七张手机壁纸图，自然景观，每张图对应标注日期。 | <span>![图片](https://p9-arcosite.byteimg.com/tos-cn-i-goo7wpa0wc/f566a3c2dec0465a8d6d12d7fc269e35~tplv-goo7wpa0wc-image.image) </span> |