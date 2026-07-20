import assert from "node:assert/strict";
import pngjs from "pngjs";
import {
  finalizeBanana2Output,
  normalizeBanana2Options,
  prepareBanana2Inputs,
} from "../lib/banana2-mask.js";
import {
  buildSeedreamPrompt,
  buildSeedreamRequest,
  extractSeedreamImage,
  normalizeSeedreamSize,
  validateSeedreamImage,
} from "../lib/seedream.js";

const { PNG } = pngjs;
const width = 48;
const height = 32;
const source = new PNG({ width, height });
const mask = new PNG({ width, height });

for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const offset = (y * width + x) * 4;
    source.data.set([20, 40, 60, 255], offset);
    mask.data.set([20, 40, 60, x >= 18 && x <= 29 && y >= 10 && y <= 21 ? 0 : 255], offset);
  }
}

const sourceBuffer = PNG.sync.write(source, { colorType: 6 });
const maskBuffer = PNG.sync.write(mask, { colorType: 6 });
// 用户明确要求去掉"局部裁剪""边缘模式"这两个可配置项：
// normalizeBanana2Options 现在只接受 alphaThreshold/imageSize。
const options = normalizeBanana2Options({ alphaThreshold: 127, imageSize: "2K" });
const prepared = prepareBanana2Inputs({ imageBuffer: sourceBuffer, maskBuffer, options });
// 用户明确要求不要替他改写/拼接提示词：发给模型的必须和用户输入逐字一致。
const prompt = buildSeedreamPrompt("把目标改成蓝色玻璃");
const request = buildSeedreamRequest({
  model: "doubao-seedream-5-0-pro-260628",
  prompt,
  sourceBuffer: prepared.sourceCropBuffer,
  referenceBuffer: sourceBuffer,
  size: "2K",
});

assert.equal(normalizeSeedreamSize("4K"), "2K");
assert.deepEqual(validateSeedreamImage(sourceBuffer, "原图"), {
  width,
  height,
  pixels: width * height,
});
// 始终发送完整原图，不再做局部裁剪：crop 永远等于整张图。
assert.deepEqual(prepared.crop, { x: 0, y: 0, width, height });
assert.equal(request.image.length, 2);
assert.match(request.image[0], /^data:image\/png;base64,/);
assert.equal(request.response_format, "b64_json");
assert.equal(request.output_format, "png");
assert.equal(request.watermark, false);
assert.equal("mask" in request, false);
assert.equal("sequential_image_generation" in request, false);
assert.equal(Object.keys(request).some((key) => /region/i.test(key)), false);
assert.equal(prompt, "把目标改成蓝色玻璃");
assert.equal(request.prompt, "把目标改成蓝色玻璃");

const generated = new PNG({ width: 64, height: 64 });
for (let offset = 0; offset < generated.data.length; offset += 4) {
  generated.data.set([0, 120, 255, 255], offset);
}
const generatedBuffer = PNG.sync.write(generated, { colorType: 6 });
const extracted = extractSeedreamImage({
  data: [{ b64_json: generatedBuffer.toString("base64") }],
});
// 始终严格模式：finalizeBanana2Output 不再接受 options（没有"柔和边缘"可选）。
const finalized = finalizeBanana2Output({ generatedBuffer: extracted, prepared });
const output = PNG.sync.read(finalized.buffer);

for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const offset = (y * width + x) * 4;
    const editable = x >= 18 && x <= 29 && y >= 10 && y <= 21;
    assert.deepEqual(
      [...output.data.subarray(offset, offset + 4)],
      editable ? [0, 120, 255, 255] : [20, 40, 60, 255],
    );
  }
}

console.log("Seedream pipeline check passed: JSON request and strict Mask composite verified.");
