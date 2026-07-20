'use client';

/**
 * GPT-Image-2 画笔涂抹蒙版编辑面板（自 legacy/public/app.js 的 Canvas 涂抹交互 React 化移植）。
 * Banana2 / Banana Pro 已改用独立的多颜色区域标注编辑器（RegionAnnotationPanel）。
 * 服务端会做本地强制合成兜底（Mask 之外像素零改动），同时把蒙版原生转发给 image2。
 *
 * 交互约定：
 * - 三层画布：imageCanvas 原图 / selectionCanvas 红色涂抹显示层（接收指针事件）/ maskCanvas 蒙版数据层；
 * - maskCanvas 初始为「原图 RGB + alpha 全 255」，涂抹（paint）用 destination-out 打透明洞，
 *   擦除（erase）用离屏 maskBaseCanvas 的 pattern 恢复原始像素；
 * - 提交时导出原图 PNG + 蒙版 PNG（透明区域 = 要重绘的区域），交给 /task/submit 的 mask 管线；
 * - 快捷键：B 画笔 / E 擦除 / [ ] 调笔刷 / Cmd(Ctrl)+Z 撤销 / Shift+Cmd(Ctrl)+Z 重做。
 */

import { useCallback, useEffect, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { pollGenerationTask, submitGenerationTask } from '../../services/taskApi';
import { createThumbnail } from '../../services/imageUtils';
import { saveServerRecord, type ServerRecordMeta } from '../../services/recordsApi';
import { uploadReferenceToCos } from '../../services/uploadsApi';
import type { GenerationModel } from '../../services/database';

const MAX_UNDO_STEPS = 20;
const BRUSH_MIN = 8;
const BRUSH_MAX = 180;
const BRUSH_DEFAULT = 56;
const IMAGE_SIZES = ['1K', '2K', '4K'];

type BrushMode = 'paint' | 'erase';

interface CanvasState {
  selection: ImageData;
  mask: ImageData;
}

interface MaskStats {
  editable: number;
  percent: number;
  width: number;
  height: number;
}

interface MaskPaintPanelProps {
  model: GenerationModel;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  onRecordSaved?: (meta: ServerRecordMeta) => void;
}

function dataUrlToBase64(dataUrl: string): string {
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

export default function MaskPaintPanel({ model, showToast, onRecordSaved }: MaskPaintPanelProps) {
  const imageCanvasRef = useRef<HTMLCanvasElement>(null);
  const selectionCanvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const maskBaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const undoStackRef = useRef<CanvasState[]>([]);
  const redoStackRef = useRef<CanvasState[]>([]);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const modeRef = useRef<BrushMode>('paint');
  const brushSizeRef = useRef(BRUSH_DEFAULT);
  const sourceLoadedRef = useRef(false);

  const [sourceLoaded, setSourceLoaded] = useState(false);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  const [mode, setMode] = useState<BrushMode>('paint');
  const [brushSize, setBrushSize] = useState(BRUSH_DEFAULT);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [maskPreviewOn, setMaskPreviewOn] = useState(false);
  const [maskStats, setMaskStats] = useState<MaskStats | null>(null);
  const [prompt, setPrompt] = useState('');
  const [imageSize, setImageSize] = useState('2K');
  const [useCos, setUseCos] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [result, setResult] = useState<{ src: string; sourceDataUrl: string } | null>(null);
  const [comparePos, setComparePos] = useState(50);

  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { brushSizeRef.current = brushSize; }, [brushSize]);

  const syncUndoCounters = useCallback(() => {
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
  }, []);

  const captureCanvasState = useCallback((): CanvasState | null => {
    const selection = selectionCanvasRef.current?.getContext('2d', { willReadFrequently: true });
    const mask = maskCanvasRef.current?.getContext('2d', { willReadFrequently: true });
    const w = selectionCanvasRef.current?.width || 0;
    const h = selectionCanvasRef.current?.height || 0;
    if (!selection || !mask || !w || !h) return null;
    return {
      selection: selection.getImageData(0, 0, w, h),
      mask: mask.getImageData(0, 0, w, h),
    };
  }, []);

  const restoreCanvasState = useCallback((state: CanvasState) => {
    selectionCanvasRef.current?.getContext('2d')?.putImageData(state.selection, 0, 0);
    maskCanvasRef.current?.getContext('2d')?.putImageData(state.mask, 0, 0);
  }, []);

  /** 蒙版统计：alpha < 255 视为已涂抹（与旧版 analyzeMask 一致，展示用）。 */
  const computeMaskStats = useCallback((): MaskStats | null => {
    const maskCanvas = maskCanvasRef.current;
    const context = maskCanvas?.getContext('2d', { willReadFrequently: true });
    if (!maskCanvas || !context || !maskCanvas.width) return null;
    const { width, height } = maskCanvas;
    const pixels = context.getImageData(0, 0, width, height).data;
    let editable = 0;
    for (let offset = 3; offset < pixels.length; offset += 4) {
      if (pixels[offset] < 255) editable += 1;
    }
    return { editable, percent: (editable / (width * height)) * 100, width, height };
  }, []);

  const resetSelection = useCallback(() => {
    const imageCanvas = imageCanvasRef.current;
    const selectionContext = selectionCanvasRef.current?.getContext('2d');
    const maskCanvas = maskCanvasRef.current;
    const maskContext = maskCanvas?.getContext('2d');
    const imageContext = imageCanvas?.getContext('2d', { willReadFrequently: true });
    if (!imageCanvas || !selectionContext || !maskCanvas || !maskContext || !imageContext) return;

    selectionContext.clearRect(0, 0, imageCanvas.width, imageCanvas.height);

    // maskBaseCanvas：原图 RGB、alpha 全 255 的擦除恢复源。
    if (!maskBaseCanvasRef.current) maskBaseCanvasRef.current = document.createElement('canvas');
    const maskBase = maskBaseCanvasRef.current;
    maskBase.width = imageCanvas.width;
    maskBase.height = imageCanvas.height;
    const sourcePixels = imageContext.getImageData(0, 0, imageCanvas.width, imageCanvas.height);
    for (let offset = 3; offset < sourcePixels.data.length; offset += 4) {
      sourcePixels.data[offset] = 255;
    }
    maskBase.getContext('2d')?.putImageData(sourcePixels, 0, 0);

    maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    maskContext.globalCompositeOperation = 'source-over';
    maskContext.drawImage(maskBase, 0, 0);
    undoStackRef.current.length = 0;
    redoStackRef.current.length = 0;
    syncUndoCounters();
    setMaskStats(null);
    setMaskPreviewOn(false);
  }, [syncUndoCounters]);

  const applySourceImage = useCallback((image: HTMLImageElement) => {
    for (const canvas of [imageCanvasRef.current, selectionCanvasRef.current, maskCanvasRef.current]) {
      if (!canvas) return;
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
    }
    const imageContext = imageCanvasRef.current?.getContext('2d', { willReadFrequently: true });
    imageContext?.clearRect(0, 0, image.naturalWidth, image.naturalHeight);
    imageContext?.drawImage(image, 0, 0);
    resetSelection();
    sourceLoadedRef.current = true;
    setSourceLoaded(true);
    setSourceSize({ width: image.naturalWidth, height: image.naturalHeight });
    setResult(null);
  }, [resetSelection]);

  const loadImageFile = useCallback(async (file: File | null | undefined) => {
    if (!file?.type.startsWith('image/')) {
      showToast('请选择有效的图片文件', 'error');
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('浏览器无法读取这张图片'));
        image.src = objectUrl;
      });
      applySourceImage(image);
      showToast(`已载入 ${image.naturalWidth} × ${image.naturalHeight}，请涂抹编辑区域`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }, [applySourceImage, showToast]);

  /** 把编辑结果载入为新原图，可继续涂抹修改（COS 图需要匿名 CORS）。 */
  const continueEditing = useCallback(async () => {
    if (!result) return;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('无法载入编辑结果，可能是 COS 存储桶未开启 CORS'));
        image.src = result.src;
      });
      applySourceImage(image);
      showToast(`已把编辑结果载入为新原图（${image.naturalWidth} × ${image.naturalHeight}）`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }, [applySourceImage, result, showToast]);

  const saveUndoState = useCallback(() => {
    const state = captureCanvasState();
    if (!state) return;
    undoStackRef.current.push(state);
    redoStackRef.current.length = 0;
    if (undoStackRef.current.length > MAX_UNDO_STEPS) undoStackRef.current.shift();
    syncUndoCounters();
  }, [captureCanvasState, syncUndoCounters]);

  const undo = useCallback(() => {
    const state = undoStackRef.current.pop();
    if (!state) return;
    const current = captureCanvasState();
    if (current) redoStackRef.current.push(current);
    restoreCanvasState(state);
    syncUndoCounters();
    setMaskStats(null);
  }, [captureCanvasState, restoreCanvasState, syncUndoCounters]);

  const redo = useCallback(() => {
    const state = redoStackRef.current.pop();
    if (!state) return;
    const current = captureCanvasState();
    if (current) {
      undoStackRef.current.push(current);
      if (undoStackRef.current.length > MAX_UNDO_STEPS) undoStackRef.current.shift();
    }
    restoreCanvasState(state);
    syncUndoCounters();
    setMaskStats(null);
  }, [captureCanvasState, restoreCanvasState, syncUndoCounters]);

  const pointFromEvent = useCallback((event: { clientX: number; clientY: number }) => {
    const canvas = selectionCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    };
  }, []);

  const drawLine = useCallback((from: { x: number; y: number }, to: { x: number; y: number }) => {
    const selectionCanvas = selectionCanvasRef.current;
    const selectionContext = selectionCanvas?.getContext('2d');
    const maskContext = maskCanvasRef.current?.getContext('2d');
    const maskBase = maskBaseCanvasRef.current;
    if (!selectionCanvas || !selectionContext || !maskContext || !maskBase) return;
    const displayScale = selectionCanvas.width / selectionCanvas.getBoundingClientRect().width;
    const width = brushSizeRef.current * displayScale;
    const paint = modeRef.current === 'paint';

    selectionContext.save();
    selectionContext.globalCompositeOperation = paint ? 'source-over' : 'destination-out';
    selectionContext.strokeStyle = 'rgba(255, 67, 42, 0.58)';
    selectionContext.lineCap = 'round';
    selectionContext.lineJoin = 'round';
    selectionContext.lineWidth = width;
    selectionContext.beginPath();
    selectionContext.moveTo(from.x, from.y);
    selectionContext.lineTo(to.x, to.y);
    selectionContext.stroke();
    selectionContext.restore();

    maskContext.save();
    maskContext.globalCompositeOperation = paint ? 'destination-out' : 'source-over';
    maskContext.strokeStyle = paint
      ? 'rgba(0, 0, 0, 1)'
      : maskContext.createPattern(maskBase, 'no-repeat') || 'rgba(0, 0, 0, 1)';
    maskContext.lineCap = 'round';
    maskContext.lineJoin = 'round';
    maskContext.lineWidth = width;
    maskContext.beginPath();
    maskContext.moveTo(from.x, from.y);
    maskContext.lineTo(to.x, to.y);
    maskContext.stroke();
    maskContext.restore();
  }, []);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!sourceLoadedRef.current) return;
    event.preventDefault();
    saveUndoState();
    drawingRef.current = true;
    const point = pointFromEvent(event);
    lastPointRef.current = point;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawLine(point, { x: point.x + 0.01, y: point.y + 0.01 });
  }, [drawLine, pointFromEvent, saveUndoState]);

  const moveBrushCursor = useCallback((event: { clientX: number; clientY: number }) => {
    const wrap = wrapRef.current;
    const cursor = cursorRef.current;
    if (!wrap || !cursor) return;
    const rect = wrap.getBoundingClientRect();
    cursor.style.left = `${event.clientX - rect.left}px`;
    cursor.style.top = `${event.clientY - rect.top}px`;
  }, []);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== 'touch') moveBrushCursor(event);
    if (!drawingRef.current || !lastPointRef.current) return;
    const point = pointFromEvent(event);
    drawLine(lastPointRef.current, point);
    lastPointRef.current = point;
  }, [drawLine, moveBrushCursor, pointFromEvent]);

  const stopDrawing = useCallback(() => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    setMaskStats(null);
  }, []);

  // 快捷键：B 画笔 / E 擦除 / [ ] 笔刷 / Cmd(Ctrl)+Z 撤销重做（与旧版一致）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.matches('input, textarea, select')) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (key === 'b') setMode('paint');
      else if (key === 'e') setMode('erase');
      else if (event.key === '[') setBrushSize(size => Math.max(BRUSH_MIN, size - 8));
      else if (event.key === ']') setBrushSize(size => Math.min(BRUSH_MAX, size + 8));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [redo, undo]);

  const previewStats = useCallback(() => {
    const stats = computeMaskStats();
    setMaskStats(stats);
    if (!stats || stats.editable === 0) {
      showToast('还没有涂抹任何区域', 'info');
    }
  }, [computeMaskStats, showToast]);

  const handleDrop = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    loadImageFile(event.dataTransfer.files?.[0]);
  }, [loadImageFile]);

  // 粘贴上传（与旧版一致）。
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const file = Array.from(event.clipboardData?.items || []).find(item => item.type.startsWith('image/'))?.getAsFile();
      if (file) loadImageFile(file);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [loadImageFile]);

  const handleSubmit = useCallback(async () => {
    const promptText = prompt.trim();
    const imageCanvas = imageCanvasRef.current;
    const maskCanvas = maskCanvasRef.current;
    if (!sourceLoadedRef.current || !imageCanvas || !maskCanvas) {
      showToast('请先上传一张图片', 'error');
      return;
    }
    if (!promptText) {
      showToast('请输入编辑要求（提示词）', 'error');
      return;
    }
    const stats = computeMaskStats();
    if (!stats || stats.editable === 0) {
      showToast('请先用画笔涂抹出需要修改的区域', 'error');
      return;
    }

    const sourceDataUrl = imageCanvas.toDataURL('image/png');
    const imageBase64 = dataUrlToBase64(sourceDataUrl);
    const maskBase64 = dataUrlToBase64(maskCanvas.toDataURL('image/png'));

    setBusy(true);
    setStatusText(useCos ? '正在上传原图到 COS…' : '正在提交局部编辑任务…');
    try {
      // 开关控制的是「提交给模型的输入图要不要先走 COS」：勾选时先把原图传到 COS，
      // 拿到的 cosUrl 会随请求一起带上，模型据此按 URL 取图，不再需要内联 base64。
      let cosUrl: string | undefined;
      let cosKey: string | undefined;
      if (useCos) {
        const uploaded = await uploadReferenceToCos({ base64: imageBase64, mimeType: 'image/png' });
        cosUrl = uploaded.cosUrl;
        cosKey = uploaded.cosKey;
      }
      setStatusText('正在提交局部编辑任务…');
      const submitted = await submitGenerationTask({
        prompt: promptText,
        model,
        images: {
          ecommerce: [{
            id: `mask-source-${Date.now()}`,
            base64: imageBase64,
            mimeType: 'image/png',
            thumbnail: '',
            sourceWidth: imageCanvas.width,
            sourceHeight: imageCanvas.height,
            cosUrl,
            cosKey,
          }],
        },
        // 宽高比由服务端 mask 管线按原图实际比例强制锁定；这里只是占位。
        aspectRatio: '1:1',
        imageSize,
        outputFormat: 'png',
        maskBase64,
      });
      setStatusText('任务已提交，等待生成…');
      const task = await pollGenerationTask(submitted.taskId);
      const first = task.results?.[0];
      const src = first?.cosUrl || (first ? `data:${first.mimeType};base64,${first.base64}` : task.images?.[0]);
      if (!src) throw new Error('任务成功但没有返回图片');
      setResult({ src, sourceDataUrl });
      setComparePos(50);
      setStatusText('');
      showToast('局部编辑完成', 'success');

      // 落库为生成记录（缩略图失败不阻塞主流程）。
      const isRemote = /^https?:\/\//i.test(src);
      const resultThumbnail = isRemote ? undefined : await createThumbnail(first!.base64, first!.mimeType, 360).catch(() => undefined);
      const referenceThumbnail = await createThumbnail(imageBase64, 'image/png', 240).catch(() => undefined);
      const meta = await saveServerRecord({
        prompt: task.prompt || promptText,
        model,
        aspectRatio: 'smart',
        imageSize,
        outputFormat: 'png',
        imageBase64: isRemote ? undefined : first?.base64,
        mimeType: first?.mimeType || 'image/png',
        remoteUrl: isRemote ? src : undefined,
        thumbnailBase64: resultThumbnail,
        thumbnailMimeType: resultThumbnail ? 'image/jpeg' : undefined,
        referenceThumbnail,
        referenceThumbnailMimeType: referenceThumbnail ? 'image/jpeg' : undefined,
        options: [],
        apiLog: task.apiLog || undefined,
      }).catch(error => { console.warn('[MaskPaintPanel] 生成记录落盘失败:', error); return null; });
      if (meta) onRecordSaved?.(meta);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatusText('');
      showToast(message, 'error');
    } finally {
      setBusy(false);
    }
  }, [computeMaskStats, imageSize, model, onRecordSaved, prompt, showToast, useCos]);

  const downloadResult = useCallback(() => {
    if (!result) return;
    const link = document.createElement('a');
    link.href = result.src;
    link.download = `mask-edit-${Date.now()}.png`;
    link.click();
  }, [result]);

  return (
    <div className="mask-studio">
      <section className="ms-editor">
        <div
          ref={wrapRef}
          className={`ms-canvas-wrap${sourceLoaded ? ' loaded' : ''}`}
          onDragOver={event => event.preventDefault()}
          onDrop={handleDrop}
        >
          {!sourceLoaded && (
            <button type="button" className="ms-upload-hint" onClick={() => fileInputRef.current?.click()}>
              <span className="ms-upload-icon" aria-hidden>↥</span>
              <strong>上传需要编辑的图片</strong>
              <span>点击选择、拖拽到这里，或直接粘贴图片</span>
              <small>支持 JPG、PNG、WEBP</small>
            </button>
          )}
          <canvas ref={imageCanvasRef} className="ms-layer ms-image-layer" />
          <canvas ref={maskCanvasRef} className="ms-layer ms-mask-layer" style={{ opacity: maskPreviewOn ? 1 : 0 }} />
          <canvas
            ref={selectionCanvasRef}
            className="ms-layer ms-selection-layer"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={stopDrawing}
            onPointerCancel={stopDrawing}
            onPointerEnter={event => {
              if (sourceLoadedRef.current && event.pointerType !== 'touch') {
                cursorRef.current?.classList.remove('hidden');
                moveBrushCursor(event);
              }
            }}
            onPointerLeave={() => cursorRef.current?.classList.add('hidden')}
          />
          <div
            ref={cursorRef}
            className={`ms-brush-cursor hidden${mode === 'erase' ? ' erase' : ''}`}
            style={{ width: brushSize, height: brushSize }}
          />
        </div>

        <div className="ms-toolbar">
          <span className="ms-toolbar-label"><b>01</b> 标记编辑区域</span>
          <button type="button" className="ms-tool" onClick={() => fileInputRef.current?.click()}>换图</button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={event => { loadImageFile(event.target.files?.[0]); event.target.value = ''; }}
          />
          <button type="button" className={`ms-tool${mode === 'paint' ? ' active' : ''}`} onClick={() => setMode('paint')} title="快捷键 B">画笔</button>
          <button type="button" className={`ms-tool${mode === 'erase' ? ' active' : ''}`} onClick={() => setMode('erase')} title="快捷键 E">擦除</button>
          <label className="ms-brush">
            笔刷
            <input
              type="range"
              min={BRUSH_MIN}
              max={BRUSH_MAX}
              value={brushSize}
              onChange={event => setBrushSize(Number(event.target.value))}
            />
            <span>{brushSize}</span>
          </label>
          <button type="button" className="ms-tool" disabled={!undoCount} onClick={undo} title="Cmd/Ctrl+Z">撤销</button>
          <button type="button" className="ms-tool" disabled={!redoCount} onClick={redo} title="Shift+Cmd/Ctrl+Z">重做</button>
          <button type="button" className="ms-tool" disabled={!sourceLoaded} onClick={resetSelection}>清空涂抹</button>
          <button
            type="button"
            className={`ms-tool${maskPreviewOn ? ' active' : ''}`}
            disabled={!sourceLoaded}
            onClick={() => { setMaskPreviewOn(open => !open); previewStats(); }}
          >
            预览蒙版
          </button>
          <span className="ms-toolbar-spacer" />
          {sourceSize && <span className="ms-size">{sourceSize.width} × {sourceSize.height}</span>}
          {maskStats && maskStats.editable > 0 && (
            <span className="ms-size">已涂抹 {maskStats.percent.toFixed(2)}%</span>
          )}
        </div>

        <div className="ms-form">
          <div className="ms-form-heading">
            <span>02</span>
            <div>
              <strong>描述修改内容</strong>
              <small>你的要求只会应用在标记区域</small>
            </div>
          </div>
          <label className="ms-prompt-field">
            <span>编辑要求</span>
            <textarea
              className="ms-prompt"
              placeholder="例如：把杯子改成透明玻璃材质，保留原有光影…"
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              rows={5}
            />
          </label>
          <div className="ms-form-row">
            <label>
              输出清晰度
              <select value={imageSize} onChange={event => setImageSize(event.target.value)}>
                {IMAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <label className="ms-cos-toggle">
              <input type="checkbox" checked={useCos} onChange={event => setUseCos(event.target.checked)} />
              提交前先把原图传到 COS
            </label>
            <button type="button" className="ms-submit" disabled={busy || !sourceLoaded} onClick={handleSubmit}>
              <span aria-hidden>{busy ? '◌' : '✦'}</span>
              {busy ? '编辑中…' : '开始局部编辑'}
            </button>
          </div>
          <p className="ms-form-note"><span aria-hidden>⌁</span> 标记区域之外的像素将保持不变；生成结果始终会上传 COS{!useCos && '，但本次输入图直接以 base64 提交，不预先经过 COS'}</p>
          {statusText && <p className="ms-status">{statusText}</p>}
        </div>
      </section>

      {result && (
        <section className="ms-result">
          <h3>结果对比（拖动滑块查看）</h3>
          <div className="ms-compare" style={{ ['--compare-pos' as string]: `${comparePos}%` }}>
            <img src={result.sourceDataUrl} alt="原图" />
            <img src={result.src} alt="局部编辑结果" className="ms-compare-top" />
            <div className="ms-compare-divider" />
          </div>
          <input
            className="ms-compare-range"
            type="range"
            min={0}
            max={100}
            value={comparePos}
            onChange={event => setComparePos(Number(event.target.value))}
          />
          <div className="ms-result-actions">
            <button type="button" className="ms-tool" onClick={downloadResult}>下载结果</button>
            <button type="button" className="ms-tool" onClick={continueEditing}>继续编辑（载入为新原图）</button>
          </div>
        </section>
      )}
    </div>
  );
}
