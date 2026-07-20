const fileInput = document.querySelector("#fileInput");
const canvasWrap = document.querySelector("#canvasWrap");
const imageCanvas = document.querySelector("#imageCanvas");
const selectionCanvas = document.querySelector("#selectionCanvas");
const imageContext = imageCanvas.getContext("2d");
const selectionContext = selectionCanvas.getContext("2d");
const maskCanvas = document.createElement("canvas");
const maskContext = maskCanvas.getContext("2d", { willReadFrequently: true });
const maskBaseCanvas = document.createElement("canvas");
const maskBaseContext = maskBaseCanvas.getContext("2d", { willReadFrequently: true });
const paintButton = document.querySelector("#paintButton");
const eraseButton = document.querySelector("#eraseButton");
const brushSizeInput = document.querySelector("#brushSize");
const brushValue = document.querySelector("#brushValue");
const brushCursor = document.querySelector("#brushCursor");
const undoButton = document.querySelector("#undoButton");
const redoButton = document.querySelector("#redoButton");
const clearButton = document.querySelector("#clearButton");
const previewMaskButton = document.querySelector("#previewMaskButton");
const maskPreviewDialog = document.querySelector("#maskPreviewDialog");
const maskPreviewCanvas = document.querySelector("#maskPreviewCanvas");
const maskPreviewContext = maskPreviewCanvas.getContext("2d");
const maskWhiteOverlayCanvas = document.createElement("canvas");
const maskWhiteOverlayContext = maskWhiteOverlayCanvas.getContext("2d");
const maskPreviewStats = document.querySelector("#maskPreviewStats");
const closeMaskPreviewButton = document.querySelector("#closeMaskPreviewButton");
const confirmMaskButton = document.querySelector("#confirmMaskButton");
const downloadMaskButton = document.querySelector("#downloadMaskButton");
const referenceInput = document.querySelector("#referenceInput");
const referenceThumb = document.querySelector("#referenceThumb");
const removeReferenceButton = document.querySelector("#removeReferenceButton");
const referenceCanvas = document.createElement("canvas");
const referenceContext = referenceCanvas.getContext("2d");
const form = document.querySelector("#editForm");
const submitButton = document.querySelector("#submitButton");
const formMessage = document.querySelector("#formMessage");
const apiStatus = document.querySelector("#apiStatus");
const apiStatusLabel = apiStatus.querySelector("b");
const settingsButton = document.querySelector("#settingsButton");
const selectedProviderButton = document.querySelector("#selectedProviderButton");
const selectedProviderName = document.querySelector("#selectedProviderName");
const selectedProviderModel = document.querySelector("#selectedProviderModel");
const banana2Options = document.querySelector("#banana2Options");
const banana2ImageSize = document.querySelector("#banana2ImageSize");
const banana2AlphaThreshold = document.querySelector("#banana2AlphaThreshold");
const banana2ThresholdValue = document.querySelector("#banana2ThresholdValue");
const settingsDialog = document.querySelector("#settingsDialog");
const closeSettingsButton = document.querySelector("#closeSettingsButton");
const cancelSettingsButton = document.querySelector("#cancelSettingsButton");
const saveSettingsButton = document.querySelector("#saveSettingsButton");
const providerOptions = document.querySelector("#providerOptions");
const themeToggle = document.querySelector("#themeToggle");
const resultCard = document.querySelector("#resultCard");
const beforeImage = document.querySelector("#beforeImage");
const resultImage = document.querySelector("#resultImage");
const downloadButton = document.querySelector("#downloadButton");
const continueEditButton = document.querySelector("#continueEditButton");
const compareSlider = document.querySelector("#compareSlider");
const compareRange = document.querySelector("#compareRange");
const apiDebugCard = document.querySelector("#apiDebugCard");
const debugOverlay = document.querySelector("#debugOverlay");
const closeDebugDrawerButton = document.querySelector("#closeDebugDrawerButton");
const debugTabs = document.querySelector("#debugTabs");
const debugPipelineEmpty = document.querySelector("#debugPipelineEmpty");
const debugPipelineSteps = document.querySelector("#debugPipelineSteps");
const debugAssetsEmpty = document.querySelector("#debugAssetsEmpty");
const debugShortcut = document.querySelector("#debugShortcut");
const debugState = document.querySelector("#debugState");
const debugRequestSelect = document.querySelector("#debugRequestSelect");
const refreshDebugButton = document.querySelector("#refreshDebugButton");
const debugEndpoint = document.querySelector("#debugEndpoint");
const debugMethod = document.querySelector("#debugMethod");
const debugDuration = document.querySelector("#debugDuration");
const debugProviderRequestId = document.querySelector("#debugProviderRequestId");
const debugPayload = document.querySelector("#debugPayload");
const debugResponse = document.querySelector("#debugResponse");
const debugCurl = document.querySelector("#debugCurl");
const debugWarning = document.querySelector("#debugWarning");
const debugAssetElements = {
  image: {
    image: document.querySelector("#debugSourceImage"),
    link: document.querySelector("#debugSourceDownload"),
  },
  mask: {
    image: document.querySelector("#debugMaskImage"),
    link: document.querySelector("#debugMaskDownload"),
  },
  reference: {
    image: document.querySelector("#debugReferenceImage"),
    link: document.querySelector("#debugReferenceDownload"),
  },
  rawOutput: {
    image: document.querySelector("#debugRawOutputImage"),
    link: document.querySelector("#debugRawOutputDownload"),
  },
  output: {
    image: document.querySelector("#debugOutputImage"),
    link: document.querySelector("#debugOutputDownload"),
  },
};

let sourceLoaded = false;
let sourceDataUrl = "";
let referenceLoaded = false;
let drawing = false;
let mode = "paint";
let lastPoint = null;
let selectionChanged = false;
const undoStack = [];
const redoStack = [];
const maxUndoSteps = 20;
const providerStorageKey = "sansheng-mask-provider";
const themeStorageKey = "sansheng-mask-theme";
let availableProviders = [];
let selectedProviderId = "";
let pendingProviderId = "";

function setMessage(message, isError = false) {
  formMessage.textContent = message;
  formMessage.classList.toggle("error", isError);
}

function selectedProvider() {
  return availableProviders.find((item) => item.id === selectedProviderId);
}

function applyTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.classList.toggle("dark", isDark);
  themeToggle.title = isDark ? "切换到浅色模式" : "切换到深色模式";
  localStorage.setItem(themeStorageKey, theme);
}

applyTheme(localStorage.getItem(themeStorageKey) === "dark" ? "dark" : "light");
themeToggle.addEventListener("click", () =>
  applyTheme(document.documentElement.classList.contains("dark") ? "light" : "dark"),
);

function updateBanana2Controls() {
  banana2ThresholdValue.textContent = banana2AlphaThreshold.value;
}

banana2AlphaThreshold.addEventListener("input", updateBanana2Controls);
banana2AlphaThreshold.addEventListener("change", updateBanana2Controls);
updateBanana2Controls();

function updateQualityOptions(provider) {
  const supported = new Set(provider?.capabilities?.qualities || []);
  const qualitySelect = document.querySelector("#quality");
  for (const option of qualitySelect.options) {
    option.disabled = supported.size > 0 && !supported.has(option.value);
  }
  if (qualitySelect.selectedOptions[0]?.disabled) {
    qualitySelect.value = supported.has("medium") ? "medium" : [...supported][0] || "medium";
  }
}

function applyProviderSelection(providerId, { persist = true } = {}) {
  const provider =
    availableProviders.find((item) => item.id === providerId && item.configured) ||
    availableProviders.find((item) => item.configured) ||
    availableProviders[0];
  if (!provider) return;
  selectedProviderId = provider.id;
  pendingProviderId = provider.id;
  if (persist) localStorage.setItem(providerStorageKey, provider.id);
  selectedProviderName.textContent = provider.name;
  selectedProviderModel.textContent = provider.model;
  apiStatus.classList.toggle("ready", provider.configured);
  apiStatus.classList.toggle("error", !provider.configured);
  apiStatusLabel.textContent = provider.configured
    ? `${provider.name} · ${provider.model}`
    : `${provider.name} 未配置`;
  updateQualityOptions(provider);
  const usesServerMaskPipeline = Boolean(provider.capabilities?.syntheticMask);
  banana2Options.classList.toggle("hidden", !usesServerMaskPipeline);
  if (usesServerMaskPipeline) {
    const defaults = provider.capabilities?.pipelineDefaults || {};
    const supportedImageSizes = new Set(provider.capabilities?.imageSizes || []);
    for (const option of banana2ImageSize.options) {
      option.disabled =
        supportedImageSizes.size > 0 && !supportedImageSizes.has(option.value);
    }
    banana2AlphaThreshold.value = defaults.alphaThreshold ?? 127;
    banana2ImageSize.value = ["1K", "2K", "4K"].includes(defaults.imageSize)
      ? defaults.imageSize
      : "2K";
    if (banana2ImageSize.selectedOptions[0]?.disabled) {
      banana2ImageSize.value = supportedImageSizes.has("2K")
        ? "2K"
        : [...supportedImageSizes][0] || "2K";
    }
    updateBanana2Controls();
  }
}

function renderProviderOptions() {
  providerOptions.replaceChildren();
  for (const provider of availableProviders) {
    const option = document.createElement("label");
    option.className = `provider-option${provider.id === pendingProviderId ? " selected" : ""}${provider.configured ? "" : " unavailable"}`;

    const input = document.createElement("input");
    input.type = "radio";
    input.name = "provider";
    input.value = provider.id;
    input.checked = provider.id === pendingProviderId;
    input.disabled = !provider.configured;

    const logo = document.createElement("span");
    logo.className = "provider-logo";
    logo.textContent =
      provider.id === "baidu"
        ? "BD"
        : provider.id === "banana2"
          ? "B2"
          : provider.id === "seedream"
            ? "SD"
            : "BR";

    const main = document.createElement("span");
    main.className = "provider-option-main";
    const title = document.createElement("span");
    title.className = "provider-option-title";
    const name = document.createElement("strong");
    name.textContent = provider.name;
    const badge = document.createElement("span");
    badge.className = `config-badge${provider.configured ? "" : " missing"}`;
    badge.textContent = provider.configured ? "已配置" : "缺少 Key";
    title.append(name, badge);
    const endpoint = document.createElement("p");
    endpoint.textContent = `${provider.note} · ${provider.endpoint}`;
    main.append(title, endpoint);

    const meta = document.createElement("span");
    meta.className = "provider-option-meta";
    const model = document.createElement("strong");
    model.textContent = provider.model;
    const capability = document.createElement("span");
    capability.textContent = provider.capabilities?.syntheticMask
      ? "强制合成 Mask"
      : provider.capabilities?.mask
        ? "支持 Mask"
        : "不支持 Mask";
    meta.append(model, capability);

    const mark = document.createElement("span");
    mark.className = "radio-mark";
    option.append(input, logo, main, meta, mark);
    option.addEventListener("click", (event) => {
      if (!provider.configured) {
        event.preventDefault();
        return;
      }
      pendingProviderId = provider.id;
      renderProviderOptions();
    });
    providerOptions.append(option);
  }
  saveSettingsButton.disabled = !availableProviders.some(
    (item) => item.id === pendingProviderId && item.configured,
  );
}

function openSettings() {
  pendingProviderId = selectedProviderId;
  renderProviderOptions();
  settingsDialog.showModal();
}

for (const button of [settingsButton, apiStatus, selectedProviderButton]) {
  button.addEventListener("click", openSettings);
}
for (const button of [closeSettingsButton, cancelSettingsButton]) {
  button.addEventListener("click", () => settingsDialog.close());
}
saveSettingsButton.addEventListener("click", () => {
  applyProviderSelection(pendingProviderId);
  settingsDialog.close();
  setMessage(`已切换到 ${selectedProvider()?.name}`);
});
settingsDialog.addEventListener("click", (event) => {
  if (event.target === settingsDialog) settingsDialog.close();
});

async function checkApiStatus() {
  try {
    const response = await fetch("/api/status");
    const data = await response.json();
    availableProviders = data.providers || [
      {
        id: "bananarouter",
        name: data.provider,
        model: data.model,
        configured: data.configured,
        capabilities: { mask: true, qualities: ["low", "medium", "high", "auto"] },
      },
    ];
    const storedProvider = localStorage.getItem(providerStorageKey);
    applyProviderSelection(storedProvider || data.defaultProvider, { persist: false });
    debugShortcut.classList.toggle("hidden", !data.debugEnabled);
    if (data.debugEnabled) loadDebugRequests();
  } catch {
    apiStatus.classList.add("error");
    apiStatusLabel.textContent = "无法连接 Node.js 服务";
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function setDebugAsset(name, url) {
  const elements = debugAssetElements[name];
  elements.image.closest("figure").classList.toggle("hidden", !url);
  elements.image.parentElement.classList.toggle("has-asset", Boolean(url));
  elements.image.classList.toggle("available", Boolean(url));
  elements.link.classList.toggle("disabled", !url);
  if (url) {
    const cacheSafeUrl = `${url}?t=${Date.now()}`;
    elements.image.src = cacheSafeUrl;
    elements.link.href = url;
  } else {
    elements.image.removeAttribute("src");
    elements.link.removeAttribute("href");
  }
}

function formatBounds(bounds) {
  if (!bounds) return "—";
  return `(${bounds.minX}, ${bounds.minY}) – (${bounds.maxX}, ${bounds.maxY}) · ${bounds.width}×${bounds.height}`;
}

function createPipelineStep({ title, badge, desc, facts = [], state = "done", index }) {
  const li = document.createElement("li");
  li.className = `pipeline-step${state !== "done" ? ` ${state}` : ""}`;

  const indexEl = document.createElement("span");
  indexEl.className = "pipeline-step-index";
  indexEl.textContent = state === "skipped" ? "–" : String(index);
  li.append(indexEl);

  const body = document.createElement("div");
  body.className = "pipeline-step-body";

  const titleEl = document.createElement("div");
  titleEl.className = "pipeline-step-title";
  titleEl.append(title);
  if (badge) {
    const small = document.createElement("small");
    small.textContent = badge;
    titleEl.append(small);
  }
  body.append(titleEl);

  if (desc) {
    const descEl = document.createElement("p");
    descEl.className = "pipeline-step-desc";
    descEl.textContent = desc;
    body.append(descEl);
  }

  if (facts.length) {
    const factsEl = document.createElement("dl");
    factsEl.className = "pipeline-step-facts";
    for (const [label, value] of facts) {
      const wrap = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      wrap.append(dt, dd);
      factsEl.append(wrap);
    }
    body.append(factsEl);
  }

  li.append(body);
  return li;
}

function renderPipelineSteps(entry) {
  const transport = entry.request.provider?.transport;
  const isServerPipeline = transport?.endsWith("mask-pipeline");
  const steps = [];

  if (!isServerPipeline) {
    const imageInfo = entry.request.files?.image?.png;
    steps.push({
      title: "原生 Mask，原样直传",
      desc: `${entry.request.provider?.name || "该渠道"}原生支持 mask 参数：原图和 mask 按你上传的原始尺寸直接发送，服务器不做任何裁剪、缩放或二次合成——模型返回的结果就是最终结果。`,
      facts: [["原图尺寸", imageInfo ? `${imageInfo.width}×${imageInfo.height}` : "—"]],
    });
  } else {
    const req = entry.request.fields?.mask_pipeline || {};
    const resp = entry.response?.body?.pipeline || null;
    const hasReference = Boolean(entry.request.files?.reference);

    steps.push({
      title: "分析 Mask，定位编辑区域",
      desc: "按 Alpha 阈值判定 mask 中哪些像素属于“待编辑”（alpha ≤ 阈值），并计算这些像素的最小包围盒。",
      facts: [
        ["原图尺寸", req.original_size || "—"],
        ["Alpha 阈值", String(req.alpha_threshold ?? "—")],
        [
          "编辑像素数",
          Number.isFinite(req.edit_pixels)
            ? `${req.edit_pixels.toLocaleString()}（占比 ${req.edit_percent}%）`
            : "—",
        ],
        ["编辑区域包围盒", formatBounds(req.edit_bounds)],
      ],
    });

    const extraFacts = [];
    if (transport === "gemini-native-mask-pipeline") {
      extraFacts.push(["目标宽高比", entry.request.fields?.imageConfig?.aspectRatio || "—"]);
      extraFacts.push(["目标分辨率档位", entry.request.fields?.imageConfig?.imageSize || "—"]);
    } else if (transport === "seedream-native-mask-pipeline") {
      extraFacts.push(["请求分辨率", entry.request.fields?.size || "—"]);
    }
    steps.push({
      title: "发送给模型",
      desc: `完整原图（不裁剪）${hasReference ? "和参考图一起" : ""}作为图片输入，连同提示词一起发送；完整请求体见"请求参数"标签页。`,
      facts: [
        ["实际发送尺寸", req.sent_to_model || "—"],
        ["附带参考图", hasReference ? "是" : "否"],
        ...extraFacts,
      ],
    });

    if (resp) {
      steps.push({
        title: "模型返回原始结果",
        desc: "这就是 raw-output.png——模型生成的候选图片，此时还没有做任何裁剪合成，Mask 外的内容也可能被模型改动过。",
        facts: [["模型返回尺寸", resp.modelOutput || "—"]],
      });

      steps.push({
        title: resp.modelOutputResized ? "缩放模型输出以对齐裁剪尺寸" : "尺寸已一致，无需缩放",
        desc: resp.modelOutputResized
          ? `模型返回尺寸和发送给它的裁剪尺寸不一致，用双线性插值把模型输出缩放为 ${resp.resizedTo}，这一步可能带来轻微画质损失。`
          : "模型返回的尺寸正好等于裁剪尺寸，跳过缩放这一步，画质无损失。",
        state: resp.modelOutputResized ? "warn" : "done",
        facts: resp.modelOutputResized
          ? [
              ["缩放前（模型原始尺寸）", resp.modelOutput],
              ["缩放后（对齐裁剪尺寸）", resp.resizedTo],
            ]
          : [],
      });

      steps.push({
        title: "按原始 Mask 强制合成（严格边缘，固定不可调）",
        desc: "这就是 output.png——只有 Mask 精确标记为“要编辑”的像素才会替换成模型输出，其余每一个字节都强制保留原图原始值，不依赖模型自觉遵守边界。",
        facts: [["最终输出尺寸", resp.finalOutput || "—"]],
      });
    } else {
      steps.push({
        title: entry.status === "error" ? "请求已失败，模型未返回结果" : "等待模型返回…",
        desc:
          entry.status === "error"
            ? "后续的缩放、合成步骤都不会发生——失败原因见“渠道响应”标签页。"
            : "",
        state: "skipped",
      });
    }
  }

  debugPipelineSteps.replaceChildren(
    ...steps.map((step, index) => createPipelineStep({ ...step, index: index + 1 })),
  );
  debugPipelineEmpty.classList.add("hidden");
  debugPipelineSteps.classList.remove("hidden");
}

function renderDebugEntry(entry) {
  if (!entry) return;
  renderPipelineSteps(entry);
  const requestProvider = entry.request.provider?.name || entry.request.fields?.provider || "当前渠道";
  debugState.textContent =
    entry.status === "success"
      ? "成功"
      : entry.status === "error"
        ? "失败"
        : "请求中";
  debugState.className = `debug-state ${entry.status}`;
  debugEndpoint.textContent = entry.request.endpoint;
  debugMethod.textContent = entry.request.method;
  debugDuration.textContent = Number.isFinite(entry.durationMs)
    ? `${entry.durationMs.toLocaleString()} ms`
    : "进行中";
  debugProviderRequestId.textContent = entry.response?.requestId || "未返回";
  debugWarning.textContent = entry.request.provider?.transport?.endsWith("mask-pipeline")
    ? `Authorization 已脱敏。只有 source.png${entry.assets.reference ? " 和 reference.png" : ""} 发送给 ${requestProvider}；mask.png 仅在 Node.js 内用于最终强制合成。`
    : `Authorization 已脱敏。下方原图和 Mask 是 Node.js 实际发送给 ${requestProvider} 的二进制内容；日志只保存在当前进程内存中。`;

  const files = structuredClone(entry.request.files);
  for (const file of Object.values(files)) {
    file.humanSize = formatBytes(file.bytes);
  }
  debugPayload.textContent = JSON.stringify(
    {
      headers: entry.request.headers,
      fields: entry.request.fields,
      files,
      validation: entry.request.validation,
    },
    null,
    2,
  );
  debugResponse.textContent = entry.response
    ? JSON.stringify(entry.response, null, 2)
    : "渠道尚未返回结果";
  debugCurl.textContent = entry.request.curlEquivalent || "尚无请求";

  debugAssetsEmpty.classList.add("hidden");
  setDebugAsset("image", entry.assets.image);
  setDebugAsset("mask", entry.assets.mask);
  setDebugAsset("reference", entry.assets.reference);
  setDebugAsset("rawOutput", entry.assets.rawOutput);
  setDebugAsset("output", entry.assets.output);
}

async function loadDebugRequests(preferredId) {
  try {
    const response = await fetch("/api/debug/requests", { cache: "no-store" });
    if (!response.ok) return;
    const entries = await response.json();
    debugRequestSelect.replaceChildren();
    if (!entries.length) {
      debugRequestSelect.add(new Option("尚无 API 请求", ""));
      return;
    }
    for (const entry of entries) {
      const time = new Date(entry.createdAt).toLocaleTimeString("zh-CN", {
        hour12: false,
      });
      debugRequestSelect.add(
        new Option(
          `${time} · ${entry.request.provider?.name || entry.request.fields.provider || "渠道"} · ${entry.status} · ${entry.request.fields.prompt.slice(0, 28)}`,
          entry.id,
        ),
      );
    }
    const selected = entries.find((entry) => entry.id === preferredId) || entries[0];
    debugRequestSelect.value = selected.id;
    renderDebugEntry(selected);
  } catch (error) {
    debugResponse.textContent = `读取调试日志失败：${error.message}`;
  }
}

debugRequestSelect.addEventListener("change", async () => {
  if (!debugRequestSelect.value) return;
  const response = await fetch(`/api/debug/requests/${debugRequestSelect.value}`, {
    cache: "no-store",
  });
  if (response.ok) renderDebugEntry(await response.json());
});
refreshDebugButton.addEventListener("click", () =>
  loadDebugRequests(debugRequestSelect.value),
);
function openDebugDrawer() {
  apiDebugCard.classList.add("open");
  debugOverlay.classList.add("open");
  apiDebugCard.setAttribute("aria-hidden", "false");
}

function closeDebugDrawer() {
  apiDebugCard.classList.remove("open");
  debugOverlay.classList.remove("open");
  apiDebugCard.setAttribute("aria-hidden", "true");
}

debugShortcut.addEventListener("click", () => {
  openDebugDrawer();
  loadDebugRequests(debugRequestSelect.value);
});
closeDebugDrawerButton.addEventListener("click", closeDebugDrawer);
debugOverlay.addEventListener("click", closeDebugDrawer);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && apiDebugCard.classList.contains("open")) {
    closeDebugDrawer();
  }
});

function switchDebugTab(tabName) {
  for (const button of debugTabs.querySelectorAll("button")) {
    button.classList.toggle("active", button.dataset.tab === tabName);
  }
  for (const panel of apiDebugCard.querySelectorAll("[data-tab-panel]")) {
    panel.classList.toggle("hidden", panel.dataset.tabPanel !== tabName);
  }
}

debugTabs.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-tab]");
  if (button) switchDebugTab(button.dataset.tab);
});

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("无法导出 PNG"))),
      "image/png",
    );
  });
}

function applySourceImage(image) {
  for (const canvas of [imageCanvas, selectionCanvas, maskCanvas]) {
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
  }

  imageContext.clearRect(0, 0, imageCanvas.width, imageCanvas.height);
  imageContext.drawImage(image, 0, 0);
  resetSelection();
  sourceDataUrl = imageCanvas.toDataURL("image/png");
  sourceLoaded = true;
  canvasWrap.classList.add("loaded");
  submitButton.disabled = false;
  clearButton.disabled = false;
  previewMaskButton.disabled = false;
}

async function loadImageFile(file) {
  if (!file?.type.startsWith("image/")) {
    setMessage("请选择有效的图片文件", true);
    return;
  }

  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("浏览器无法读取这张图片"));
      image.src = objectUrl;
    });

    applySourceImage(image);
    resultCard.classList.add("hidden");
    setMessage(`已载入 ${image.naturalWidth} × ${image.naturalHeight}，请涂抹编辑区域`);
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

continueEditButton.addEventListener("click", async () => {
  if (!resultImage.src) return;
  const image = new Image();
  // 结果图来自 COS，跨域画进 Canvas 需要匿名 CORS 请求，
  // 否则 COS 桶没开 CORS 时这里会直接加载失败（而不是污染 Canvas 后才报错）。
  image.crossOrigin = "anonymous";
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () =>
        reject(
          new Error(
            "无法载入编辑结果，可能是 COS 存储桶未开启 CORS（需要在腾讯云控制台为当前站点开放跨域访问）",
          ),
        );
      image.src = resultImage.src;
    });
    applySourceImage(image);
    resultCard.classList.add("hidden");
    canvasWrap.scrollIntoView({ behavior: "smooth", block: "center" });
    setMessage(
      `已把编辑结果载入为新原图（${image.naturalWidth} × ${image.naturalHeight}），可继续涂抹修改`,
    );
  } catch (error) {
    setMessage(error.message, true);
  }
});

compareRange.addEventListener("input", () => {
  compareSlider.style.setProperty("--compare-pos", `${compareRange.value}%`);
});

function clearReference() {
  referenceCanvas.width = 0;
  referenceCanvas.height = 0;
  referenceLoaded = false;
  referenceThumb.removeAttribute("src");
  referenceThumb.classList.add("hidden");
  removeReferenceButton.classList.add("hidden");
  referenceInput.value = "";
}

async function loadReferenceFile(file) {
  if (!file?.type.startsWith("image/")) {
    setMessage("请选择有效的参考图图片文件", true);
    return;
  }

  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("浏览器无法读取这张参考图"));
      image.src = objectUrl;
    });

    referenceCanvas.width = image.naturalWidth;
    referenceCanvas.height = image.naturalHeight;
    referenceContext.clearRect(0, 0, referenceCanvas.width, referenceCanvas.height);
    referenceContext.drawImage(image, 0, 0);
    referenceLoaded = true;
    referenceThumb.src = referenceCanvas.toDataURL("image/png");
    referenceThumb.classList.remove("hidden");
    removeReferenceButton.classList.remove("hidden");
    setMessage(`已载入参考图 ${image.naturalWidth} × ${image.naturalHeight}`);
  } catch (error) {
    clearReference();
    setMessage(error.message, true);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

referenceInput.addEventListener("change", () => loadReferenceFile(referenceInput.files[0]));
removeReferenceButton.addEventListener("click", clearReference);

function resetSelection() {
  selectionContext.clearRect(0, 0, selectionCanvas.width, selectionCanvas.height);
  maskBaseCanvas.width = imageCanvas.width;
  maskBaseCanvas.height = imageCanvas.height;
  const sourcePixels = imageContext.getImageData(
    0,
    0,
    imageCanvas.width,
    imageCanvas.height,
  );
  for (let offset = 3; offset < sourcePixels.data.length; offset += 4) {
    sourcePixels.data[offset] = 255;
  }
  maskBaseContext.putImageData(sourcePixels, 0, 0);

  maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  maskContext.globalCompositeOperation = "source-over";
  maskContext.drawImage(maskBaseCanvas, 0, 0);
  undoStack.length = 0;
  redoStack.length = 0;
  selectionChanged = false;
  updateUndoButton();
}

function updateUndoButton() {
  undoButton.disabled = undoStack.length === 0;
  redoButton.disabled = redoStack.length === 0;
}

function captureCanvasState() {
  return {
    selection: selectionContext.getImageData(0, 0, selectionCanvas.width, selectionCanvas.height),
    mask: maskContext.getImageData(0, 0, maskCanvas.width, maskCanvas.height),
    selectionChanged,
  };
}

function restoreCanvasState(state) {
  selectionContext.putImageData(state.selection, 0, 0);
  maskContext.putImageData(state.mask, 0, 0);
  selectionChanged = state.selectionChanged;
  updateUndoButton();
  if (maskPreviewDialog.open) refreshMaskPreview();
}

function analyzeMask({ createWhiteOverlay = false } = {}) {
  const { width, height } = maskCanvas;
  const pixels = maskContext.getImageData(0, 0, width, height).data;
  const whiteOverlay = createWhiteOverlay
    ? maskWhiteOverlayContext.createImageData(width, height)
    : null;
  let transparent = 0;
  let partial = 0;
  let opaque = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = pixels[(y * width + x) * 4 + 3];
      if (whiteOverlay) {
        const offset = (y * width + x) * 4;
        whiteOverlay.data[offset] = 255;
        whiteOverlay.data[offset + 1] = 255;
        whiteOverlay.data[offset + 2] = 255;
        whiteOverlay.data[offset + 3] = 255 - alpha;
      }
      if (alpha === 0) transparent += 1;
      else if (alpha === 255) opaque += 1;
      else partial += 1;
      if (alpha < 255) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }

  const editable = transparent + partial;
  return {
    stats: {
      width,
      height,
      transparent,
      partial,
      opaque,
      editable,
      percent: width && height ? (editable / (width * height)) * 100 : 0,
      bounds:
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
    },
    whiteOverlay,
  };
}

function addStat(label, value) {
  const item = document.createElement("div");
  const name = document.createElement("span");
  const content = document.createElement("strong");
  name.textContent = label;
  content.textContent = value;
  item.append(name, content);
  maskPreviewStats.append(item);
}

function refreshMaskPreview({ withStats = true } = {}) {
  if (!sourceLoaded) return;
  if (
    maskPreviewCanvas.width !== maskCanvas.width ||
    maskPreviewCanvas.height !== maskCanvas.height
  ) {
    maskPreviewCanvas.width = maskCanvas.width;
    maskPreviewCanvas.height = maskCanvas.height;
    maskWhiteOverlayCanvas.width = maskCanvas.width;
    maskWhiteOverlayCanvas.height = maskCanvas.height;
  }
  maskPreviewContext.clearRect(0, 0, maskPreviewCanvas.width, maskPreviewCanvas.height);
  maskPreviewContext.drawImage(imageCanvas, 0, 0);

  const { stats, whiteOverlay } = analyzeMask({ createWhiteOverlay: true });
  maskWhiteOverlayContext.clearRect(
    0,
    0,
    maskWhiteOverlayCanvas.width,
    maskWhiteOverlayCanvas.height,
  );
  maskWhiteOverlayContext.putImageData(whiteOverlay, 0, 0);
  maskPreviewContext.drawImage(maskWhiteOverlayCanvas, 0, 0);
  if (!withStats) return;

  maskPreviewStats.replaceChildren();
  const sameDimensions =
    imageCanvas.width === maskCanvas.width &&
    imageCanvas.height === maskCanvas.height;
  addStat("原图尺寸", `${imageCanvas.width} × ${imageCanvas.height}`);
  addStat("Mask 尺寸", `${maskCanvas.width} × ${maskCanvas.height}`);
  addStat("尺寸与格式", `${sameDimensions ? "一致 ✓" : "不一致 ✗"} · PNG RGBA`);
  addStat("Alpha 语义", "保留 = 255 · 编辑 = 0");
  addStat("透明像素", stats.transparent.toLocaleString());
  addStat("编辑区域占比", `${stats.percent.toFixed(4)}%`);
  addStat(
    "编辑区域坐标",
    stats.bounds
      ? `(${stats.bounds.minX}, ${stats.bounds.minY}) – (${stats.bounds.maxX}, ${stats.bounds.maxY})`
      : "无透明区域",
  );
}

previewMaskButton.addEventListener("click", () => {
  refreshMaskPreview();
  maskPreviewDialog.showModal();
});
closeMaskPreviewButton.addEventListener("click", () => maskPreviewDialog.close());
confirmMaskButton.addEventListener("click", () => maskPreviewDialog.close());
maskPreviewDialog.addEventListener("click", (event) => {
  if (event.target === maskPreviewDialog) maskPreviewDialog.close();
});
downloadMaskButton.addEventListener("click", async () => {
  const blob = await canvasToBlob(maskCanvas);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "mask.png";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function saveUndoState() {
  undoStack.push(captureCanvasState());
  redoStack.length = 0;
  if (undoStack.length > maxUndoSteps) undoStack.shift();
  updateUndoButton();
}

function setMode(nextMode) {
  mode = nextMode;
  paintButton.classList.toggle("active", mode === "paint");
  eraseButton.classList.toggle("active", mode === "erase");
  brushCursor.classList.toggle("erase", mode === "erase");
}

function pointFromEvent(event) {
  const rect = selectionCanvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (selectionCanvas.width / rect.width),
    y: (event.clientY - rect.top) * (selectionCanvas.height / rect.height),
  };
}

function drawLine(from, to) {
  const displayScale = selectionCanvas.width / selectionCanvas.getBoundingClientRect().width;
  const width = Number(brushSizeInput.value) * displayScale;

  selectionContext.save();
  selectionContext.globalCompositeOperation = mode === "paint" ? "source-over" : "destination-out";
  selectionContext.strokeStyle = "rgba(255, 67, 42, 0.58)";
  selectionContext.lineCap = "round";
  selectionContext.lineJoin = "round";
  selectionContext.lineWidth = width;
  selectionContext.beginPath();
  selectionContext.moveTo(from.x, from.y);
  selectionContext.lineTo(to.x, to.y);
  selectionContext.stroke();
  selectionContext.restore();

  maskContext.save();
  maskContext.globalCompositeOperation = mode === "paint" ? "destination-out" : "source-over";
  maskContext.strokeStyle =
    mode === "paint"
      ? "rgba(0, 0, 0, 1)"
      : maskContext.createPattern(maskBaseCanvas, "no-repeat") || "rgba(0, 0, 0, 1)";
  maskContext.lineCap = "round";
  maskContext.lineJoin = "round";
  maskContext.lineWidth = width;
  maskContext.beginPath();
  maskContext.moveTo(from.x, from.y);
  maskContext.lineTo(to.x, to.y);
  maskContext.stroke();
  maskContext.restore();
}

selectionCanvas.addEventListener("pointerdown", (event) => {
  if (!sourceLoaded) return;
  event.preventDefault();
  saveUndoState();
  drawing = true;
  lastPoint = pointFromEvent(event);
  selectionCanvas.setPointerCapture(event.pointerId);
  drawLine(lastPoint, { x: lastPoint.x + 0.01, y: lastPoint.y + 0.01 });
});

selectionCanvas.addEventListener("pointermove", (event) => {
  if (!drawing) return;
  const point = pointFromEvent(event);
  drawLine(lastPoint, point);
  lastPoint = point;
});

function stopDrawing() {
  if (!drawing) return;
  drawing = false;
  selectionChanged = true;
  if (maskPreviewDialog.open) refreshMaskPreview();
}

selectionCanvas.addEventListener("pointerup", stopDrawing);
selectionCanvas.addEventListener("pointercancel", stopDrawing);

function updateBrushCursorSize() {
  brushCursor.style.width = `${brushSizeInput.value}px`;
  brushCursor.style.height = `${brushSizeInput.value}px`;
}
updateBrushCursorSize();

function moveBrushCursor(event) {
  const rect = canvasWrap.getBoundingClientRect();
  brushCursor.style.left = `${event.clientX - rect.left}px`;
  brushCursor.style.top = `${event.clientY - rect.top}px`;
}

selectionCanvas.addEventListener("pointerenter", (event) => {
  if (!sourceLoaded || event.pointerType === "touch") return;
  brushCursor.classList.remove("hidden");
  moveBrushCursor(event);
});
selectionCanvas.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "touch") moveBrushCursor(event);
});
selectionCanvas.addEventListener("pointerleave", () => brushCursor.classList.add("hidden"));

paintButton.addEventListener("click", () => setMode("paint"));
eraseButton.addEventListener("click", () => setMode("erase"));
brushSizeInput.addEventListener("input", () => {
  brushValue.value = brushSizeInput.value;
  brushValue.textContent = brushSizeInput.value;
  updateBrushCursorSize();
});

function undo() {
  const state = undoStack.pop();
  if (!state) return;
  redoStack.push(captureCanvasState());
  restoreCanvasState(state);
}

function redo() {
  const state = redoStack.pop();
  if (!state) return;
  undoStack.push(captureCanvasState());
  if (undoStack.length > maxUndoSteps) undoStack.shift();
  restoreCanvasState(state);
}

undoButton.addEventListener("click", undo);
redoButton.addEventListener("click", redo);

function adjustBrushSize(delta) {
  const next = Math.min(
    Number(brushSizeInput.max),
    Math.max(Number(brushSizeInput.min), Number(brushSizeInput.value) + delta),
  );
  brushSizeInput.value = next;
  brushSizeInput.dispatchEvent(new Event("input"));
}

document.addEventListener("keydown", (event) => {
  if (event.target.matches("input, textarea, select")) return;
  if (document.querySelector("dialog[open]")) return;
  const key = event.key.toLowerCase();
  if ((event.metaKey || event.ctrlKey) && key === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (key === "b") setMode("paint");
  else if (key === "e") setMode("erase");
  else if (event.key === "[") adjustBrushSize(-8);
  else if (event.key === "]") adjustBrushSize(8);
});

clearButton.addEventListener("click", () => {
  if (!sourceLoaded) return;
  saveUndoState();
  selectionContext.clearRect(0, 0, selectionCanvas.width, selectionCanvas.height);
  maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  maskContext.globalCompositeOperation = "source-over";
  maskContext.drawImage(maskBaseCanvas, 0, 0);
  selectionChanged = false;
  if (maskPreviewDialog.open) refreshMaskPreview();
});

fileInput.addEventListener("change", () => loadImageFile(fileInput.files[0]));

for (const eventName of ["dragenter", "dragover"]) {
  canvasWrap.addEventListener(eventName, (event) => {
    event.preventDefault();
    canvasWrap.classList.add("dragging");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  canvasWrap.addEventListener(eventName, (event) => {
    event.preventDefault();
    canvasWrap.classList.remove("dragging");
  });
}
canvasWrap.addEventListener("drop", (event) => loadImageFile(event.dataTransfer.files[0]));

const referenceUpload = document.querySelector("#referenceUpload");
for (const eventName of ["dragenter", "dragover"]) {
  referenceUpload.addEventListener(eventName, (event) => {
    event.preventDefault();
    event.stopPropagation();
    referenceUpload.classList.add("dragging");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  referenceUpload.addEventListener(eventName, (event) => {
    event.preventDefault();
    event.stopPropagation();
    referenceUpload.classList.remove("dragging");
  });
}
referenceUpload.addEventListener("drop", (event) =>
  loadReferenceFile(event.dataTransfer.files[0]),
);

document.addEventListener("paste", (event) => {
  if (event.target.matches("input, textarea, select")) return;
  const file = [...(event.clipboardData?.items || [])]
    .find((item) => item.kind === "file" && item.type.startsWith("image/"))
    ?.getAsFile();
  if (!file) return;
  event.preventDefault();
  loadImageFile(file);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!sourceLoaded) {
    setMessage("请先上传图片", true);
    return;
  }
  if (!selectionChanged) {
    setMessage("请先用画笔标记需要修改的区域", true);
    return;
  }

  const prompt = document.querySelector("#prompt").value.trim();
  if (!prompt) {
    setMessage("请输入编辑提示词", true);
    return;
  }

  submitButton.disabled = true;
  submitButton.classList.add("loading");
  submitButton.querySelector("span").textContent = "正在生成…";
  const generateStartedAt = Date.now();
  setMessage("正在上传原图与 mask，并等待模型完成编辑。通常需要几十秒。");
  const elapsedTimer = setInterval(() => {
    const seconds = Math.round((Date.now() - generateStartedAt) / 1000);
    setMessage(`正在等待 ${selectedProvider()?.name || "模型渠道"} 生成…已等待 ${seconds} 秒`);
  }, 1000);

  try {
    const [imageBlob, maskBlob] = await Promise.all([
      canvasToBlob(imageCanvas),
      canvasToBlob(maskCanvas),
    ]);
    const formData = new FormData();
    formData.append("image", imageBlob, "source.png");
    formData.append("mask", maskBlob, "mask.png");
    if (referenceLoaded) {
      const referenceBlob = await canvasToBlob(referenceCanvas);
      formData.append("reference", referenceBlob, "reference.png");
    }
    formData.append("prompt", prompt);
    formData.append("quality", document.querySelector("#quality").value);
    formData.append("provider", selectedProviderId);
    if (selectedProvider()?.capabilities?.syntheticMask) {
      formData.append("banana2ImageSize", banana2ImageSize.value);
      formData.append("banana2AlphaThreshold", banana2AlphaThreshold.value);
    }

    const response = await fetch("/api/edit", { method: "POST", body: formData });
    const data = await response.json().catch(() => ({}));
    if (data.debugId) {
      await loadDebugRequests(data.debugId);
      if (!response.ok) openDebugDrawer();
    }
    if (!response.ok) {
      const requestSuffix = data.requestId ? `（Request ID: ${data.requestId}）` : "";
      throw new Error(`${data.error || `请求失败：${response.status}`}${requestSuffix}`);
    }
    if (!data.cosUrl) {
      throw new Error("生成成功但接口没有返回 COS 图片地址，请检查服务端 COS 配置");
    }

    beforeImage.src = sourceDataUrl;
    resultImage.src = data.cosUrl;
    downloadButton.href = data.cosUrl;
    compareRange.value = 50;
    compareSlider.style.setProperty("--compare-pos", "50%");
    resultCard.classList.remove("hidden");
    resultCard.scrollIntoView({ behavior: "smooth", block: "start" });
    const totalSeconds = Math.round((Date.now() - generateStartedAt) / 1000);
    setMessage(
      `生成完成（${totalSeconds} 秒）· ${data.provider || selectedProvider()?.name || "模型渠道"} · ${data.model || "gpt-image-2"}`,
    );
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    clearInterval(elapsedTimer);
    submitButton.disabled = false;
    submitButton.classList.remove("loading");
    submitButton.querySelector("span").textContent = "生成局部编辑";
  }
});

checkApiStatus();
