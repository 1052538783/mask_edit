'use client';

/**
 * Seedream 5.0 Pro 交互编辑面板：实现该模型文档里列出的全部交互编辑能力
 * （my/dock/AI相关文档/生图模型/Seedream5.0pro/）：
 * - 精准坐标：点选 `<point>x y</point>` / 框选 `<bbox>x1 y1 x2 y2</bbox>`，坐标归一化到 0~999，
 *   拼进 Prompt 文本，模型据此理解编辑位置（交互编辑指南.md）。
 * - 任意标记：手绘涂鸦/圈选，标记直接画在图片像素上（burn-in），模型识别标记范围编辑
 *   （Seedream 5.0 Pro图像接口.md「任意标记」示例）。
 * - 多图输入（最多 10 张）：支持跨图编辑（`图1<bbox>..</bbox>` 引用图1，`图2<point>..</point>` 引用图2）
 *   与多图融合（不加标注、仅文字引用图N）。
 * - 输出规格：分辨率档位（Pro 仅支持 1K/2K）、输出格式 png/jpeg、水印开关。
 * 不支持（Seedream 5.0 Pro 官方明确不支持，本面板也不实现）：联网搜索、流式输出、fast 提示词优化模式。
 * 没有蒙版图片，因此不接入 /task/submit 的 maskBase64 字段，也没有服务端强制合成——模型输出即最终结果。
 *
 * 提示词输入：原生 <textarea>，不做任何隐藏拼接。点选/框选会立刻把真正的坐标 token
 * （如 `图1<point>321 443</point>`）原样写进输入框光标处——所见即所提交，没有占位符、
 * 没有提交时才生效的替换逻辑。`图N` 就是标注所在那张图在当前图片顺序里的序号（第几张图，
 * 标注就写第几个"图N"）。早前用 contentEditable + Range/Selection API 手动插入内联节点，
 * 会在中文输入法组字过程中和浏览器的 IME 合成状态打架，出现过打字内容被吃掉/替换成别的字
 * 的问题；改回原生 <textarea> 后不再有这类风险。画布上的标记仅作为你点过哪里的视觉参考，
 * 不会跟文字反向同步——删除画布标记不会去改文字，需要调整文字请直接编辑文本。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { pollGenerationTask, submitGenerationTask } from '../../services/taskApi';
import { createThumbnail } from '../../services/imageUtils';
import { saveServerRecord, type ServerRecordMeta } from '../../services/recordsApi';
import { uploadReferenceToCos } from '../../services/uploadsApi';
import type { GenerationModel, OutputFormat } from '../../services/database';

/** Seedream 5.0 Pro 仅支持 1K / 2K 分辨率档位（不支持 4K）。 */
const IMAGE_SIZES = ['1K', '2K'];
const MAX_IMAGES = 10;
const BRUSH_MIN = 6;
const BRUSH_MAX = 80;
const BRUSH_DEFAULT = 24;

type AnnotationMode = 'point' | 'bbox' | 'doodle';

interface RefImage {
  id: string;
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

interface Annotation {
  /** 全局递增序号，同时就是画布标记 / 占位符上显示的编号；一旦创建永不改变，删除也不重排其它编号。 */
  id: number;
  imageId: string;
  kind: 'point' | 'bbox';
  norm: { x: number; y: number } | { x1: number; y1: number; x2: number; y2: number };
  /** 显示层坐标（相对该图片渲染框），仅用于叠加层绘制标记。 */
  displayRect: { left: number; top: number; width: number; height: number };
}

interface PointBoxPanelProps {
  model: GenerationModel;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  onRecordSaved?: (meta: ServerRecordMeta) => void;
}

function dataUrlToBase64(dataUrl: string): string {
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

function clamp999(value: number): number {
  return Math.max(0, Math.min(999, Math.round(value)));
}

export default function PointBoxPanel({ model, showToast, onRecordSaved }: PointBoxPanelProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const doodleCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const drawingDoodleRef = useRef(false);
  const lastDoodlePointRef = useRef<{ x: number; y: number } | null>(null);
  /** 每张图各自的涂鸦标记像素（native 分辨率），跨切换聚焦图保留，提交时按此叠加烧录。 */
  const doodleMapRef = useRef<Map<string, ImageData>>(new Map());
  // 标注编号和图片内部 id 各用一套独立计数器：两者共用一个计数器时，每传一张图就会
  // 白白消耗一个号，导致第一个标注不是从 1 开始（比如传 1 张图后第一个点变成 2 号）。
  const annotationSeqRef = useRef(0);
  const nextAnnotationSeq = useCallback(() => { annotationSeqRef.current += 1; return annotationSeqRef.current; }, []);
  const imageSeqRef = useRef(0);
  const nextImageSeq = useCallback(() => { imageSeqRef.current += 1; return imageSeqRef.current; }, []);

  const [images, setImages] = useState<RefImage[]>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [doodledIds, setDoodledIds] = useState<Set<string>>(new Set());
  const [annotationMode, setAnnotationMode] = useState<AnnotationMode>('point');
  const [brushSize, setBrushSize] = useState(BRUSH_DEFAULT);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [dragRect, setDragRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [promptText, setPromptText] = useState('');
  const [imageSize, setImageSize] = useState('2K');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('png');
  const [watermark, setWatermark] = useState(false);
  const [useCos, setUseCos] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [result, setResult] = useState<{ src: string } | null>(null);

  const focusedImage = images.find(item => item.id === focusedId) || null;
  const imageLabel = useCallback((id: string) => {
    const index = images.findIndex(item => item.id === id);
    return index >= 0 ? `图${index + 1}` : '';
  }, [images]);
  /** 标注对应的真实坐标 token；label 按标注所在图片在当前顺序里的序号算（第几张图就是"图N"）。 */
  const annotationToken = useCallback((item: Annotation) => {
    const label = imageLabel(item.imageId);
    if (item.kind === 'point') { const n = item.norm as { x: number; y: number }; return `${label}<point>${n.x} ${n.y}</point>`; }
    const n = item.norm as { x1: number; y1: number; x2: number; y2: number };
    return `${label}<bbox>${n.x1} ${n.y1} ${n.x2} ${n.y2}</bbox>`;
  }, [imageLabel]);

  /** 提交前只做基本空白清理，promptText 本身已经是用户在框里看到的真实内容，没有任何隐藏替换。 */
  const finalPrompt = useMemo(() => {
    return promptText
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }, [promptText]);

  /** 在提示词输入框当前光标处插入一段文本（未聚焦过时追加到末尾），随后光标停在插入内容之后继续打字。 */
  const insertTextAtCursor = useCallback((text: string) => {
    const el = textareaRef.current;
    if (!el) { setPromptText(prev => `${prev}${text}`); return; }
    const start = el.selectionStart ?? promptText.length;
    const end = el.selectionEnd ?? promptText.length;
    const next = `${promptText.slice(0, start)}${text}${promptText.slice(end)}`;
    setPromptText(next);
    const caret = start + text.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }, [promptText]);

  /** 移除一个画布标记；这只是视觉参考，不会去改已经写进输入框的文字（要改文字请直接编辑文本）。 */
  const removeAnnotationEverywhere = useCallback((id: number) => {
    setAnnotations(prev => prev.filter(item => item.id !== id));
  }, []);

  const addImages = useCallback(async (files: File[]) => {
    const validFiles = files.filter(file => file.type.startsWith('image/'));
    if (!validFiles.length) {
      showToast('请选择有效的图片文件', 'error');
      return;
    }
    if (images.length + validFiles.length > MAX_IMAGES) {
      showToast(`Seedream 5.0 Pro 单次生图最多支持 ${MAX_IMAGES} 张参考图`, 'error');
      return;
    }
    try {
      const added: RefImage[] = [];
      for (const file of validFiles) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('浏览器无法读取这张图片'));
          reader.readAsDataURL(file);
        });
        const probe = await loadImageElement(dataUrl);
        added.push({ id: `ref-${Date.now()}-${nextImageSeq()}`, dataUrl, naturalWidth: probe.naturalWidth, naturalHeight: probe.naturalHeight });
      }
      setImages(prev => [...prev, ...added]);
      setFocusedId(added[added.length - 1].id);
      setResult(null);
      showToast(`已添加 ${added.length} 张图片`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }, [images.length, nextImageSeq, showToast]);

  const removeImage = useCallback((id: string) => {
    doodleMapRef.current.delete(id);
    setImages(prev => {
      const next = prev.filter(item => item.id !== id);
      setFocusedId(current => (current === id ? (next[0]?.id || null) : current));
      return next;
    });
    setDoodledIds(prev => { const next = new Set(prev); next.delete(id); return next; });
    // 只清掉这张图对应的画布标记（视觉参考）；已经写进输入框的文字不做任何改动。
    setAnnotations(prev => prev.filter(item => item.imageId !== id));
  }, []);

  // 切换聚焦图片：把上一张图的涂鸦画布内容存进 doodleMapRef，再把新聚焦图的涂鸦内容（若有）载入画布。
  const prevFocusedIdRef = useRef<string | null>(null);
  useEffect(() => {
    const canvas = doodleCanvasRef.current;
    const prevId = prevFocusedIdRef.current;
    if (canvas && prevId && canvas.width && canvas.height) {
      doodleMapRef.current.set(prevId, canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height));
    }
    if (canvas && focusedImage) {
      canvas.width = focusedImage.naturalWidth;
      canvas.height = focusedImage.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.clearRect(0, 0, canvas.width, canvas.height);
      const saved = doodleMapRef.current.get(focusedImage.id);
      if (saved && saved.width === canvas.width && saved.height === canvas.height) context.putImageData(saved, 0, 0);
    }
    prevFocusedIdRef.current = focusedImage?.id ?? null;
  }, [focusedImage]);

  const rectFromEvents = useCallback((start: { x: number; y: number }, end: { x: number; y: number }) => ({
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }), []);

  /** 事件坐标 → 相对聚焦图片渲染框的显示坐标（px）+ 该渲染框宽高。 */
  const pointFromEvent = useCallback((event: { clientX: number; clientY: number }) => {
    const img = imgRef.current;
    if (!img) return { x: 0, y: 0, width: 0, height: 0 };
    const rect = img.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
      width: rect.width,
      height: rect.height,
    };
  }, []);

  const addAnnotation = useCallback((displayRect: Annotation['displayRect'], width: number, height: number) => {
    if (!width || !height || !focusedImage) return;
    const id = nextAnnotationSeq();
    let annotation: Annotation | null = null;
    if (annotationMode === 'point') {
      const x = clamp999(((displayRect.left + displayRect.width / 2) / width) * 1000);
      const y = clamp999(((displayRect.top + displayRect.height / 2) / height) * 1000);
      annotation = { id, imageId: focusedImage.id, kind: 'point', norm: { x, y }, displayRect };
    } else if (annotationMode === 'bbox') {
      const x1 = clamp999((displayRect.left / width) * 1000);
      const y1 = clamp999((displayRect.top / height) * 1000);
      const x2 = clamp999(((displayRect.left + displayRect.width) / width) * 1000);
      const y2 = clamp999(((displayRect.top + displayRect.height) / height) * 1000);
      annotation = { id, imageId: focusedImage.id, kind: 'bbox', norm: { x1, y1, x2, y2 }, displayRect };
    }
    if (!annotation) return;
    setAnnotations(prev => [...prev, annotation as Annotation]);
    insertTextAtCursor(`${annotationToken(annotation)} `);
  }, [annotationMode, annotationToken, focusedImage, insertTextAtCursor, nextAnnotationSeq]);

  const drawDoodleLine = useCallback((from: { x: number; y: number }, to: { x: number; y: number }) => {
    const canvas = doodleCanvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const displayScale = canvas.width / canvas.getBoundingClientRect().width;
    context.save();
    context.globalCompositeOperation = 'source-over';
    context.strokeStyle = 'rgba(255, 45, 45, 0.92)';
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = brushSize * displayScale;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    context.restore();
  }, [brushSize]);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!focusedImage) return;
    const point = pointFromEvent(event);
    if (annotationMode === 'point') {
      addAnnotation({ left: point.x - 1, top: point.y - 1, width: 2, height: 2 }, point.width, point.height);
      return;
    }
    if (annotationMode === 'bbox') {
      dragStartRef.current = { x: point.x, y: point.y };
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragRect({ left: point.x, top: point.y, width: 0, height: 0 });
      return;
    }
    // doodle：以画布原生像素坐标画线（与 canvas.width/rect.width 的缩放比换算，笔触在任意显示尺寸下都精确对齐）。
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const native = { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) };
    drawingDoodleRef.current = true;
    lastDoodlePointRef.current = native;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawDoodleLine(native, { x: native.x + 0.01, y: native.y + 0.01 });
    setDoodledIds(prev => new Set(prev).add(focusedImage.id));
  }, [addAnnotation, annotationMode, drawDoodleLine, focusedImage, pointFromEvent]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (annotationMode === 'bbox' && dragStartRef.current) {
      const point = pointFromEvent(event);
      setDragRect(rectFromEvents(dragStartRef.current, point));
      return;
    }
    if (annotationMode === 'doodle' && drawingDoodleRef.current && lastDoodlePointRef.current) {
      const canvas = doodleCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const native = { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) };
      drawDoodleLine(lastDoodlePointRef.current, native);
      lastDoodlePointRef.current = native;
    }
  }, [annotationMode, drawDoodleLine, pointFromEvent, rectFromEvents]);

  const handlePointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (annotationMode === 'bbox' && dragStartRef.current) {
      const point = pointFromEvent(event);
      const rect = rectFromEvents(dragStartRef.current, point);
      dragStartRef.current = null;
      setDragRect(null);
      if (rect.width > 4 && rect.height > 4) addAnnotation(rect, point.width, point.height);
      return;
    }
    drawingDoodleRef.current = false;
    lastDoodlePointRef.current = null;
  }, [addAnnotation, annotationMode, pointFromEvent, rectFromEvents]);

  const clearDoodle = useCallback(() => {
    if (!focusedImage) return;
    const canvas = doodleCanvasRef.current;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    doodleMapRef.current.delete(focusedImage.id);
    setDoodledIds(prev => { const next = new Set(prev); next.delete(focusedImage.id); return next; });
  }, [focusedImage]);

  /** 把某张图的涂鸦标记（若有）烧录进它自己的像素，返回最终要提交的 base64（无涂鸦则原样返回）。 */
  const buildSubmissionImages = useCallback(async () => {
    // 提交前先把当前聚焦图的画布内容同步进 doodleMapRef，避免刚画完就提交时数据还没落盘。
    const canvas = doodleCanvasRef.current;
    if (canvas && focusedImage && canvas.width && canvas.height) {
      doodleMapRef.current.set(focusedImage.id, canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height));
    }
    const results: Array<{ id: string; base64: string; width: number; height: number; cosUrl?: string; cosKey?: string }> = [];
    for (const image of images) {
      const doodle = doodleMapRef.current.get(image.id);
      let base64: string;
      if (!doodle) {
        base64 = dataUrlToBase64(image.dataUrl);
      } else {
        const base = await loadImageElement(image.dataUrl);
        const flatten = document.createElement('canvas');
        flatten.width = image.naturalWidth;
        flatten.height = image.naturalHeight;
        const ctx = flatten.getContext('2d')!;
        ctx.drawImage(base, 0, 0);
        const markCanvas = document.createElement('canvas');
        markCanvas.width = doodle.width;
        markCanvas.height = doodle.height;
        markCanvas.getContext('2d')!.putImageData(doodle, 0, 0);
        ctx.drawImage(markCanvas, 0, 0);
        base64 = dataUrlToBase64(flatten.toDataURL('image/png'));
      }
      // 开关控制的是「提交给模型的输入图要不要先走 COS」：勾选时逐张上传，
      // 拿到的 cosUrl 随请求带上，模型据此按 URL 取图，不再需要内联 base64。
      let cosUrl: string | undefined;
      let cosKey: string | undefined;
      if (useCos) {
        const uploaded = await uploadReferenceToCos({ base64, mimeType: 'image/png' });
        cosUrl = uploaded.cosUrl;
        cosKey = uploaded.cosKey;
      }
      results.push({ id: image.id, base64, width: image.naturalWidth, height: image.naturalHeight, cosUrl, cosKey });
    }
    return results;
  }, [focusedImage, images, useCos]);

  const handleSubmit = useCallback(async () => {
    if (!images.length) {
      showToast('请先上传至少一张图片', 'error');
      return;
    }
    if (!finalPrompt) {
      showToast('请输入编辑要求，或先点选/框选/涂鸦标记一个位置', 'error');
      return;
    }
    setBusy(true);
    setStatusText(useCos ? '正在上传输入图到 COS…' : '正在提交局部编辑任务…');
    try {
      const submissionImages = await buildSubmissionImages();
      setStatusText('正在提交局部编辑任务…');
      const submitted = await submitGenerationTask({
        prompt: finalPrompt,
        model,
        images: {
          ecommerce: submissionImages.map(item => ({
            id: item.id,
            base64: item.base64,
            mimeType: 'image/png',
            thumbnail: '',
            sourceWidth: item.width,
            sourceHeight: item.height,
            cosUrl: item.cosUrl,
            cosKey: item.cosKey,
          })),
        },
        aspectRatio: 'smart',
        imageSize,
        outputFormat,
        watermark,
      });
      setStatusText('任务已提交，等待生成…');
      const task = await pollGenerationTask(submitted.taskId);
      const first = task.results?.[0];
      const src = first?.cosUrl || (first ? `data:${first.mimeType};base64,${first.base64}` : task.images?.[0]);
      if (!src) throw new Error('任务成功但没有返回图片');
      setResult({ src });
      setStatusText('');
      showToast('局部编辑完成', 'success');

      const isRemote = /^https?:\/\//i.test(src);
      const resultThumbnail = isRemote ? undefined : await createThumbnail(first!.base64, first!.mimeType, 360).catch(() => undefined);
      const referenceThumbnail = await createThumbnail(submissionImages[0].base64, 'image/png', 240).catch(() => undefined);
      const meta = await saveServerRecord({
        prompt: task.prompt || finalPrompt,
        model,
        aspectRatio: 'smart',
        imageSize,
        outputFormat,
        imageBase64: isRemote ? undefined : first?.base64,
        mimeType: first?.mimeType || 'image/png',
        remoteUrl: isRemote ? src : undefined,
        thumbnailBase64: resultThumbnail,
        thumbnailMimeType: resultThumbnail ? 'image/jpeg' : undefined,
        referenceThumbnail,
        referenceThumbnailMimeType: referenceThumbnail ? 'image/jpeg' : undefined,
        options: [],
        apiLog: task.apiLog || undefined,
      }).catch(error => { console.warn('[PointBoxPanel] 生成记录落盘失败:', error); return null; });
      if (meta) onRecordSaved?.(meta);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatusText('');
      showToast(message, 'error');
    } finally {
      setBusy(false);
    }
  }, [buildSubmissionImages, finalPrompt, images.length, imageSize, model, onRecordSaved, outputFormat, showToast, useCos, watermark]);

  const continueEditing = useCallback(async () => {
    if (!result) return;
    try {
      const response = await fetch(result.src, { mode: 'cors' });
      const blob = await response.blob();
      await addImages([new File([blob], 'result.png', { type: blob.type || 'image/png' })]);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法载入编辑结果，可能是 COS 存储桶未开启 CORS', 'error');
    }
  }, [addImages, result, showToast]);

  const downloadResult = useCallback(() => {
    if (!result) return;
    const link = document.createElement('a');
    link.href = result.src;
    link.download = `pointbox-edit-${Date.now()}.png`;
    link.click();
  }, [result]);

  return (
    <div className="mask-studio">
      <section className="ms-editor">
        {images.length > 0 && (
          <div className="pb-thumb-strip">
            {images.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className={`pb-thumb${item.id === focusedId ? ' active' : ''}`}
                onClick={() => setFocusedId(item.id)}
                title={`图${index + 1}`}
              >
                <img src={item.dataUrl} alt={`图${index + 1}`} />
                <span>图{index + 1}{doodledIds.has(item.id) ? ' ✎' : ''}</span>
                <span className="pb-thumb-remove" onClick={event => { event.stopPropagation(); removeImage(item.id); }}>×</span>
              </button>
            ))}
            {images.length < MAX_IMAGES && (
              <button type="button" className="pb-thumb pb-thumb-add" onClick={() => fileInputRef.current?.click()}>+ 添加</button>
            )}
          </div>
        )}

        <div
          className={`ms-canvas-wrap${focusedImage ? ' loaded' : ''}`}
          onDragOver={event => event.preventDefault()}
          onDrop={event => { event.preventDefault(); addImages(Array.from(event.dataTransfer.files || [])); }}
        >
          {!focusedImage && (
            <button type="button" className="ms-upload-hint" onClick={() => fileInputRef.current?.click()}>
              <span className="ms-upload-icon" aria-hidden>↥</span>
              <strong>上传需要编辑的图片</strong>
              <span>点击选择或拖拽到这里，支持多图关联编辑</span>
              <small>最多 {MAX_IMAGES} 张 · 支持 JPG、PNG、WEBP</small>
            </button>
          )}
          {focusedImage && (
            <div
              ref={overlayRef}
              className={`pb-overlay${annotationMode === 'doodle' ? ' pb-doodle-cursor' : ''}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              <img ref={imgRef} src={focusedImage.dataUrl} alt="待编辑图片" className="ms-layer ms-image-layer" draggable={false} />
              <canvas ref={doodleCanvasRef} className="ms-layer pb-doodle-canvas" />
              {annotations.filter(item => item.imageId === focusedImage.id).map(item => (
                item.kind === 'point' ? (
                  <span
                    key={item.id}
                    className="pb-point-marker"
                    style={{ left: item.displayRect.left + item.displayRect.width / 2, top: item.displayRect.top + item.displayRect.height / 2 }}
                    onPointerDown={event => { event.stopPropagation(); removeAnnotationEverywhere(item.id); }}
                    title="点击移除画布标记（不会修改已输入的文字）"
                  >
                    {item.id}
                  </span>
                ) : (
                  <span
                    key={item.id}
                    className="pb-bbox-marker"
                    style={{ left: item.displayRect.left, top: item.displayRect.top, width: item.displayRect.width, height: item.displayRect.height }}
                  >
                    <span
                      className="pb-bbox-tag"
                      onPointerDown={event => { event.stopPropagation(); removeAnnotationEverywhere(item.id); }}
                      title="点击移除画布标记（不会修改已输入的文字）"
                    >
                      {item.id}
                    </span>
                  </span>
                )
              ))}
              {dragRect && <span className="pb-bbox-marker pb-bbox-dragging" style={dragRect} />}
            </div>
          )}
        </div>

        <div className="ms-toolbar">
          <span className="ms-toolbar-label"><b>01</b> 标记编辑位置</span>
          <button type="button" className="ms-tool" onClick={() => fileInputRef.current?.click()}>{images.length ? '添加图片' : '上传图片'}</button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={event => { addImages(Array.from(event.target.files || [])); event.target.value = ''; }}
          />
          <button type="button" className={`ms-tool${annotationMode === 'point' ? ' active' : ''}`} onClick={() => setAnnotationMode('point')}>点选</button>
          <button type="button" className={`ms-tool${annotationMode === 'bbox' ? ' active' : ''}`} onClick={() => setAnnotationMode('bbox')}>框选</button>
          <button type="button" className={`ms-tool${annotationMode === 'doodle' ? ' active' : ''}`} onClick={() => setAnnotationMode('doodle')}>涂鸦标记</button>
          {annotationMode === 'doodle' && (
            <label className="ms-brush">
              笔刷
              <input type="range" min={BRUSH_MIN} max={BRUSH_MAX} value={brushSize} onChange={event => setBrushSize(Number(event.target.value))} />
              <span>{brushSize}</span>
            </label>
          )}
          {annotationMode === 'doodle' && (
            <button type="button" className="ms-tool" disabled={!focusedImage || !doodledIds.has(focusedImage.id)} onClick={clearDoodle}>清空本图涂鸦</button>
          )}
          <span className="ms-toolbar-spacer" />
          {focusedImage && <span className="ms-size">{focusedImage.naturalWidth} × {focusedImage.naturalHeight}</span>}
        </div>

        <div className="ms-form">
          <div className="ms-form-heading">
            <span>02</span>
            <div>
              <strong>描述修改内容</strong>
              <small>点选或框选后，位置坐标会自动写入要求</small>
            </div>
          </div>
          <label className="ms-prompt-field">
            <span>编辑要求</span>
            <textarea
              ref={textareaRef}
              className="ms-prompt"
              placeholder="例如：把选中位置换成皇冠，保持人物姿态与背景不变…"
              value={promptText}
              onChange={event => setPromptText(event.target.value)}
              rows={5}
            />
          </label>
          <p className="ms-status pb-prompt-hint">坐标标注会以原始文本写入输入框，所见即所提交，你也可以直接修改。</p>
          <div className="ms-form-row">
            <label>
              输出清晰度
              <select value={imageSize} onChange={event => setImageSize(event.target.value)}>
                {IMAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <label>
              格式
              <select value={outputFormat} onChange={event => setOutputFormat(event.target.value as OutputFormat)}>
                <option value="png">PNG</option>
                <option value="jpeg">JPEG</option>
              </select>
            </label>
            <label className="pb-watermark-toggle">
              <input type="checkbox" checked={watermark} onChange={event => setWatermark(event.target.checked)} />
              添加"AI生成"水印
            </label>
            <label className="pb-cos-toggle">
              <input type="checkbox" checked={useCos} onChange={event => setUseCos(event.target.checked)} />
              提交前先把输入图传到 COS
            </label>
            <button type="button" className="ms-submit" disabled={busy || !images.length} onClick={handleSubmit}>
              <span aria-hidden>{busy ? '◌' : '✦'}</span>
              {busy ? '编辑中…' : '开始局部编辑'}
            </button>
          </div>
          {statusText && <p className="ms-status">{statusText}</p>}
        </div>
      </section>

      {result && (
        <section className="ms-result">
          <h3>生成结果</h3>
          <img src={result.src} alt="交互编辑结果" className="ms-image-layer" style={{ display: 'block', margin: '0 auto' }} />
          <div className="ms-result-actions">
            <button type="button" className="ms-tool" onClick={downloadResult}>下载结果</button>
            <button type="button" className="ms-tool" onClick={continueEditing}>把结果加为新的参考图</button>
          </div>
        </section>
      )}
    </div>
  );
}
