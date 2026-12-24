import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Layers,
  Loader2,
  Maximize,
  Square,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { buildAuthHeaders } from '../services/authHeaders';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfDocumentViewerProps {
  fetchUrl: string;
  fileName?: string;
  onDownload?: () => void;
  className?: string;
}

interface PdfPageCanvasProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  showPageBadge: boolean;
  totalPages: number;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  doc,
  pageNumber,
  scale,
  showPageBadge,
  totalPages,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    const renderPage = async () => {
      setRendering(true);
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const outputViewport = page.getViewport({ scale: scale * dpr });

        canvas.width = Math.floor(outputViewport.width);
        canvas.height = Math.floor(outputViewport.height);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const task = page.render({
          canvasContext: ctx,
          viewport: outputViewport,
          canvas,
        });
        renderTask = task;
        await task.promise;
        if (!cancelled) {
          setRendering(false);
        }
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
          setRendering(false);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore cancel error
      }
    };
  }, [doc, pageNumber, scale]);

  return (
    <div className="flex flex-col items-center">
      {showPageBadge && (
        <div className="self-center mb-1.5 text-[11px] font-mono text-studio-ink-muted tabular-nums">
          Page {pageNumber} of {totalPages}
        </div>
      )}
      <div className="relative bg-studio-surface shadow-sm border border-studio-border rounded-xs overflow-hidden">
        {rendering && (
          <div className="absolute inset-0 bg-studio-surface/70 flex items-center justify-center z-10">
            <Loader2 className="w-4 h-4 text-studio-accent-ink animate-spin" aria-hidden="true" />
          </div>
        )}
        <canvas ref={canvasRef} className="block" />
      </div>
    </div>
  );
};

export const PdfDocumentViewer: React.FC<PdfDocumentViewerProps> = ({
  fetchUrl,
  fileName,
  onDownload,
  className = '',
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<'all' | 'single'>('all');
  const [fitWidth, setFitWidth] = useState(true);
  const [manualScale, setManualScale] = useState(1.1);
  const [computedScale, setComputedScale] = useState(1.0);
  const [firstPageWidth, setFirstPageWidth] = useState<number>(612);
  const [containerWidth, setContainerWidth] = useState<number>(680);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Measure viewer container width for crisp Fit-Width rendering
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 120) {
        setContainerWidth(el.clientWidth);
      }
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Load PDF bytes with authenticated headers
  useEffect(() => {
    let cancelled = false;
    let activeLoadingTask: ReturnType<typeof getDocument> | null = null;
    const controller = new AbortController();

    const loadPdf = async () => {
      setLoading(true);
      setError(null);
      setPdfDoc(null);
      setNumPages(0);
      setCurrentPage(1);

      try {
        const headers = await buildAuthHeaders();
        const res = await fetch(fetchUrl, {
          headers,
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Unable to load PDF file (HTTP ${res.status}).`);
        }

        const buf = await res.arrayBuffer();
        if (cancelled) return;

        const loadingTask = getDocument({ data: new Uint8Array(buf) });
        activeLoadingTask = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }

        const page1 = await doc.getPage(1);
        const baseViewport = page1.getViewport({ scale: 1 });
        if (!cancelled) {
          setFirstPageWidth(baseViewport.width || 612);
          setPdfDoc(doc);
          setNumPages(doc.numPages);
          setViewMode(doc.numPages <= 15 ? 'all' : 'single');
          setCurrentPage(1);
        }
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'AbortError') {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to render this PDF file. Try downloading the original file instead.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadPdf();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeLoadingTask) {
        void activeLoadingTask.destroy();
      }
    };
  }, [fetchUrl]);

  // Compute effective render scale
  useEffect(() => {
    if (fitWidth) {
      const available = Math.max(260, containerWidth - 40);
      const fit = Math.min(2.2, Math.max(0.55, available / firstPageWidth));
      setComputedScale(Number(fit.toFixed(2)));
    } else {
      setComputedScale(manualScale);
    }
  }, [containerWidth, firstPageWidth, fitWidth, manualScale]);

  const handleZoomIn = () => {
    setFitWidth(false);
    setManualScale((prev) => Math.min(2.5, Number(((fitWidth ? computedScale : prev) + 0.2).toFixed(2))));
  };

  const handleZoomOut = () => {
    setFitWidth(false);
    setManualScale((prev) => Math.max(0.5, Number(((fitWidth ? computedScale : prev) - 0.2).toFixed(2))));
  };

  const pagesToRender =
    viewMode === 'single'
      ? [Math.min(Math.max(1, currentPage), Math.max(1, numPages))]
      : Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <div className={`flex flex-col min-h-0 bg-studio-muted ${className}`}>
      {/* PDF Viewer Toolbar */}
      <div className="px-3 py-2 bg-studio-muted/60 border-b border-studio-border flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileText className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
          <span className="font-semibold text-studio-ink truncate max-w-[200px]">
            {fileName ?? 'PDF Document'}
          </span>
          {numPages > 0 && (
            <span className="text-[11px] font-mono text-studio-ink-muted tabular-nums shrink-0">
              ({numPages} {numPages === 1 ? 'page' : 'pages'})
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Page mode switcher for multi-page PDFs */}
          {numPages > 1 && (
            <div className="inline-flex rounded border border-studio-border-strong bg-studio-surface p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('all')}
                title="Scroll all pages"
                className={`h-6 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  viewMode === 'all'
                    ? 'bg-studio-accent text-white'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <Layers className="w-3 h-3" aria-hidden="true" />
                <span>All</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('single')}
                title="View one page at a time"
                className={`h-6 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  viewMode === 'single'
                    ? 'bg-studio-accent text-white'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <Square className="w-3 h-3" aria-hidden="true" />
                <span>Single</span>
              </button>
            </div>
          )}

          {/* Single-page prev / next */}
          {viewMode === 'single' && numPages > 1 && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="h-7 w-7 inline-flex items-center justify-center rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="text-[11px] font-mono text-studio-ink px-1 tabular-nums whitespace-nowrap">
                {currentPage} / {numPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= numPages}
                onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                aria-label="Next page"
                className="h-7 w-7 inline-flex items-center justify-center rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Zoom Controls */}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={handleZoomOut}
              aria-label="Zoom out"
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setFitWidth(true)}
              title="Fit PDF width to panel"
              className={`h-7 px-2 rounded border text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 ${
                fitWidth
                  ? 'border-studio-accent bg-studio-accent-tint text-studio-accent-ink font-semibold'
                  : 'border-studio-border-strong bg-studio-surface text-studio-ink hover:bg-studio-muted'
              }`}
            >
              {fitWidth ? 'Fit' : `${Math.round(computedScale * 100)}%`}
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              aria-label="Zoom in"
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {!fitWidth && (
              <button
                type="button"
                onClick={() => setFitWidth(true)}
                aria-label="Reset zoom to fit width"
                title="Fit width"
                className="h-7 w-7 inline-flex items-center justify-center rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary"
              >
                <Maximize className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {onDownload && (
            <button
              type="button"
              onClick={onDownload}
              className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Rendered PDF Pages Scroll Area */}
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-0 overflow-auto p-4 space-y-4"
      >
        {loading && (
          <div className="flex flex-col items-center justify-center py-12 text-xs text-studio-ink-secondary gap-2">
            <Loader2 className="w-5 h-5 text-studio-accent-ink animate-spin" aria-hidden="true" />
            <span>Rendering PDF document...</span>
          </div>
        )}

        {!loading && error && (
          <div className="max-w-md mx-auto p-4 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-400 space-y-2 text-center">
            <div className="font-semibold">Unable to display PDF preview</div>
            <p>{error}</p>
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="h-8 px-3 rounded bg-studio-accent text-white font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download original PDF</span>
              </button>
            )}
          </div>
        )}

        {!loading && !error && pdfDoc && numPages > 0 && (
          <div className="flex flex-col items-center gap-4">
            {pagesToRender.map((pageNum) => (
              <PdfPageCanvas
                key={`${fetchUrl}-${pageNum}`}
                doc={pdfDoc}
                pageNumber={pageNum}
                scale={computedScale}
                showPageBadge={viewMode === 'all' && numPages > 1}
                totalPages={numPages}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
