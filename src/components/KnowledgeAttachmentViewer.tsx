import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { buildAuthHeaders } from '../services/authHeaders';
import { getKnowledgeFormatInfo, knowledgeService } from '../services/knowledgeService';
import type {
  KnowledgeDocumentBlock,
  KnowledgeFilePreview,
  KnowledgeSource,
} from '../types/hba';
import { PdfDocumentViewer } from './PdfDocumentViewer';

interface KnowledgeAttachmentViewerProps {
  source: KnowledgeSource;
  userId: string;
  propertyId: string;
  onDownloadOriginal?: () => void;
  className?: string;
  isFullModal?: boolean;
}

const IMAGE_ZOOM_STEPS = ['fit', '100', '150', '200'] as const;
type ImageZoomStep = (typeof IMAGE_ZOOM_STEPS)[number];

const IMAGE_ZOOM_CLASSES: Record<ImageZoomStep, string> = {
  fit: 'max-w-full max-h-full w-auto h-auto object-contain',
  '100': 'max-w-none w-auto h-auto',
  '150': 'max-w-none w-[150%] h-auto',
  '200': 'max-w-none w-[200%] h-auto',
};

function formatFileSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isLikelyNumericValue(cell: string): boolean {
  const trimmed = cell.trim();
  if (!trimmed) return false;
  return /^[($+-]?\d[\d,.%$)]*$/.test(trimmed);
}

const StructuredBlocksRenderer: React.FC<{
  blocks: KnowledgeDocumentBlock[];
}> = ({ blocks }) => {
  return (
    <div className="space-y-3 text-xs text-[#273257] leading-relaxed">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          const level = block.level ?? 2;
          if (level === 1) {
            return (
              <h3
                key={idx}
                className="text-base font-bold text-[#1B2340] pt-2 first:pt-0 border-b border-[#E5E8F3] pb-1"
              >
                {block.text}
              </h3>
            );
          }
          if (level === 2) {
            return (
              <h4 key={idx} className="text-sm font-bold text-[#1B2340] pt-1.5 first:pt-0">
                {block.text}
              </h4>
            );
          }
          return (
            <h5 key={idx} className="text-xs font-bold text-[#1B2340] pt-1 first:pt-0">
              {block.text}
            </h5>
          );
        }

        if (block.type === 'list' && block.items && block.items.length > 0) {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1 text-[#273257]">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>{item}</li>
              ))}
            </ul>
          );
        }

        if (block.type === 'code') {
          return (
            <pre
              key={idx}
              className="p-3 rounded border border-[#D9DDEC] bg-[#F4F5FA] font-mono text-[11px] text-[#1B2340] overflow-x-auto whitespace-pre-wrap"
            >
              {block.text}
            </pre>
          );
        }

        if (block.type === 'table' && block.headers && block.rows) {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded border border-[#D9DDEC] bg-white my-2"
            >
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="bg-[#F4F5FA] border-b border-[#D9DDEC] text-[11px] text-[#434E72]">
                    {block.headers.map((h, hIdx) => (
                      <th key={hIdx} className="py-2 px-2.5 font-semibold whitespace-nowrap">
                        {h || `Col ${hIdx + 1}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E8F3]">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[#F8F9FC]">
                      {block.headers!.map((_, cIdx) => {
                        const val = row[cIdx] ?? '';
                        return (
                          <td
                            key={cIdx}
                            className={`py-1.5 px-2.5 align-top ${
                              isLikelyNumericValue(val)
                                ? 'text-right font-mono text-[#1B2340]'
                                : 'text-[#273257]'
                            }`}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-wrap leading-relaxed">
            {block.text}
          </p>
        );
      })}
    </div>
  );
};

export const KnowledgeAttachmentViewer: React.FC<KnowledgeAttachmentViewerProps> = ({
  source,
  userId,
  propertyId,
  onDownloadOriginal,
  className = '',
  isFullModal = false,
}) => {
  const formatInfo = useMemo(() => getKnowledgeFormatInfo(source), [source]);

  const fileFetchUrl = useMemo(() => {
    if (!source.hasOriginalFile) return null;
    return knowledgeService.getFileUrl({
      userId,
      propertyId,
      sourceId: source.id,
    });
  }, [source.hasOriginalFile, source.id, userId, propertyId]);

  // Image state (when formatInfo.kind === 'image')
  const [imageObjectUrl, setImageObjectUrl] = useState<string | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{ w: number; h: number } | null>(null);
  const [imageZoom, setImageZoom] = useState<ImageZoomStep>('fit');

  // Structured preview state (for spreadsheets, Word docs, RTF, HTML, and text)
  const [preview, setPreview] = useState<KnowledgeFilePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [sheetSearch, setSheetSearch] = useState('');

  // Load authenticated image blob when viewing an image source
  useEffect(() => {
    if (formatInfo.kind !== 'image' || !fileFetchUrl) {
      setImageObjectUrl(null);
      setImageError(null);
      setImageDimensions(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    const controller = new AbortController();

    const loadImage = async () => {
      setImageLoading(true);
      setImageError(null);
      setImageDimensions(null);
      setImageZoom('fit');

      try {
        const headers = await buildAuthHeaders();
        const res = await fetch(fileFetchUrl, {
          headers,
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Unable to load attached image (HTTP ${res.status}).`);
        }
        const blob = await res.blob();
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setImageObjectUrl(createdUrl);
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'AbortError') {
          setImageError(
            err instanceof Error ? err.message : 'Unable to render attached image.'
          );
        }
      } finally {
        if (!cancelled) {
          setImageLoading(false);
        }
      }
    };

    void loadImage();

    return () => {
      cancelled = true;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [formatInfo.kind, fileFetchUrl]);

  // Load structured preview when viewing spreadsheet / word / text (or PDF without binary file)
  useEffect(() => {
    const needsStructuredPreview =
      formatInfo.kind === 'spreadsheet' ||
      formatInfo.kind === 'word' ||
      formatInfo.kind === 'text' ||
      (formatInfo.kind === 'pdf' && !fileFetchUrl);

    if (!needsStructuredPreview) {
      setPreview(null);
      setPreviewError(null);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    setActiveSheetIdx(0);
    setSheetSearch('');

    void knowledgeService
      .getPreview({
        userId,
        propertyId,
        sourceId: source.id,
      })
      .then((res) => {
        if (!cancelled) {
          setPreview(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(
            err instanceof Error ? err.message : 'Unable to load structured preview.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPreviewLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [formatInfo.kind, fileFetchUrl, propertyId, source.id, source.updatedAt, userId]);

  // 1. PDF Viewer
  if (formatInfo.kind === 'pdf' && fileFetchUrl) {
    return (
      <PdfDocumentViewer
        fetchUrl={fileFetchUrl}
        fileName={source.originalFileName ?? `${source.title}.pdf`}
        onDownload={onDownloadOriginal}
        className={className}
      />
    );
  }

  // 2. Image Viewer
  if (formatInfo.kind === 'image') {
    const stepIndex = IMAGE_ZOOM_STEPS.indexOf(imageZoom);
    const canZoomOut = stepIndex > 0;
    const canZoomIn = stepIndex < IMAGE_ZOOM_STEPS.length - 1;
    const fileSizeLabel = formatFileSize(source.fileSizeBytes);

    return (
      <div className={`flex flex-col min-h-0 bg-[#EEF0F7] ${className}`}>
        <div className="px-3 py-2 bg-[#F8F9FC] border-b border-[#D9DDEC] flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <ImageIcon className="w-3.5 h-3.5 text-[#2F3B69] shrink-0" aria-hidden="true" />
            <span className="font-semibold text-[#1B2340] truncate max-w-[200px]">
              {source.originalFileName ?? source.title}
            </span>
            <span className="text-[11px] font-mono text-[#5E698E] tabular-nums shrink-0">
              {formatInfo.badge}
              {imageDimensions ? ` · ${imageDimensions.w}×${imageDimensions.h}` : ''}
              {fileSizeLabel ? ` · ${fileSizeLabel}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!canZoomOut}
              onClick={() =>
                setImageZoom(IMAGE_ZOOM_STEPS[Math.max(0, stepIndex - 1)])
              }
              aria-label="Zoom out image"
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[#1B2340] disabled:opacity-40"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setImageZoom('fit')}
              title="Fit image to viewer"
              className={`h-7 px-2 rounded border text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 ${
                imageZoom === 'fit'
                  ? 'border-[#2F3B69] bg-[#ECEDF7] text-[#2F3B69] font-semibold'
                  : 'border-[#C2C8DF] bg-white text-[#1B2340] hover:bg-[#ECEDF7]'
              }`}
            >
              {imageZoom === 'fit' ? 'Fit' : `${imageZoom}%`}
            </button>
            <button
              type="button"
              disabled={!canZoomIn}
              onClick={() =>
                setImageZoom(
                  IMAGE_ZOOM_STEPS[Math.min(IMAGE_ZOOM_STEPS.length - 1, stepIndex + 1)]
                )
              }
              aria-label="Zoom in image"
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[#1B2340] disabled:opacity-40"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {imageZoom !== 'fit' && (
              <button
                type="button"
                onClick={() => setImageZoom('fit')}
                aria-label="Reset image zoom"
                className="h-7 w-7 inline-flex items-center justify-center rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[#434E72]"
              >
                <Maximize className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            {source.hasOriginalFile && onDownloadOriginal && (
              <button
                type="button"
                onClick={onDownloadOriginal}
                className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[#2F3B69] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{formatInfo.badge}</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-4 flex items-center justify-center">
          {imageLoading ? (
            <div className="flex flex-col items-center justify-center py-10 text-xs text-[#434E72] gap-2">
              <Loader2 className="w-5 h-5 text-[#2F3B69] animate-spin" aria-hidden="true" />
              <span>Loading image preview…</span>
            </div>
          ) : imageError || !imageObjectUrl ? (
            <div className="max-w-md mx-auto p-5 rounded border border-[#D9DDEC] bg-white text-center space-y-2 text-xs">
              <div className="w-10 h-10 mx-auto rounded bg-[#ECEDF7] text-[#2F3B69] flex items-center justify-center">
                <ImageIcon className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="font-semibold text-[#1B2340]">{source.title}</div>
              <p className="text-[#5E698E]">
                {imageError ?? 'Original image binary is not attached on this server.'}
              </p>
              {source.contentText && (
                <p className="text-[#434E72]">
                  Switch to <strong>Extracted Text</strong> to read the indexed OCR content.
                </p>
              )}
            </div>
          ) : (
            <img
              src={imageObjectUrl}
              alt={source.title}
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                const target = e.currentTarget;
                if (target.naturalWidth && target.naturalHeight) {
                  setImageDimensions({
                    w: target.naturalWidth,
                    h: target.naturalHeight,
                  });
                }
              }}
              onError={() => setImageError('Browser could not decode this image format.')}
              className={`rounded border border-[#D9DDEC] bg-white ${IMAGE_ZOOM_CLASSES[imageZoom]}`}
            />
          )}
        </div>
      </div>
    );
  }

  // 3. Spreadsheet Viewer (.xlsx, .xls, .csv, .tsv)
  const sheets = preview?.sheets ?? [];
  if (formatInfo.kind === 'spreadsheet' || (sheets.length > 0 && formatInfo.kind !== 'word')) {
    const safeIdx = Math.min(activeSheetIdx, Math.max(0, sheets.length - 1));
    const currentSheet = sheets[safeIdx];
    const queryLower = sheetSearch.trim().toLowerCase();
    const filteredRows = currentSheet
      ? queryLower
        ? currentSheet.rows.filter((row) =>
            row.some((cell) => cell.toLowerCase().includes(queryLower))
          )
        : currentSheet.rows
      : [];
    const fileSizeLabel = formatFileSize(preview?.fileSizeBytes ?? source.fileSizeBytes);

    return (
      <div className={`flex flex-col min-h-0 bg-white ${className}`}>
        <div className="px-3 py-2 bg-[#F8F9FC] border-b border-[#D9DDEC] flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D] shrink-0" aria-hidden="true" />
            <span className="font-semibold text-[#1B2340] truncate max-w-[200px]">
              {source.originalFileName ?? source.title}
            </span>
            <span className="text-[11px] font-mono text-[#5E698E] tabular-nums shrink-0">
              {formatInfo.badge}
              {sheets.length > 0 ? ` · ${sheets.length} ${sheets.length === 1 ? 'sheet' : 'sheets'}` : ''}
              {currentSheet ? ` · ${currentSheet.totalRows.toLocaleString()} rows` : ''}
              {fileSizeLabel ? ` · ${fileSizeLabel}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {currentSheet && (
              <div className="relative">
                <Search
                  className="w-3 h-3 text-[#5E698E] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={sheetSearch}
                  onChange={(e) => setSheetSearch(e.target.value)}
                  placeholder="Filter rows..."
                  aria-label="Filter spreadsheet rows"
                  className="h-7 w-32 sm:w-44 pl-6 pr-2 rounded border border-[#C2C8DF] bg-white text-[11px] text-[#1B2340]"
                />
              </div>
            )}
            {source.hasOriginalFile && onDownloadOriginal && (
              <button
                type="button"
                onClick={onDownloadOriginal}
                className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[#2F3B69] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{formatInfo.badge}</span>
              </button>
            )}
          </div>
        </div>

        {/* Worksheet Tabs */}
        {sheets.length > 1 && (
          <div className="px-3 py-1.5 bg-[#F4F5FA] border-b border-[#D9DDEC] flex items-center gap-1 overflow-x-auto shrink-0">
            {sheets.map((sheet, idx) => (
              <button
                key={`${sheet.name}-${idx}`}
                type="button"
                onClick={() => setActiveSheetIdx(idx)}
                className={`h-7 px-2.5 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  idx === safeIdx
                    ? 'bg-[#2F3B69] text-white'
                    : 'bg-white border border-[#D9DDEC] text-[#434E72] hover:text-[#1B2340]'
                }`}
              >
                {sheet.name} ({sheet.totalRows})
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto">
          {previewLoading ? (
            <div className="flex flex-col items-center justify-center py-10 text-xs text-[#434E72] gap-2">
              <Loader2 className="w-5 h-5 text-[#2F3B69] animate-spin" aria-hidden="true" />
              <span>Reading spreadsheet workbook…</span>
            </div>
          ) : previewError ? (
            <div className="p-4 text-xs text-[#B91C1C]">{previewError}</div>
          ) : !currentSheet ? (
            <div className="p-4 text-xs text-[#434E72] whitespace-pre-wrap">
              {source.contentText || source.summary}
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="sticky top-0 z-10">
                <tr className="bg-[#F4F5FA] border-b border-[#D9DDEC] text-[11px] text-[#434E72]">
                  <th className="py-2 px-2.5 font-mono font-semibold text-[#5E698E] w-10 text-right border-r border-[#E5E8F3]">
                    #
                  </th>
                  {currentSheet.headers.map((header, hIdx) => (
                    <th
                      key={hIdx}
                      className="py-2 px-2.5 font-semibold text-[#1B2340] whitespace-nowrap border-r border-[#E5E8F3] last:border-r-0"
                    >
                      {header || `Column ${hIdx + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E8F3]">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={currentSheet.headers.length + 1}
                      className="py-8 px-4 text-center text-xs text-[#5E698E]"
                    >
                      No rows matched &ldquo;{sheetSearch}&rdquo;.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[#F8F9FC]">
                      <td className="py-1.5 px-2.5 font-mono text-[11px] text-[#5E698E] text-right border-r border-[#E5E8F3] bg-[#FAFBFD]">
                        {rIdx + 1}
                      </td>
                      {currentSheet.headers.map((_, cIdx) => {
                        const val = row[cIdx] ?? '';
                        return (
                          <td
                            key={cIdx}
                            className={`py-1.5 px-2.5 align-top border-r border-[#F0F2F8] last:border-r-0 ${
                              isLikelyNumericValue(val)
                                ? 'text-right font-mono text-[#1B2340] whitespace-nowrap'
                                : 'text-[#273257] min-w-[110px] max-w-[320px]'
                            }`}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        {currentSheet &&
          (currentSheet.truncated || currentSheet.totalRows > currentSheet.rows.length) && (
            <div className="px-3 py-1.5 bg-[#F8F9FC] border-t border-[#E5E8F3] text-[11px] text-[#5E698E] tabular-nums shrink-0">
              Showing first {currentSheet.rows.length.toLocaleString()} of{' '}
              {currentSheet.totalRows.toLocaleString()} rows in preview. Download original{' '}
              {formatInfo.badge} for all rows.
            </div>
          )}
      </div>
    );
  }

  // 4. Structured Word / Rich Text / Markdown / Plain Text Viewer (.docx, .doc, .rtf, .html, .txt, .md)
  const blocks = preview?.blocks ?? [];
  const fileSizeLabel = formatFileSize(preview?.fileSizeBytes ?? source.fileSizeBytes);

  return (
    <div className={`flex flex-col min-h-0 bg-white ${className}`}>
      <div className="px-3 py-2 bg-[#F8F9FC] border-b border-[#D9DDEC] flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileText className="w-3.5 h-3.5 text-[#2F3B69] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[#1B2340] truncate max-w-[220px]">
            {source.originalFileName ?? source.title}
          </span>
          <span className="text-[11px] font-mono text-[#5E698E] tabular-nums shrink-0">
            {formatInfo.badge}
            {fileSizeLabel ? ` · ${fileSizeLabel}` : ''}
          </span>
        </div>

        {source.hasOriginalFile && onDownloadOriginal && (
          <button
            type="button"
            onClick={onDownloadOriginal}
            className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[#2F3B69] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{formatInfo.badge}</span>
          </button>
        )}
      </div>

      <div
        className={`flex-1 min-h-0 overflow-y-auto ${
          isFullModal ? 'p-6 max-w-4xl mx-auto w-full' : 'p-4'
        }`}
      >
        {previewLoading ? (
          <div className="flex flex-col items-center justify-center py-10 text-xs text-[#434E72] gap-2">
            <Loader2 className="w-5 h-5 text-[#2F3B69] animate-spin" aria-hidden="true" />
            <span>Formatting document view…</span>
          </div>
        ) : blocks.length > 0 ? (
          <StructuredBlocksRenderer blocks={blocks} />
        ) : (
          <div className="whitespace-pre-wrap font-sans text-xs text-[#273257] leading-relaxed">
            {source.contentText || source.summary}
          </div>
        )}
      </div>
    </div>
  );
};
