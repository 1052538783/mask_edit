import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type SyntheticEvent, type WheelEvent as ReactWheelEvent } from 'react';
import RecordsView from './components/RecordsView';
import MaskStudio from './components/MaskStudio';
import { fetchFrontendConfig, pollGenerationTask, submitGenerationTask, type FrontendModelConfig, type TaskQueryResponse } from './services/taskApi';
import { compressImage, createThumbnail, getImageResultSrc, isAppImagePath, isRemoteImageResult, readImageDimensions } from './services/imageUtils';
import { applyModelLabels, formatAspectRatioLabel, formatDuration, formatResolutionLabel, getModelLabel } from './services/displayFormat';
import { deriveRecordStatus } from './services/recordStatus';
import { clearServerRecords, deleteServerRecord, listServerRecords, recordImageUrl, saveServerRecord, type ServerRecordMeta } from './services/recordsApi';
import { uploadReferenceToCos } from './services/uploadsApi';
import {
  getSettings,
  type AppSettings,
  type CategorizedImages,
  type EmbeddedApiLog,
  type GenerationModel,
  type GenerationRecord,
  type OutputFormat,
  type SelectedReference,
} from './services/database';

type ToastType = 'success' | 'error' | 'info';
type StudioView = 'create' | 'mask' | 'records';

interface Toast {
  id: number;
  message: string;
  type: ToastType;
}

interface GenerationStatus {
  state: 'idle' | 'submitting' | 'polling' | 'success' | 'error';
  message: string;
  startedAt?: number;
  apiLog?: EmbeddedApiLog;
}

interface ResultImage {
  id: string;
  image: string;
  mimeType: string;
  outputIndex: number;
  generationModel: GenerationModel;
  taskId?: string;
  runIndex?: number;
  /** 生成这张图时提交的提示词快照，用于「重做这张」复原同款提示词。 */
  promptText?: string;
  /**
   * 生成这张图时实际使用的首张参考图快照（不可变），用于分组与缩略图展示。
   * 纯文生图（无参考图）时为空。
   */
  referenceSnapshot?: SelectedReference;
  /** 生成这张图时实际使用的完整参考图组快照，用于「重做这张」保留全部参考图。 */
  referenceSnapshots?: SelectedReference[];
}

interface LightboxState {
  src: string;
  fallbackSrc?: string;
  scale: number;
  offsetX: number;
  offsetY: number;
}

const ASPECT_RATIOS = ['smart', '1:1', '3:4', '4:3', '2:3', '3:2', '4:5', '5:4', '9:16', '16:9', '21:9'];
const IMAGE_SIZES = ['1K', '2K', '4K'];

/** 参考图统一走单个通用槽位（可选），与后台 referenceSlots 配置中的 main 槽位对应。 */
const REFERENCE_SLOT_KEY = 'main';
const MAX_REFERENCES = 6;

const FRONTEND_CONFIG_REFRESH_MS = 5000;

const emptyImages: CategorizedImages = { ecommerce: [] };

/** 服务端记录清单条目映射为 UI 用的 GenerationRecord（完整图走 /api/records/<id> 按需加载）。 */
function serverRecordToGeneration(meta: ServerRecordMeta): GenerationRecord {
  return {
    id: meta.id,
    createdAt: meta.createdAt,
    prompt: meta.prompt,
    resultImage: meta.remoteUrl || recordImageUrl(meta.id),
    resultMimeType: 'image/url',
    resultThumbnail: meta.thumbnailBase64,
    resultThumbnailMimeType: meta.thumbnailMimeType,
    aspectRatio: meta.aspectRatio,
    imageSize: meta.imageSize,
    outputFormat: meta.outputFormat as OutputFormat,
    generationModel: meta.model as GenerationModel,
    outputIndex: 1,
    referenceThumbnail: meta.referenceThumbnail,
    referenceThumbnailMimeType: meta.referenceThumbnailMimeType,
    referenceUrl: meta.referenceUrl,
    referenceCosKey: meta.referenceCosKey,
    options: meta.options,
    apiLog: meta.apiLog,
  };
}

function parseTaskImage(image: string, outputIndex: number, generationModel: GenerationModel, taskId?: string, runIndex?: number, promptText?: string, referenceSnapshot?: SelectedReference, referenceSnapshots?: SelectedReference[]): ResultImage {
  const id = `${taskId || 'task'}-${generationModel}-${runIndex || 1}-${outputIndex}-${Math.random().toString(36).slice(2, 8)}`;
  const dataUrlMatch = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
  if (dataUrlMatch) return { id, image: dataUrlMatch[2], mimeType: dataUrlMatch[1], outputIndex, generationModel, taskId, runIndex, promptText, referenceSnapshot, referenceSnapshots };
  if (/^https?:\/\//i.test(image) || isAppImagePath(image)) return { id, image, mimeType: 'image/url', outputIndex, generationModel, taskId, runIndex, promptText, referenceSnapshot, referenceSnapshots };
  return { id, image, mimeType: 'image/png', outputIndex, generationModel, taskId, runIndex, promptText, referenceSnapshot, referenceSnapshots };
}

function handleResultImageError(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  if (image.dataset.fallbackAttempted === 'true') {
    image.src = getImageResultSrc('', '');
    return;
  }

  image.dataset.fallbackAttempted = 'true';
  const fallbackSrc = getImageResultSrc(image.currentSrc || image.src, 'image/url');
  image.src = fallbackSrc !== image.src ? fallbackSrc : getImageResultSrc('', '');
}


/** 单次生成最多并行提交的任务数，避免模型×次数瞬间打满上游触发限流。 */
const GENERATION_CONCURRENCY = 4;

/** 限制并发的 map：按 limit 分批执行 mapper，保持返回结果与输入顺序一致。 */
async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function buildReferenceFromImage(base64: string, mimeType: string, thumbnail: string, sourceWidth?: number, sourceHeight?: number, cosUrl?: string, cosKey?: string): SelectedReference {
  return {
    id: `reference-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    base64,
    mimeType,
    thumbnail,
    slot: REFERENCE_SLOT_KEY,
    role: '',
    cosUrl,
    cosKey,
    sourceWidth,
    sourceHeight,
  };
}

function getReferenceLightboxSrc(reference: SelectedReference | undefined, thumbnail: string | undefined): Pick<LightboxState, 'src' | 'fallbackSrc'> {
  const thumbnailSrc = thumbnail ? getImageResultSrc(thumbnail, 'image/jpeg') : undefined;
  if (reference?.cosUrl) {
    return {
      src: reference.cosUrl,
      fallbackSrc: thumbnailSrc || getImageResultSrc(reference.base64, reference.mimeType || 'image/jpeg'),
    };
  }
  if (reference?.base64) {
    return {
      src: getImageResultSrc(reference.base64, reference.mimeType || 'image/jpeg'),
      fallbackSrc: thumbnailSrc,
    };
  }
  return {
    src: thumbnailSrc || getImageResultSrc('', ''),
  };
}

function getReferenceThumbnailSrc(reference: SelectedReference): string {
  if (reference.cosUrl) return reference.cosUrl;
  return reference.thumbnail ? getImageResultSrc(reference.thumbnail, 'image/jpeg') : getImageResultSrc(reference.base64, reference.mimeType || 'image/jpeg');
}

export default function App() {
  const [prompt, setPrompt] = useState('');
  const [references, setReferences] = useState<SelectedReference[]>([]);
  const [uploadingReference, setUploadingReference] = useState(false);
  const [draggingReference, setDraggingReference] = useState(false);
  const [aspectRatio, setAspectRatio] = useState('1:1');
  const [imageSize, setImageSize] = useState('2K');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('png');
  const [generationModels, setGenerationModels] = useState<GenerationModel[]>(['banana2']);
  const [generationCount, setGenerationCount] = useState(1);
  const [status, setStatus] = useState<GenerationStatus>({ state: 'idle', message: '' });
  const [results, setResults] = useState<ResultImage[]>([]);
  const [activeBatches, setActiveBatches] = useState(0);
  const [records, setRecords] = useState<GenerationRecord[]>([]);
  const [activeView, setActiveView] = useState<StudioView>('create');
  const [recordSearch, setRecordSearch] = useState('');
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [regeneratingIds, setRegeneratingIds] = useState<Set<string>>(() => new Set());
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [generationSettingsOpen, setGenerationSettingsOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [frontendModels, setFrontendModels] = useState<FrontendModelConfig[]>([]);
  const [frontendConfigLoaded, setFrontendConfigLoaded] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const defaultsAppliedForModel = useRef<GenerationModel | null>(null);
  const [lastConsumedCredits, setLastConsumedCredits] = useState(0);

  const showToast = useCallback((message: string, type: ToastType) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message, type }]);
    window.setTimeout(() => setToasts(prev => prev.filter(item => item.id !== id)), 3600);
  }, []);

  const applySettings = useCallback((settings: AppSettings) => {
    setGenerationModels(settings.generationModels?.length ? settings.generationModels : ['banana2']);
    setAspectRatio(settings.defaultAspectRatio || '1:1');
    setImageSize(settings.defaultImageSize || '2K');
    setOutputFormat(settings.defaultOutputFormat || 'png');
  }, []);

  useEffect(() => {
    getSettings().then(applySettings).catch(error => console.warn('[App] 设置加载失败:', error)).finally(() => setSettingsLoaded(true));
    listServerRecords(200).then(metas => setRecords(metas.map(serverRecordToGeneration))).catch(error => console.warn('[App] 生成记录加载失败:', error));
  }, [applySettings]);

  // 周期刷新模型启停状态：后台停用后，已打开的前端也会自动移除该模型，无需手工刷新页面。
  useEffect(() => {
    let cancelled = false;
    async function loadFrontendConfig() {
      try {
        const models = await fetchFrontendConfig();
        if (cancelled) return;
        applyModelLabels(Object.fromEntries(models.map(model => [model.value, model.label])));
        setFrontendModels(models);
        setFrontendConfigLoaded(true);
      } catch (error) {
        if (!cancelled) setFrontendConfigLoaded(true);
        console.warn('[App] 前端配置加载失败:', error);
      }
    }
    void loadFrontendConfig();
    const timer = window.setInterval(loadFrontendConfig, FRONTEND_CONFIG_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // 服务端是启用状态的唯一真值：清理 IndexedDB 中已禁用的历史选择。
  useEffect(() => {
    if (!frontendConfigLoaded) return;
    const enabled = new Set(frontendModels.map(model => model.value));
    setGenerationModels(current => {
      const valid = current.filter(model => enabled.has(model));
      return valid.length ? valid : frontendModels[0] ? [frontendModels[0].value] : [];
    });
  }, [frontendConfigLoaded, frontendModels]);

  // 模型后台的默认分辨率/比例在首个启用模型或主模型切换时即时生效；用户随后仍可手动调整。
  useEffect(() => {
    if (!frontendConfigLoaded || !settingsLoaded) return;
    const primaryModel = generationModels[0];
    if (!primaryModel || defaultsAppliedForModel.current === primaryModel) return;
    const modelConfig = frontendModels.find(model => model.value === primaryModel);
    if (!modelConfig) return;
    if (modelConfig.defaultResolution) setImageSize(modelConfig.defaultResolution);
    if (modelConfig.defaultAspectRatio) setAspectRatio(modelConfig.defaultAspectRatio);
    defaultsAppliedForModel.current = primaryModel;
  }, [frontendConfigLoaded, frontendModels, generationModels, settingsLoaded]);

  // 智能比例依赖参考图尺寸：没有参考图时强制回到固定比例，避免提交后被上游拒绝。
  useEffect(() => {
    if (references.length === 0 && aspectRatio === 'smart') setAspectRatio('1:1');
  }, [references, aspectRatio]);

  // 参考图统一走一个通用可选区域：压缩 → 缩略图 → 直传 COS，最多 MAX_REFERENCES 张。
  const handleFilesChange = useCallback(async (fileList: FileList | null) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    const availableCount = MAX_REFERENCES - references.length;
    if (availableCount <= 0) {
      showToast(`参考图最多上传 ${MAX_REFERENCES} 张，请先删除一张后再上传`, 'info');
      return;
    }
    const selectedFiles = files.slice(0, availableCount);
    if (files.length > selectedFiles.length) showToast(`参考图最多上传 ${MAX_REFERENCES} 张，已忽略超出数量的图片`, 'info');
    setUploadingReference(true);
    try {
      const nextReferences: SelectedReference[] = [];
      for (const file of selectedFiles) {
        const dimensions = await readImageDimensions(file);
        const compressed = await compressImage(file);
        const thumbnail = await createThumbnail(compressed.base64, compressed.mimeType, 360);
        const uploaded = await uploadReferenceToCos({ base64: compressed.base64, mimeType: compressed.mimeType });
        nextReferences.push(buildReferenceFromImage(
          compressed.base64,
          compressed.mimeType,
          thumbnail,
          dimensions.width,
          dimensions.height,
          uploaded.cosUrl,
          uploaded.key || uploaded.cosKey,
        ));
      }
      setReferences(prev => [...prev, ...nextReferences]);
      showToast(`已上传 ${nextReferences.length} 张参考图`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '图片上传失败，请检查网络后重试', 'error');
    } finally {
      setUploadingReference(false);
    }
  }, [references.length, showToast]);

  // 拖拽上传参考图：拖到上传框内高亮提示，松手直接走跟点击选择一样的上传流程。
  const handleReferenceDragOver = useCallback((event: ReactDragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    if (!draggingReference) setDraggingReference(true);
  }, [draggingReference]);

  const handleReferenceDragLeave = useCallback((event: ReactDragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDraggingReference(false);
  }, []);

  const handleReferenceDrop = useCallback((event: ReactDragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDraggingReference(false);
    if (uploadingReference) return;
    void handleFilesChange(event.dataTransfer.files);
  }, [handleFilesChange, uploadingReference]);

  const removeReference = useCallback((id: string) => {
    setReferences(prev => prev.filter(reference => reference.id !== id));
  }, []);

  const unsupportedTierRatio = imageSize === '1K' && aspectRatio === '21:9';
  const effectiveGenerationModels = useMemo<GenerationModel[]>(() => {
    // 后台允许停用全部模型；配置加载后不得偷偷回退到默认模型，否则前端会展示“无选择”却仍提交被禁用模型。
    return generationModels;
  }, [generationModels]);
  const effectiveOutputFormat = outputFormat;
  const promptReady = prompt.trim().length > 0;
  const canGenerate = promptReady && effectiveGenerationModels.length > 0 && generationCount > 0 && !unsupportedTierRatio;
  const generationTaskTotal = effectiveGenerationModels.length * generationCount;

  // 无参考图时智能比例不可用（智能比例跟随参考图尺寸）。
  const availableAspectRatios = useMemo(() => (
    references.length > 0 ? ASPECT_RATIOS : ASPECT_RATIOS.filter(value => value !== 'smart')
  ), [references.length]);

  // 预计消耗积分 = Σ(每个选中模型的当前分辨率积分单价 × 该模型出图张数)。未配价(单价 0)则为 0，不显示。
  const estimatedCredits = useMemo(() => {
    if (!frontendModels.length) return 0;
    const perModelImages = generationCount;
    const creditOf = (model: GenerationModel) => frontendModels.find(m => m.value === model)?.credits[imageSize] || 0;
    return effectiveGenerationModels.reduce((sum, model) => sum + creditOf(model) * perModelImages, 0);
  }, [frontendModels, effectiveGenerationModels, generationCount, imageSize]);

  // 深色模式：挂载时同步 <html> 上由初始化脚本设置的主题；切换时写入 localStorage 记忆。
  useEffect(() => {
    setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      try { localStorage.setItem('ss-theme', next); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const [dragging, setDragging] = useState(false);
  const lightboxDrag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const openLightbox = useCallback((src: string, fallbackSrc?: string) => {
    setLightbox({ src, fallbackSrc, scale: 1, offsetX: 0, offsetY: 0 });
  }, []);

  const handleLightboxImageError = useCallback(() => {
    setLightbox(prev => {
      if (!prev?.fallbackSrc || prev.src === prev.fallbackSrc) return prev;
      return { ...prev, src: prev.fallbackSrc, fallbackSrc: undefined, scale: 1, offsetX: 0, offsetY: 0 };
    });
  }, []);

  const handleLightboxWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const direction = event.deltaY < 0 ? 1 : -1;
    setLightbox(prev => {
      if (!prev) return prev;
      const scale = Math.min(5, Math.max(1, Number((prev.scale + direction * 0.15).toFixed(2))));
      // 缩回 100% 时把平移归零，回到居中
      if (scale === 1) return { ...prev, scale, offsetX: 0, offsetY: 0 };
      return { ...prev, scale };
    });
  }, []);

  // 双击复位到 1×（规范）。
  const handleLightboxDoubleClick = useCallback((event: ReactMouseEvent<HTMLImageElement>) => {
    event.stopPropagation();
    setLightbox(prev => prev ? { ...prev, scale: 1, offsetX: 0, offsetY: 0 } : prev);
  }, []);

  const handleLightboxMouseDown = useCallback((event: ReactMouseEvent<HTMLImageElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setLightbox(prev => {
      if (!prev || prev.scale <= 1) return prev;
      lightboxDrag.current = { x: event.clientX, y: event.clientY, ox: prev.offsetX, oy: prev.offsetY };
      setDragging(true);
      return prev;
    });
  }, []);

  const handleLightboxMouseMove = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const start = lightboxDrag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    setLightbox(prev => prev ? { ...prev, offsetX: start.ox + dx, offsetY: start.oy + dy } : prev);
  }, []);

  const endLightboxDrag = useCallback(() => {
    if (!lightboxDrag.current) return;
    lightboxDrag.current = null;
    setDragging(false);
  }, []);

  const updateGenerationCount = useCallback((value: string) => {
    const parsed = Number(value);
    setGenerationCount(Number.isFinite(parsed) ? Math.min(8, Math.max(1, Math.round(parsed))) : 1);
  }, []);

  const toggleGenerationModel = useCallback((nextModel: GenerationModel) => {
    setGenerationModels(prev => {
      const nextModels = prev.includes(nextModel) ? prev.filter(item => item !== nextModel) : [...prev, nextModel];
      return nextModels.length ? nextModels : [nextModel];
    });
  }, []);

  // 按当前表单状态拼装一次生成任务的提交体；提示词原文直达生图模型，后台不再拼接任何内置提示词。
  const buildSubmitPayload = useCallback((generationModel: GenerationModel, taskImages: CategorizedImages, promptText: string) => {
    return {
      prompt: promptText,
      model: generationModel,
      images: taskImages,
      aspectRatio,
      resolution: 'auto',
      imageSize,
      outputFormat: effectiveOutputFormat,
    };
  }, [aspectRatio, effectiveOutputFormat, imageSize]);

  // 把一张结果持久化为生成记录（缩略图 + 落盘 + 插入记录列表）。整批/单张共用。
  const persistResultRecord = useCallback(async (item: ResultImage, task: TaskQueryResponse, refImg: SelectedReference | undefined) => {
    const isRemote = isRemoteImageResult(item.image, item.mimeType);
    const resultThumbnail = isRemote ? undefined : await createThumbnail(item.image, item.mimeType, 360).catch(() => undefined);
    const referenceThumbnail = refImg ? await createThumbnail(refImg.base64, refImg.mimeType, 240).catch(() => undefined) : undefined;
    const meta = await saveServerRecord({
      prompt: task.prompt || item.promptText || '',
      model: item.generationModel,
      aspectRatio,
      imageSize,
      outputFormat: effectiveOutputFormat,
      imageBase64: isRemote ? undefined : item.image,
      mimeType: item.mimeType,
      remoteUrl: isRemote ? item.image : undefined,
      thumbnailBase64: resultThumbnail,
      thumbnailMimeType: resultThumbnail ? 'image/jpeg' : undefined,
      referenceThumbnail,
      referenceThumbnailMimeType: referenceThumbnail ? 'image/jpeg' : undefined,
      referenceUrl: refImg?.cosUrl,
      referenceCosKey: refImg?.cosKey,
      options: [],
      apiLog: task.apiLog || undefined,
    }).catch(error => { console.warn('[App] 生成记录落盘失败:', error); return null; });
    if (meta) setRecords(prev => [serverRecordToGeneration(meta), ...prev]);
  }, [aspectRatio, effectiveOutputFormat, imageSize]);

  const handleGenerate = useCallback(async () => {
    const promptText = prompt.trim();
    if (!promptText) {
      showToast('请先输入画面描述（提示词）', 'error');
      return;
    }
    if (unsupportedTierRatio) {
      showToast('1K 暂不支持 21:9，请切换到 2K 或 4K。', 'error');
      return;
    }
    if (effectiveGenerationModels.length === 0) {
      showToast('当前没有已启用的生图模型，请联系管理员在模型后台启用后重试。', 'error');
      return;
    }

    const startedAt = Date.now();
    setActiveBatches(count => count + 1);
    setLastConsumedCredits(0);
    const referenceSnapshots = references.map(reference => ({ ...reference }));
    const taskImages: CategorizedImages = { ...emptyImages, ecommerce: referenceSnapshots };
    const generationRequests = effectiveGenerationModels.flatMap(generationModel => (
      Array.from({ length: generationCount }, (_item, index) => ({ generationModel, runIndex: index + 1 }))
    ));
    setStatus({ state: 'submitting', message: `正在提交 ${generationRequests.length} 个并行任务`, startedAt });

    try {
      let completedCount = 0;
      let failedCount = 0;
      let consumedCredits = 0;
      const taskResults = await mapWithConcurrency(generationRequests, GENERATION_CONCURRENCY, async ({ generationModel, runIndex }) => {
        try {
        const submitted = await submitGenerationTask(buildSubmitPayload(generationModel, taskImages, promptText));
        setStatus({ state: 'polling', message: `${getModelLabel(generationModel)} 第 ${runIndex} 次任务已提交`, startedAt });
        const task = await pollGenerationTask(submitted.taskId);
        const taskImagesResult = task.results?.length
          ? task.results.map(item => item.cosUrl || `data:${item.mimeType};base64,${item.base64}`)
          : task.images || [];
        const referencesForThisTask = taskImages.ecommerce.map(reference => ({ ...reference }));
        const referenceForThisTask = referencesForThisTask[0];
        const modelResults = taskImagesResult.map((image, index) => parseTaskImage(image, (runIndex - 1) * 10 + index + 1, generationModel, submitted.taskId, runIndex, promptText, referenceForThisTask, referencesForThisTask));
        if (modelResults.length === 0) throw new Error(`${getModelLabel(generationModel)} 任务成功但没有返回图片`);
        setResults(prev => [...prev, ...modelResults]);
        completedCount += modelResults.length;
        if (typeof task.credits === 'number') { consumedCredits += task.credits; setLastConsumedCredits(consumedCredits); }
        setStatus({ state: 'polling', message: `已返回 ${completedCount} / ${generationRequests.length} 个结果，继续等待其余任务`, startedAt, apiLog: task.apiLog || undefined });

        for (const item of modelResults) {
          await persistResultRecord(item, task, referenceForThisTask);
        }
        return { status: 'fulfilled' as const, generationModel, runIndex, taskId: submitted.taskId, task, modelResults };
        } catch (error) {
          failedCount += 1;
          const message = error instanceof Error ? error.message : String(error);
          setStatus({ state: 'polling', message: `${getModelLabel(generationModel)} 第 ${runIndex} 次失败：${message}`, startedAt });
          return { status: 'rejected' as const, generationModel, runIndex, reason: error };
        }
      });

      const fulfilled = taskResults.filter(item => item.status === 'fulfilled');
      const rejected = taskResults.filter(item => item.status === 'rejected');
      const nextResults = fulfilled.flatMap(item => item.modelResults);
      if (nextResults.length === 0) {
        throw new Error(rejected.map(item => item.reason instanceof Error ? item.reason.message : String(item.reason)).join('；') || '所有模型都没有返回图片');
      }

      const durationMs = Date.now() - startedAt;
      const latestApiLog = fulfilled[fulfilled.length - 1]?.task.apiLog || undefined;
      const failureMessage = failedCount ? `，${failedCount} 个任务失败` : '';
      setStatus({ state: failedCount ? 'error' : 'success', message: `已生成 ${nextResults.length} 张图${failureMessage}，用时 ${formatDuration(durationMs)}`, startedAt, apiLog: latestApiLog });
      showToast(failedCount ? '部分任务生成完成，部分失败' : '生成完成', failedCount ? 'info' : 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus({ state: 'error', message, startedAt });
      showToast(message, 'error');
    } finally {
      setActiveBatches(count => Math.max(0, count - 1));
    }
  }, [buildSubmitPayload, effectiveGenerationModels, generationCount, persistResultRecord, prompt, references, showToast, unsupportedTierRatio]);

  // 单张重做：用产生该图时的同款提示词 + 参考图快照（不是当前输入区的内容，两者可能已经不一样）+
  // 同款模型重跑一次，原位替换这一张——保证「这张结果永远对应生成它的那份输入」，不受后续修改影响。
  const handleRegenerateOne = useCallback(async (target: ResultImage) => {
    if (regeneratingIds.has(target.id)) return;
    const promptText = target.promptText?.trim() || prompt.trim();
    if (!promptText) {
      showToast('找不到生成这张图时使用的提示词，无法重做', 'error');
      return;
    }
    if (unsupportedTierRatio) {
      showToast('1K 暂不支持 21:9，请切换到 2K 或 4K。', 'error');
      return;
    }
    const referencesForTask = target.referenceSnapshots?.length
      ? target.referenceSnapshots.map(reference => ({ ...reference }))
      : target.referenceSnapshot
        ? [{ ...target.referenceSnapshot }]
        : [];
    setRegeneratingIds(prev => new Set(prev).add(target.id));
    const taskImages: CategorizedImages = { ...emptyImages, ecommerce: referencesForTask };
    const primaryReference = referencesForTask[0];
    try {
      const submitted = await submitGenerationTask(buildSubmitPayload(target.generationModel, taskImages, promptText));
      const task = await pollGenerationTask(submitted.taskId);
      const taskImagesResult = task.results?.length
        ? task.results.map(item => item.cosUrl || `data:${item.mimeType};base64,${item.base64}`)
        : task.images || [];
      const first = taskImagesResult[0];
      if (!first) throw new Error(`${getModelLabel(target.generationModel)} 任务成功但没有返回图片`);
      if (typeof task.credits === 'number') setLastConsumedCredits(task.credits);
      const newResult = parseTaskImage(first, target.outputIndex, target.generationModel, submitted.taskId, target.runIndex, promptText, primaryReference, referencesForTask);
      setResults(prev => prev.map(item => item.id === target.id ? newResult : item));
      await persistResultRecord(newResult, task, primaryReference);
      showToast('已重做这张', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(`重做失败：${message}`, 'error');
    } finally {
      setRegeneratingIds(prev => {
        const next = new Set(prev);
        next.delete(target.id);
        return next;
      });
    }
  }, [buildSubmitPayload, persistResultRecord, prompt, regeneratingIds, showToast, unsupportedTierRatio]);

  const handleDeleteRecord = useCallback(async (id: string) => {
    setRecords(prev => prev.filter(record => record.id !== id));
    await deleteServerRecord(id).catch(error => console.warn('[App] 删除生成记录失败:', error));
  }, []);

  const handleClearRecords = useCallback(async () => {
    setRecords([]);
    await clearServerRecords().catch(error => console.warn('[App] 清空生成记录失败:', error));
    showToast('生成记录已清空', 'success');
  }, [showToast]);

  const recordStats = useMemo(() => {
    // 三态统计：缺 apiLog 的历史记录记为「未知」，不并入成功。
    const succeeded = records.filter(record => deriveRecordStatus(record.apiLog) === 'success').length;
    const failed = records.filter(record => deriveRecordStatus(record.apiLog) === 'failed').length;
    const unknown = records.filter(record => deriveRecordStatus(record.apiLog) === 'unknown').length;
    return { succeeded, failed, unknown, running: activeBatches };
  }, [records, activeBatches]);

  const filteredRecords = useMemo(() => {
    const keyword = recordSearch.trim().toLowerCase();
    if (!keyword) return records;
    return records.filter(record => [
      record.prompt,
      record.aspectRatio,
      record.imageSize,
      record.outputFormat,
      getModelLabel(record.generationModel),
    ].some(value => String(value || '').toLowerCase().includes(keyword)));
  }, [records, recordSearch]);

  return (
    <div className="demo-shell studio-shell">
      <aside className="studio-sidebar">
        <div className="studio-brand">
          <span className="studio-brand-mark"><img src="/logo.png" alt="logo" /></span>
          <div>
            <strong>三笙创作</strong>
            <small>AI Studio</small>
          </div>
        </div>
        <nav className="studio-nav" aria-label="工作区导航">
          <button className={activeView === 'create' ? 'active' : ''} type="button" onClick={() => setActiveView('create')}>
            <span className="studio-nav-icon" aria-hidden>✦</span><span>AI 创作</span>
          </button>
          <button className={activeView === 'mask' ? 'active' : ''} type="button" onClick={() => setActiveView('mask')}>
            <span className="studio-nav-icon" aria-hidden>✎</span><span>局部编辑</span>
          </button>
          <button className={activeView === 'records' ? 'active' : ''} type="button" onClick={() => setActiveView('records')}>
            <span className="studio-nav-icon" aria-hidden>↺</span><span>生成记录</span>
          </button>
        </nav>
        <button
          className="studio-theme-toggle"
          type="button"
          onClick={toggleTheme}
          title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
          aria-label="切换深浅色模式"
        >
          <span>{theme === 'dark' ? '☀️' : '🌙'}</span>
          <span>{theme === 'dark' ? '浅色模式' : '深色模式'}</span>
        </button>
      </aside>

      <section className="studio-main">
        {activeView === 'create' && (
          <header className="workbench-topbar">
            <div>
              <p>AI IMAGE STUDIO</p>
              <h1>把你的灵感，变成画面</h1>
              <span>输入想法或上传参考图，开始一次新的 AI 创作</span>
            </div>
            <div className="workbench-topbar-actions">
              <span className="workbench-save-status"><i /> 本地自动保存</span>
              <button type="button" className="studio-mini-btn" onClick={() => setActiveView('records')}>查看生成记录</button>
            </div>
          </header>
        )}
        {activeView === 'mask' && (
          <>
            <header className="workbench-topbar">
              <div>
                <p>LOCAL IMAGE EDITING</p>
                <h1>只改想改的地方</h1>
                <span>上传图片并标记目标区域，描述你的修改要求，其余画面保持不变</span>
              </div>
              <div className="workbench-topbar-actions">
                <button type="button" className="studio-mini-btn" onClick={() => setActiveView('records')}>查看生成记录</button>
              </div>
            </header>
            <main className="studio-content">
              <MaskStudio
                models={frontendModels}
                showToast={showToast}
                onRecordSaved={meta => setRecords(prev => [serverRecordToGeneration(meta), ...prev])}
              />
            </main>
          </>
        )}
        {activeView === 'create' && <main className="studio-content">
          <section className="studio-center-panel">
            <section className="workbench-recent" aria-label="最近生成">
              <div className="workbench-recent-head">
                <div>
                  <strong>最近生成</strong>
                  <span>
                    {activeBatches > 0
                      ? `正在生成 · 已完成 ${results.length} 张`
                      : results.length > 0
                        ? `本轮 ${results.length} 张 · 随时继续创作`
                        : '随时回到历史记录继续创作'}
                  </span>
                </div>
                <button type="button" onClick={() => setActiveView('records')}>查看全部 <span aria-hidden>→</span></button>
              </div>
              <div className={`workbench-recent-strip${results.length === 0 && records.length === 0 ? ' is-empty' : ''}`}>
                {results.length > 0 ? (
                  results.slice(-6).reverse().map(result => {
                    const src = getImageResultSrc(result.image, result.mimeType);
                    const regenerating = regeneratingIds.has(result.id);
                    return (
                      <article className={`workbench-recent-item${regenerating ? ' regenerating' : ''}`} key={result.id}>
                        <button className="workbench-recent-preview" type="button" onClick={() => openLightbox(src)} title="查看生成结果">
                          <img src={src} alt={`${getModelLabel(result.generationModel)} 生成结果`} onError={handleResultImageError} />
                        </button>
                        <span className="workbench-recent-model">{getModelLabel(result.generationModel)}</span>
                        <button
                          type="button"
                          className="workbench-recent-regen"
                          disabled={regenerating}
                          title="用同款提示词与参考图重做这张"
                          aria-label={regenerating ? '正在重做' : '重做这张'}
                          onClick={() => void handleRegenerateOne(result)}
                        >
                          {regenerating ? <span className="result-regen-spinner" /> : '↻'}
                        </button>
                      </article>
                    );
                  })
                ) : records.length > 0 ? (
                  records.slice(0, 6).map(record => {
                    const src = getImageResultSrc(record.resultThumbnail || record.resultImage, record.resultThumbnailMimeType || record.resultMimeType);
                    return (
                      <article className="workbench-recent-item" key={record.id}>
                        <button className="workbench-recent-preview" type="button" onClick={() => openLightbox(getImageResultSrc(record.resultImage, record.resultMimeType))} title={record.prompt || '查看生成结果'}>
                          <img src={src} alt="最近生成结果" />
                        </button>
                        <span className="workbench-recent-model">{getModelLabel(record.generationModel)}</span>
                      </article>
                    );
                  })
                ) : (
                  <div className="workbench-recent-empty">完成生成后，图片会显示在这里</div>
                )}
              </div>
            </section>
          </section>

          <section className="workbench-composer" aria-label="画面描述">
            <div className="workbench-composer-title">
              <div>
                <span className="workbench-composer-spark" aria-hidden>✦</span>
                <strong>灵感描述</strong>
                {promptReady && <span className="status-pill ok">已填写</span>}
              </div>
              <small>{prompt.length} 字</small>
            </div>
            <textarea
              className="composer-prompt-input"
              rows={3}
              spellCheck={false}
              value={prompt}
              placeholder="描述你想生成的画面……"
              onChange={event => setPrompt(event.target.value)}
            />
            {references.length > 0 && (
              <div className="workbench-composer-references" aria-label="已上传参考图">
                {references.map((item, index) => (
                  <div className="workbench-reference-thumb" key={item.id}>
                    <button
                      type="button"
                      title={`查看参考图 ${index + 1}`}
                      onClick={() => {
                        const preview = getReferenceLightboxSrc(item, item.thumbnail);
                        openLightbox(preview.src, preview.fallbackSrc);
                      }}
                    >
                      <img src={getReferenceThumbnailSrc(item)} alt={`参考图 ${index + 1}`} />
                    </button>
                    <button type="button" aria-label={`删除参考图 ${index + 1}`} onClick={() => removeReference(item.id)}>×</button>
                  </div>
                ))}
                <button type="button" className="workbench-reference-clear" onClick={() => setReferences([])}>清空</button>
              </div>
            )}
            <button
              className="workbench-generate-button"
              type="button"
              disabled={!canGenerate}
              onClick={() => void handleGenerate()}
              aria-label={activeBatches > 0 ? `再次生成，当前 ${activeBatches} 批进行中` : `立即生成 ${generationTaskTotal} 张`}
              title={activeBatches > 0 ? `再次生成（${activeBatches} 批进行中）` : `立即生成 ${generationTaskTotal} 张`}
            >
              <span aria-hidden>{activeBatches > 0 ? '↻' : '↑'}</span>
            </button>
            <div className="workbench-composer-footer">
              <div className="workbench-composer-meta">
                {references.length < MAX_REFERENCES ? (
                  <label
                    className={`workbench-reference-trigger ${draggingReference ? 'dragging' : ''} ${uploadingReference ? 'uploading' : ''}`}
                    onDragOver={handleReferenceDragOver}
                    onDragLeave={handleReferenceDragLeave}
                    onDrop={handleReferenceDrop}
                    title="点击或拖入图片作为参考图"
                  >
                    <span aria-hidden>＋</span>
                    <span>{uploadingReference ? '上传中…' : `参考图 ${references.length}`}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/png,image/jpeg,image/webp"
                      disabled={uploadingReference}
                      onChange={event => {
                        void handleFilesChange(event.target.files);
                        event.currentTarget.value = '';
                      }}
                    />
                  </label>
                ) : <span>参考图 {references.length}/{MAX_REFERENCES}</span>}
                <span>{aspectRatio === 'smart' ? '智能比例' : formatAspectRatioLabel(aspectRatio)}</span>
                <span>{formatResolutionLabel(imageSize)}</span>
                <div className="workbench-settings-control">
                  <button
                    type="button"
                    className={`workbench-settings-trigger ${generationSettingsOpen ? 'active' : ''}`}
                    onClick={() => {
                      setGenerationSettingsOpen(open => !open);
                      setModelMenuOpen(false);
                    }}
                    aria-expanded={generationSettingsOpen}
                  >
                    <span aria-hidden>⚙</span> 生成设置
                  </button>
                  {generationSettingsOpen && (
                    <>
                      <div className="workbench-settings-backdrop" onClick={() => { setGenerationSettingsOpen(false); setModelMenuOpen(false); }} />
                      <div className="workbench-settings-popover" role="dialog" aria-label="生成设置">
                        <div className="workbench-settings-popover-head">
                          <div><strong>生成设置</strong><small>参数实时生效</small></div>
                          <button type="button" onClick={() => { setGenerationSettingsOpen(false); setModelMenuOpen(false); }} aria-label="关闭生成设置">×</button>
                        </div>
                        <div className="dock-controls is-pro">
                          <div className="dock-model">
                            <span className="dock-field-label">模型</span>
                            <button type="button" className={`dock-model-trigger ${modelMenuOpen ? 'open' : ''}`} onClick={() => setModelMenuOpen(open => !open)}>
                              <span className="dock-model-summary">
                                {generationModels.length === 0
                                  ? (frontendConfigLoaded ? '暂无可用模型' : '模型加载中…')
                                  : generationModels.length === 1
                                    ? getModelLabel(generationModels[0])
                                    : `${getModelLabel(generationModels[0])} +${generationModels.length - 1}`}
                              </span>
                              <span className="dock-caret" aria-hidden>▾</span>
                            </button>
                            {modelMenuOpen && (
                              <>
                                <div className="dock-menu-backdrop" onClick={() => setModelMenuOpen(false)} />
                                <div className="dock-model-menu" role="listbox" aria-multiselectable>
                                  {frontendModels.map(option => {
                                    const checked = generationModels.includes(option.value);
                                    return (
                                      <button key={option.value} type="button" role="option" aria-selected={checked} className={checked ? 'active' : ''} onClick={() => toggleGenerationModel(option.value)}>
                                        <span className="dock-model-check">{checked ? '✓' : ''}</span>
                                        {option.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </div>
                          <label className="dock-field dock-field-ratio"><span className="dock-field-label">画面比例</span><select aria-label="图片比例" value={aspectRatio} onChange={event => setAspectRatio(event.target.value)}>{availableAspectRatios.map(value => <option key={value} value={value}>{value === 'smart' ? '智能比例（跟随参考图）' : formatAspectRatioLabel(value)}</option>)}</select></label>
                          <label className="dock-field dock-field-size"><span className="dock-field-label">清晰度</span><select value={imageSize} onChange={event => setImageSize(event.target.value)}>{IMAGE_SIZES.map(value => <option key={value} value={value}>{formatResolutionLabel(value)}</option>)}</select></label>
                          <label className="dock-field dock-field-count"><span className="dock-field-label">生成张数</span><input aria-label="生成张数" type="number" min={1} max={8} step={1} value={generationCount} onChange={event => updateGenerationCount(event.target.value)} /></label>
                        </div>
                        {unsupportedTierRatio && <p className="studio-help" style={{ color: 'var(--danger)' }}>1K 暂不支持 21:9，请切换到 2K 或 4K。</p>}
                        <div className="workbench-settings-cost">
                          {estimatedCredits > 0 && <span>预计消耗 <strong>{estimatedCredits}</strong> 积分</span>}
                          {lastConsumedCredits > 0 && <span className="consumed">本次已消耗 <strong>{lastConsumedCredits}</strong> 积分</span>}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
              <div className="workbench-composer-hint">写清主体、场景、光线和风格，画面会更可控</div>
            </div>
            {status.message && <p className={`studio-status ${status.state}`}>{status.message}</p>}
          </section>

          <aside className="workbench-history-rail">
            <div className="studio-card history-rail-card">
              <div className="studio-card-header">
                <h2>生成记录</h2>
                <span>{records.length}</span>
              </div>
              {records.length > 0 ? records.map(record => {
                const resultSrc = getImageResultSrc(record.resultThumbnail || record.resultImage, record.resultThumbnailMimeType || record.resultMimeType);
                const refSrc = record.referenceUrl || (record.referenceThumbnail ? getImageResultSrc(record.referenceThumbnail, record.referenceThumbnailMimeType || 'image/jpeg') : null);
                return (
                  <article className="rail-history-item" key={record.id}>
                    <div className="rail-history-compare">
                      {refSrc && (
                        <figure className="rail-history-figure">
                          <button type="button" onClick={() => openLightbox(refSrc)}><img src={refSrc} alt="参考原图" /></button>
                          <figcaption>参考</figcaption>
                        </figure>
                      )}
                      {refSrc && <span className="rail-history-arrow">→</span>}
                      <figure className="rail-history-figure">
                        <button type="button" onClick={() => openLightbox(getImageResultSrc(record.resultImage, record.resultMimeType))}><img src={resultSrc} alt="生成结果" /></button>
                        <figcaption>结果</figcaption>
                      </figure>
                    </div>
                    <div className="rail-history-meta">
                      <strong>{getModelLabel(record.generationModel)}</strong>
                      <span>{new Date(record.createdAt).toLocaleString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · {record.imageSize}</span>
                    </div>
                    {record.prompt && <p className="rail-history-prompt" title={record.prompt}>{record.prompt}</p>}
                    <button className="rail-history-delete" type="button" onClick={() => void handleDeleteRecord(record.id)}>删除</button>
                  </article>
                );
              }) : <div className="studio-empty-small">暂无生成记录</div>}
            </div>

          </aside>
        </main>}

        {activeView === 'records' && (
          <RecordsView
            records={records}
            filteredRecords={filteredRecords}
            recordStats={recordStats}
            recordSearch={recordSearch}
            expandedRecordId={expandedRecordId}
            onRecordSearchChange={setRecordSearch}
            onToggleExpand={setExpandedRecordId}
            onClearRecords={() => void handleClearRecords()}
            onClose={() => setActiveView('create')}
            onRegenerate={() => void handleGenerate()}
            onDeleteRecord={id => void handleDeleteRecord(id)}
            onOpenLightbox={openLightbox}
          />
        )}
      </section>

      {lightbox && (
        <div
          className="lightbox"
          onClick={() => { if (!lightboxDrag.current) setLightbox(null); }}
          onWheel={handleLightboxWheel}
          onMouseMove={handleLightboxMouseMove}
          onMouseUp={endLightboxDrag}
          onMouseLeave={endLightboxDrag}
        >
          <div className="lightbox-toolbar">{Math.round(lightbox.scale * 100)}% · {lightbox.scale > 1 ? '可拖动 · 双击复位' : '滚轮放大'}</div>
          <img
            className={`${lightbox.scale > 1 ? 'zoomed' : ''} ${dragging ? 'dragging' : ''}`}
            src={lightbox.src}
            alt="放大预览"
            draggable={false}
            style={{ transform: `translate(${lightbox.offsetX}px, ${lightbox.offsetY}px) scale(${lightbox.scale})` }}
            onClick={event => event.stopPropagation()}
            onDoubleClick={handleLightboxDoubleClick}
            onMouseDown={handleLightboxMouseDown}
            onError={handleLightboxImageError}
          />
        </div>
      )}
      <div className="toast-stack">
        {toasts.map(toast => <div key={toast.id} className={`toast ${toast.type}`}>{toast.message}</div>)}
      </div>
    </div>
  );
}
