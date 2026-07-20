/**
 * Mask 局部重绘管线像素级回归测试（自 legacy/scripts/banana2-pipeline-check.mjs 移植适配）。
 * 纯本地计算，不发任何网络请求。运行：npm run test:mask
 */
import assert from 'node:assert/strict';
import pngjs from 'pngjs';
import {
  finalizeMaskOutput,
  normalizeMaskOptions,
  prepareMaskInputs,
} from '../src/server/mask/banana2Mask';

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
const options = normalizeMaskOptions({ alphaThreshold: 127 });
assert.equal(options.alphaThreshold, 127);
// 非法阈值回退默认 127。
assert.equal(normalizeMaskOptions({ alphaThreshold: 'abc' }).alphaThreshold, 127);
assert.equal(normalizeMaskOptions({}).alphaThreshold, 127);

const prepared = prepareMaskInputs({ imageBuffer: sourceBuffer, maskBuffer, options });

// 始终发送完整原图，不做局部裁剪：crop 永远等于整张图。
assert.deepEqual(prepared.crop, { x: 0, y: 0, width, height });
assert.equal(prepared.editPixels, 100);
const reEncoded = PNG.sync.read(prepared.sourceBuffer);
assert.equal(reEncoded.width, width);
assert.equal(reEncoded.height, height);
assert.deepEqual(prepared.editBounds, { minX: 30, minY: 20, maxX: 39, maxY: 29, width: 10, height: 10 });
assert.deepEqual(prepared.originalSize, { width, height });
// 80×60 → 4:3 是最近档位（宽高比由服务端按原图自动锁定）。
assert.equal(prepared.aspectRatio, '4:3');

const generated = new PNG({ width: 64, height: 64 });
for (let offset = 0; offset < generated.data.length; offset += 4) {
  generated.data[offset] = 240;
  generated.data[offset + 1] = 30;
  generated.data[offset + 2] = 80;
  generated.data[offset + 3] = 255;
}
const generatedBuffer = PNG.sync.write(generated, { colorType: 6 });
// 始终严格模式：Mask 精确标记的像素才替换，其余字节零改动。
const result = finalizeMaskOutput({ generatedBuffer, prepared });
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

// 尺寸不一致的 Mask 必须被拒绝。
const wrongMask = new PNG({ width: 10, height: 10 });
assert.throws(
  () => prepareMaskInputs({ imageBuffer: sourceBuffer, maskBuffer: PNG.sync.write(wrongMask, { colorType: 6 }), options }),
  /尺寸不一致/,
);

// 全不透明（没有可编辑像素）的 Mask 必须被拒绝。
assert.throws(
  () => prepareMaskInputs({ imageBuffer: sourceBuffer, maskBuffer: sourceBuffer, options }),
  /没有可编辑像素/,
);

console.log(
  `Mask pipeline check passed: ${insidePixelsChecked} edit pixels, ${outsidePixelsChecked} byte-identical preserved pixels.`,
);
