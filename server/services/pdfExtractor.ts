import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface PdfExtractionResult {
  text: string;
  pageCount: number;
  hasExtractedText: boolean;
}

const MAX_EXTRACTED_PDF_CHARS = 120_000;
const MAX_PDF_PAGES = 200;

interface PdfTextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
}

interface PdfJsLegacyModule {
  getDocument: (params: Record<string, unknown>) => {
    promise: Promise<{
      numPages: number;
      getPage: (pageNumber: number) => Promise<{
        getTextContent: () => Promise<{ items: PdfTextItemLike[] }>;
        cleanup?: () => void;
      }>;
      cleanup?: () => Promise<void>;
    }>;
    destroy: () => Promise<void>;
  };
}

let cachedPdfJsPromise: Promise<PdfJsLegacyModule> | null = null;

async function loadPdfJs(): Promise<PdfJsLegacyModule> {
  if (!cachedPdfJsPromise) {
    cachedPdfJsPromise = import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfJsLegacyModule>;
  }
  return cachedPdfJsPromise;
}

export function isPdfBufferOrName(fileName?: string, mimeType?: string, bytes?: Buffer): boolean {
  if (mimeType && mimeType.toLowerCase().includes('pdf')) return true;
  if (fileName && path.extname(fileName).toLowerCase() === '.pdf') return true;
  if (bytes && bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') return true;
  return false;
}

/**
 * Extracts layout-aware text from PDF bytes using pdfjs-dist (supports FlateDecode streams,
 * multi-page reports, Unicode text, and tabular NewBook exports).
 */
export async function extractPdfText(
  bytes: Buffer,
  fileName = 'document.pdf'
): Promise<PdfExtractionResult> {
  if (!bytes || bytes.length === 0) {
    return {
      text: `PDF file "${fileName}" is empty.`,
      pageCount: 0,
      hasExtractedText: false,
    };
  }

  let loadingTask: ReturnType<PdfJsLegacyModule['getDocument']> | null = null;

  try {
    const pdfjs = await loadPdfJs();
    const standardFontDataUrl =
      pathToFileURL(
        path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts')
      ).href + '/';

    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      standardFontDataUrl,
      verbosity: 0,
    });

    const doc = await loadingTask.promise;
    const totalPages = doc.numPages;
    const pagesToRead = Math.min(totalPages, MAX_PDF_PAGES);
    const pageSections: string[] = [];
    let totalChars = 0;

    for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
      if (totalChars >= MAX_EXTRACTED_PDF_CHARS) break;

      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const item of content.items) {
        const str = typeof item.str === 'string' ? item.str : '';
        const y = Array.isArray(item.transform) ? item.transform[5] : null;

        // Detect new visual row when Y-coordinate jumps significantly
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          if (currentLine.trim()) {
            lines.push(currentLine.trim());
          }
          currentLine = str;
        } else {
          if (currentLine && str && !currentLine.endsWith(' ') && !str.startsWith(' ')) {
            currentLine += ' ';
          }
          currentLine += str;
        }

        if (item.hasEOL) {
          if (currentLine.trim()) {
            lines.push(currentLine.trim());
          }
          currentLine = '';
        }

        if (y !== null) {
          lastY = y;
        }
      }

      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }

      page.cleanup?.();

      const pageText = lines.join('\n').trim();
      if (pageText) {
        const header = totalPages > 1 ? `--- Page ${pageNum} of ${totalPages} ---\n` : '';
        const block = `${header}${pageText}`;
        pageSections.push(block);
        totalChars += block.length;
      }
    }

    await loadingTask.destroy();
    loadingTask = null;

    const combined = pageSections.join('\n\n').slice(0, MAX_EXTRACTED_PDF_CHARS).trim();
    if (combined.length > 0) {
      return {
        text: combined,
        pageCount: totalPages,
        hasExtractedText: true,
      };
    }

    return {
      text: `PDF document "${fileName}" (${totalPages} page${totalPages === 1 ? '' : 's'}) contains no selectable embedded text (it may be a scanned image PDF). You can inspect the pages directly in the PDF Viewer.`,
      pageCount: totalPages,
      hasExtractedText: false,
    };
  } catch (err) {
    console.error(
      `[PdfExtractor] Failed to parse PDF "${fileName}":`,
      err instanceof Error ? err.message : err
    );
    return {
      text: `PDF file "${fileName}" saved (${Math.max(1, Math.round(bytes.length / 1024))} KB). Text extraction encountered a formatting or encryption issue, but the original PDF can still be opened or downloaded.`,
      pageCount: 0,
      hasExtractedText: false,
    };
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}
