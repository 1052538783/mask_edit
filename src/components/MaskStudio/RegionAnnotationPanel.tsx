'use client';

import {
  Canvas,
  Ellipse,
  FabricImage,
  Point,
  Polygon,
  Polyline,
  Rect,
  type FabricObject,
  type TPointerEventInfo,
} from 'fabric';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { pollGenerationTask, submitGenerationTask } from '../../services/taskApi';
import { createThumbnail } from '../../services/imageUtils';
import { saveServerRecord, type ServerRecordMeta } from '../../services/recordsApi';
import { uploadReferenceToCos } from '../../services/uploadsApi';
import type { GenerationModel } from '../../services/database';
import {
  ANNOTATION_COLOR_CANDIDATES,
  COLOR_NAME_MAP,
  MAX_ANNOTATION_REGIONS,
  analyzeImageColors,
  applyAnnotationOverlay,
  buildBananaAnnotatedPrompt,
  buildMaskFromOverlay,
  type AnnotationRegion,
  type RegionConfig,
} from './regionAnnotation';

const IMAGE_SIZES = ['1K', '2K', '4K'];

type DrawTool = 'freehand' | 'polygon' | 'rect' | 'ellipse' | 'select';
type AnnotatedObject = FabricObject & { regionColor?: string };

interface RegionAnnotationPanelProps {
  model: GenerationModel;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  onRecordSaved?: (meta: ServerRecordMeta) => void;
}

function dataUrlToBase64(dataUrl: string): string {
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('浏览器无法读取这张图片'));
    image.src = src;
  });
}

function smoothClosedPath(points: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  let smoothed = points.map(point => ({ ...point }));
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const next: Array<{ x: number; y: number }> = [];
    for (let index = 0; index < smoothed.length; index += 1) {
      const first = smoothed[index];
      const second = smoothed[(index + 1) % smoothed.length];
      next.push({ x: first.x * 0.75 + second.x * 0.25, y: first.y * 0.75 + second.y * 0.25 });
      next.push({ x: first.x * 0.25 + second.x * 0.75, y: first.y * 0.25 + second.y * 0.75 });
    }
    smoothed = next;
  }
  return smoothed;
}

export default function RegionAnnotationPanel({ model, showToast, onRecordSaved }: RegionAnnotationPanelProps) {
  const htmlCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const fabricRef = useRef<Canvas | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const drawingObjectRef = useRef<Rect | Ellipse | null>(null);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);
  const freehandPointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const freehandPreviewRef = useRef<Polyline | null>(null);
  const polygonPointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const polygonPreviewRef = useRef<Polyline | null>(null);
  const finishPolygonRef = useRef<() => void>(() => undefined);
  const isSpaceDownRef = useRef(false);
  const panLastPointRef = useRef<{ x: number; y: number } | null>(null);
  const displayScaleRef = useRef(1);

  const [sourceDataUrl, setSourceDataUrl] = useState('');
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [colorSlots, setColorSlots] = useState<string[]>(ANNOTATION_COLOR_CANDIDATES.slice(0, MAX_ANNOTATION_REGIONS));
  const [activeColor, setActiveColor] = useState(ANNOTATION_COLOR_CANDIDATES[0]);
  const [activeTool, setActiveTool] = useState<DrawTool>('freehand');
  const [regionConfigs, setRegionConfigs] = useState<Record<string, RegionConfig>>({});
  const [revision, setRevision] = useState(0);
  const [globalPrompt, setGlobalPrompt] = useState('');
  const [imageSize, setImageSize] = useState('2K');
  const [useCos, setUseCos] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [result, setResult] = useState<{ src: string; sourceDataUrl: string } | null>(null);
  const [comparePos, setComparePos] = useState(50);

  const annotatedObjects = useCallback(() => (
    (fabricRef.current?.getObjects() || []).filter(object => Boolean((object as AnnotatedObject).regionColor)) as AnnotatedObject[]
  ), []);

  const usedColors = useMemo(() => {
    const counts: Record<string, number> = {};
    annotatedObjects().forEach(object => {
      const color = object.regionColor;
      if (color) counts[color] = (counts[color] || 0) + 1;
    });
    return counts;
  // revision deliberately invalidates this canvas-derived snapshot.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotatedObjects, revision]);

  const regionCount = useMemo(
    () => Object.values(usedColors).reduce((total, count) => total + count, 0),
    [usedColors],
  );

  const syncRegions = useCallback(() => {
    const objects = annotatedObjects();
    const colors = new Set(objects.map(object => object.regionColor).filter(Boolean) as string[]);
    setRegionConfigs(previous => {
      const next: Record<string, RegionConfig> = {};
      colors.forEach(color => {
        next[color] = previous[color] || { action: 'remove', prompt: '' };
      });
      return next;
    });
    setRevision(value => value + 1);
  }, [annotatedObjects]);

  const advanceColor = useCallback(() => {
    const used = new Set(annotatedObjects().map(object => object.regionColor));
    const next = colorSlots.find(color => !used.has(color));
    if (next) setActiveColor(next);
  }, [annotatedObjects, colorSlots]);

  const markObject = useCallback(<T extends FabricObject>(object: T, color: string): T => {
    const strokeWidth = Math.max(2, 3 / Math.max(displayScaleRef.current, 0.05));
    object.set({
      fill: `${color}33`,
      stroke: color,
      strokeWidth,
      cornerColor: color,
      borderColor: color,
      transparentCorners: false,
      selectable: activeTool === 'select',
      evented: activeTool === 'select',
    });
    (object as AnnotatedObject).regionColor = color;
    return object;
  }, [activeTool]);

  const addFinishedObject = useCallback((object: FabricObject) => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    canvas.add(object);
    canvas.requestRenderAll();
    syncRegions();
    advanceColor();
  }, [advanceColor, syncRegions]);

  const fitCanvasDisplay = useCallback((canvas: Canvas, width: number, height: number) => {
    const availableWidth = Math.max(280, canvasHostRef.current?.clientWidth || 760);
    const availableHeight = Math.min(640, Math.max(360, window.innerHeight - 260));
    const scale = Math.min(1, availableWidth / width, availableHeight / height);
    displayScaleRef.current = scale;
    canvas.setDimensions({ width, height });
    canvas.setDimensions({ width: Math.round(width * scale), height: Math.round(height * scale) }, { cssOnly: true });
  }, []);

  useEffect(() => {
    if (!sourceDataUrl || !sourceSize || !htmlCanvasRef.current) return;
    let cancelled = false;
    setCanvasReady(false);
    const canvas = new Canvas(htmlCanvasRef.current, {
      width: sourceSize.width,
      height: sourceSize.height,
      selection: false,
      preserveObjectStacking: true,
    });
    fabricRef.current = canvas;
    fitCanvasDisplay(canvas, sourceSize.width, sourceSize.height);

    void FabricImage.fromURL(sourceDataUrl).then(background => {
      if (cancelled) return;
      background.set({ left: 0, top: 0, originX: 'left', originY: 'top', selectable: false, evented: false });
      background.scaleX = sourceSize.width / (background.width || sourceSize.width);
      background.scaleY = sourceSize.height / (background.height || sourceSize.height);
      canvas.backgroundImage = background;
      canvas.requestRenderAll();
      setCanvasReady(true);
    });

    const onResize = () => fitCanvasDisplay(canvas, sourceSize.width, sourceSize.height);
    window.addEventListener('resize', onResize);

    canvas.on('mouse:wheel', options => {
      const event = options.e as WheelEvent;
      event.preventDefault();
      event.stopPropagation();
      let zoom = canvas.getZoom() * (0.999 ** event.deltaY);
      zoom = Math.min(8, Math.max(0.35, zoom));
      canvas.zoomToPoint(new Point(event.offsetX / displayScaleRef.current, event.offsetY / displayScaleRef.current), zoom);
    });
    canvas.on('mouse:down', options => {
      if (!isSpaceDownRef.current) return;
      const event = options.e as MouseEvent;
      panLastPointRef.current = { x: event.clientX, y: event.clientY };
      canvas.defaultCursor = 'grabbing';
    });
    canvas.on('mouse:move', options => {
      if (!isSpaceDownRef.current || !panLastPointRef.current) return;
      const event = options.e as MouseEvent;
      const deltaX = (event.clientX - panLastPointRef.current.x) / displayScaleRef.current;
      const deltaY = (event.clientY - panLastPointRef.current.y) / displayScaleRef.current;
      canvas.relativePan(new Point(deltaX, deltaY));
      panLastPointRef.current = { x: event.clientX, y: event.clientY };
    });
    canvas.on('mouse:up', () => {
      panLastPointRef.current = null;
      canvas.defaultCursor = isSpaceDownRef.current ? 'grab' : 'crosshair';
    });

    return () => {
      cancelled = true;
      window.removeEventListener('resize', onResize);
      fabricRef.current = null;
      void canvas.dispose();
    };
  }, [fitCanvasDisplay, sourceDataUrl, sourceSize]);

  useEffect(() => {
    if (!sourceDataUrl) return;
    let cancelled = false;
    setIsAnalyzing(true);
    void analyzeImageColors(sourceDataUrl).then(colors => {
      if (cancelled) return;
      setColorSlots(colors);
      setActiveColor(colors[0]);
      setIsAnalyzing(false);
    });
    return () => { cancelled = true; };
  }, [sourceDataUrl]);

  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const selecting = activeTool === 'select';
    canvas.selection = selecting;
    canvas.defaultCursor = selecting ? 'default' : 'crosshair';
    canvas.hoverCursor = selecting ? 'move' : 'crosshair';
    annotatedObjects().forEach(object => object.set({ selectable: selecting, evented: selecting }));
    canvas.discardActiveObject();
    canvas.requestRenderAll();
  }, [activeTool, annotatedObjects, revision]);

  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas || !canvasReady || activeTool === 'select') return;
    const minimumSize = 5 / Math.max(displayScaleRef.current, 0.05);

    const finishPolygon = () => {
      const points = polygonPointsRef.current;
      if (polygonPreviewRef.current) canvas.remove(polygonPreviewRef.current);
      polygonPreviewRef.current = null;
      polygonPointsRef.current = [];
      if (points.length < 3) {
        canvas.requestRenderAll();
        return;
      }
      addFinishedObject(markObject(new Polygon(points.map(point => ({ ...point }))), activeColor));
    };
    finishPolygonRef.current = finishPolygon;

    const handleMouseDown = (options: TPointerEventInfo) => {
      if (isSpaceDownRef.current || regionCount >= MAX_ANNOTATION_REGIONS) return;
      if (canvas.findTarget(options.e)) return;
      const point = canvas.getScenePoint(options.e);

      if (activeTool === 'freehand') {
        freehandPointsRef.current = [{ x: point.x, y: point.y }];
        return;
      }
      if (activeTool === 'polygon') {
        polygonPointsRef.current.push({ x: point.x, y: point.y });
        return;
      }

      drawStartRef.current = { x: point.x, y: point.y };
      drawingObjectRef.current = activeTool === 'rect'
        ? markObject(new Rect({ left: point.x, top: point.y, originX: 'left', originY: 'top', width: 1, height: 1 }), activeColor)
        : markObject(new Ellipse({ left: point.x, top: point.y, originX: 'left', originY: 'top', rx: 1, ry: 1 }), activeColor);
      drawingObjectRef.current.set({ selectable: false, evented: false });
      canvas.add(drawingObjectRef.current);
    };

    const handleMouseMove = (options: TPointerEventInfo) => {
      const point = canvas.getScenePoint(options.e);
      if (activeTool === 'freehand' && freehandPointsRef.current.length) {
        const points = freehandPointsRef.current;
        const last = points[points.length - 1];
        if (Math.hypot(point.x - last.x, point.y - last.y) < minimumSize) return;
        points.push({ x: point.x, y: point.y });
        if (freehandPreviewRef.current) canvas.remove(freehandPreviewRef.current);
        freehandPreviewRef.current = new Polyline(points, {
          fill: 'transparent',
          stroke: activeColor,
          strokeWidth: Math.max(2, 3 / displayScaleRef.current),
          selectable: false,
          evented: false,
        });
        canvas.add(freehandPreviewRef.current);
        canvas.requestRenderAll();
        return;
      }
      if (activeTool === 'polygon' && polygonPointsRef.current.length) {
        if (polygonPreviewRef.current) canvas.remove(polygonPreviewRef.current);
        polygonPreviewRef.current = new Polyline([...polygonPointsRef.current, { x: point.x, y: point.y }], {
          fill: 'transparent',
          stroke: activeColor,
          strokeDashArray: [10 / displayScaleRef.current, 6 / displayScaleRef.current],
          strokeWidth: Math.max(2, 2 / displayScaleRef.current),
          selectable: false,
          evented: false,
        });
        canvas.add(polygonPreviewRef.current);
        canvas.requestRenderAll();
        return;
      }
      if (!drawStartRef.current || !drawingObjectRef.current) return;
      const start = drawStartRef.current;
      if (drawingObjectRef.current instanceof Rect) {
        drawingObjectRef.current.set({
          left: Math.min(start.x, point.x),
          top: Math.min(start.y, point.y),
          width: Math.abs(point.x - start.x),
          height: Math.abs(point.y - start.y),
        });
      } else {
        let rx = Math.abs(point.x - start.x) / 2;
        let ry = Math.abs(point.y - start.y) / 2;
        if ((options.e as MouseEvent).shiftKey) {
          const radius = Math.max(rx, ry);
          rx = radius;
          ry = radius;
        }
        drawingObjectRef.current.set({
          left: Math.min(start.x, point.x),
          top: Math.min(start.y, point.y),
          rx,
          ry,
        });
      }
      canvas.requestRenderAll();
    };

    const handleMouseUp = () => {
      if (activeTool === 'freehand' && freehandPointsRef.current.length) {
        if (freehandPreviewRef.current) canvas.remove(freehandPreviewRef.current);
        freehandPreviewRef.current = null;
        const points = freehandPointsRef.current;
        freehandPointsRef.current = [];
        if (points.length >= 5) addFinishedObject(markObject(new Polygon(smoothClosedPath(points)), activeColor));
        else canvas.requestRenderAll();
        return;
      }
      if (!drawingObjectRef.current) return;
      const object = drawingObjectRef.current;
      drawingObjectRef.current = null;
      drawStartRef.current = null;
      const tooSmall = object instanceof Rect
        ? (object.width || 0) < minimumSize || (object.height || 0) < minimumSize
        : (object.rx || 0) < minimumSize / 2 || (object.ry || 0) < minimumSize / 2;
      if (tooSmall) {
        canvas.remove(object);
        canvas.requestRenderAll();
        return;
      }
      object.set({ selectable: false, evented: false });
      syncRegions();
      advanceColor();
    };

    canvas.on('mouse:down', handleMouseDown);
    canvas.on('mouse:move', handleMouseMove);
    canvas.on('mouse:up', handleMouseUp);
    canvas.on('mouse:dblclick', finishPolygon);
    return () => {
      canvas.off('mouse:down', handleMouseDown);
      canvas.off('mouse:move', handleMouseMove);
      canvas.off('mouse:up', handleMouseUp);
      canvas.off('mouse:dblclick', finishPolygon);
    };
  }, [activeColor, activeTool, addFinishedObject, advanceColor, canvasReady, markObject, regionCount, syncRegions]);

  const deleteSelected = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    canvas.getActiveObjects().forEach(object => canvas.remove(object));
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    syncRegions();
  }, [syncRegions]);

  const undo = useCallback(() => {
    const canvas = fabricRef.current;
    const objects = annotatedObjects();
    if (!canvas || !objects.length) return;
    canvas.remove(objects[objects.length - 1]);
    canvas.requestRenderAll();
    syncRegions();
  }, [annotatedObjects, syncRegions]);

  const clearAll = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    annotatedObjects().forEach(object => canvas.remove(object));
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    syncRegions();
  }, [annotatedObjects, syncRegions]);

  const deleteColor = useCallback((color: string) => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    annotatedObjects().filter(object => object.regionColor === color).forEach(object => canvas.remove(object));
    canvas.requestRenderAll();
    syncRegions();
  }, [annotatedObjects, syncRegions]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.matches('input, textarea, select')) return;
      if (event.code === 'Space') {
        event.preventDefault();
        isSpaceDownRef.current = true;
        if (fabricRef.current) fabricRef.current.defaultCursor = 'grab';
      } else if (event.key.toLowerCase() === 'v') {
        setActiveTool('select');
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        deleteSelected();
      } else if (event.key === 'Enter' && activeTool === 'polygon') {
        finishPolygonRef.current();
      } else if (event.key === 'Escape' && activeTool === 'polygon') {
        const canvas = fabricRef.current;
        if (canvas && polygonPreviewRef.current) canvas.remove(polygonPreviewRef.current);
        polygonPreviewRef.current = null;
        polygonPointsRef.current = [];
        canvas?.requestRenderAll();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        undo();
      }
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      isSpaceDownRef.current = false;
      panLastPointRef.current = null;
      if (fabricRef.current) fabricRef.current.defaultCursor = activeTool === 'select' ? 'default' : 'crosshair';
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [activeTool, deleteSelected, undo]);

  const replaceActiveColor = useCallback((nextColor: string) => {
    const canvas = fabricRef.current;
    const previousColor = activeColor;
    const slotIndex = colorSlots.indexOf(previousColor);
    if (slotIndex < 0) return;
    setColorSlots(previous => previous.map((color, index) => index === slotIndex ? nextColor : color));
    setActiveColor(nextColor);
    if (!canvas || !usedColors[previousColor]) return;
    annotatedObjects().filter(object => object.regionColor === previousColor).forEach(object => {
      object.regionColor = nextColor;
      object.set({ fill: `${nextColor}33`, stroke: nextColor, cornerColor: nextColor, borderColor: nextColor });
    });
    setRegionConfigs(previous => {
      const next = { ...previous, [nextColor]: previous[previousColor] || { action: 'remove', prompt: '' } };
      delete next[previousColor];
      return next;
    });
    canvas.requestRenderAll();
    setRevision(value => value + 1);
  }, [activeColor, annotatedObjects, colorSlots, usedColors]);

  const applySourceImage = useCallback((image: HTMLImageElement, dataUrl: string) => {
    setSourceDataUrl(dataUrl);
    setSourceSize({ width: image.naturalWidth, height: image.naturalHeight });
    setRegionConfigs({});
    setGlobalPrompt('');
    setResult(null);
    setRevision(value => value + 1);
  }, []);

  const loadImageFile = useCallback(async (file: File | null | undefined) => {
    if (!file?.type.startsWith('image/')) {
      showToast('请选择有效的图片文件', 'error');
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('浏览器无法读取这张图片'));
        reader.readAsDataURL(file);
      });
      const image = await loadImage(dataUrl);
      const normalizedCanvas = document.createElement('canvas');
      normalizedCanvas.width = image.naturalWidth;
      normalizedCanvas.height = image.naturalHeight;
      normalizedCanvas.getContext('2d')!.drawImage(image, 0, 0);
      applySourceImage(image, normalizedCanvas.toDataURL('image/png'));
      showToast(`已载入 ${image.naturalWidth} × ${image.naturalHeight}，正在推荐高对比标注色`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }, [applySourceImage, showToast]);

  const handleDrop = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    void loadImageFile(event.dataTransfer.files?.[0]);
  }, [loadImageFile]);

  const exportOverlay = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) throw new Error('标注画布还未准备完成');
    const background = canvas.backgroundImage;
    const viewport = [...canvas.viewportTransform] as [number, number, number, number, number, number];
    canvas.discardActiveObject();
    canvas.backgroundImage = undefined;
    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    canvas.requestRenderAll();
    const dataUrl = canvas.toDataURL({ format: 'png', multiplier: 1 });
    canvas.backgroundImage = background;
    canvas.setViewportTransform(viewport);
    canvas.requestRenderAll();
    return dataUrl;
  }, []);

  const currentRegions = useCallback((): AnnotationRegion[] => (
    Object.keys(usedColors).map((color, index) => ({
      color,
      label: COLOR_NAME_MAP[color.toUpperCase()] || `区域 ${index + 1}`,
      action: regionConfigs[color]?.action || 'remove',
      prompt: regionConfigs[color]?.prompt || '',
    }))
  ), [regionConfigs, usedColors]);

  const handleSubmit = useCallback(async () => {
    if (!sourceDataUrl || !sourceSize || !canvasReady) {
      showToast('请先上传一张图片', 'error');
      return;
    }
    const regions = currentRegions();
    if (!regions.length) {
      showToast('请先圈选、框选或标注至少一个编辑区域', 'error');
      return;
    }
    const incomplete = regions.find(region => region.action === 'repaint' && !region.prompt.trim());
    if (incomplete) {
      showToast(`请填写${incomplete.label}区域的编辑要求`, 'error');
      return;
    }

    setBusy(true);
    setStatusText('正在整理区域标注…');
    try {
      const overlayDataUrl = exportOverlay();
      const [annotatedDataUrl, maskDataUrl] = await Promise.all([
        applyAnnotationOverlay(sourceDataUrl, overlayDataUrl),
        buildMaskFromOverlay(sourceDataUrl, overlayDataUrl),
      ]);
      const imageBase64 = dataUrlToBase64(sourceDataUrl);
      const annotatedBase64 = dataUrlToBase64(annotatedDataUrl);
      const finalPrompt = buildBananaAnnotatedPrompt(globalPrompt, regions);

      let sourceCos: { cosUrl?: string; cosKey?: string } = {};
      let annotationCos: { cosUrl?: string; cosKey?: string } = {};
      if (useCos) {
        setStatusText('正在上传原图与标注图到 COS…');
        const [sourceUpload, annotationUpload] = await Promise.all([
          uploadReferenceToCos({ base64: imageBase64, mimeType: 'image/png' }),
          uploadReferenceToCos({ base64: annotatedBase64, mimeType: 'image/png' }),
        ]);
        sourceCos = { cosUrl: sourceUpload.cosUrl, cosKey: sourceUpload.cosKey };
        annotationCos = { cosUrl: annotationUpload.cosUrl, cosKey: annotationUpload.cosKey };
      }

      setStatusText('正在提交区域编辑任务…');
      const submitted = await submitGenerationTask({
        prompt: finalPrompt,
        model,
        images: {
          ecommerce: [
            {
              id: `region-source-${Date.now()}`,
              slot: 'main',
              role: '未经标记的原始图片，作为最终画面基准',
              base64: imageBase64,
              mimeType: 'image/png',
              thumbnail: '',
              sourceWidth: sourceSize.width,
              sourceHeight: sourceSize.height,
              ...sourceCos,
            },
            {
              id: `region-overlay-${Date.now()}`,
              slot: 'annotation',
              role: '彩色半透明区域标注图，只用于定位各颜色编辑区域',
              base64: annotatedBase64,
              mimeType: 'image/png',
              thumbnail: '',
              sourceWidth: sourceSize.width,
              sourceHeight: sourceSize.height,
              ...annotationCos,
            },
          ],
        },
        aspectRatio: '1:1',
        imageSize,
        outputFormat: 'png',
        maskBase64: dataUrlToBase64(maskDataUrl),
      });
      setStatusText('任务已提交，等待生成…');
      const task = await pollGenerationTask(submitted.taskId);
      const first = task.results?.[0];
      const src = first?.cosUrl || (first ? `data:${first.mimeType};base64,${first.base64}` : task.images?.[0]);
      if (!src) throw new Error('任务成功但没有返回图片');
      setResult({ src, sourceDataUrl });
      setComparePos(50);
      setStatusText('');
      showToast('区域局部编辑完成', 'success');

      const isRemote = /^https?:\/\//i.test(src);
      const resultThumbnail = isRemote ? undefined : await createThumbnail(first!.base64, first!.mimeType, 360).catch(() => undefined);
      const referenceThumbnail = await createThumbnail(imageBase64, 'image/png', 240).catch(() => undefined);
      const meta = await saveServerRecord({
        prompt: task.prompt || finalPrompt,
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
        options: regions.map(region => `${region.label}:${region.action}`),
        apiLog: task.apiLog || undefined,
      }).catch(error => { console.warn('[RegionAnnotationPanel] 生成记录落盘失败:', error); return null; });
      if (meta) onRecordSaved?.(meta);
    } catch (error) {
      setStatusText('');
      showToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(false);
    }
  }, [canvasReady, currentRegions, exportOverlay, globalPrompt, imageSize, model, onRecordSaved, showToast, sourceDataUrl, sourceSize, useCos]);

  const continueEditing = useCallback(async () => {
    if (!result) return;
    try {
      const image = await loadImage(result.src);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      applySourceImage(image, canvas.toDataURL('image/png'));
      showToast('已把结果载入为新的原图', 'success');
    } catch {
      showToast('无法载入编辑结果，可能是 COS 存储桶未开启 CORS', 'error');
    }
  }, [applySourceImage, result, showToast]);

  const downloadResult = useCallback(() => {
    if (!result) return;
    const link = document.createElement('a');
    link.href = result.src;
    link.download = `region-edit-${Date.now()}.png`;
    link.click();
  }, [result]);

  const toolOptions: Array<{ value: DrawTool; icon: string; label: string; title: string }> = [
    { value: 'freehand', icon: '✎', label: '圈选', title: '拖动自由圈选区域' },
    { value: 'polygon', icon: '⬡', label: '多边形', title: '逐点绘制，双击或 Enter 完成' },
    { value: 'rect', icon: '□', label: '方框', title: '拖动绘制矩形' },
    { value: 'ellipse', icon: '○', label: '椭圆', title: '拖动绘制椭圆，按 Shift 画正圆' },
    { value: 'select', icon: '⌁', label: '选择', title: '选择、移动或缩放已有区域（V）' },
  ];

  return (
    <div className="mask-studio region-annotation-studio">
      <section className="ra-editor">
        <div className="ra-main-card">
          <div className="ra-toolbar">
            <div className="ra-toolbar-heading">
              <span className="ms-toolbar-label"><b>01</b> 标注编辑区域</span>
              <span className={`ra-region-count${regionCount >= MAX_ANNOTATION_REGIONS ? ' limit' : ''}`}>{regionCount}/{MAX_ANNOTATION_REGIONS}</span>
            </div>
            <div className="ra-color-tools" aria-label="区域颜色">
              <span>标注色</span>
              {isAnalyzing ? (
                Array.from({ length: MAX_ANNOTATION_REGIONS }, (_, index) => <i className="ra-color-skeleton" key={index} />)
              ) : colorSlots.map(color => (
                <button
                  key={color}
                  type="button"
                  className={`ra-color${activeColor === color ? ' active' : ''}`}
                  style={{ backgroundColor: color }}
                  onClick={() => setActiveColor(color)}
                  title={`${COLOR_NAME_MAP[color.toUpperCase()] || color}${usedColors[color] ? ` · ${usedColors[color]} 个形状` : ''}`}
                >
                  {usedColors[color] ? <span>{usedColors[color]}</span> : null}
                </button>
              ))}
              <label className="ra-color-custom" title="替换当前标注色">
                ＋
                <input type="color" value={activeColor} onChange={event => replaceActiveColor(event.target.value.toUpperCase())} />
              </label>
            </div>
            <div className="ra-tool-row">
              {toolOptions.map(tool => (
                <button
                  key={tool.value}
                  type="button"
                  className={`ms-tool ra-tool${activeTool === tool.value ? ' active' : ''}`}
                  onClick={() => setActiveTool(tool.value)}
                  title={tool.title}
                >
                  <span aria-hidden>{tool.icon}</span>{tool.label}
                </button>
              ))}
              <span className="ra-tool-divider" />
              <button type="button" className="ms-tool" disabled={!regionCount} onClick={undo}>撤销</button>
              <button type="button" className="ms-tool" disabled={activeTool !== 'select'} onClick={deleteSelected}>删除选中</button>
              <button type="button" className="ms-tool" disabled={!regionCount} onClick={clearAll}>清空标注</button>
              <span className="ra-shortcuts">Space 拖动画布 · 滚轮缩放 · V 选择 · Del 删除</span>
            </div>
          </div>

          <div
            ref={canvasHostRef}
            className={`ra-canvas-host${sourceDataUrl ? ' loaded' : ''}`}
            onDragOver={event => event.preventDefault()}
            onDrop={handleDrop}
          >
            {!sourceDataUrl && (
              <button type="button" className="ms-upload-hint" onClick={() => fileInputRef.current?.click()}>
                <span className="ms-upload-icon" aria-hidden>↥</span>
                <strong>上传需要区域编辑的图片</strong>
                <span>上传后会自动分析画面，推荐清晰可见的高对比标注色</span>
                <small>支持 JPG、PNG、WEBP</small>
              </button>
            )}
            <canvas ref={htmlCanvasRef} />
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={event => { void loadImageFile(event.target.files?.[0]); event.target.value = ''; }}
          />
          {sourceDataUrl && (
            <div className="ra-canvas-footer">
              <button type="button" className="ms-tool" onClick={() => fileInputRef.current?.click()}>更换图片</button>
              <span>{sourceSize?.width} × {sourceSize?.height}</span>
              <span>每种颜色可绑定不同编辑要求</span>
            </div>
          )}
        </div>

        <aside className="ra-config-card">
          <div className="ms-form-heading">
            <span>02</span>
            <div>
              <strong>配置区域操作</strong>
              <small>同色形状会作为同一个编辑区域处理</small>
            </div>
          </div>
          <div className="ra-region-list">
            {Object.keys(usedColors).length === 0 ? (
              <div className="ra-region-empty">
                <strong>还没有标注区域</strong>
                <span>在左侧使用圈选、方框、椭圆或多边形标出需要处理的位置。</span>
              </div>
            ) : Object.entries(usedColors).map(([color, count], index) => {
              const config = regionConfigs[color] || { action: 'remove', prompt: '' };
              return (
                <section className="ra-region-config" key={color}>
                  <div className="ra-region-head">
                    <span className="ra-region-swatch" style={{ backgroundColor: color }} />
                    <div><strong>{COLOR_NAME_MAP[color.toUpperCase()] || `区域 ${index + 1}`}</strong><small>{count} 个形状</small></div>
                    <button type="button" onClick={() => deleteColor(color)}>删除</button>
                  </div>
                  <div className="ra-action-switch">
                    <button
                      type="button"
                      className={config.action === 'remove' ? 'active remove' : ''}
                      onClick={() => setRegionConfigs(previous => ({ ...previous, [color]: { ...config, action: 'remove' } }))}
                    >
                      移除内容
                    </button>
                    <button
                      type="button"
                      className={config.action === 'repaint' ? 'active repaint' : ''}
                      onClick={() => setRegionConfigs(previous => ({ ...previous, [color]: { ...config, action: 'repaint' } }))}
                    >
                      自定义编辑
                    </button>
                  </div>
                  {config.action === 'repaint' && (
                    <textarea
                      rows={2}
                      value={config.prompt}
                      placeholder="例如：替换为一盏暖色落地灯…"
                      onChange={event => setRegionConfigs(previous => ({ ...previous, [color]: { ...config, prompt: event.target.value } }))}
                    />
                  )}
                </section>
              );
            })}
          </div>
          <label className="ms-prompt-field ra-global-prompt">
            <span>整体要求 <small>可选</small></span>
            <textarea
              className="ms-prompt"
              rows={3}
              value={globalPrompt}
              placeholder="例如：保持原有构图、光影和商品质感…"
              onChange={event => setGlobalPrompt(event.target.value)}
            />
          </label>
          <div className="ms-form-row ra-output-settings">
            <label>
              输出清晰度
              <select value={imageSize} onChange={event => setImageSize(event.target.value)}>
                {IMAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <label className="ms-cos-toggle">
              <input type="checkbox" checked={useCos} onChange={event => setUseCos(event.target.checked)} />
              原图与标注图先传 COS
            </label>
            <button type="button" className="ms-submit" disabled={busy || !canvasReady || !regionCount} onClick={handleSubmit}>
              <span aria-hidden>{busy ? '◌' : '✦'}</span>
              {busy ? '编辑中…' : '开始区域编辑'}
            </button>
          </div>
          <p className="ms-form-note"><span aria-hidden>⌁</span> Banana 会同时参考原图和标注图；服务端仍会保证标注外像素不变</p>
          {statusText && <p className="ms-status">{statusText}</p>}
        </aside>
      </section>

      {result && (
        <section className="ms-result">
          <h3>结果对比（拖动滑块查看）</h3>
          <div className="ms-compare" style={{ ['--compare-pos' as string]: `${comparePos}%` }}>
            <img src={result.sourceDataUrl} alt="原图" />
            <img src={result.src} alt="区域编辑结果" className="ms-compare-top" />
            <div className="ms-compare-divider" />
          </div>
          <input className="ms-compare-range" type="range" min={0} max={100} value={comparePos} onChange={event => setComparePos(Number(event.target.value))} />
          <div className="ms-result-actions">
            <button type="button" className="ms-tool" onClick={downloadResult}>下载结果</button>
            <button type="button" className="ms-tool" onClick={continueEditing}>继续编辑（载入为新原图）</button>
          </div>
        </section>
      )}
    </div>
  );
}
