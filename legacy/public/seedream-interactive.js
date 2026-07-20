const uploadZone = document.getElementById("uploadZone");
const fileInput = document.getElementById("fileInput");
const imagesRow = document.getElementById("imagesRow");
const modeRow = document.getElementById("modeRow");
const clearAnnotationsButton = document.getElementById("clearAnnotations");
const chipList = document.getElementById("chipList");
const promptInput = document.getElementById("promptInput");
const sizeSelect = document.getElementById("sizeSelect");
const generateButton = document.getElementById("generateButton");
const statusEl = document.getElementById("status");
const resultPanel = document.getElementById("resultPanel");
const inputThumbs = document.getElementById("inputThumbs");
const afterImg = document.getElementById("afterImg");
const detailPanel = document.getElementById("detailPanel");
const requestDetail = document.getElementById("requestDetail");

let mode = "point"; // "point" | "bbox"
let images = []; // { id, label, tile, canvas, overlayCanvas, context, overlayContext }
let nextImageId = 1;
let annotations = []; // { id, imageId, type, coords, token }
let nextAnnotationId = 1;
let dragState = null; // { imageId, startPx, currentPx }

function tokenFor(label, type, coords) {
  return type === "point"
    ? `${label}<point>${coords.x} ${coords.y}</point>`
    : `${label}<bbox>${coords.x1} ${coords.y1} ${coords.x2} ${coords.y2}</bbox>`;
}

function updateGenerateEnabled() {
  generateButton.disabled = !(images.length > 0 && promptInput.value.trim());
}

// ---- 图片加载：与主 app 相同的约定——canvas.width/height 始终等于图片原始像素尺寸，
// CSS 只负责视觉缩放，鼠标坐标按 canvas.width / rect.width 换算回原始像素坐标。
function addImageFile(file) {
  if (!file?.type.startsWith("image/")) {
    setStatus("请选择有效的图片文件", true);
    return;
  }
  const objectUrl = URL.createObjectURL(file);
  const probe = new Image();
  probe.onload = () => {
    const id = nextImageId++;
    const tile = document.createElement("div");
    tile.className = "image-tile";
    tile.innerHTML = `
      <div class="tile-head">
        <span class="tile-label"></span>
        <button type="button" class="tile-remove">移除</button>
      </div>
      <div class="tile-canvas-wrap">
        <canvas class="base-canvas"></canvas>
        <canvas class="overlay-canvas"></canvas>
      </div>
    `;
    const canvas = tile.querySelector(".base-canvas");
    const overlayCanvas = tile.querySelector(".overlay-canvas");
    canvas.width = probe.naturalWidth;
    canvas.height = probe.naturalHeight;
    overlayCanvas.width = probe.naturalWidth;
    overlayCanvas.height = probe.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(probe, 0, 0);

    const image = {
      id,
      label: "",
      tile,
      canvas,
      overlayCanvas,
      context,
      overlayContext: overlayCanvas.getContext("2d"),
    };
    images.push(image);
    imagesRow.appendChild(tile);
    relabelImages();

    tile.querySelector(".tile-remove").addEventListener("click", () => removeImage(id));
    overlayCanvas.addEventListener("pointerdown", (event) => onPointerDown(event, image));
    overlayCanvas.addEventListener("pointermove", (event) => onPointerMove(event, image));
    overlayCanvas.addEventListener("pointerup", (event) => onPointerUp(event, image));

    modeRow.style.display = "flex";
    updateGenerateEnabled();
    setStatus(`已添加 ${image.label}：${probe.naturalWidth} × ${probe.naturalHeight}px`);
    resultPanel.style.display = "none";
    detailPanel.style.display = "none";
    URL.revokeObjectURL(objectUrl);
  };
  probe.onerror = () => {
    setStatus("浏览器无法读取这张图片", true);
    URL.revokeObjectURL(objectUrl);
  };
  probe.src = objectUrl;
}

function removeImage(id) {
  const image = images.find((item) => item.id === id);
  if (!image) return;
  for (const annotation of annotations.filter((item) => item.imageId === id)) {
    promptInput.value = promptInput.value.replace(`${annotation.token} `, "").replace(annotation.token, "");
  }
  annotations = annotations.filter((item) => item.imageId !== id);
  images = images.filter((item) => item.id !== id);
  image.tile.remove();
  relabelImages();
  renderChips();
  if (images.length === 0) modeRow.style.display = "none";
  updateGenerateEnabled();
}

// 图片顺序会随着增删变化——重新计算 图1/图2/... 标签，并同步更新已经写进
// Prompt 文本框里的旧 token（否则删除中间那张图后，后面图片的标注会引用错误的图号）。
function relabelImages() {
  images.forEach((image, index) => {
    const newLabel = `图${index + 1}`;
    if (image.label !== newLabel) {
      for (const annotation of annotations.filter((item) => item.imageId === image.id)) {
        const oldToken = annotation.token;
        const newToken = tokenFor(newLabel, annotation.type, annotation.coords);
        promptInput.value = promptInput.value.split(oldToken).join(newToken);
        annotation.token = newToken;
      }
      image.label = newLabel;
    }
    image.tile.querySelector(".tile-label").textContent = image.label;
  });
  renderChips();
}

uploadZone.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  [...fileInput.files].forEach(addImageFile);
  fileInput.value = "";
});
uploadZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  uploadZone.classList.add("dragover");
});
uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("dragover"));
uploadZone.addEventListener("drop", (event) => {
  event.preventDefault();
  uploadZone.classList.remove("dragover");
  [...(event.dataTransfer.files || [])].forEach(addImageFile);
});
document.addEventListener("paste", (event) => {
  if (document.activeElement === promptInput) return;
  const items = [...(event.clipboardData?.items || [])].filter((entry) => entry.type.startsWith("image/"));
  items.forEach((item) => addImageFile(item.getAsFile()));
});

// ---- 坐标换算：Client 坐标 → 该图片原始像素坐标 → 归一化 0~999
function pixelFromEvent(event, image) {
  const rect = image.overlayCanvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (image.overlayCanvas.width / rect.width),
    y: (event.clientY - rect.top) * (image.overlayCanvas.height / rect.height),
  };
}

function clamp1000(value) {
  return Math.min(999, Math.max(0, Math.round(value)));
}

function normalize(px, image) {
  return {
    x: clamp1000((px.x / image.canvas.width) * 1000),
    y: clamp1000((px.y / image.canvas.height) * 1000),
  };
}

// ---- 叠加层绘制：只画在这一层，从不写入 base-canvas，因此永远不会随图片一起上传
function renderOverlay(image) {
  const ctx = image.overlayContext;
  const canvas = image.overlayCanvas;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const lineWidth = Math.max(2, canvas.width / 200);
  ctx.strokeStyle = "#ff432a";
  ctx.fillStyle = "#ff432a";
  ctx.lineWidth = lineWidth;
  ctx.font = `${Math.max(16, canvas.width / 30)}px sans-serif`;

  const ownAnnotations = annotations.filter((item) => item.imageId === image.id);
  ownAnnotations.forEach((ann, index) => {
    const label = String(index + 1);
    if (ann.type === "point") {
      const px = { x: (ann.coords.x / 1000) * canvas.width, y: (ann.coords.y / 1000) * canvas.height };
      ctx.beginPath();
      ctx.arc(px.x, px.y, lineWidth * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText(label, px.x + lineWidth * 4, px.y - lineWidth * 2);
    } else {
      const x1 = (ann.coords.x1 / 1000) * canvas.width;
      const y1 = (ann.coords.y1 / 1000) * canvas.height;
      const x2 = (ann.coords.x2 / 1000) * canvas.width;
      const y2 = (ann.coords.y2 / 1000) * canvas.height;
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      ctx.fillText(label, x1 + lineWidth * 2, y1 + lineWidth * 6);
    }
  });

  if (dragState?.imageId === image.id && dragState.currentPx) {
    ctx.setLineDash([lineWidth * 2, lineWidth * 2]);
    ctx.strokeRect(
      dragState.startPx.x,
      dragState.startPx.y,
      dragState.currentPx.x - dragState.startPx.x,
      dragState.currentPx.y - dragState.startPx.y,
    );
    ctx.setLineDash([]);
  }
}

// ---- Prompt 文本框：坐标 token 以纯文本插入到光标处，用户随时可见可编辑可删除
function insertTokenAtCursor(token) {
  const start = promptInput.selectionStart ?? promptInput.value.length;
  const end = promptInput.selectionEnd ?? promptInput.value.length;
  const insertion = `${token} `;
  promptInput.value = promptInput.value.slice(0, start) + insertion + promptInput.value.slice(end);
  const cursor = start + insertion.length;
  promptInput.focus();
  promptInput.setSelectionRange(cursor, cursor);
  updateGenerateEnabled();
}

function addAnnotation(image, type, coords) {
  const token = tokenFor(image.label, type, coords);
  const annotation = { id: nextAnnotationId++, imageId: image.id, type, coords, token };
  annotations.push(annotation);
  insertTokenAtCursor(token);
  renderOverlay(image);
  renderChips();
}

function removeAnnotation(id) {
  const annotation = annotations.find((item) => item.id === id);
  if (!annotation) return;
  const image = images.find((item) => item.id === annotation.imageId);
  annotations = annotations.filter((item) => item.id !== id);
  promptInput.value = promptInput.value.replace(`${annotation.token} `, "").replace(annotation.token, "");
  if (image) renderOverlay(image);
  renderChips();
  updateGenerateEnabled();
}

function renderChips() {
  chipList.innerHTML = "";
  annotations.forEach((ann) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = ann.token;
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.textContent = "×";
    removeButton.addEventListener("click", () => removeAnnotation(ann.id));
    chip.appendChild(removeButton);
    chipList.appendChild(chip);
  });
}

document.querySelectorAll(".mode-btn[data-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    mode = button.dataset.mode;
    document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => btn.classList.toggle("active", btn === button));
  });
});

clearAnnotationsButton.addEventListener("click", () => {
  for (const annotation of [...annotations]) {
    promptInput.value = promptInput.value.replace(`${annotation.token} `, "").replace(annotation.token, "");
  }
  annotations = [];
  images.forEach(renderOverlay);
  renderChips();
  updateGenerateEnabled();
});

function onPointerDown(event, image) {
  const px = pixelFromEvent(event, image);
  if (mode === "point") {
    addAnnotation(image, "point", normalize(px, image));
    return;
  }
  dragState = { imageId: image.id, startPx: px, currentPx: px };
  image.overlayCanvas.setPointerCapture(event.pointerId);
}

function onPointerMove(event, image) {
  if (!dragState || dragState.imageId !== image.id) return;
  dragState.currentPx = pixelFromEvent(event, image);
  renderOverlay(image);
}

function onPointerUp(event, image) {
  if (!dragState || dragState.imageId !== image.id) return;
  const endPx = pixelFromEvent(event, image);
  const dx = Math.abs(endPx.x - dragState.startPx.x);
  const dy = Math.abs(endPx.y - dragState.startPx.y);
  image.overlayCanvas.releasePointerCapture(event.pointerId);
  if (dx > 4 && dy > 4) {
    const p1 = normalize(
      { x: Math.min(dragState.startPx.x, endPx.x), y: Math.min(dragState.startPx.y, endPx.y) },
      image,
    );
    const p2 = normalize(
      { x: Math.max(dragState.startPx.x, endPx.x), y: Math.max(dragState.startPx.y, endPx.y) },
      image,
    );
    addAnnotation(image, "bbox", { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
  }
  dragState = null;
  renderOverlay(image);
}

promptInput.addEventListener("input", updateGenerateEnabled);

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("无法导出 PNG"))), "image/png");
  });
}

let elapsedTimer = null;

generateButton.addEventListener("click", async () => {
  if (images.length === 0 || !promptInput.value.trim()) return;
  generateButton.disabled = true;
  resultPanel.style.display = "none";
  detailPanel.style.display = "none";
  const startedAt = Date.now();
  setStatus("正在生成…已等待 0 秒");
  elapsedTimer = setInterval(() => {
    setStatus(`正在生成…已等待 ${Math.round((Date.now() - startedAt) / 1000)} 秒`);
  }, 1000);

  try {
    const formData = new FormData();
    // 图片按 images 数组当前顺序追加，顺序即模型理解的 图1/图2/... 顺序（与 relabelImages() 保持一致）。
    for (const image of images) {
      const blob = await canvasToPngBlob(image.canvas);
      formData.append("images", blob, `${image.label}.png`);
    }
    formData.append("prompt", promptInput.value.trim());
    formData.append("size", sizeSelect.value);

    const response = await fetch("/api/seedream-interactive/generate", {
      method: "POST",
      body: formData,
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "生成失败");
    }

    inputThumbs.innerHTML = "";
    images.forEach((image) => {
      const figure = document.createElement("figure");
      const img = document.createElement("img");
      img.src = image.canvas.toDataURL("image/png");
      img.alt = image.label;
      const caption = document.createElement("figcaption");
      caption.textContent = image.label;
      figure.appendChild(img);
      figure.appendChild(caption);
      inputThumbs.appendChild(figure);
    });
    afterImg.src = `data:image/png;base64,${data.imageBase64}`;
    resultPanel.style.display = "block";

    requestDetail.textContent = JSON.stringify(
      { ...data.request, requestId: data.requestId, durationMs: data.durationMs },
      null,
      2,
    );
    detailPanel.style.display = "block";

    setStatus(`生成完成，耗时 ${Math.round((Date.now() - startedAt) / 1000)} 秒`);
  } catch (error) {
    setStatus(error.message || "生成失败", true);
  } finally {
    clearInterval(elapsedTimer);
    updateGenerateEnabled();
  }
});
