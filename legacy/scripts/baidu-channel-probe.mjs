import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import path from "node:path";
import pngjs from "pngjs";

const { PNG } = pngjs;
const apiKey = process.env.BAIDU_IMAGE_API_KEY;
const baseURL = (
  process.env.BAIDU_IMAGE_BASE_URL ||
  "https://vod.bj.baidubce.com/v3/aigc/v1"
).replace(/\/$/, "");
const model = process.env.BAIDU_IMAGE_MODEL || "gpt-image-2";
const outputDirectory = path.resolve("test-output");

if (!apiKey) {
  throw new Error("缺少 BAIDU_IMAGE_API_KEY");
}

await mkdir(outputDirectory, { recursive: true });

function requestId(response, body) {
  return (
    response.headers.get("x-request-id") ||
    response.headers.get("x-bce-request-id") ||
    body?.requestId ||
    null
  );
}

function responseSummary(body) {
  return {
    created: body?.created,
    background: body?.background,
    output_format: body?.output_format,
    quality: body?.quality,
    size: body?.size,
    usage: body?.usage,
    error: body?.error,
    code: body?.code,
    message: body?.message,
    imageCount: Array.isArray(body?.data) ? body.data.length : 0,
  };
}

async function callBaidu(label, endpoint, init) {
  const startedAt = performance.now();
  const response = await fetch(`${baseURL}${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...init.headers,
    },
    signal: AbortSignal.timeout(240_000),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { message: text.slice(0, 1000) };
  }
  const metadata = {
    label,
    endpoint: `${baseURL}${endpoint}`,
    httpStatus: response.status,
    ok: response.ok,
    durationMs: Math.round(performance.now() - startedAt),
    requestId: requestId(response, body),
    response: responseSummary(body),
  };
  console.log(JSON.stringify(metadata, null, 2));
  return { response, body, metadata };
}

function imageBuffer(body) {
  const encoded = body?.data?.[0]?.b64_json;
  if (!encoded) return null;
  const base64 = encoded.includes(",") ? encoded.slice(encoded.indexOf(",") + 1) : encoded;
  return Buffer.from(base64, "base64");
}

async function saveImage(filename, body) {
  const buffer = imageBuffer(body);
  if (!buffer?.length) return null;
  const target = path.join(outputDirectory, filename);
  await writeFile(target, buffer);
  const png = PNG.sync.read(buffer);
  console.log(
    JSON.stringify(
      { saved: target, bytes: buffer.length, width: png.width, height: png.height },
      null,
      2,
    ),
  );
  return { buffer, png, target };
}

function createCircularMask(sourcePng) {
  const mask = new PNG({ width: sourcePng.width, height: sourcePng.height });
  sourcePng.data.copy(mask.data);
  const centerX = Math.floor(mask.width / 2);
  const centerY = Math.floor(mask.height / 2);
  const radius = Math.floor(Math.min(mask.width, mask.height) * 0.18);
  let transparentPixels = 0;

  for (let y = 0; y < mask.height; y += 1) {
    for (let x = 0; x < mask.width; x += 1) {
      const offset = (y * mask.width + x) * 4;
      const inside = (x - centerX) ** 2 + (y - centerY) ** 2 <= radius ** 2;
      mask.data[offset + 3] = inside ? 0 : 255;
      if (inside) transparentPixels += 1;
    }
  }

  return {
    buffer: PNG.sync.write(mask, { colorType: 6 }),
    png: mask,
    region: { centerX, centerY, radius, transparentPixels },
  };
}

function createEditForm(sourceBuffer, prompt, maskBuffer) {
  const form = new FormData();
  form.append("model", model);
  form.append("prompt", prompt);
  form.append("n", "1");
  form.append("size", "1024x1024");
  form.append("quality", "low");
  form.append("image[]", new Blob([sourceBuffer], { type: "image/png" }), "source.png");
  if (maskBuffer) {
    form.append("mask", new Blob([maskBuffer], { type: "image/png" }), "mask.png");
  }
  return form;
}

function differenceByRegion(sourceBuffer, outputBuffer, region) {
  const source = PNG.sync.read(sourceBuffer);
  const output = PNG.sync.read(outputBuffer);
  if (source.width !== output.width || source.height !== output.height) {
    return { comparable: false, source: `${source.width}x${source.height}`, output: `${output.width}x${output.height}` };
  }

  let insideDifference = 0;
  let outsideDifference = 0;
  let insideSamples = 0;
  let outsideSamples = 0;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const offset = (y * source.width + x) * 4;
      const difference =
        (Math.abs(source.data[offset] - output.data[offset]) +
          Math.abs(source.data[offset + 1] - output.data[offset + 1]) +
          Math.abs(source.data[offset + 2] - output.data[offset + 2])) /
        3;
      const inside =
        (x - region.centerX) ** 2 + (y - region.centerY) ** 2 <= region.radius ** 2;
      if (inside) {
        insideDifference += difference;
        insideSamples += 1;
      } else {
        outsideDifference += difference;
        outsideSamples += 1;
      }
    }
  }
  return {
    comparable: true,
    insideMeanRgbDifference: Number((insideDifference / insideSamples).toFixed(3)),
    outsideMeanRgbDifference: Number((outsideDifference / outsideSamples).toFixed(3)),
  };
}

let source;
if (process.argv.includes("--reuse-source")) {
  const target = path.join(outputDirectory, "baidu-source.png");
  const buffer = await readFile(target);
  source = { buffer, png: PNG.sync.read(buffer), target };
  console.log(JSON.stringify({ reused: target, bytes: buffer.length }, null, 2));
} else {
  const generation = await callBaidu("text-to-image", "/images/generations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: "A clean minimal studio photograph of a white ceramic vase on a pale gray table, centered composition",
      n: 1,
      size: "1024x1024",
      quality: "low",
    }),
  });

  if (!generation.response.ok) process.exit(1);
  source = await saveImage("baidu-source.png", generation.body);
  if (!source) throw new Error("百度文生图响应中没有 b64_json");
}

const controlledPrompt =
  "Place one small bright blue glass sphere only inside the transparent masked circle. Preserve every pixel outside the mask.";

const baselineEdit = await callBaidu("documented-image-edit", "/images/edits", {
  method: "POST",
  body: createEditForm(source.buffer, controlledPrompt),
});
if (baselineEdit.response.ok) {
  const controlOutput = await saveImage(
    "baidu-edit-control-without-mask.png",
    baselineEdit.body,
  );
  if (controlOutput) {
    const fullFrameRegion = {
      centerX: source.png.width / 2,
      centerY: source.png.height / 2,
      radius: Math.min(source.png.width, source.png.height) * 0.18,
    };
    console.log(
      JSON.stringify(
        {
          noMaskControlEvidence: differenceByRegion(
            source.buffer,
            controlOutput.buffer,
            fullFrameRegion,
          ),
        },
        null,
        2,
      ),
    );
  }
}

const mask = createCircularMask(source.png);
const maskPath = path.join(outputDirectory, "baidu-mask.png");
await writeFile(maskPath, mask.buffer);
console.log(JSON.stringify({ saved: maskPath, ...mask.region }, null, 2));

const maskedEdit = await callBaidu("undocumented-mask-edit", "/images/edits", {
  method: "POST",
  body: createEditForm(source.buffer, controlledPrompt, mask.buffer),
});
if (maskedEdit.response.ok) {
  const maskedOutput = await saveImage("baidu-edit-with-mask.png", maskedEdit.body);
  if (maskedOutput) {
    console.log(
      JSON.stringify(
        {
          maskBehaviorEvidence: differenceByRegion(
            source.buffer,
            maskedOutput.buffer,
            mask.region,
          ),
        },
        null,
        2,
      ),
    );
  }
}

if (!baselineEdit.response.ok || !maskedEdit.response.ok) process.exitCode = 2;
