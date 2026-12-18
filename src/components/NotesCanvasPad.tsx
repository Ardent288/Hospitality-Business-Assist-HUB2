import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Download,
  Eraser,
  Highlighter,
  Maximize2,
  Minimize2,
  PenTool,
  Plus,
  Redo2,
  ScanText,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  MAX_DRAWING_DATA_URL_LENGTH,
  type NotePaperStyle,
} from '../services/fieldNotesService';

interface NotesCanvasPadProps {
  noteId: string;
  initialImageDataUrl: string;
  paperStyle: NotePaperStyle;
  onPaperStyleChange: (style: NotePaperStyle) => void;
  onDrawingChange: (dataUrl: string) => void;
  onConvertHandwriting?: (flattenedImageDataUrl: string) => Promise<void>;
  convertingHandwriting?: boolean;
}

type DrawTool = 'pen' | 'highlighter' | 'eraser';

interface CanvasHistorySnapshot {
  width: number;
  height: number;
  imageData: ImageData;
}

const INK_COLORS = [
  { id: 'navy', label: 'Ink Navy', value: '#1B2340' },
  { id: 'cobalt', label: 'Cobalt Blue', value: '#1D4ED8' },
  { id: 'crimson', label: 'Crimson Red', value: '#DC2626' },
  { id: 'forest', label: 'Forest Green', value: '#15803D' },
  { id: 'amber', label: 'Amber Gold', value: '#D97706' },
] as const;

const STROKE_SIZES = [
  { id: 'fine', label: 'Fine', px: 2 },
  { id: 'medium', label: 'Med', px: 4 },
  { id: 'bold', label: 'Bold', px: 7.5 },
] as const;

const CANVAS_WIDTH = 1400;
const BASE_CANVAS_HEIGHT = 860;
const EXTEND_STEP_HEIGHT = 640;
const MAX_CANVAS_HEIGHT = 4060;
const AUTO_EXTEND_BOTTOM_MARGIN_PX = 115;
const MAX_HISTORY = 25;

function getPaperBackgroundStyle(style: NotePaperStyle): React.CSSProperties {
  switch (style) {
    case 'ruled':
      return {
        backgroundColor: '#FFFFFF',
        backgroundImage:
          'repeating-linear-gradient(to bottom, transparent 0px, transparent 31px, #E5E8F3 31px, #E5E8F3 32px)',
      };
    case 'grid':
      return {
        backgroundColor: '#FFFFFF',
        backgroundImage:
          'linear-gradient(to right, #EAEFF7 1px, transparent 1px), linear-gradient(to bottom, #EAEFF7 1px, transparent 1px)',
        backgroundSize: '28px 28px',
      };
    case 'dot':
      return {
        backgroundColor: '#FFFFFF',
        backgroundImage: 'radial-gradient(#C2C8DF 1.25px, transparent 1.25px)',
        backgroundSize: '24px 24px',
      };
    case 'blank':
    default:
      return { backgroundColor: '#FFFFFF' };
  }
}

export const NotesCanvasPad: React.FC<NotesCanvasPadProps> = ({
  noteId,
  initialImageDataUrl,
  paperStyle,
  onPaperStyleChange,
  onDrawingChange,
  onConvertHandwriting,
  convertingHandwriting = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bottomBarRef = useRef<HTMLDivElement | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const activePointerIdRef = useRef<number | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const strokeMaxYRef = useRef<number>(0);
  const historyRef = useRef<CanvasHistorySnapshot[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const loadedNoteIdRef = useRef<string>('');
  const lastEmittedUrlRef = useRef<string>('');
  const canvasHeightRef = useRef<number>(BASE_CANVAS_HEIGHT);

  const [canvasHeight, setCanvasHeight] = useState<number>(BASE_CANVAS_HEIGHT);
  const [autoExtend, setAutoExtend] = useState<boolean>(true);
  const [compactScrollView, setCompactScrollView] = useState<boolean>(false);
  const [tool, setTool] = useState<DrawTool>('pen');
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0].value);
  const [strokePx, setStrokePx] = useState<number>(STROKE_SIZES[1].px);
  const [stylusOnly, setStylusOnly] = useState<boolean>(false);
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);
  const [hasInk, setHasInk] = useState<boolean>(Boolean(initialImageDataUrl));
  const [confirmClear, setConfirmClear] = useState<boolean>(false);
  const [lastPointerType, setLastPointerType] = useState<string>('');

  const updateHistoryFlags = useCallback(() => {
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(
      historyIdxRef.current >= 0 && historyIdxRef.current < historyRef.current.length - 1
    );
  }, []);

  const pushSnapshot = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return;
    const snap: CanvasHistorySnapshot = {
      width: canvas.width,
      height: canvas.height,
      imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
    };
    const trimmed = historyRef.current.slice(0, historyIdxRef.current + 1);
    trimmed.push(snap);
    if (trimmed.length > MAX_HISTORY) {
      trimmed.shift();
    }
    historyRef.current = trimmed;
    historyIdxRef.current = trimmed.length - 1;
    updateHistoryFlags();
  }, [updateHistoryFlags]);

  const checkCanvasHasInk = useCallback((): boolean => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return false;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] > 10) return true;
    }
    return false;
  }, []);

  const findLowestInkY = useCallback((): number => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return 0;
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    for (let y = height - 1; y >= 0; y -= 2) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x += 4) {
        if (data[rowOffset + x * 4 + 3] > 10) {
          return y;
        }
      }
    }
    return 0;
  }, []);

  const exportTransparentOrCompactDataUrl = useCallback((): string => {
    const canvas = canvasRef.current;
    if (!canvas) return '';
    if (!checkCanvasHasInk()) return '';

    // Try transparent PNG first for sharp re-editing on any paper style
    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= MAX_DRAWING_DATA_URL_LENGTH) {
      return pngUrl;
    }

    // Aspect-ratio-preserving downscale attempts so tall extended canvases fit cleanly
    const scales = [0.78, 0.62, 0.5];
    for (const scale of scales) {
      const offscreen = document.createElement('canvas');
      offscreen.width = Math.max(400, Math.round(canvas.width * scale));
      offscreen.height = Math.max(240, Math.round(canvas.height * scale));
      const octx = offscreen.getContext('2d');
      if (!octx) continue;
      octx.drawImage(canvas, 0, 0, offscreen.width, offscreen.height);
      const smallerPng = offscreen.toDataURL('image/png');
      if (smallerPng.length <= MAX_DRAWING_DATA_URL_LENGTH) {
        return smallerPng;
      }
    }

    // Final fallback: crisp white-backed JPEG preserving exact extended aspect ratio
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.round(canvas.width * 0.72);
    offscreen.height = Math.round(canvas.height * 0.72);
    const octx = offscreen.getContext('2d');
    if (octx) {
      octx.fillStyle = '#FFFFFF';
      octx.fillRect(0, 0, offscreen.width, offscreen.height);
      octx.drawImage(canvas, 0, 0, offscreen.width, offscreen.height);
      const jpegHigh = offscreen.toDataURL('image/jpeg', 0.82);
      if (jpegHigh.length <= MAX_DRAWING_DATA_URL_LENGTH) return jpegHigh;
      return offscreen.toDataURL('image/jpeg', 0.66);
    }
    return '';
  }, [checkCanvasHasInk]);

  const exportFlattenedWhitePng = useCallback((): string => {
    const canvas = canvasRef.current;
    if (!canvas) return '';
    const offscreen = document.createElement('canvas');
    offscreen.width = canvas.width;
    offscreen.height = canvas.height;
    const octx = offscreen.getContext('2d');
    if (!octx) return '';

    octx.fillStyle = '#FFFFFF';
    octx.fillRect(0, 0, offscreen.width, offscreen.height);
    octx.drawImage(canvas, 0, 0);
    return offscreen.toDataURL('image/png');
  }, []);

  const emitDrawing = useCallback(() => {
    const url = exportTransparentOrCompactDataUrl();
    lastEmittedUrlRef.current = url;
    setHasInk(Boolean(url));
    onDrawingChange(url);
  }, [exportTransparentOrCompactDataUrl, onDrawingChange]);

  const resizeCanvasPreservingInk = useCallback(
    (nextHeight: number, recordInHistory = true, scrollIntoView = false) => {
      const clamped = Math.max(BASE_CANVAS_HEIGHT, Math.min(MAX_CANVAS_HEIGHT, Math.round(nextHeight)));
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d', { willReadFrequently: true });
      if (!canvas || !ctx) return;
      if (canvas.height === clamped) return;

      // Capture existing drawing into an offscreen buffer before changing height
      const buffer = document.createElement('canvas');
      buffer.width = canvas.width;
      buffer.height = canvas.height;
      const bctx = buffer.getContext('2d');
      bctx?.drawImage(canvas, 0, 0);

      canvas.height = clamped;
      canvasHeightRef.current = clamped;
      setCanvasHeight(clamped);

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(buffer, 0, 0);

      if (recordInHistory) {
        pushSnapshot();
      }
      if (hasInk || checkCanvasHasInk()) {
        emitDrawing();
      }
      if (scrollIntoView) {
        requestAnimationFrame(() => {
          bottomBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
    },
    [checkCanvasHasInk, emitDrawing, hasInk, pushSnapshot]
  );

  const handleExtendPad = useCallback(
    (scrollIntoView = true) => {
      const next = Math.min(MAX_CANVAS_HEIGHT, canvasHeightRef.current + EXTEND_STEP_HEIGHT);
      resizeCanvasPreservingInk(next, true, scrollIntoView);
    },
    [resizeCanvasPreservingInk]
  );

  const handleTrimUnusedSpace = useCallback(() => {
    const lowestY = findLowestInkY();
    const targetHeight = Math.max(
      BASE_CANVAS_HEIGHT,
      Math.min(MAX_CANVAS_HEIGHT, Math.ceil((lowestY + 220) / 100) * 100)
    );
    resizeCanvasPreservingInk(targetHeight, true, false);
  }, [findLowestInkY, resizeCanvasPreservingInk]);

  // Load initial image whenever switching to a different note
  useEffect(() => {
    if (loadedNoteIdRef.current === noteId && initialImageDataUrl === lastEmittedUrlRef.current) {
      return;
    }
    loadedNoteIdRef.current = noteId;
    lastEmittedUrlRef.current = initialImageDataUrl;
    setConfirmClear(false);

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return;

    if (!initialImageDataUrl) {
      canvas.height = BASE_CANVAS_HEIGHT;
      canvasHeightRef.current = BASE_CANVAS_HEIGHT;
      setCanvasHeight(BASE_CANVAS_HEIGHT);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      historyRef.current = [
        {
          width: canvas.width,
          height: canvas.height,
          imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
        },
      ];
      historyIdxRef.current = 0;
      setHasInk(false);
      updateHistoryFlags();
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const ratio = img.naturalWidth > 0 ? img.naturalHeight / img.naturalWidth : BASE_CANVAS_HEIGHT / CANVAS_WIDTH;
      const restoredHeight = Math.max(
        BASE_CANVAS_HEIGHT,
        Math.min(MAX_CANVAS_HEIGHT, Math.round(CANVAS_WIDTH * ratio))
      );
      canvas.height = restoredHeight;
      canvasHeightRef.current = restoredHeight;
      setCanvasHeight(restoredHeight);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      historyRef.current = [
        {
          width: canvas.width,
          height: canvas.height,
          imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
        },
      ];
      historyIdxRef.current = 0;
      setHasInk(true);
      updateHistoryFlags();
    };
    img.onerror = () => {
      if (cancelled) return;
      canvas.height = BASE_CANVAS_HEIGHT;
      canvasHeightRef.current = BASE_CANVAS_HEIGHT;
      setCanvasHeight(BASE_CANVAS_HEIGHT);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      historyRef.current = [
        {
          width: canvas.width,
          height: canvas.height,
          imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
        },
      ];
      historyIdxRef.current = 0;
      setHasInk(false);
      updateHistoryFlags();
    };
    img.src = initialImageDataUrl;

    return () => {
      cancelled = true;
    };
  }, [noteId, initialImageDataUrl, updateHistoryFlags]);

  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const computeEffectiveWidth = (e: React.PointerEvent<HTMLCanvasElement>): number => {
    if (tool === 'eraser') {
      return strokePx * 5.2;
    }
    if (tool === 'highlighter') {
      return strokePx * 4.5;
    }
    if (e.pointerType === 'pen' && e.pressure > 0) {
      const pressureFactor = Math.max(0.35, Math.min(1.85, e.pressure * 1.9));
      return strokePx * pressureFactor;
    }
    return strokePx;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (stylusOnly && e.pointerType === 'touch') {
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') {
      return;
    }
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return;

    e.preventDefault();
    setConfirmClear(false);
    setLastPointerType(e.pointerType);

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }

    isDrawingRef.current = true;
    activePointerIdRef.current = e.pointerId;
    const pt = getCanvasCoords(e);
    lastPointRef.current = pt;
    strokeMaxYRef.current = pt.y;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,1)';
    } else if (tool === 'highlighter') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = inkColor;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = inkColor;
    }
    const radius = Math.max(1, computeEffectiveWidth(e) / 2);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    if (stylusOnly && e.pointerType === 'touch') return;

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx || !lastPointRef.current) return;

    e.preventDefault();

    const events =
      typeof e.nativeEvent.getCoalescedEvents === 'function'
        ? e.nativeEvent.getCoalescedEvents()
        : [e.nativeEvent];

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else if (tool === 'highlighter') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = inkColor;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.strokeStyle = inkColor;
    }

    for (const ev of events) {
      const nextPt = {
        x: (ev.clientX - rect.left) * scaleX,
        y: (ev.clientY - rect.top) * scaleY,
      };
      if (nextPt.y > strokeMaxYRef.current) {
        strokeMaxYRef.current = nextPt.y;
      }
      const prev = lastPointRef.current;
      let width = strokePx;
      if (tool === 'eraser') width = strokePx * 5.2;
      else if (tool === 'highlighter') width = strokePx * 4.5;
      else if (ev.pointerType === 'pen' && ev.pressure > 0) {
        width = strokePx * Math.max(0.35, Math.min(1.85, ev.pressure * 1.9));
      }

      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(nextPt.x, nextPt.y);
      ctx.stroke();
      lastPointRef.current = nextPt;
    }

    ctx.restore();
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    lastPointRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }

    // Auto-extend pad smoothly when writing near the bottom edge
    if (
      autoExtend &&
      tool !== 'eraser' &&
      canvasHeightRef.current < MAX_CANVAS_HEIGHT &&
      strokeMaxYRef.current >= canvasHeightRef.current - AUTO_EXTEND_BOTTOM_MARGIN_PX
    ) {
      const nextHeight = Math.min(MAX_CANVAS_HEIGHT, canvasHeightRef.current + EXTEND_STEP_HEIGHT);
      resizeCanvasPreservingInk(nextHeight, true, false);
      return;
    }

    pushSnapshot();
    emitDrawing();
  };

  const restoreHistorySnapshot = (snap: CanvasHistorySnapshot) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return;
    if (canvas.height !== snap.height) {
      canvas.height = snap.height;
      canvasHeightRef.current = snap.height;
      setCanvasHeight(snap.height);
    }
    ctx.putImageData(snap.imageData, 0, 0);
    updateHistoryFlags();
    emitDrawing();
  };

  const handleUndo = () => {
    if (historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    restoreHistorySnapshot(historyRef.current[historyIdxRef.current]);
  };

  const handleRedo = () => {
    if (historyIdxRef.current >= historyRef.current.length - 1) return;
    historyIdxRef.current += 1;
    restoreHistorySnapshot(historyRef.current[historyIdxRef.current]);
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return;
    canvas.height = BASE_CANVAS_HEIGHT;
    canvasHeightRef.current = BASE_CANVAS_HEIGHT;
    setCanvasHeight(BASE_CANVAS_HEIGHT);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pushSnapshot();
    setConfirmClear(false);
    emitDrawing();
  };

  const handleDownloadPng = () => {
    const flatUrl = exportFlattenedWhitePng();
    if (!flatUrl) return;
    const anchor = document.createElement('a');
    anchor.href = flatUrl;
    anchor.download = `field-note-sketch-${noteId}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleRunHandwritingOcr = async () => {
    if (!onConvertHandwriting) return;
    const flatUrl = exportFlattenedWhitePng();
    if (!flatUrl) return;
    await onConvertHandwriting(flatUrl);
  };

  const pageFactor = (canvasHeight / BASE_CANVAS_HEIGHT).toFixed(1);
  const canExtendMore = canvasHeight < MAX_CANVAS_HEIGHT;
  const isExtended = canvasHeight > BASE_CANVAS_HEIGHT;

  return (
    <div className="flex flex-col bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
      {/* Digital Pen & Stylus Toolbar */}
      <div className="bg-[#F8F9FC] border-b border-[#D9DDEC] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tool Selector */}
          <div className="inline-flex items-center p-0.5 rounded bg-white border border-[#D9DDEC]">
            <button
              type="button"
              onClick={() => setTool('pen')}
              className={`h-7 px-2.5 rounded text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                tool === 'pen' ? 'bg-[#2F3B69] text-white' : 'text-[#434E72] hover:text-[#1B2340]'
              }`}
              title="Pressure-sensitive digital pen"
            >
              <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pen</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('highlighter')}
              className={`h-7 px-2.5 rounded text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                tool === 'highlighter'
                  ? 'bg-[#D97706] text-white'
                  : 'text-[#434E72] hover:text-[#1B2340]'
              }`}
              title="Semi-transparent highlighter"
            >
              <Highlighter className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Highlight</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('eraser')}
              className={`h-7 px-2.5 rounded text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                tool === 'eraser'
                  ? 'bg-[#475569] text-white'
                  : 'text-[#434E72] hover:text-[#1B2340]'
              }`}
              title="Eraser (erases ink only, keeps ruled/grid paper)"
            >
              <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Eraser</span>
            </button>
          </div>

          {/* Ink Colors */}
          <div className="inline-flex items-center gap-1 px-2 h-8 rounded bg-white border border-[#D9DDEC]">
            {INK_COLORS.map((color) => {
              const selected = inkColor === color.value && tool !== 'eraser';
              return (
                <button
                  key={color.id}
                  type="button"
                  onClick={() => {
                    setInkColor(color.value);
                    if (tool === 'eraser') setTool('pen');
                  }}
                  aria-label={color.label}
                  title={color.label}
                  className={`w-5 h-5 rounded-full border transition-transform ${
                    selected
                      ? 'scale-110 ring-2 ring-offset-1 ring-[#2F3B69] border-white'
                      : 'border-black/15 hover:scale-105'
                  }`}
                  style={{ backgroundColor: color.value }}
                />
              );
            })}
          </div>

          {/* Stroke Width */}
          <div className="inline-flex items-center p-0.5 rounded bg-white border border-[#D9DDEC]">
            {STROKE_SIZES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStrokePx(s.px)}
                className={`h-7 px-2 rounded text-[11px] font-semibold transition-colors ${
                  strokePx === s.px
                    ? 'bg-[#ECEDF7] text-[#2F3B69]'
                    : 'text-[#5E698E] hover:text-[#1B2340]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Paper Background */}
          <select
            aria-label="Paper style"
            value={paperStyle}
            onChange={(e) => onPaperStyleChange(e.target.value as NotePaperStyle)}
            className="h-8 px-2 rounded border border-[#D9DDEC] bg-white text-[11px] font-semibold text-[#1B2340]"
          >
            <option value="ruled">Ruled Paper</option>
            <option value="grid">Grid Paper</option>
            <option value="dot">Dot Grid</option>
            <option value="blank">Blank White</option>
          </select>

          {/* Palm Rejection Toggle */}
          <button
            type="button"
            onClick={() => setStylusOnly((v) => !v)}
            className={`h-8 px-2.5 rounded border text-[11px] font-semibold transition-colors whitespace-nowrap ${
              stylusOnly
                ? 'bg-[#2F3B69] border-[#2F3B69] text-white'
                : 'bg-white border-[#D9DDEC] text-[#434E72] hover:bg-[#ECEDF7]'
            }`}
            title="Ignore finger/palm touch and accept only digital stylus / pen & mouse input"
          >
            {stylusOnly ? 'Stylus Only: ON' : 'Palm Reject: OFF'}
          </button>

          {/* Auto-Extend Toggle */}
          <button
            type="button"
            onClick={() => setAutoExtend((v) => !v)}
            className={`h-8 px-2.5 rounded border text-[11px] font-semibold transition-colors whitespace-nowrap ${
              autoExtend
                ? 'bg-[#ECEDF7] border-[#C2C8DF] text-[#2F3B69]'
                : 'bg-white border-[#D9DDEC] text-[#434E72] hover:bg-[#ECEDF7]'
            }`}
            title="Automatically extend the writing pad when you draw near the bottom edge"
          >
            {autoExtend ? 'Auto-Extend: ON' : 'Auto-Extend: OFF'}
          </button>
        </div>

        {/* Right Actions: Extend, Trim, Undo/Redo, Clear, PNG, Handwriting-to-Text */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!canExtendMore}
            onClick={() => handleExtendPad(true)}
            title="Add more vertical writing space to the handwriting pad"
            className="h-8 px-2.5 rounded border border-[#C2C8DF] bg-[#ECEDF7] hover:bg-[#DFE3F3] disabled:opacity-40 text-[#2F3B69] inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Extend Pad</span>
          </button>

          {isExtended && (
            <>
              <button
                type="button"
                onClick={handleTrimUnusedSpace}
                title="Trim unused blank space at the bottom while keeping all ink"
                className="h-8 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] text-[#434E72] text-[11px] font-semibold whitespace-nowrap"
              >
                Trim Blank
              </button>
              <button
                type="button"
                onClick={() => setCompactScrollView((v) => !v)}
                title={
                  compactScrollView
                    ? 'Show full extended pad height inline'
                    : 'Keep pad in a scrollable box'
                }
                className="h-8 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] text-[#434E72] inline-flex items-center gap-1 text-[11px] font-semibold"
              >
                {compactScrollView ? (
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {compactScrollView ? 'Full Sheet' : 'Scroll Box'}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={!canUndo}
            onClick={handleUndo}
            title="Undo stroke"
            className="h-8 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] disabled:opacity-40 text-[#1B2340] inline-flex items-center gap-1 text-[11px] font-semibold"
          >
            <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Undo</span>
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={handleRedo}
            title="Redo stroke"
            className="h-8 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] disabled:opacity-40 text-[#1B2340] inline-flex items-center gap-1 text-[11px] font-semibold"
          >
            <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Redo</span>
          </button>

          {confirmClear ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={handleClearCanvas}
                className="h-8 px-2.5 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-[11px] font-semibold"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="h-8 px-2 rounded border border-[#D9DDEC] bg-white text-[#434E72] text-[11px] font-semibold"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!hasInk}
              onClick={() => setConfirmClear(true)}
              title="Clear drawing pad"
              className="h-8 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#B91C1C] disabled:opacity-40 text-[#434E72] inline-flex items-center gap-1 text-[11px] font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}

          <button
            type="button"
            disabled={!hasInk}
            onClick={handleDownloadPng}
            title="Download sketch as PNG"
            className="h-8 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] disabled:opacity-40 text-[#1B2340] inline-flex items-center gap-1 text-[11px] font-semibold"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">PNG</span>
          </button>

          {onConvertHandwriting && (
            <button
              type="button"
              disabled={!hasInk || convertingHandwriting}
              onClick={() => void handleRunHandwritingOcr()}
              className="h-8 px-2.5 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              title="Read your digital pen handwriting and convert it into editable text"
            >
              {convertingHandwriting ? (
                <Sparkles className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
              ) : (
                <ScanText className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{convertingHandwriting ? 'Reading…' : 'Handwriting → Text'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Extendable Drawing Surface */}
      <div
        className={
          compactScrollView
            ? 'max-h-[540px] overflow-y-auto border-b border-[#E5E8F3]'
            : 'w-full overflow-visible'
        }
      >
        <div
          className="relative w-full select-none"
          style={{
            ...getPaperBackgroundStyle(paperStyle),
            aspectRatio: `${CANVAS_WIDTH} / ${canvasHeight}`,
            minHeight: `${Math.round((canvasHeight / BASE_CANVAS_HEIGHT) * 340)}px`,
          }}
        >
          <canvas
            ref={canvasRef}
            width={CANVAS_WIDTH}
            height={BASE_CANVAS_HEIGHT}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            className={`w-full h-full block touch-none ${
              tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair'
            }`}
          />

          {!hasInk && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
              <div className="bg-white/85 border border-[#D9DDEC] rounded-md px-4 py-3 text-xs text-[#5E698E] max-w-sm">
                <p className="font-semibold text-[#1B2340]">
                  Write or sketch here with a digital pen, mouse, or touch
                </p>
                <p className="mt-1 text-[11px]">
                  Pad automatically extends as you write near the bottom, or tap{' '}
                  <strong className="text-[#2F3B69]">Extend Pad</strong> anytime for more room.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Extend & Status Bar */}
      <div
        ref={bottomBarRef}
        className="bg-[#F8F9FC] border-t border-[#E5E8F3] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5E698E]"
      >
        <span>
          {lastPointerType === 'pen'
            ? 'Digital stylus detected · Pressure sensitivity active'
            : stylusOnly
            ? 'Palm rejection active · Accepting stylus & mouse only'
            : 'Ready for digital pen, mouse, or finger drawing'}
          <span className="mx-1.5" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-[#1B2340]">
            {pageFactor}× sheet ({CANVAS_WIDTH}×{canvasHeight}px)
          </span>
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!canExtendMore}
            onClick={() => handleExtendPad(true)}
            className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] disabled:opacity-45 text-[#2F3B69] font-semibold inline-flex items-center gap-1"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{canExtendMore ? 'Add More Writing Space' : 'Max Sheet Height Reached'}</span>
          </button>
          <span>{hasInk ? 'Saved with note' : 'Empty pad'}</span>
        </div>
      </div>
    </div>
  );
};
