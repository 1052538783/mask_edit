import "dotenv/config";
import express from "express";
import multer from "multer";
import OpenAI, { toFile } from "openai";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import {
  buildBanana2Prompt,
  extractBanana2Image,
  finalizeBanana2Output,
  normalizeBanana2Options,
  prepareBanana2Inputs,
} from "./lib/banana2-mask.js";
import {
  buildSeedreamMultiImageRequest,
  buildSeedreamPrompt,
  buildSeedreamRequest,
  extractSeedreamImage,
  normalizeSeedreamSize,
  validateSeedreamImage,
} from "./lib/seedream.js";
import { cosConfigError, cosConfigured, uploadImageToCos } from "./lib/cos-upload.js";

const app = express();
const port = Number(process.env.PORT) || 3000;
const debugEnabled = process.env.API_DEBUG_ENABLED !== "false";
const maxDebugRequests = 5;
const maxDebugAssetBytes = 25 * 1024 * 1024;
const debugRequests = new Map();
const providerConfigs = new Map([
  [
    "bananarouter",
    {
      id: "bananarouter",
      name: "BananaRouter",
      apiKey: process.env.BANANAROUTER_API_KEY,
      keyName: "BANANAROUTER_API_KEY",
      baseURL: (
        process.env.BANANAROUTER_BASE_URL || "https://api.bananarouter.com/v1"
      ).replace(/\/$/, ""),
      model: process.env.BANANAROUTER_MODEL || "gpt-image-2",
      transport: "openai-sdk",
      imageField: "image",
      qualities: ["low", "medium", "high", "auto"],
      note: "OpenAI 兼容接口",
    },
  ],
  [
    "baidu",
    {
      id: "baidu",
      name: "百度 VOD",
      apiKey: process.env.BAIDU_IMAGE_API_KEY,
      keyName: "BAIDU_IMAGE_API_KEY",
      baseURL: (
        process.env.BAIDU_IMAGE_BASE_URL ||
        "https://vod.bj.baidubce.com/v3/aigc/v1"
      ).replace(/\/$/, ""),
      model: process.env.BAIDU_IMAGE_MODEL || "gpt-image-2",
      transport: "baidu-native",
      imageField: "image[]",
      qualities: ["low", "medium", "high"],
      note: "原生接口；Mask 已通过实测",
    },
  ],
  [
    "banana2",
    {
      id: "banana2",
      name: "Banana 2",
      apiKey:
        process.env.BANANA2_API_KEY || process.env.BANANAROUTER_API_KEY,
      keyName: "BANANA2_API_KEY 或 BANANAROUTER_API_KEY",
      baseURL: (
        process.env.BANANA2_BASE_URL || "https://api.bananarouter.com"
      ).replace(/\/$/, ""),
      model:
        process.env.BANANA2_MODEL ||
        "gemini-3.1-flash-image-preview",
      endpoint: process.env.BANANA2_ENDPOINT,
      transport: "gemini-native-mask-pipeline",
      imageField: "contents[0].parts.inlineData",
      qualities: ["low", "medium", "high"],
      note: "原图/参考图 + 服务端强制蒙版合成",
      timeoutMs: Number(process.env.BANANA2_TIMEOUT_MS) || 360_000,
      defaults: {
        alphaThreshold:
          Number.parseInt(process.env.BANANA2_ALPHA_THRESHOLD, 10) || 127,
        imageSize: process.env.BANANA2_IMAGE_SIZE || "2K",
      },
    },
  ],
  [
    "seedream",
    {
      id: "seedream",
      name: "Seedream 5.0 Pro",
      apiKey: process.env.SEEDREAM_API_KEY || process.env.ARK_API_KEY,
      keyName: "SEEDREAM_API_KEY 或 ARK_API_KEY",
      baseURL: (
        process.env.SEEDREAM_BASE_URL ||
        process.env.ARK_BASE_URL ||
        "https://ark.cn-beijing.volces.com/api/v3"
      ).replace(/\/$/, ""),
      model:
        process.env.SEEDREAM_MODEL || "doubao-seedream-5-0-pro-260628",
      transport: "seedream-native-mask-pipeline",
      imageField: "image",
      qualities: ["low", "medium"],
      note: "火山方舟 JSON 接口 + 服务端强制蒙版合成",
      timeoutMs: Number(process.env.SEEDREAM_TIMEOUT_MS) || 360_000,
      defaults: {
        alphaThreshold:
          Number.parseInt(process.env.SEEDREAM_ALPHA_THRESHOLD, 10) || 127,
        imageSize: normalizeSeedreamSize(process.env.SEEDREAM_IMAGE_SIZE),
      },
    },
  ],
]);
const configuredDefaultProvider = process.env.IMAGE_PROVIDER || "bananarouter";
const defaultProviderId = providerConfigs.has(configuredDefaultProvider)
  ? configuredDefaultProvider
  : "bananarouter";
const effectiveDefaultProviderId = providerConfigs.get(defaultProviderId)?.apiKey
  ? defaultProviderId
  : Array.from(providerConfigs.values()).find((item) => item.apiKey)?.id ||
    defaultProviderId;

function providerEndpoint(providerConfig) {
  if (providerConfig.transport === "gemini-native-mask-pipeline") {
    return (
      providerConfig.endpoint ||
      `${providerConfig.baseURL}/v1beta/models/${encodeURIComponent(providerConfig.model)}:generateContent`
    );
  }
  if (providerConfig.transport === "seedream-native-mask-pipeline") {
    return `${providerConfig.baseURL}/images/generations`;
  }
  return `${providerConfig.baseURL}/images/edits`;
}

function usesServerMaskPipeline(providerConfig) {
  return [
    "gemini-native-mask-pipeline",
    "seedream-native-mask-pipeline",
  ].includes(providerConfig.transport);
}

function publicProvider(providerConfig) {
  return {
    id: providerConfig.id,
    name: providerConfig.name,
    configured: Boolean(providerConfig.apiKey),
    model: providerConfig.model,
    endpoint: providerEndpoint(providerConfig),
    capabilities: {
      mask: true,
      qualities: providerConfig.qualities,
      syntheticMask: usesServerMaskPipeline(providerConfig),
      pipelineDefaults: providerConfig.defaults,
      imageSizes:
        providerConfig.transport === "seedream-native-mask-pipeline"
          ? ["1K", "2K"]
          : providerConfig.transport === "gemini-native-mask-pipeline"
            ? ["1K", "2K", "4K"]
            : [],
    },
    note: providerConfig.note,
  };
}

function analyzeRgbaAlpha(buffer, width, height) {
  let offset = 8;
  const idatParts = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") {
      idatParts.push(buffer.subarray(offset + 8, offset + 8 + length));
    }
    offset += length + 12;
  }

  const inflated = inflateSync(Buffer.concat(idatParts));
  const bytesPerPixel = 4;
  const stride = width * bytesPerPixel;
  const pixels = Buffer.alloc(stride * height);
  let inputOffset = 0;

  for (let y = 0; y < height; y += 1) {
    const filter = inflated[inputOffset];
    inputOffset += 1;
    for (let x = 0; x < stride; x += 1) {
      const raw = inflated[inputOffset];
      inputOffset += 1;
      const left = x >= bytesPerPixel ? pixels[y * stride + x - bytesPerPixel] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upperLeft =
        y > 0 && x >= bytesPerPixel
          ? pixels[(y - 1) * stride + x - bytesPerPixel]
          : 0;
      let value = raw;

      if (filter === 1) value = (raw + left) & 255;
      if (filter === 2) value = (raw + up) & 255;
      if (filter === 3) value = (raw + Math.floor((left + up) / 2)) & 255;
      if (filter === 4) {
        const estimate = left + up - upperLeft;
        const distanceLeft = Math.abs(estimate - left);
        const distanceUp = Math.abs(estimate - up);
        const distanceUpperLeft = Math.abs(estimate - upperLeft);
        const predictor =
          distanceLeft <= distanceUp && distanceLeft <= distanceUpperLeft
            ? left
            : distanceUp <= distanceUpperLeft
              ? up
              : upperLeft;
        value = (raw + predictor) & 255;
      }
      pixels[y * stride + x] = value;
    }
  }

  let transparentPixels = 0;
  let partialAlphaPixels = 0;
  let opaquePixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = pixels[y * stride + x * bytesPerPixel + 3];
      if (alpha === 0) transparentPixels += 1;
      else if (alpha === 255) opaquePixels += 1;
      else partialAlphaPixels += 1;

      if (alpha < 255) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }

  const totalPixels = width * height;
  const nonOpaquePixels = transparentPixels + partialAlphaPixels;
  return {
    transparentPixels,
    partialAlphaPixels,
    opaquePixels,
    nonOpaquePixels,
    nonOpaquePercent: Number(((nonOpaquePixels / totalPixels) * 100).toFixed(4)),
    nonOpaqueBounds:
      maxX >= 0
        ? {
            minX,
            minY,
            maxX,
            maxY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
          }
        : null,
  };
}

function inspectPng(buffer, { analyzeAlpha = false } = {}) {
  const pngSignature = "89504e470d0a1a0a";
  if (buffer.length < 26 || buffer.subarray(0, 8).toString("hex") !== pngSignature) {
    return { validPng: false };
  }
  const colorType = buffer.readUInt8(25);
  const details = {
    validPng: true,
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bitDepth: buffer.readUInt8(24),
    colorType,
    hasAlphaChannel: colorType === 4 || colorType === 6,
  };
  if (analyzeAlpha && details.bitDepth === 8 && colorType === 6) {
    try {
      details.alpha = analyzeRgbaAlpha(buffer, details.width, details.height);
    } catch (error) {
      details.alpha = { analysisError: error.message };
    }
  }
  return details;
}

function inspectUploadPair(image, mask) {
  const imagePng = inspectPng(image.buffer);
  const maskPng = inspectPng(mask.buffer, { analyzeAlpha: true });
  return {
    imagePng,
    maskPng,
    validation: {
      bothValidPng: imagePng.validPng === true && maskPng.validPng === true,
      sameDimensions:
        imagePng.validPng === true &&
        maskPng.validPng === true &&
        imagePng.width === maskPng.width &&
        imagePng.height === maskPng.height,
      maskHasAlphaChannel: maskPng.hasAlphaChannel === true,
      maskIsRgba:
        maskPng.validPng === true &&
        maskPng.bitDepth === 8 &&
        maskPng.colorType === 6,
      hasTransparentEditArea: (maskPng.alpha?.nonOpaquePixels || 0) > 0,
    },
  };
}

function maskValidationError({ imagePng, maskPng, validation }) {
  if (!validation.bothValidPng) {
    return "原图和 mask 必须都是有效的 PNG 文件";
  }
  if (!validation.sameDimensions) {
    return `原图与 mask 的像素尺寸必须完全一致；当前原图为 ${imagePng.width} × ${imagePng.height}，mask 为 ${maskPng.width} × ${maskPng.height}`;
  }
  if (!validation.maskIsRgba) {
    return "mask 必须是 8-bit RGBA PNG（color type 6），不能是没有 alpha 通道的 RGB PNG";
  }
  if (!validation.hasTransparentEditArea) {
    return "mask 中没有检测到透明编辑区域；请先涂抹，确保待编辑区域 alpha 小于 255";
  }
  return null;
}

function referenceDebugField(providerConfig) {
  if (providerConfig.transport === "gemini-native-mask-pipeline") {
    return "contents[0].parts[2].inlineData";
  }
  if (providerConfig.transport === "seedream-native-mask-pipeline") {
    return "image[1]";
  }
  if (providerConfig.transport === "openai-sdk") {
    return "image[1]";
  }
  return `${providerConfig.imageField} (第 2 个)`;
}

// 提交请求那一刻就已经算出来的裁剪信息，先展示出来——
// 即便这次请求最终失败、模型没有返回任何东西，用户也能看到"到目前为止发生了什么"。
function buildRequestMaskPipelineFields(pipeline) {
  return {
    original_size: `${pipeline.prepared.originalSize.width}x${pipeline.prepared.originalSize.height}`,
    edit_bounds: pipeline.prepared.editBounds,
    alpha_threshold: pipeline.options.alphaThreshold,
    edit_pixels: pipeline.prepared.editPixels,
    edit_percent: pipeline.prepared.editPercent,
    sent_to_model: `${pipeline.prepared.crop.width}x${pipeline.prepared.crop.height}（完整原图，不裁剪）`,
    edge_mode: "strict（Mask 外字节零改动，固定不可调）",
    final_composite: "server-side enforced（模型返回后，服务端强制按原始 Mask 与原图合成，不依赖模型自觉遵守边界）",
  };
}

function addDebugRequest({
  providerConfig,
  image,
  mask,
  reference,
  prompt,
  quality,
  requestedQuality,
  outputSize,
  inspection,
  pipeline,
}) {
  if (!debugEnabled) return null;

  const id = randomUUID();
  const now = new Date();
  const { imagePng, maskPng, validation } = inspection;
  const endpoint = providerEndpoint(providerConfig);
  const isBanana2 = providerConfig.transport === "gemini-native-mask-pipeline";
  const isSeedream = providerConfig.transport === "seedream-native-mask-pipeline";
  const isServerPipeline = usesServerMaskPipeline(providerConfig);
  const actualSourceBuffer =
    pipeline?.requestSourceBuffer || pipeline?.prepared.sourceCropBuffer || image.buffer;
  const files = {
    image: {
      field: providerConfig.imageField,
      filename: "source.png",
      contentType: "image/png",
      bytes: actualSourceBuffer.length,
      previewAvailable: actualSourceBuffer.length <= maxDebugAssetBytes,
      png: inspectPng(actualSourceBuffer),
    },
    mask: {
      field: isServerPipeline ? "[local composite only; not sent upstream]" : "mask",
      filename: "mask.png",
      contentType: mask.mimetype,
      bytes: mask.size,
      previewAvailable: mask.size <= maxDebugAssetBytes,
      png: maskPng,
    },
  };
  if (reference) {
    files.reference = {
      field: referenceDebugField(providerConfig),
      filename: "reference.png",
      contentType: "image/png",
      bytes: reference.size,
      previewAvailable: reference.size <= maxDebugAssetBytes,
      png: inspectPng(reference.buffer),
      note: "实验功能：是否真正被模型使用，需要对照渠道响应结果人工判断",
    };
  }

  const headers = isServerPipeline
    ? {
        Authorization: "Bearer [REDACTED]",
        "Content-Type": "application/json",
      }
    : {
        Authorization: "Bearer [REDACTED]",
        "Content-Type": "multipart/form-data; boundary=[generated by SDK]",
      };
  let fields;
  if (isBanana2) {
    fields = {
        provider: providerConfig.id,
        model: providerConfig.model,
        prompt,
        effective_prompt: pipeline.effectivePrompt,
        responseModalities: ["IMAGE"],
        imageConfig: {
          aspectRatio: pipeline.prepared.aspectRatio,
          imageSize: pipeline.options.imageSize,
        },
        mask_pipeline: buildRequestMaskPipelineFields(pipeline),
      };
  } else if (isSeedream) {
    fields = {
      provider: providerConfig.id,
      model: providerConfig.model,
      prompt,
      effective_prompt: pipeline.effectivePrompt,
      image: reference ? ["source.png", "reference.png"] : "source.png",
      size: normalizeSeedreamSize(pipeline.options.imageSize),
      response_format: "b64_json",
      output_format: "png",
      watermark: false,
      mask_pipeline: buildRequestMaskPipelineFields(pipeline),
    };
  } else {
    fields = {
        provider: providerConfig.id,
        model: providerConfig.model,
        prompt,
        quality,
        requested_quality: requestedQuality,
        size: outputSize || "provider-default",
        response_format:
          providerConfig.transport === "openai-sdk" ? "b64_json" : undefined,
      };
  }
  let curlEquivalent;
  if (isBanana2) {
    curlEquivalent = [
      `curl -X POST "${endpoint}"`,
      `  -H "Authorization: Bearer [REDACTED]"`,
      `  -H "Content-Type: application/json"`,
      `  --data @banana2-request.json`,
      `# JSON 中包含 effective_prompt、source.png${reference ? " 和 reference.png" : ""} 的 base64；日志不展开大段 base64。`,
    ].join(" \\\n");
  } else if (isSeedream) {
    curlEquivalent = [
      `curl -X POST "${endpoint}"`,
      `  -H "Authorization: Bearer [REDACTED]"`,
      `  -H "Content-Type: application/json"`,
      `  --data @seedream-request.json`,
      `# JSON 中 image 包含 source.png${reference ? " 和 reference.png" : ""} 的 Data URL；日志不展开大段 base64。`,
    ].join(" \\\n");
  } else {
    const curlFields = [
      `  -F "model=${providerConfig.model}"`,
      `  -F "${providerConfig.imageField}=@source.png"`,
    ];
    if (reference) {
      curlFields.push(`  -F "${providerConfig.imageField}=@reference.png"`);
    }
    curlFields.push(
      `  -F "mask=@mask.png"`,
      `  -F "prompt=${prompt.replaceAll('"', '\\"')}"`,
      `  -F "quality=${quality}"`,
    );
    if (outputSize) curlFields.push(`  -F "size=${outputSize}"`);
    if (providerConfig.transport === "openai-sdk") {
      curlFields.push(`  -F "response_format=b64_json"`);
    }
    curlEquivalent = [
      `curl -X POST "${endpoint}"`,
      `  -H "Authorization: Bearer [REDACTED]"`,
      ...curlFields,
    ].join(" \\\n");
  }
  const entry = {
    id,
    createdAt: now.toISOString(),
    startedAt: Date.now(),
    status: "pending",
    request: {
      provider: {
        id: providerConfig.id,
        name: providerConfig.name,
        model: providerConfig.model,
        transport: providerConfig.transport,
      },
      endpoint,
      method: "POST",
      headers,
      fields,
      curlEquivalent,
      files,
      validation,
    },
    response: null,
    assets: {
      image:
        actualSourceBuffer.length <= maxDebugAssetBytes
          ? actualSourceBuffer
          : null,
      mask: mask.size <= maxDebugAssetBytes ? mask.buffer : null,
      reference:
        reference && reference.size <= maxDebugAssetBytes
          ? reference.buffer
          : null,
      rawOutput: null,
      output: null,
    },
  };

  debugRequests.set(id, entry);
  while (debugRequests.size > maxDebugRequests) {
    debugRequests.delete(debugRequests.keys().next().value);
  }
  return entry;
}

function summarizeResponse(result, modelName, pipelineMetadata) {
  if (result?.candidates) {
    return {
      model: modelName,
      candidates: result.candidates.map((candidate) => ({
        finishReason: candidate.finishReason,
        safetyRatings: candidate.safetyRatings,
        parts: (candidate.content?.parts || []).map((part) => {
          const inline = part.inlineData || part.inline_data;
          if (inline?.data) {
            return {
              inlineData: {
                mimeType: inline.mimeType || inline.mime_type,
                data: `[base64 image data: ${inline.data.length.toLocaleString()} characters]`,
              },
            };
          }
          return part;
        }),
      })),
      promptFeedback: result.promptFeedback,
      usageMetadata: result.usageMetadata || null,
      pipeline: pipelineMetadata || null,
    };
  }
  return {
    created: result.created,
    model: result.model || modelName,
    background: result.background,
    output_format: result.output_format,
    quality: result.quality,
    size: result.size,
    usage: result.usage || null,
    data: (result.data || []).map((item) => ({
      b64_json: item.b64_json
        ? `[base64 image data: ${item.b64_json.length.toLocaleString()} characters]`
        : undefined,
      url: item.url,
      revised_prompt: item.revised_prompt,
    })),
  };
}

function normalizeQuality(providerConfig, requestedQuality) {
  if (providerConfig.qualities.includes(requestedQuality)) return requestedQuality;
  return providerConfig.qualities.includes("medium")
    ? "medium"
    : providerConfig.qualities[0];
}

// 把裁剪→发送→模型返回→缩放→合成 这条链路上每一步的具体数值都摊开，
// 供调试抽屉「处理流程」标签页原样展示——不允许任何一步只存在于代码里而不出现在这里。
function buildPipelineMetadata(pipeline, finalized) {
  const modelOutputResized =
    finalized.generatedWidth !== pipeline.prepared.crop.width ||
    finalized.generatedHeight !== pipeline.prepared.crop.height;
  return {
    originalSize: `${pipeline.prepared.originalSize.width}x${pipeline.prepared.originalSize.height}`,
    editBounds: pipeline.prepared.editBounds,
    alphaThreshold: pipeline.options.alphaThreshold,
    editPixels: pipeline.prepared.editPixels,
    editPercent: pipeline.prepared.editPercent,
    sentToModel: `${pipeline.prepared.crop.width}x${pipeline.prepared.crop.height}（完整原图，不裁剪）`,
    modelOutput: `${finalized.generatedWidth}x${finalized.generatedHeight}`,
    modelOutputResized,
    resizedTo: modelOutputResized
      ? `${pipeline.prepared.crop.width}x${pipeline.prepared.crop.height}`
      : null,
    edgeMode: "strict（Mask 外字节零改动，固定不可调）",
    finalOutput: `${finalized.finalWidth}x${finalized.finalHeight}`,
  };
}

function outputSizeForProvider(providerConfig, imagePng) {
  if (providerConfig.transport !== "baidu-native") return null;
  const pixels = imagePng.width * imagePng.height;
  const ratio = Math.max(
    imagePng.width / imagePng.height,
    imagePng.height / imagePng.width,
  );
  const isSupported =
    imagePng.width % 16 === 0 &&
    imagePng.height % 16 === 0 &&
    Math.max(imagePng.width, imagePng.height) <= 3840 &&
    pixels >= 655_360 &&
    pixels <= 8_294_400 &&
    ratio <= 3;
  return isSupported ? `${imagePng.width}x${imagePng.height}` : null;
}

async function editWithProvider({
  providerConfig,
  image,
  mask,
  reference,
  prompt,
  quality,
  outputSize,
  pipeline,
}) {
  if (providerConfig.transport === "gemini-native-mask-pipeline") {
    const requestBody = {
      contents: [
        {
          role: "user",
          parts: [
            { text: pipeline.effectivePrompt },
            {
              inlineData: {
                mimeType: "image/png",
                data: pipeline.prepared.sourceCropBuffer.toString("base64"),
              },
            },
            ...(reference
              ? [
                  {
                    inlineData: {
                      mimeType: "image/png",
                      data: reference.buffer.toString("base64"),
                    },
                  },
                ]
              : []),
          ],
        },
      ],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: {
          aspectRatio: pipeline.prepared.aspectRatio,
          imageSize: pipeline.options.imageSize,
        },
      },
    };

    let upstreamResponse;
    try {
      upstreamResponse = await fetch(providerEndpoint(providerConfig), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${providerConfig.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(providerConfig.timeoutMs),
      });
    } catch (error) {
      const wrapped = new Error(
        `[模型请求] ${error.name === "TimeoutError" ? `Banana 2 请求超过 ${providerConfig.timeoutMs} ms` : error.message}`,
        { cause: error },
      );
      wrapped.status = error.name === "TimeoutError" ? 504 : 502;
      throw wrapped;
    }

    const responseText = await upstreamResponse.text();
    let result;
    try {
      result = JSON.parse(responseText);
    } catch {
      const error = new Error(
        `[模型响应] Banana 2 返回的不是有效 JSON：${responseText.slice(0, 300)}`,
      );
      error.status = 502;
      throw error;
    }
    const requestId =
      upstreamResponse.headers.get("x-request-id") ||
      upstreamResponse.headers.get("x-goog-request-id") ||
      result?.error?.request_id ||
      result?.requestId ||
      null;
    if (!upstreamResponse.ok) {
      const error = new Error(
        `[模型请求] ${result.error?.message || result.message || `${providerConfig.name} 请求失败`}`,
      );
      error.status = upstreamResponse.status;
      error.request_id = requestId;
      error.error = result.error || { message: result.message };
      throw error;
    }

    const rawOutput = extractBanana2Image(result);
    if (rawOutput.mimeType !== "image/png") {
      const error = new Error(
        `[模型响应] Banana 2 返回 ${rawOutput.mimeType}，当前蒙版合成管线要求 image/png`,
      );
      error.status = 502;
      throw error;
    }
    const finalized = finalizeBanana2Output({
      generatedBuffer: rawOutput.buffer,
      prepared: pipeline.prepared,
    });
    const output = { b64_json: finalized.buffer.toString("base64") };
    return {
      result,
      output,
      requestId,
      rawOutputBuffer: rawOutput.buffer,
      pipelineMetadata: buildPipelineMetadata(pipeline, finalized),
    };
  }

  if (providerConfig.transport === "seedream-native-mask-pipeline") {
    const requestBody = buildSeedreamRequest({
      model: providerConfig.model,
      prompt: pipeline.effectivePrompt,
      sourceBuffer: pipeline.requestSourceBuffer,
      referenceBuffer: reference?.buffer,
      size: pipeline.options.imageSize,
    });

    let upstreamResponse;
    try {
      upstreamResponse = await fetch(providerEndpoint(providerConfig), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${providerConfig.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(providerConfig.timeoutMs),
      });
    } catch (error) {
      const wrapped = new Error(
        `[模型请求] ${error.name === "TimeoutError" ? `Seedream 5.0 Pro 请求超过 ${providerConfig.timeoutMs} ms` : error.message}`,
        { cause: error },
      );
      wrapped.status = error.name === "TimeoutError" ? 504 : 502;
      throw wrapped;
    }

    const responseText = await upstreamResponse.text();
    let result;
    try {
      result = JSON.parse(responseText);
    } catch {
      const error = new Error(
        `[模型响应] Seedream 5.0 Pro 返回的不是有效 JSON：${responseText.slice(0, 300)}`,
      );
      error.status = 502;
      throw error;
    }
    const requestId =
      upstreamResponse.headers.get("x-request-id") ||
      upstreamResponse.headers.get("x-tt-logid") ||
      result?.error?.request_id ||
      result?.id ||
      null;
    if (!upstreamResponse.ok) {
      const error = new Error(
        `[模型请求] ${result.error?.message || result.message || `${providerConfig.name} 请求失败`}`,
      );
      error.status = upstreamResponse.status;
      error.request_id = requestId;
      error.error = result.error || { message: result.message };
      throw error;
    }

    const rawOutputBuffer = extractSeedreamImage(result);
    const finalized = finalizeBanana2Output({
      generatedBuffer: rawOutputBuffer,
      prepared: pipeline.prepared,
    });
    return {
      result,
      output: { b64_json: finalized.buffer.toString("base64") },
      requestId,
      rawOutputBuffer,
      pipelineMetadata: {
        ...buildPipelineMetadata(pipeline, finalized),
        requestedSize: normalizeSeedreamSize(pipeline.options.imageSize),
      },
    };
  }

  if (providerConfig.transport === "openai-sdk") {
    const client = new OpenAI({
      apiKey: providerConfig.apiKey,
      baseURL: providerConfig.baseURL,
    });
    const sourceFile = await toFile(image.buffer, "source.png", {
      type: "image/png",
    });
    const editImage = reference
      ? [
          sourceFile,
          await toFile(reference.buffer, "reference.png", {
            type: "image/png",
          }),
        ]
      : sourceFile;
    const result = await client.images.edit({
      model: providerConfig.model,
      image: editImage,
      mask: await toFile(mask.buffer, "mask.png", { type: "image/png" }),
      prompt,
      quality,
      response_format: "b64_json",
    });
    return {
      result,
      output: result.data?.[0],
      requestId: result._request_id || null,
    };
  }

  const form = new FormData();
  form.append("model", providerConfig.model);
  form.append("prompt", prompt);
  form.append("n", "1");
  form.append("quality", quality);
  if (outputSize) form.append("size", outputSize);
  form.append(
    providerConfig.imageField,
    new Blob([image.buffer], { type: "image/png" }),
    "source.png",
  );
  if (reference) {
    form.append(
      providerConfig.imageField,
      new Blob([reference.buffer], { type: "image/png" }),
      "reference.png",
    );
  }
  form.append(
    "mask",
    new Blob([mask.buffer], { type: "image/png" }),
    "mask.png",
  );

  const upstreamResponse = await fetch(providerEndpoint(providerConfig), {
    method: "POST",
    headers: { Authorization: `Bearer ${providerConfig.apiKey}` },
    body: form,
    signal: AbortSignal.timeout(240_000),
  });
  const responseText = await upstreamResponse.text();
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    result = { message: responseText.slice(0, 1000) };
  }
  const upstreamRequestId =
    upstreamResponse.headers.get("x-request-id") ||
    upstreamResponse.headers.get("x-bce-request-id") ||
    result.requestId ||
    null;
  if (!upstreamResponse.ok) {
    const error = new Error(
      result.error?.message || result.message || `${providerConfig.name} 请求失败`,
    );
    error.status = upstreamResponse.status;
    error.request_id = upstreamRequestId;
    error.error = result.error || {
      message: result.message,
      type: result.code,
      code: result.code,
    };
    throw error;
  }
  return {
    result,
    output: result.data?.[0],
    requestId: upstreamRequestId,
  };
}

function serializeDebugEntry(entry) {
  return {
    id: entry.id,
    createdAt: entry.createdAt,
    status: entry.status,
    durationMs: entry.durationMs,
    request: entry.request,
    response: entry.response,
    assets: {
      image: entry.assets.image
        ? `/api/debug/requests/${entry.id}/image`
        : null,
      mask: entry.assets.mask
        ? `/api/debug/requests/${entry.id}/mask`
        : null,
      reference: entry.assets.reference
        ? `/api/debug/requests/${entry.id}/reference`
        : null,
      rawOutput: entry.assets.rawOutput
        ? `/api/debug/requests/${entry.id}/rawOutput`
        : null,
      output: entry.assets.output
        ? `/api/debug/requests/${entry.id}/output`
        : null,
    },
  };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 10, // /api/edit 最多用 3（image/mask/reference）；交互编辑原型最多 10 张图，取二者上限
    fileSize: 50 * 1024 * 1024,
  },
  fileFilter(_request, file, callback) {
    if (file.mimetype !== "image/png") {
      callback(new Error(`${file.fieldname} 必须是 PNG 图片`));
      return;
    }
    callback(null, true);
  },
});

app.use(express.static("public"));

app.get("/api/status", (_request, response) => {
  const providers = Array.from(providerConfigs.values(), publicProvider);
  const defaultProvider =
    providers.find((item) => item.id === effectiveDefaultProviderId) ||
    providers.find((item) => item.configured) ||
    providers[0];
  response.json({
    configured: providers.some((item) => item.configured),
    defaultProvider: defaultProvider.id,
    provider: defaultProvider.name,
    model: defaultProvider.model,
    providers,
    debugEnabled,
  });
});

app.get("/api/debug/requests", (_request, response) => {
  if (!debugEnabled) {
    response.status(404).json({ error: "API 调试日志未启用" });
    return;
  }
  response.json(
    Array.from(debugRequests.values(), serializeDebugEntry).reverse(),
  );
});

app.get("/api/debug/requests/:id", (request, response) => {
  if (!debugEnabled) {
    response.status(404).json({ error: "API 调试日志未启用" });
    return;
  }
  const entry = debugRequests.get(request.params.id);
  if (!entry) {
    response.status(404).json({ error: "没有找到该请求日志，可能已重启或被清理" });
    return;
  }
  response.json(serializeDebugEntry(entry));
});

app.get("/api/debug/requests/:id/:asset", (request, response) => {
  if (!debugEnabled) {
    response.status(404).end();
    return;
  }
  const entry = debugRequests.get(request.params.id);
  const assetNames = {
    image: "source.png",
    mask: "mask.png",
    reference: "reference.png",
    rawOutput: "model-raw-output.png",
    output: "output.png",
  };
  const filename = assetNames[request.params.asset];
  const buffer = entry?.assets?.[request.params.asset];
  if (!filename || !buffer) {
    response.status(404).end();
    return;
  }
  response.set({
    "Content-Type": "image/png",
    "Content-Length": buffer.length,
    "Content-Disposition": `inline; filename="${filename}"`,
    "Cache-Control": "no-store",
  });
  response.send(buffer);
});

app.post(
  "/api/edit",
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "mask", maxCount: 1 },
    { name: "reference", maxCount: 1 },
  ]),
  async (request, response, next) => {
    const image = request.files?.image?.[0];
    const mask = request.files?.mask?.[0];
    const reference = request.files?.reference?.[0] || null;
    const prompt = request.body.prompt?.trim();
    const requestedQuality = ["low", "medium", "high", "auto"].includes(
      request.body.quality,
    )
      ? request.body.quality
      : "auto";
    const providerConfig = providerConfigs.get(
      request.body.provider || effectiveDefaultProviderId,
    );

    if (!providerConfig) {
      response.status(400).json({ error: "未知的模型渠道" });
      return;
    }
    if (!providerConfig.apiKey) {
      response.status(500).json({
        error: `${providerConfig.name} 尚未配置 ${providerConfig.keyName}`,
      });
      return;
    }
    if (!cosConfigured) {
      response.status(500).json({
        error:
          cosConfigError ||
          "尚未配置腾讯云 COS，请设置 TENCENT_SECRET_ID、TENCENT_SECRET_KEY、COS_BUCKET、COS_REGION 环境变量后重启服务",
      });
      return;
    }
    if (!image || !mask) {
      response.status(400).json({ error: "请同时提交原图和 mask" });
      return;
    }
    if (!prompt) {
      response.status(400).json({ error: "请输入编辑要求" });
      return;
    }

    const quality = normalizeQuality(providerConfig, requestedQuality);
    const inspection = inspectUploadPair(image, mask);
    const outputSize = outputSizeForProvider(providerConfig, inspection.imagePng);
    const validationError = maskValidationError(inspection);
    if (validationError) {
      response.status(400).json({ error: validationError });
      return;
    }
    const referencePng = reference ? inspectPng(reference.buffer) : null;
    if (reference && !referencePng.validPng) {
      response.status(400).json({ error: "参考图必须是有效的 PNG 文件" });
      return;
    }

    let pipeline = null;
    if (usesServerMaskPipeline(providerConfig)) {
      const isSeedream =
        providerConfig.transport === "seedream-native-mask-pipeline";
      const qualityImageSize = isSeedream
        ? { low: "1K", medium: "2K", high: "2K" }
        : { low: "1K", medium: "2K", high: "4K" };
      const options = normalizeBanana2Options(
        {
          alphaThreshold: request.body.banana2AlphaThreshold,
          imageSize:
            request.body.banana2ImageSize ||
            qualityImageSize[quality],
        },
        providerConfig.defaults,
      );
      if (isSeedream) {
        options.imageSize = normalizeSeedreamSize(options.imageSize);
      }
      const prepared = prepareBanana2Inputs({
        imageBuffer: image.buffer,
        maskBuffer: mask.buffer,
        options,
      });
      if (isSeedream) {
        validateSeedreamImage(prepared.sourceCropBuffer, "原图");
        if (reference) validateSeedreamImage(reference.buffer, "参考图");
      }
      pipeline = {
        options,
        prepared,
        requestSourceBuffer: prepared.sourceCropBuffer,
        effectivePrompt: isSeedream ? buildSeedreamPrompt(prompt) : buildBanana2Prompt(prompt),
      };
    }

    const debugEntry = addDebugRequest({
      providerConfig,
      image,
      mask,
      reference,
      prompt,
      quality,
      requestedQuality,
      outputSize,
      inspection,
      pipeline,
    });
    request.debugId = debugEntry?.id;

    try {
      const {
        result,
        output,
        requestId,
        rawOutputBuffer,
        pipelineMetadata,
      } = await editWithProvider({
        providerConfig,
        image,
        mask,
        reference,
        prompt,
        quality,
        outputSize,
        pipeline,
      });

      if (!output?.b64_json && !output?.url) {
        throw new Error(`${providerConfig.name} 返回中没有找到生成的图片`);
      }
      if (!output.b64_json) {
        throw new Error(
          `${providerConfig.name} 返回的是外链图片，当前尚不支持转存 COS`,
        );
      }

      const outputBuffer = Buffer.from(output.b64_json, "base64");
      const cosResult = await uploadImageToCos(outputBuffer, {
        downloadFilename: "image-mask-result.png",
      });

      if (debugEntry) {
        debugEntry.status = "success";
        debugEntry.durationMs = Date.now() - debugEntry.startedAt;
        debugEntry.response = {
          httpStatus: 200,
          requestId,
          cos: { cosUrl: cosResult.cosUrl, key: cosResult.key },
          body: summarizeResponse(
            result,
            providerConfig.model,
            pipelineMetadata,
          ),
        };
        if (rawOutputBuffer?.length <= maxDebugAssetBytes) {
          debugEntry.assets.rawOutput = rawOutputBuffer;
        }
        if (outputBuffer.length <= maxDebugAssetBytes) {
          debugEntry.assets.output = outputBuffer;
        }
      }

      response.json({
        cosUrl: cosResult.cosUrl,
        key: cosResult.key,
        provider: providerConfig.name,
        providerId: providerConfig.id,
        model: result.model || providerConfig.model,
        requestId,
        debugId: debugEntry?.id,
      });
    } catch (error) {
      if (debugEntry) {
        debugEntry.status = "error";
        debugEntry.durationMs = Date.now() - debugEntry.startedAt;
        debugEntry.response = {
          httpStatus: Number(error?.status) || 500,
          requestId: error?.request_id || null,
          error: {
            name: error?.name,
            message: error?.message || error?.error?.message,
            type: error?.error?.type,
            code: error?.error?.code,
            param: error?.error?.param,
          },
        };
      }
      next(error);
    }
  },
);

// 独立原型：Seedream 5.0 Pro 交互编辑（点选/框选坐标写入 Prompt）。
// 与 /api/edit 的 Mask 强制合成管线完全无关——这里没有 Mask，模型按坐标 token
// 自行理解编辑意图，服务端只做转发和透明展示，不做任何二次合成或提示词改写。
app.post(
  "/api/seedream-interactive/generate",
  upload.array("images", 10),
  async (request, response, next) => {
    const providerConfig = providerConfigs.get("seedream");
    const images = request.files || [];
    const prompt = request.body.prompt?.trim();
    const size = normalizeSeedreamSize(request.body.size);

    if (!providerConfig?.apiKey) {
      response.status(500).json({
        error: `Seedream 5.0 Pro 尚未配置 ${providerConfig?.keyName || "SEEDREAM_API_KEY 或 ARK_API_KEY"}`,
      });
      return;
    }
    if (images.length === 0) {
      response.status(400).json({ error: "请至少上传一张图片" });
      return;
    }
    if (images.length > 10) {
      response.status(400).json({ error: "最多支持 10 张图片（火山方舟文档限制）" });
      return;
    }
    if (!prompt) {
      response.status(400).json({ error: "请输入包含坐标标记的编辑指令" });
      return;
    }
    for (const [index, file] of images.entries()) {
      if (!inspectPng(file.buffer).validPng) {
        response.status(400).json({ error: `图${index + 1} 必须是有效的 PNG 文件` });
        return;
      }
    }

    let requestBody;
    try {
      images.forEach((file, index) => validateSeedreamImage(file.buffer, `图${index + 1}`));
      requestBody = buildSeedreamMultiImageRequest({
        model: providerConfig.model,
        prompt,
        buffers: images.map((file) => file.buffer),
        size,
      });
    } catch (error) {
      response.status(400).json({ error: error.message });
      return;
    }

    const startedAt = Date.now();
    let upstreamResponse;
    try {
      upstreamResponse = await fetch(providerEndpoint(providerConfig), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${providerConfig.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(providerConfig.timeoutMs),
      });
    } catch (error) {
      next(
        Object.assign(
          new Error(
            error.name === "TimeoutError"
              ? `Seedream 请求超过 ${providerConfig.timeoutMs} ms`
              : error.message,
          ),
          { status: error.name === "TimeoutError" ? 504 : 502 },
        ),
      );
      return;
    }

    const responseText = await upstreamResponse.text();
    let result;
    try {
      result = JSON.parse(responseText);
    } catch {
      next(
        Object.assign(
          new Error(`Seedream 返回的不是有效 JSON：${responseText.slice(0, 300)}`),
          { status: 502 },
        ),
      );
      return;
    }
    const requestId =
      upstreamResponse.headers.get("x-request-id") ||
      upstreamResponse.headers.get("x-tt-logid") ||
      result?.error?.request_id ||
      result?.id ||
      null;
    if (!upstreamResponse.ok) {
      next(
        Object.assign(
          new Error(result.error?.message || result.message || "Seedream 请求失败"),
          { status: upstreamResponse.status, request_id: requestId },
        ),
      );
      return;
    }

    let outputBuffer;
    try {
      outputBuffer = extractSeedreamImage(result);
    } catch (error) {
      next(Object.assign(error, { status: 502 }));
      return;
    }

    response.json({
      imageBase64: outputBuffer.toString("base64"),
      requestId,
      durationMs: Date.now() - startedAt,
      request: {
        endpoint: providerEndpoint(providerConfig),
        model: requestBody.model,
        prompt: requestBody.prompt,
        size: requestBody.size,
        response_format: requestBody.response_format,
        output_format: requestBody.output_format,
        watermark: requestBody.watermark,
        image: `[共 ${images.length} 张图，PNG 数据已省略，按数组顺序即"图1/图2/..."依次以 data:image/png;base64,... 形式随请求发送]`,
      },
    });
  },
);

app.use((error, _request, response, _next) => {
  console.error(error);

  if (error instanceof multer.MulterError) {
    const message =
      error.code === "LIMIT_FILE_SIZE"
        ? "图片不能超过 50MB"
        : `上传失败：${error.message}`;
    response.status(400).json({ error: message });
    return;
  }

  const inferredPipelineStatus = ["输入解析", "输入校验", "蒙版校验"].includes(
    error?.stage,
  )
    ? 400
    : error?.stage
      ? 502
      : 500;
  const status = Number(error?.status) || inferredPipelineStatus;
  const providerMessage = error?.message || error?.error?.message;
  response.status(status >= 400 && status < 600 ? status : 500).json({
    error: providerMessage || "图片编辑失败，请稍后重试",
    requestId: error?.request_id,
    debugId: _request.debugId,
  });
});

app.listen(port, () => {
  console.log(`Mask demo: http://localhost:${port}`);
  console.log(
    `Image providers: ${Array.from(providerConfigs.values())
      .map((item) => `${item.name}=${item.apiKey ? "configured" : "missing"}`)
      .join(", ")}`,
  );
  console.log(`Default provider: ${effectiveDefaultProviderId}`);
  console.log(`API debug logs: ${debugEnabled ? "enabled" : "disabled"}`);
  console.log(
    `COS storage: ${
      cosConfigured
        ? "configured"
        : `missing (${cosConfigError || "TENCENT_SECRET_ID/TENCENT_SECRET_KEY/COS_BUCKET/COS_REGION not set"})`
    }`,
  );
});
