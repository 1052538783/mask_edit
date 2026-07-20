import assert from "node:assert/strict";
import pngjs from "pngjs";
import {
  buildBanana2Prompt,
  finalizeBanana2Output,
  normalizeBanana2Options,
  prepareBanana2Inputs,
} from "../lib/banana2-mask.js";

const { PNG } = pngjs;
const width = 80;
const height = 60;
const source = new PNG({ width, height });
const mask = new PNG({ width, height });

for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const offset = (y * width + x) * 4;
    source.data[offset] = (x * 3) % 256;
    source.data[offset + 1] = (y * 4) % 256;
    source.data[offset + 2] = (x + y) % 256;
    source.data[offset + 3] = 255;
    mask.data[offset] = source.data[offset];
    mask.data[offset + 1] = source.data[offset + 1];
    mask.data[offset + 2] = source.data[offset + 2];
    mask.data[offset + 3] = x >= 30 && x <= 39 && y >= 20 && y <= 29 ? 0 : 255;
  }
}

const sourceBuffer = PNG.sync.write(source, { colorType: 6 });
const maskBuffer = PNG.sync.write(mask, { colorType: 6 });
// 用户明确要求去掉"局部裁剪""边缘模式"这两个可配置项：
// normalizeBanana2Options 现在只接受 alphaThreshold/imageSize。
const options = normalizeBanana2Options({ alphaThreshold: 127, imageSize: "1K" });
const prepared = prepareBanana2Inputs({
  imageBuffer: sourceBuffer,
  maskBuffer,
  options,
});

// 始终发送完整原图，不再做局部裁剪：crop 永远等于整张图。
assert.deepEqual(prepared.crop, { x: 0, y: 0, width, height });
assert.equal(prepared.editPixels, 100);
const sourceCrop = PNG.sync.read(prepared.sourceCropBuffer);
assert.equal(sourceCrop.width, width);
assert.equal(sourceCrop.height, height);
assert.deepEqual(
  Object.keys(prepared).sort(),
  [
    "aspectRatio",
    "crop",
    "editBounds",
    "editMask",
    "editPercent",
    "editPixels",
    "image",
    "mask",
    "originalSize",
    "sourceCropBuffer",
  ].sort(),
);
assert.deepEqual(prepared.editBounds, { minX: 30, minY: 20, maxX: 39, maxY: 29, width: 10, height: 10 });
assert.deepEqual(prepared.originalSize, { width, height });
// 用户明确要求不要替他改写/拼接提示词：发给模型的必须和用户输入逐字一致。
assert.equal(buildBanana2Prompt("改成蓝色玻璃球"), "改成蓝色玻璃球");
assert.equal(buildBanana2Prompt("换成参考图里的材质"), "换成参考图里的材质");

const generated = new PNG({ width: 64, height: 64 });
for (let offset = 0; offset < generated.data.length; offset += 4) {
  generated.data[offset] = 240;
  generated.data[offset + 1] = 30;
  generated.data[offset + 2] = 80;
  generated.data[offset + 3] = 255;
}
const generatedBuffer = PNG.sync.write(generated, { colorType: 6 });
// 始终严格模式：finalizeBanana2Output 不再接受 options（没有"柔和边缘"可选）。
const result = finalizeBanana2Output({ generatedBuffer, prepared });
const output = PNG.sync.read(result.buffer);

let outsidePixelsChecked = 0;
let insidePixelsChecked = 0;
for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const pixel = y * width + x;
    const offset = pixel * 4;
    if (prepared.editMask[pixel]) {
      insidePixelsChecked += 1;
      assert.deepEqual(
        [...output.data.subarray(offset, offset + 3)],
        [240, 30, 80],
      );
    } else {
      outsidePixelsChecked += 1;
      assert.deepEqual(
        [...output.data.subarray(offset, offset + 4)],
        [...source.data.subarray(offset, offset + 4)],
        `Mask 外修改了像素 (${x}, ${y})`,
      );
    }
  }
}
assert.equal(insidePixelsChecked, 100);
assert.equal(outsidePixelsChecked, width * height - 100);
assert.equal(result.finalWidth, width);
assert.equal(result.finalHeight, height);

console.log(
  `Banana 2 pipeline check passed: ${insidePixelsChecked} edit pixels, ${outsidePixelsChecked} byte-identical preserved pixels.`,
);
