import path from 'node:path';
import { ThinkingLevel } from '@google/genai';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import type {
  KnowledgeDocumentBlock,
  KnowledgeFileFormatKind,
  KnowledgeFilePreview,
  KnowledgeSpreadsheetSheet,
} from '../../src/types/hba.ts';
import { getGeminiClient, isGeminiConfigured } from './geminiClient.ts';
import { extractPdfText, isPdfBufferOrName } from './pdfExtractor.ts';

export interface ExtractedUploadedFileResult {
  mimeType: string;
  formatKind: KnowledgeFileFormatKind;
  formatBadge: string;
  defaultSourceType: string;
  extractedText: string;
  summaryHint: string;
  pageCount?: number;
  sheetCount?: number;
  rowCount?: number;
  sheets?: KnowledgeSpreadsheetSheet[];
  blocks?: KnowledgeDocumentBlock[];
  isInlineMultimodalSupported: boolean;
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.rtf': 'application/rtf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.log': 'text/plain',
  '.json': 'application/json',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

const VISION_OCR_MODEL = 'gemini-4-hydrogen';
const MAX_VISION_OCR_BYTES = 8 * 1024 * 1024; // 8 MB

function hasZipSignature(bytes?: Buffer): boolean {
  return Boolean(
    bytes &&
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04
  );
}

function hasOle2Signature(bytes?: Buffer): boolean {
  return Boolean(
    bytes &&
      bytes.length >= 8 &&
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0 &&
      bytes[4] === 0xa1 &&
      bytes[5] === 0xb1 &&
      bytes[6] === 0x1a &&
      bytes[7] === 0xe1
  );
}

function detectImageSignatureMime(bytes?: Buffer): string | null {
  if (!bytes || bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  return null;
}

function decodeTextBufferWithBom(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return bytes.subarray(2).toString('utf16le').replace(/^\uFEFF/, '');
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      swapped[i - 2] = bytes[i + 1];
      swapped[i - 1] = bytes[i];
    }
    return swapped.toString('utf16le').replace(/^\uFEFF/, '');
  }
  return bytes.toString('utf-8').replace(/^\uFEFF/, '');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

export function classifyKnowledgeFormat(
  fileName?: string,
  mimeType?: string
): {
  formatKind: KnowledgeFileFormatKind;
  formatBadge: string;
  defaultSourceType: string;
} {
  const ext = path.extname(fileName || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();

  if (ext === '.pdf' || mime === 'application/pdf') {
    return { formatKind: 'pdf', formatBadge: 'PDF', defaultSourceType: 'PDF Document' };
  }
  if (
    ext === '.docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return { formatKind: 'word', formatBadge: 'DOCX', defaultSourceType: 'Word Document' };
  }
  if (ext === '.doc' || mime === 'application/msword') {
    return { formatKind: 'word', formatBadge: 'DOC', defaultSourceType: 'Word Document' };
  }
  if (ext === '.rtf' || mime === 'application/rtf' || mime === 'text/rtf') {
    return { formatKind: 'word', formatBadge: 'RTF', defaultSourceType: 'Rich Text Document' };
  }
  if (
    ext === '.xlsx' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return {
      formatKind: 'spreadsheet',
      formatBadge: 'XLSX',
      defaultSourceType: 'Excel Spreadsheet',
    };
  }
  if (ext === '.xls' || mime === 'application/vnd.ms-excel') {
    return {
      formatKind: 'spreadsheet',
      formatBadge: 'XLS',
      defaultSourceType: 'Excel Spreadsheet',
    };
  }
  if (ext === '.csv' || mime === 'text/csv') {
    return {
      formatKind: 'spreadsheet',
      formatBadge: 'CSV',
      defaultSourceType: 'CSV Spreadsheet',
    };
  }
  if (ext === '.tsv' || mime === 'text/tab-separated-values') {
    return {
      formatKind: 'spreadsheet',
      formatBadge: 'TSV',
      defaultSourceType: 'Tabular Data File',
    };
  }
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext)) {
    const imgBadge =
      ext === '.png' || mime === 'image/png'
        ? 'PNG'
        : ext === '.webp' || mime === 'image/webp'
        ? 'WEBP'
        : ext === '.gif' || mime === 'image/gif'
        ? 'GIF'
        : ext === '.bmp' || mime === 'image/bmp'
        ? 'BMP'
        : 'JPG';
    return {
      formatKind: 'image',
      formatBadge: imgBadge,
      defaultSourceType: 'Image Reference (OCR)',
    };
  }
  if (ext === '.json' || mime === 'application/json') {
    return { formatKind: 'text', formatBadge: 'JSON', defaultSourceType: 'JSON Reference' };
  }
  if (ext === '.md' || ext === '.markdown' || mime === 'text/markdown') {
    return { formatKind: 'text', formatBadge: 'MD', defaultSourceType: 'Markdown Document' };
  }
  if (ext === '.html' || ext === '.htm' || mime === 'text/html') {
    return { formatKind: 'word', formatBadge: 'HTML', defaultSourceType: 'HTML Document' };
  }
  return { formatKind: 'text', formatBadge: 'TXT', defaultSourceType: 'Text Document' };
}

export function inferNormalizedMimeType(
  fileName?: string,
  declaredMimeType?: string,
  bytes?: Buffer
): string {
  if (isPdfBufferOrName(fileName, declaredMimeType, bytes)) {
    return 'application/pdf';
  }
  const sigImageMime = detectImageSignatureMime(bytes);
  if (sigImageMime) {
    return sigImageMime;
  }
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext && EXTENSION_MIME_MAP[ext]) {
    return EXTENSION_MIME_MAP[ext];
  }
  const cleanDeclared = (declaredMimeType || '').split(';')[0].trim().toLowerCase();
  if (cleanDeclared && cleanDeclared !== 'application/octet-stream') {
    return cleanDeclared;
  }
  return 'application/octet-stream';
}

function formatCellValue(cellVal: ExcelJS.CellValue): string {
  if (cellVal === null || cellVal === undefined) return '';
  if (cellVal instanceof Date) {
    return cellVal.toISOString().slice(0, 10);
  }
  if (typeof cellVal === 'object') {
    if ('result' in cellVal && cellVal.result !== undefined && cellVal.result !== null) {
      if (cellVal.result instanceof Date) return cellVal.result.toISOString().slice(0, 10);
      if (typeof cellVal.result === 'number') {
        return Number.isInteger(cellVal.result)
          ? String(cellVal.result)
          : String(Math.round(cellVal.result * 100) / 100);
      }
      return String(cellVal.result).trim();
    }
    if ('richText' in cellVal && Array.isArray(cellVal.richText)) {
      return cellVal.richText.map((part) => part.text ?? '').join('').trim();
    }
    if ('text' in cellVal && typeof cellVal.text === 'string') {
      return cellVal.text.trim();
    }
    if ('formula' in cellVal && typeof cellVal.formula === 'string') {
      return `=${cellVal.formula}`;
    }
    return '';
  }
  if (typeof cellVal === 'number') {
    return Number.isInteger(cellVal) ? String(cellVal) : String(Math.round(cellVal * 100) / 100);
  }
  return String(cellVal).replace(/\r?\n/g, ' ').trim();
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function formatRowsAsMarkdownTable(headers: string[], rows: string[][], maxRows = 300): string {
  if (headers.length === 0 && rows.length === 0) return '';
  const colCount = Math.max(
    headers.length,
    ...rows.slice(0, maxRows).map((r) => r.length)
  );
  if (colCount === 0) return '';

  const normalizedHeaders = Array.from({ length: colCount }, (_, idx) => {
    const h = (headers[idx] ?? '').replace(/\|/g, '/').trim();
    return h || `Col ${idx + 1}`;
  });

  const sep = normalizedHeaders.map(() => '---');
  const lines: string[] = [
    `| ${normalizedHeaders.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
  ];

  const limited = rows.slice(0, maxRows);
  for (const row of limited) {
    const padded = Array.from({ length: colCount }, (_, idx) =>
      (row[idx] ?? '').replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim()
    );
    if (padded.some((c) => c.length > 0)) {
      lines.push(`| ${padded.join(' | ')} |`);
    }
  }

  if (rows.length > maxRows) {
    lines.push(`\n*(Showing first ${maxRows} of ${rows.length} rows)*`);
  }

  return lines.join('\n');
}

function stripInlineHtmlTags(fragment: string): string {
  return decodeHtmlEntities(
    fragment
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
  ).trim();
}

function parseHtmlTablesAndBlocks(html: string): {
  blocks: KnowledgeDocumentBlock[];
  sheets: KnowledgeSpreadsheetSheet[];
  plainText: string;
} {
  const cleanedSource = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');

  const blocks: KnowledgeDocumentBlock[] = [];
  const sheets: KnowledgeSpreadsheetSheet[] = [];
  const textParts: string[] = [];

  // Extract tables first with placeholders so document reading order is preserved
  const extractedTables: Array<{ headers: string[]; rows: string[][] }> = [];
  const tokenizedHtml = cleanedSource.replace(/<table[\s\S]*?<\/table>/gi, (tableHtml) => {
    const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
    const parsedRows: string[][] = [];
    for (const tr of rowMatches) {
      const cellMatches = tr.match(/<(th|td)\b[^>]*>[\s\S]*?<\/\1>/gi) ?? [];
      const rowVals = cellMatches.map((cell) => stripInlineHtmlTags(cell));
      if (rowVals.some((v) => v.length > 0)) {
        parsedRows.push(rowVals);
      }
    }
    if (parsedRows.length === 0) return '\n';
    const headers = parsedRows[0];
    const bodyRows = parsedRows.slice(1);
    const tableIdx = extractedTables.length;
    extractedTables.push({ headers, rows: bodyRows });
    sheets.push({
      name: `Table ${tableIdx + 1}`,
      headers,
      rows: bodyRows.slice(0, 500),
      totalRows: bodyRows.length,
    });
    return `\n<p>__HBA_TABLE_${tableIdx}__</p>\n`;
  });

  const blockRegex = /<(h[1-6]|p|ul|ol|blockquote|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  let matchedAny = false;

  while ((match = blockRegex.exec(tokenizedHtml)) !== null) {
    matchedAny = true;
    const tag = match[1].toLowerCase();
    const inner = match[2];

    const tablePlaceholder = inner.match(/__HBA_TABLE_(\d+)__/);
    if (tablePlaceholder) {
      const idx = Number.parseInt(tablePlaceholder[1], 10);
      const tbl = extractedTables[idx];
      if (tbl) {
        blocks.push({
          type: 'table',
          headers: tbl.headers,
          rows: tbl.rows.slice(0, 250),
        });
        const md = formatRowsAsMarkdownTable(tbl.headers, tbl.rows, 250);
        if (md) textParts.push(md);
      }
      continue;
    }

    if (tag.startsWith('h')) {
      const level = Number.parseInt(tag.slice(1), 10) || 2;
      const text = stripInlineHtmlTags(inner);
      if (text) {
        blocks.push({ type: 'heading', level, text });
        textParts.push(`${'#'.repeat(Math.min(level, 4))} ${text}`);
      }
    } else if (tag === 'ul' || tag === 'ol') {
      const liMatches = inner.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) ?? [];
      const items = liMatches.map((li) => stripInlineHtmlTags(li)).filter(Boolean);
      if (items.length > 0) {
        blocks.push({ type: 'list', items });
        textParts.push(items.map((item) => `- ${item}`).join('\n'));
      }
    } else {
      const text = stripInlineHtmlTags(inner);
      if (text) {
        blocks.push({ type: 'paragraph', text });
        textParts.push(text);
      }
    }
  }

  if (!matchedAny) {
    const fallbackText = decodeHtmlEntities(
      tokenizedHtml
        .replace(/<\/(p|div|tr|li|h1|h2|h3|h4|h5|h6|br)>/gi, '\n')
        .replace(/<\/(td|th)>/gi, ' | ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const finalFallback = fallbackText.replace(/__HBA_TABLE_(\d+)__/g, (_, num) => {
      const tbl = extractedTables[Number.parseInt(num, 10)];
      return tbl ? `\n${formatRowsAsMarkdownTable(tbl.headers, tbl.rows, 250)}\n` : '';
    });

    for (const tbl of extractedTables) {
      blocks.push({
        type: 'table',
        headers: tbl.headers,
        rows: tbl.rows.slice(0, 250),
      });
    }
    for (const para of finalFallback.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
      if (!para.startsWith('| ')) {
        blocks.push({ type: 'paragraph', text: para });
      }
    }
    return { blocks, sheets, plainText: finalFallback.trim() };
  }

  return {
    blocks,
    sheets,
    plainText: textParts.join('\n\n').trim(),
  };
}

/**
 * Clean RTF (.rtf or RTF-encoded .doc) parser preserving paragraphs, tabs, hex & Unicode escapes.
 */
function extractRtfText(rawRtf: string): string {
  const skipDestinations = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'header',
    'footer',
    'xmlnstbl',
    'themedata',
    'colorschememapping',
    'datastore',
    'latentstyles',
  ]);

  let out = '';
  let depth = 0;
  let skipAtDepth: number | null = null;
  let ucSkip = 1;

  for (let i = 0; i < rawRtf.length; i++) {
    const ch = rawRtf[i];
    if (ch === '{') {
      depth++;
      continue;
    }
    if (ch === '}') {
      if (skipAtDepth !== null && depth <= skipAtDepth) {
        skipAtDepth = null;
      }
      depth = Math.max(0, depth - 1);
      continue;
    }

    if (skipAtDepth !== null) {
      if (ch === '\\' && i + 1 < rawRtf.length && (rawRtf[i + 1] === '{' || rawRtf[i + 1] === '}' || rawRtf[i + 1] === '\\')) {
        i++;
      }
      continue;
    }

    if (ch === '\\') {
      if (i + 1 >= rawRtf.length) break;
      const next = rawRtf[i + 1];

      if (next === '*') {
        // Ignorable destination group {\*\...}
        skipAtDepth = depth;
        i++;
        continue;
      }
      if (next === '\\' || next === '{' || next === '}') {
        out += next;
        i++;
        continue;
      }
      if (next === '~') {
        out += ' ';
        i++;
        continue;
      }
      if (next === '-' || next === '_') {
        out += '-';
        i++;
        continue;
      }
      if (next === "'" && i + 3 < rawRtf.length) {
        const hex = rawRtf.slice(i + 2, i + 4);
        const code = Number.parseInt(hex, 16);
        if (Number.isFinite(code)) {
          out += String.fromCharCode(code);
        }
        i += 3;
        continue;
      }
      if (next === '\n' || next === '\r') {
        out += '\n';
        i++;
        continue;
      }

      // Control word \wordN
      let j = i + 1;
      while (j < rawRtf.length && /[a-zA-Z]/.test(rawRtf[j])) j++;
      const word = rawRtf.slice(i + 1, j).toLowerCase();
      let k = j;
      if (k < rawRtf.length && (rawRtf[k] === '-' || rawRtf[k] === '+')) k++;
      while (k < rawRtf.length && /[0-9]/.test(rawRtf[k])) k++;
      const numParam = k > j ? Number.parseInt(rawRtf.slice(j, k), 10) : null;
      if (k < rawRtf.length && rawRtf[k] === ' ') {
        k++;
      }
      i = k - 1;

      if (skipDestinations.has(word)) {
        skipAtDepth = depth;
        continue;
      }

      if (word === 'par' || word === 'line' || word === 'sect' || word === 'page' || word === 'row') {
        out += '\n';
      } else if (word === 'tab' || word === 'cell') {
        out += '\t';
      } else if (word === 'uc' && numParam !== null && numParam >= 0) {
        ucSkip = numParam;
      } else if (word === 'u' && numParam !== null) {
        const codePoint = numParam < 0 ? numParam + 65536 : numParam;
        if (codePoint > 0) {
          out += String.fromCodePoint(codePoint);
        }
        // Skip ANSI fallback characters after \uN
        let skipped = 0;
        while (skipped < ucSkip && i + 1 < rawRtf.length) {
          if (rawRtf[i + 1] === '\\' && rawRtf[i + 2] === "'") {
            i += 4;
          } else {
            i += 1;
          }
          skipped++;
        }
      }
      continue;
    }

    if (ch !== '\r' && ch !== '\n') {
      out += ch;
    }
  }

  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Reads named streams from an OLE2 Compound Binary File (.doc / .xls).
 */
function extractOle2Streams(bytes: Buffer): Map<string, Buffer> {
  const streams = new Map<string, Buffer>();
  if (!hasOle2Signature(bytes) || bytes.length < 512) {
    return streams;
  }

  try {
    const sectorShift = bytes.readUInt16LE(0x1e);
    const miniSectorShift = bytes.readUInt16LE(0x20);
    if (sectorShift < 7 || sectorShift > 16) return streams;
    const sectorSize = 1 << sectorShift;
    const miniSectorSize = 1 << Math.min(Math.max(miniSectorShift, 4), 10);

    const firstDirSector = bytes.readInt32LE(0x30);
    const miniCutoff = bytes.readUInt32LE(0x38) || 4096;
    const firstMiniFatSector = bytes.readInt32LE(0x3c);
    const numMiniFatSectors = bytes.readUInt32LE(0x40);
    const firstDifatSector = bytes.readInt32LE(0x44);
    const numDifatSectors = bytes.readUInt32LE(0x48);

    const maxSectors = Math.floor((bytes.length - 512) / sectorSize);
    const readSector = (secId: number): Buffer | null => {
      if (secId < 0 || secId >= maxSectors) return null;
      const offset = 512 + secId * sectorSize;
      if (offset + sectorSize > bytes.length) return null;
      return bytes.subarray(offset, offset + sectorSize);
    };

    const fatSectorIds: number[] = [];
    for (let i = 0; i < 109; i++) {
      const sid = bytes.readInt32LE(0x4c + i * 4);
      if (sid >= 0) fatSectorIds.push(sid);
    }

    let difatSid = firstDifatSector;
    let difatSafety = 0;
    while (difatSid >= 0 && difatSafety < numDifatSectors && difatSafety < 1024) {
      difatSafety++;
      const sec = readSector(difatSid);
      if (!sec) break;
      const entriesPerSec = sectorSize / 4 - 1;
      for (let i = 0; i < entriesPerSec; i++) {
        const sid = sec.readInt32LE(i * 4);
        if (sid >= 0) fatSectorIds.push(sid);
      }
      difatSid = sec.readInt32LE(entriesPerSec * 4);
    }

    const fat: number[] = [];
    for (const sid of fatSectorIds) {
      const sec = readSector(sid);
      if (!sec) continue;
      for (let i = 0; i + 4 <= sec.length; i += 4) {
        fat.push(sec.readInt32LE(i));
      }
    }

    const readChain = (startSid: number, maxLenBytes?: number): Buffer => {
      const chunks: Buffer[] = [];
      let total = 0;
      let cur = startSid;
      const visited = new Set<number>();
      while (cur >= 0 && cur < fat.length && !visited.has(cur)) {
        visited.add(cur);
        const sec = readSector(cur);
        if (!sec) break;
        chunks.push(sec);
        total += sec.length;
        if (maxLenBytes !== undefined && total >= maxLenBytes) break;
        cur = fat[cur] ?? -2;
      }
      const joined = Buffer.concat(chunks);
      return maxLenBytes !== undefined ? joined.subarray(0, maxLenBytes) : joined;
    };

    const dirBytes = readChain(firstDirSector);
    if (dirBytes.length < 128) return streams;

    // Root entry (index 0) holds MiniStream
    const rootStartSid = dirBytes.readInt32LE(0x74);
    const rootStreamSize = dirBytes.readUInt32LE(0x78);
    const miniStream = rootStartSid >= 0 ? readChain(rootStartSid, rootStreamSize) : Buffer.alloc(0);

    const miniFat: number[] = [];
    if (firstMiniFatSector >= 0 && numMiniFatSectors > 0) {
      const miniFatBytes = readChain(firstMiniFatSector, numMiniFatSectors * sectorSize);
      for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) {
        miniFat.push(miniFatBytes.readInt32LE(i));
      }
    }

    const readMiniChain = (startMiniSid: number, size: number): Buffer => {
      if (miniStream.length === 0 || size <= 0) return Buffer.alloc(0);
      const chunks: Buffer[] = [];
      let total = 0;
      let cur = startMiniSid;
      const visited = new Set<number>();
      while (cur >= 0 && !visited.has(cur) && total < size) {
        visited.add(cur);
        const offset = cur * miniSectorSize;
        if (offset + miniSectorSize > miniStream.length) break;
        chunks.push(miniStream.subarray(offset, offset + miniSectorSize));
        total += miniSectorSize;
        cur = cur < miniFat.length ? miniFat[cur] : -2;
      }
      return Buffer.concat(chunks).subarray(0, size);
    };

    for (let offset = 128; offset + 128 <= dirBytes.length; offset += 128) {
      const objType = dirBytes[offset + 0x42];
      if (objType !== 2) continue; // 2 = Stream Object
      const nameByteLen = dirBytes.readUInt16LE(offset + 0x40);
      if (nameByteLen < 2 || nameByteLen > 64) continue;
      const rawName = dirBytes
        .subarray(offset, offset + nameByteLen - 2)
        .toString('utf16le')
        .replace(/\u0000/g, '')
        .trim();
      if (!rawName) continue;

      const startSid = dirBytes.readInt32LE(offset + 0x74);
      const streamSize = dirBytes.readUInt32LE(offset + 0x78);
      if (streamSize === 0 || startSid < 0) continue;

      const content =
        streamSize < miniCutoff && miniStream.length > 0
          ? readMiniChain(startSid, streamSize)
          : readChain(startSid, streamSize);
      if (content.length > 0) {
        streams.set(rawName, content);
      }
    }
  } catch {
    // Return partial streams if header malformed
  }

  return streams;
}

/**
 * Extracts clean text from legacy Microsoft Word 97-2003 (.doc) binary files.
 * Uses the Word FIB (File Information Block) character boundaries when available,
 * and falls back to clean UTF-16LE / ASCII text run extraction.
 */
function extractLegacyBinaryDocText(bytes: Buffer): string {
  const streams = extractOle2Streams(bytes);
  const wordDoc = streams.get('WordDocument');

  const cleanWordControlChars = (raw: string): string =>
    raw
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\u0007/g, ' | ') // Word table cell/row delimiter
      .replace(/[\u000b\u000c]/g, '\n')
      .replace(/[\u0000-\u0008\u000e-\u001f]/g, '')
      .replace(/HYPERLINK\s+"[^"]*"/gi, '')
      .replace(/EMBED\s+[A-Za-z0-9._]+/gi, '')
      .replace(/PAGE\s+\\*\s*MERGEFORMAT/gi, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/(\|\s*){3,}/g, '|\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  // Attempt FIB piece/text stream extraction on WordDocument stream
  if (wordDoc && wordDoc.length >= 0x60) {
    const wIdent = wordDoc.readUInt16LE(0);
    if (wIdent === 0xa5ec || wIdent === 0xa5dc) {
      const fcMin = wordDoc.readUInt32LE(0x18);
      const ccpText = wordDoc.readUInt32LE(0x4c);
      if (fcMin > 0 && fcMin < wordDoc.length && ccpText > 0 && ccpText < 5_000_000) {
        const slice = wordDoc.subarray(fcMin, Math.min(wordDoc.length, fcMin + ccpText * 2));
        // Detect if UTF-16LE (every odd byte mostly 0x00 for Latin text)
        let zeroOdd = 0;
        const samplePairs = Math.min(200, Math.floor(slice.length / 2));
        for (let p = 0; p < samplePairs; p++) {
          if (slice[p * 2 + 1] === 0) zeroOdd++;
        }
        if (samplePairs > 8 && zeroOdd / samplePairs > 0.6) {
          const u16 = cleanWordControlChars(
            slice.subarray(0, Math.min(slice.length, ccpText * 2)).toString('utf16le')
          );
          if (u16.length >= 20) return u16;
        } else {
          const cp1252 = cleanWordControlChars(
            slice.subarray(0, Math.min(slice.length, ccpText)).toString('latin1')
          );
          if (cp1252.length >= 20) return cp1252;
        }
      }
    }
  }

  // Fallback scan across WordDocument (or whole buffer) for readable UTF-16LE & ASCII runs
  const sourceBuf = wordDoc ?? bytes;
  const noisePatterns =
    /^(Root Entry|WordDocument|1Table|0Table|SummaryInformation|DocumentSummaryInformation|CompObj|Normal\.dot|Times New Roman|Calibri|Arial|MSWordDoc|Word\.Document)/i;

  const segments: string[] = [];

  // Scan UTF-16LE runs (>= 8 readable chars)
  let u16Run = '';
  for (let i = 0; i + 1 < sourceBuf.length; i += 2) {
    const code = sourceBuf.readUInt16LE(i);
    if (
      code === 0x0009 ||
      code === 0x000a ||
      code === 0x000d ||
      (code >= 0x0020 && code <= 0x007e) ||
      (code >= 0x00a0 && code <= 0x024f) ||
      code === 0x2013 ||
      code === 0x2014 ||
      code === 0x2018 ||
      code === 0x2019 ||
      code === 0x201c ||
      code === 0x201d ||
      code === 0x2022
    ) {
      u16Run += String.fromCharCode(code);
    } else {
      const trimmed = cleanWordControlChars(u16Run);
      if (trimmed.length >= 12 && /[a-zA-Z]{3,}/.test(trimmed) && !noisePatterns.test(trimmed)) {
        segments.push(trimmed);
      }
      u16Run = '';
    }
  }
  if (u16Run.length >= 12) {
    const trimmed = cleanWordControlChars(u16Run);
    if (trimmed.length >= 12 && /[a-zA-Z]{3,}/.test(trimmed) && !noisePatterns.test(trimmed)) {
      segments.push(trimmed);
    }
  }

  // Scan ASCII/Latin1 runs (>= 14 readable chars)
  let asciiRun = '';
  for (let i = 0; i < sourceBuf.length; i++) {
    const b = sourceBuf[i];
    if (b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e)) {
      asciiRun += String.fromCharCode(b);
    } else {
      const trimmed = cleanWordControlChars(asciiRun);
      if (trimmed.length >= 16 && /[a-zA-Z]{3,}/.test(trimmed) && !noisePatterns.test(trimmed)) {
        segments.push(trimmed);
      }
      asciiRun = '';
    }
  }
  if (asciiRun.length >= 16) {
    const trimmed = cleanWordControlChars(asciiRun);
    if (trimmed.length >= 16 && /[a-zA-Z]{3,}/.test(trimmed) && !noisePatterns.test(trimmed)) {
      segments.push(trimmed);
    }
  }

  const deduped = Array.from(new Set(segments));
  return deduped.join('\n\n').trim();
}

function decodeBiffRkNumber(rk: number): number {
  const isMul100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let val: number;
  if (isInt) {
    val = rk >> 2;
  } else {
    const buf = Buffer.alloc(8);
    buf.writeUInt32LE(0, 0);
    buf.writeInt32LE(rk & 0xfffffffc, 4);
    val = buf.readDoubleLE(0);
  }
  if (isMul100) val /= 100;
  return Number.isInteger(val) ? val : Math.round(val * 10000) / 10000;
}

/**
 * Parses legacy binary Excel 97-2003 (.xls) BIFF8 workbooks (OLE2 Workbook/Book stream)
 * into structured worksheets (headers & rows).
 */
function parseLegacyBiff8Xls(bytes: Buffer): KnowledgeSpreadsheetSheet[] {
  const streams = extractOle2Streams(bytes);
  const wbBuf = streams.get('Workbook') ?? streams.get('Book');
  if (!wbBuf || wbBuf.length < 16) {
    return [];
  }

  interface RawBiffRecord {
    id: number;
    data: Buffer;
  }

  const records: RawBiffRecord[] = [];
  let pos = 0;
  while (pos + 4 <= wbBuf.length) {
    const recId = wbBuf.readUInt16LE(pos);
    const recLen = wbBuf.readUInt16LE(pos + 2);
    pos += 4;
    if (recId === 0 && recLen === 0 && pos >= wbBuf.length - 4) break;
    const end = Math.min(wbBuf.length, pos + recLen);
    records.push({ id: recId, data: wbBuf.subarray(pos, end) });
    pos = end;
  }

  // 1. Parse SST (Shared String Table, 0x00FC + CONTINUE 0x003C)
  const sstStrings: string[] = [];
  for (let r = 0; r < records.length; r++) {
    if (records[r].id !== 0x00fc) continue;
    const fragments: Buffer[] = [records[r].data];
    while (r + 1 < records.length && records[r + 1].id === 0x003c) {
      r++;
      fragments.push(records[r].data);
    }

    if (fragments[0].length < 8) break;
    const uniqueCount = fragments[0].readUInt32LE(4);
    let fragIdx = 0;
    let offset = 8;

    const ensureBytes = (n: number): boolean => {
      while (fragIdx < fragments.length && offset + n > fragments[fragIdx].length) {
        if (offset < fragments[fragIdx].length) return false;
        fragIdx++;
        offset = 0;
      }
      return fragIdx < fragments.length;
    };

    for (let s = 0; s < uniqueCount && s < 50000; s++) {
      if (!ensureBytes(3)) break;
      let curBuf = fragments[fragIdx];
      const charCount = curBuf.readUInt16LE(offset);
      const flags = curBuf[offset + 2];
      offset += 3;

      let isUnicode = (flags & 0x01) !== 0;
      const hasExt = (flags & 0x04) !== 0;
      const hasRich = (flags & 0x08) !== 0;

      let richRuns = 0;
      let extSize = 0;
      if (hasRich) {
        if (!ensureBytes(2)) break;
        richRuns = fragments[fragIdx].readUInt16LE(offset);
        offset += 2;
      }
      if (hasExt) {
        if (!ensureBytes(4)) break;
        extSize = fragments[fragIdx].readUInt32LE(offset);
        offset += 4;
      }

      let remainingChars = charCount;
      let strVal = '';
      while (remainingChars > 0 && fragIdx < fragments.length) {
        curBuf = fragments[fragIdx];
        if (offset >= curBuf.length) {
          fragIdx++;
          if (fragIdx >= fragments.length || fragments[fragIdx].length === 0) break;
          // First byte of a CONTINUE record inside a split string specifies encoding flag!
          isUnicode = (fragments[fragIdx][0] & 0x01) !== 0;
          offset = 1;
          curBuf = fragments[fragIdx];
        }
        const bytesPerChar = isUnicode ? 2 : 1;
        const availChars = Math.floor((curBuf.length - offset) / bytesPerChar);
        const take = Math.min(remainingChars, availChars);
        if (take <= 0) break;
        const byteCount = take * bytesPerChar;
        const slice = curBuf.subarray(offset, offset + byteCount);
        strVal += isUnicode ? slice.toString('utf16le') : slice.toString('latin1');
        offset += byteCount;
        remainingChars -= take;
      }

      // Advance past rich-text formatting runs and phonetic extension bytes
      let skipExtra = richRuns * 4 + extSize;
      while (skipExtra > 0 && fragIdx < fragments.length) {
        const avail = fragments[fragIdx].length - offset;
        if (skipExtra <= avail) {
          offset += skipExtra;
          skipExtra = 0;
        } else {
          skipExtra -= avail;
          fragIdx++;
          offset = 0;
        }
      }

      sstStrings.push(strVal.replace(/\r?\n/g, ' ').trim());
    }
  }

  // 2. Parse BOUNDSHEET (0x0085) names and Worksheet substreams (BOF 0x0809 type 0x0010 .. EOF 0x000A)
  const sheetNames: string[] = [];
  for (const rec of records) {
    if (rec.id === 0x0085 && rec.data.length >= 8) {
      const nameLen = rec.data[6];
      const isUni = (rec.data[7] & 0x01) !== 0;
      const byteLen = isUni ? nameLen * 2 : nameLen;
      const rawName = rec.data.subarray(8, Math.min(rec.data.length, 8 + byteLen));
      const decoded = (isUni ? rawName.toString('utf16le') : rawName.toString('latin1')).trim();
      sheetNames.push(decoded || `Sheet ${sheetNames.length + 1}`);
    }
  }

  const sheets: KnowledgeSpreadsheetSheet[] = [];
  let inWorksheet = false;
  let worksheetIdx = -1;
  let cellGrid = new Map<number, Map<number, string>>();
  let pendingFormulaCell: { row: number; col: number } | null = null;

  const setCell = (row: number, col: number, val: string) => {
    if (row < 0 || row > 5000 || col < 0 || col > 80) return;
    let rowMap = cellGrid.get(row);
    if (!rowMap) {
      rowMap = new Map<number, string>();
      cellGrid.set(row, rowMap);
    }
    rowMap.set(col, val);
  };

  const flushWorksheet = () => {
    if (!inWorksheet || cellGrid.size === 0) return;
    const sortedRowNums = Array.from(cellGrid.keys()).sort((a, b) => a - b);
    let maxCol = 0;
    for (const rMap of cellGrid.values()) {
      for (const c of rMap.keys()) {
        if (c + 1 > maxCol) maxCol = c + 1;
      }
    }
    maxCol = Math.min(maxCol, 50);
    if (maxCol === 0) return;

    const matrix: string[][] = [];
    for (const rNum of sortedRowNums) {
      const rMap = cellGrid.get(rNum)!;
      const rowArr = Array.from({ length: maxCol }, (_, c) => (rMap.get(c) ?? '').trim());
      if (rowArr.some((v) => v.length > 0)) {
        matrix.push(rowArr);
      }
    }
    if (matrix.length > 0) {
      const name = sheetNames[worksheetIdx] ?? `Sheet ${sheets.length + 1}`;
      sheets.push({
        name,
        headers: matrix[0],
        rows: matrix.slice(1, 501),
        totalRows: Math.max(0, matrix.length - 1),
      });
    }
  };

  for (const rec of records) {
    if (rec.id === 0x0809 && rec.data.length >= 4) {
      const bofType = rec.data.readUInt16LE(2);
      if (bofType === 0x0010) {
        if (inWorksheet) flushWorksheet();
        inWorksheet = true;
        worksheetIdx++;
        cellGrid = new Map();
        pendingFormulaCell = null;
      } else {
        if (inWorksheet) flushWorksheet();
        inWorksheet = false;
      }
      continue;
    }

    if (rec.id === 0x000a) {
      if (inWorksheet) {
        flushWorksheet();
        inWorksheet = false;
      }
      continue;
    }

    if (!inWorksheet) continue;

    // LABELSST (0x00FD)
    if (rec.id === 0x00fd && rec.data.length >= 10) {
      const row = rec.data.readUInt16LE(0);
      const col = rec.data.readUInt16LE(2);
      const sstIdx = rec.data.readUInt32LE(6);
      setCell(row, col, sstStrings[sstIdx] ?? '');
      pendingFormulaCell = null;
    }
    // LABEL (0x0204)
    else if (rec.id === 0x0204 && rec.data.length >= 9) {
      const row = rec.data.readUInt16LE(0);
      const col = rec.data.readUInt16LE(2);
      const cch = rec.data.readUInt16LE(6);
      const isUni = (rec.data[8] & 0x01) !== 0;
      const slice = rec.data.subarray(9, Math.min(rec.data.length, 9 + (isUni ? cch * 2 : cch)));
      setCell(row, col, (isUni ? slice.toString('utf16le') : slice.toString('latin1')).trim());
      pendingFormulaCell = null;
    }
    // NUMBER (0x0203)
    else if (rec.id === 0x0203 && rec.data.length >= 14) {
      const row = rec.data.readUInt16LE(0);
      const col = rec.data.readUInt16LE(2);
      const num = rec.data.readDoubleLE(6);
      const formatted = Number.isInteger(num) ? String(num) : String(Math.round(num * 100) / 100);
      setCell(row, col, formatted);
      pendingFormulaCell = null;
    }
    // RK (0x027E)
    else if (rec.id === 0x027e && rec.data.length >= 10) {
      const row = rec.data.readUInt16LE(0);
      const col = rec.data.readUInt16LE(2);
      const rk = rec.data.readInt32LE(6);
      setCell(row, col, String(decodeBiffRkNumber(rk)));
      pendingFormulaCell = null;
    }
    // MULRK (0x00BD)
    else if (rec.id === 0x00bd && rec.data.length >= 12) {
      const row = rec.data.readUInt16LE(0);
      const firstCol = rec.data.readUInt16LE(2);
      const lastCol = rec.data.readUInt16LE(rec.data.length - 2);
      let offset = 4;
      for (let c = firstCol; c <= lastCol && offset + 6 <= rec.data.length - 2; c++) {
        const rk = rec.data.readInt32LE(offset + 2);
        setCell(row, c, String(decodeBiffRkNumber(rk)));
        offset += 6;
      }
      pendingFormulaCell = null;
    }
    // FORMULA (0x0006)
    else if (rec.id === 0x0006 && rec.data.length >= 14) {
      const row = rec.data.readUInt16LE(0);
      const col = rec.data.readUInt16LE(2);
      // Bytes 12..13 == 0xFFFF indicates string/bool/error result; otherwise IEEE-754 double
      if (rec.data.readUInt16LE(12) === 0xffff) {
        if (rec.data[6] === 0x00) {
          pendingFormulaCell = { row, col };
        } else if (rec.data[6] === 0x01) {
          setCell(row, col, rec.data[8] ? 'TRUE' : 'FALSE');
          pendingFormulaCell = null;
        }
      } else {
        const num = rec.data.readDoubleLE(6);
        if (Number.isFinite(num)) {
          setCell(
            row,
            col,
            Number.isInteger(num) ? String(num) : String(Math.round(num * 100) / 100)
          );
        }
        pendingFormulaCell = null;
      }
    }
    // STRING result of preceding FORMULA (0x0207)
    else if (rec.id === 0x0207 && pendingFormulaCell && rec.data.length >= 3) {
      const cch = rec.data.readUInt16LE(0);
      const isUni = (rec.data[2] & 0x01) !== 0;
      const slice = rec.data.subarray(3, Math.min(rec.data.length, 3 + (isUni ? cch * 2 : cch)));
      setCell(
        pendingFormulaCell.row,
        pendingFormulaCell.col,
        (isUni ? slice.toString('utf16le') : slice.toString('latin1')).trim()
      );
      pendingFormulaCell = null;
    }
  }

  if (inWorksheet) {
    flushWorksheet();
  }

  return sheets;
}

/**
 * Parses Excel 2003 XML SpreadsheetML (<Workbook><Worksheet ss:Name="..."><Table><Row><Cell><Data>...)
 */
function parseSpreadsheetXml2003(xmlText: string): KnowledgeSpreadsheetSheet[] {
  const sheets: KnowledgeSpreadsheetSheet[] = [];
  const wsRegex = /<Worksheet\b([^>]*)>([\s\S]*?)<\/Worksheet>/gi;
  let wsMatch: RegExpExecArray | null;
  while ((wsMatch = wsRegex.exec(xmlText)) !== null) {
    const attrs = wsMatch[1];
    const body = wsMatch[2];
    const nameMatch = attrs.match(/(?:ss:)?Name="([^"]+)"/i);
    const sheetName = nameMatch ? decodeHtmlEntities(nameMatch[1]) : `Sheet ${sheets.length + 1}`;
    const rowMatches = body.match(/<Row\b[^>]*>[\s\S]*?<\/Row>/gi) ?? [];
    const parsedRows: string[][] = [];
    for (const rowXml of rowMatches) {
      const cellMatches = rowXml.match(/<Cell\b[^>]*>[\s\S]*?<\/Cell>/gi) ?? [];
      const rowVals = cellMatches.map((cellXml) => {
        const dataMatch = cellXml.match(/<Data\b[^>]*>([\s\S]*?)<\/Data>/i);
        return dataMatch ? stripInlineHtmlTags(dataMatch[1]) : '';
      });
      if (rowVals.some((v) => v.length > 0)) {
        parsedRows.push(rowVals);
      }
    }
    if (parsedRows.length > 0) {
      sheets.push({
        name: sheetName,
        headers: parsedRows[0],
        rows: parsedRows.slice(1, 501),
        totalRows: Math.max(0, parsedRows.length - 1),
      });
    }
  }
  return sheets;
}

function formatSheetsToMarkdownText(sheets: KnowledgeSpreadsheetSheet[]): string {
  return sheets
    .map((sheet) => {
      const md = formatRowsAsMarkdownTable(sheet.headers, sheet.rows, 250);
      return `### Worksheet: ${sheet.name} (${sheet.totalRows} data row${
        sheet.totalRows === 1 ? '' : 's'
      })\n${md}`;
    })
    .join('\n\n')
    .trim();
}

/**
 * Uses Gemini Vision (gemini-4-hydrogen) on the server to read text, tables, signage,
 * numbers, and visual details from uploaded PNG / JPG / WEBP / GIF images.
 */
async function extractImageContentWithVision(
  bytes: Buffer,
  mimeType: string,
  displayFileName: string
): Promise<{ extractedText: string; usedVisionOcr: boolean }> {
  const sizeKb = Math.max(1, Math.round(bytes.length / 1024));
  const fallbackNote = `[Visual image reference: ${displayFileName} (${mimeType}, ${sizeKb} KB).]`;

  if (!isGeminiConfigured() || bytes.length === 0 || bytes.length > MAX_VISION_OCR_BYTES) {
    return { extractedText: fallbackNote, usedVisionOcr: false };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return { extractedText: fallbackNote, usedVisionOcr: false };
  }

  try {
    const supportedInlineMime =
      mimeType === 'image/bmp' ? 'image/png' : mimeType;

    const response = await ai.models.generateContent({
      model: VISION_OCR_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: supportedInlineMime,
              data: bytes.toString('base64'),
            },
          },
          {
            text: `Extract and structure all readable information from this uploaded Knowledge Library image ("${displayFileName}").
1. Provide a brief 1-2 sentence "## Visual Summary" describing what the image shows (e.g. park map, tariff schedule, scanned SOP, noticeboard sign, invoice, maintenance photo, or diagram).
2. Under "## Extracted Text & Data", transcribe ALL visible text, headings, labels, site numbers, phone numbers, dates, prices, and tables accurately. Format any tabular data as clean Markdown pipe tables. If there is no text in the image, describe the key operational details visible.`,
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const text = (response.text ?? '').trim();
    if (text.length > 0) {
      return {
        extractedText: text.slice(0, 120000),
        usedVisionOcr: true,
      };
    }
  } catch (err) {
    console.warn(
      '[FileExtractor] Gemini Vision OCR warning:',
      err instanceof Error ? err.message : err
    );
  }

  return { extractedText: fallbackNote, usedVisionOcr: false };
}

/**
 * Reconstructs structured spreadsheet sheets or document blocks from Markdown/plain text
 * when rendering a preview for text-only, edited, or cloud-synced Knowledge sources.
 */
export function parseStructuredPreviewFromText(
  contentText: string,
  fallbackSheetName = 'Data'
): {
  sheets: KnowledgeSpreadsheetSheet[];
  blocks: KnowledgeDocumentBlock[];
} {
  const clean = (contentText || '').replace(/\r\n/g, '\n').trim();
  if (!clean) {
    return { sheets: [], blocks: [] };
  }

  const lines = clean.split('\n');
  const sheets: KnowledgeSpreadsheetSheet[] = [];
  const blocks: KnowledgeDocumentBlock[] = [];

  let currentSheetTitle = fallbackSheetName;
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown pipe table detection
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|\s*[-:]+/.test(lines[i + 1].trim())
    ) {
      const parsePipeRow = (ln: string): string[] => {
        const inner = ln.trim().replace(/^\|/, '').replace(/\|$/, '');
        return inner.split('|').map((c) => c.trim());
      };
      const headers = parsePipeRow(trimmed);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parsePipeRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, rows: rows.slice(0, 300) });
      sheets.push({
        name: currentSheetTitle || `Table ${sheets.length + 1}`,
        headers,
        rows: rows.slice(0, 500),
        totalRows: rows.length,
      });
      currentSheetTitle = `Sheet ${sheets.length + 1}`;
      continue;
    }

    // Heading detection
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      const wsMatch = headingText.match(/^Worksheet:\s*(.+?)(?:\s*\(\d+\s+data rows?\))?$/i);
      if (wsMatch) {
        currentSheetTitle = wsMatch[1].trim();
      }
      blocks.push({ type: 'heading', level, text: headingText });
      i++;
      continue;
    }

    // Bullet or numbered list detection
    if (/^([-*•]|\d+\.)\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^([-*•]|\d+\.)\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^([-*•]|\d+\.)\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // Paragraph block
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim().length > 0 &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('|') &&
      !/^([-*•]|\d+\.)\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return { sheets, blocks };
}

export async function extractUploadedFileContent(params: {
  bytes: Buffer;
  fileName?: string;
  declaredMimeType?: string;
  enableVisionOcr?: boolean;
}): Promise<ExtractedUploadedFileResult> {
  const { bytes, fileName, declaredMimeType, enableVisionOcr = true } = params;
  const displayFileName = fileName || 'reference-file';
  const ext = path.extname(displayFileName).toLowerCase();
  const mimeType = inferNormalizedMimeType(displayFileName, declaredMimeType, bytes);
  const formatMeta = classifyKnowledgeFormat(displayFileName, mimeType);

  // 1. PDF Documents (.pdf)
  if (mimeType === 'application/pdf' || ext === '.pdf') {
    const pdfRes = await extractPdfText(bytes, displayFileName);
    const pageCount = pdfRes.pageCount > 0 ? pdfRes.pageCount : undefined;
    const cleanPdfText = pdfRes.text.slice(0, 120000);
    return {
      mimeType: 'application/pdf',
      ...formatMeta,
      extractedText: cleanPdfText,
      summaryHint: pageCount
        ? `PDF document (${displayFileName}, ${pageCount} page${pageCount === 1 ? '' : 's'}).`
        : `PDF document (${displayFileName}).`,
      pageCount,
      blocks: parseStructuredPreviewFromText(cleanPdfText).blocks,
      isInlineMultimodalSupported: true,
    };
  }

  // 2. Word Documents (.docx, .doc, .rtf)
  if (
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    (ext === '.doc' && hasZipSignature(bytes))
  ) {
    try {
      const [htmlRes, rawRes] = await Promise.all([
        mammoth.convertToHtml({ buffer: bytes }),
        mammoth.extractRawText({ buffer: bytes }),
      ]);
      const parsedHtml = parseHtmlTablesAndBlocks(htmlRes.value || '');
      const fallbackRaw = (rawRes.value || '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      const bestText = (parsedHtml.plainText || fallbackRaw).slice(0, 120000);
      const blocks =
        parsedHtml.blocks.length > 0
          ? parsedHtml.blocks
          : parseStructuredPreviewFromText(bestText).blocks;

      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        formatKind: 'word',
        formatBadge: ext === '.doc' ? 'DOC' : 'DOCX',
        defaultSourceType: 'Word Document',
        extractedText: bestText || `[Word document attached: ${displayFileName}]`,
        summaryHint: `Word document (${displayFileName}, ${bestText.length.toLocaleString()} extracted characters).`,
        sheets: parsedHtml.sheets.length > 0 ? parsedHtml.sheets : undefined,
        blocks,
        isInlineMultimodalSupported: false,
      };
    } catch (err) {
      console.warn('[FileExtractor] DOCX extraction warning:', err instanceof Error ? err.message : err);
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ...formatMeta,
        extractedText: `[Word document attached: ${displayFileName}]`,
        summaryHint: `Word document (${displayFileName}).`,
        isInlineMultimodalSupported: false,
      };
    }
  }

  // 2b. Rich Text Format (.rtf) or Legacy Word (.doc)
  if (
    ext === '.rtf' ||
    ext === '.doc' ||
    mimeType === 'application/msword' ||
    mimeType === 'application/rtf' ||
    mimeType === 'text/rtf'
  ) {
    const asciiPrefix = bytes.subarray(0, Math.min(bytes.length, 256)).toString('latin1').trimStart();

    if (asciiPrefix.startsWith('{\\rtf')) {
      const rtfText = extractRtfText(bytes.toString('latin1')).slice(0, 120000);
      const parsed = parseStructuredPreviewFromText(rtfText);
      return {
        mimeType: ext === '.doc' ? 'application/msword' : 'application/rtf',
        formatKind: 'word',
        formatBadge: ext === '.doc' ? 'DOC' : 'RTF',
        defaultSourceType: ext === '.doc' ? 'Word Document' : 'Rich Text Document',
        extractedText: rtfText || `[Document attached: ${displayFileName}]`,
        summaryHint: `${ext === '.doc' ? 'Word' : 'RTF'} document (${displayFileName}, ${rtfText.length.toLocaleString()} characters).`,
        blocks: parsed.blocks,
        isInlineMultimodalSupported: false,
      };
    }

    if (hasOle2Signature(bytes)) {
      const docText = extractLegacyBinaryDocText(bytes).slice(0, 120000);
      const parsed = parseStructuredPreviewFromText(docText);
      return {
        mimeType: 'application/msword',
        formatKind: 'word',
        formatBadge: 'DOC',
        defaultSourceType: 'Word Document',
        extractedText: docText || `[Legacy Word document attached: ${displayFileName}]`,
        summaryHint: `Word document (${displayFileName}, ${docText.length.toLocaleString()} extracted characters).`,
        blocks: parsed.blocks,
        isInlineMultimodalSupported: false,
      };
    }

    // HTML / Word XML / plain text saved with .doc extension
    const textCandidate = decodeTextBufferWithBom(bytes);
    if (/<(html|body|table|w:wordDocument|p|div)\b/i.test(textCandidate)) {
      const parsedHtml = parseHtmlTablesAndBlocks(textCandidate);
      const cleanText = parsedHtml.plainText.slice(0, 120000);
      return {
        mimeType: 'application/msword',
        formatKind: 'word',
        formatBadge: 'DOC',
        defaultSourceType: 'Word Document',
        extractedText: cleanText || `[Word document attached: ${displayFileName}]`,
        summaryHint: `Word document (${displayFileName}, ${cleanText.length.toLocaleString()} characters).`,
        sheets: parsedHtml.sheets.length > 0 ? parsedHtml.sheets : undefined,
        blocks: parsedHtml.blocks,
        isInlineMultimodalSupported: false,
      };
    }

    const cleanPlain = textCandidate.replace(/\u0000/g, '').trim().slice(0, 120000);
    return {
      mimeType: ext === '.rtf' ? 'application/rtf' : 'application/msword',
      formatKind: 'word',
      formatBadge: ext === '.rtf' ? 'RTF' : 'DOC',
      defaultSourceType: 'Word Document',
      extractedText: cleanPlain || `[Word document attached: ${displayFileName}]`,
      summaryHint: `Word document (${displayFileName}, ${cleanPlain.length.toLocaleString()} characters).`,
      blocks: parseStructuredPreviewFromText(cleanPlain).blocks,
      isInlineMultimodalSupported: false,
    };
  }

  // 3. Excel (.xlsx) Workbooks (or .xls with ZIP OOXML signature)
  if (
    ext === '.xlsx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    (ext === '.xls' && hasZipSignature(bytes))
  ) {
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);

      const sheets: KnowledgeSpreadsheetSheet[] = [];
      let totalDataRows = 0;

      workbook.eachSheet((worksheet) => {
        const extractedRows: string[][] = [];
        worksheet.eachRow({ includeEmpty: false }, (row) => {
          const vals: string[] = [];
          const maxCol = Math.min(Math.max(row.cellCount, row.actualCellCount), 50);
          for (let c = 1; c <= maxCol; c++) {
            vals.push(formatCellValue(row.getCell(c).value));
          }
          if (vals.some((v) => v.length > 0)) {
            extractedRows.push(vals);
          }
        });

        if (extractedRows.length > 0) {
          const headers = extractedRows[0];
          const bodyRows = extractedRows.slice(1);
          totalDataRows += bodyRows.length;
          sheets.push({
            name: worksheet.name || `Sheet ${sheets.length + 1}`,
            headers,
            rows: bodyRows.slice(0, 500),
            totalRows: bodyRows.length,
          });
        }
      });

      const joined = formatSheetsToMarkdownText(sheets).slice(0, 120000);
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        formatKind: 'spreadsheet',
        formatBadge: ext === '.xls' ? 'XLS' : 'XLSX',
        defaultSourceType: 'Excel Spreadsheet',
        extractedText:
          joined || `[Excel workbook attached: ${displayFileName} (no populated rows found)]`,
        summaryHint: `Excel spreadsheet (${displayFileName}, ${sheets.length} sheet${
          sheets.length === 1 ? '' : 's'
        }, ${totalDataRows} row${totalDataRows === 1 ? '' : 's'}).`,
        sheetCount: sheets.length,
        rowCount: totalDataRows,
        sheets,
        isInlineMultimodalSupported: false,
      };
    } catch (err) {
      console.warn('[FileExtractor] XLSX extraction fallback:', err instanceof Error ? err.message : err);
      // Fall through to legacy .xls / HTML / CSV inspection below if disguised
    }
  }

  // 4. Legacy Excel (.xls), CSV, and TSV Spreadsheets
  if (
    ext === '.xls' ||
    ext === '.xlsx' ||
    ext === '.csv' ||
    ext === '.tsv' ||
    mimeType === 'application/vnd.ms-excel' ||
    mimeType === 'text/csv' ||
    mimeType === 'text/tab-separated-values'
  ) {
    // 4a. Binary OLE2 BIFF8 .xls workbook
    if (hasOle2Signature(bytes)) {
      const biffSheets = parseLegacyBiff8Xls(bytes);
      const totalRows = biffSheets.reduce((acc, s) => acc + s.totalRows, 0);
      const mdText = formatSheetsToMarkdownText(biffSheets).slice(0, 120000);
      const fallbackText = !mdText ? extractLegacyBinaryDocText(bytes).slice(0, 120000) : '';
      const finalText = mdText || fallbackText || `[Excel workbook attached: ${displayFileName}]`;

      return {
        mimeType: 'application/vnd.ms-excel',
        formatKind: 'spreadsheet',
        formatBadge: 'XLS',
        defaultSourceType: 'Excel Spreadsheet',
        extractedText: finalText,
        summaryHint:
          biffSheets.length > 0
            ? `Excel spreadsheet (${displayFileName}, ${biffSheets.length} sheet${
                biffSheets.length === 1 ? '' : 's'
              }, ${totalRows} row${totalRows === 1 ? '' : 's'}).`
            : `Excel spreadsheet (${displayFileName}).`,
        sheetCount: biffSheets.length || undefined,
        rowCount: totalRows || undefined,
        sheets: biffSheets.length > 0 ? biffSheets : undefined,
        isInlineMultimodalSupported: false,
      };
    }

    const rawText = decodeTextBufferWithBom(bytes);

    // 4b. Excel 2003 XML SpreadsheetML
    if (/<Workbook\b[\s\S]*?<Worksheet\b/i.test(rawText)) {
      const xmlSheets = parseSpreadsheetXml2003(rawText);
      const totalRows = xmlSheets.reduce((acc, s) => acc + s.totalRows, 0);
      const mdText = formatSheetsToMarkdownText(xmlSheets).slice(0, 120000);
      return {
        mimeType: 'application/vnd.ms-excel',
        formatKind: 'spreadsheet',
        formatBadge: 'XLS',
        defaultSourceType: 'Excel Spreadsheet',
        extractedText: mdText || rawText.slice(0, 120000),
        summaryHint: `Excel spreadsheet (${displayFileName}, ${xmlSheets.length} sheet${
          xmlSheets.length === 1 ? '' : 's'
        }, ${totalRows} row${totalRows === 1 ? '' : 's'}).`,
        sheetCount: xmlSheets.length,
        rowCount: totalRows,
        sheets: xmlSheets,
        isInlineMultimodalSupported: false,
      };
    }

    // 4c. HTML table disguised as .xls (common PMS export)
    if (/<table[\s>]/i.test(rawText)) {
      const parsedHtml = parseHtmlTablesAndBlocks(rawText);
      const totalRows = parsedHtml.sheets.reduce((acc, s) => acc + s.totalRows, 0);
      const mdText =
        parsedHtml.sheets.length > 0
          ? formatSheetsToMarkdownText(parsedHtml.sheets).slice(0, 120000)
          : parsedHtml.plainText.slice(0, 120000);
      return {
        mimeType: ext === '.xls' ? 'application/vnd.ms-excel' : 'text/html',
        formatKind: 'spreadsheet',
        formatBadge: ext === '.xls' ? 'XLS' : 'CSV',
        defaultSourceType: 'Excel Spreadsheet',
        extractedText: mdText,
        summaryHint: `Spreadsheet report export (${displayFileName}, ${totalRows} row${
          totalRows === 1 ? '' : 's'
        }).`,
        sheetCount: parsedHtml.sheets.length || 1,
        rowCount: totalRows,
        sheets: parsedHtml.sheets,
        isInlineMultimodalSupported: false,
      };
    }

    // 4d. Delimited CSV / TSV
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    const delimiter =
      ext === '.tsv' || (lines[0]?.includes('\t') && !lines[0]?.includes(',')) ? '\t' : ',';
    const parsedRows = lines.map((line) => parseDelimitedLine(line, delimiter));
    const headers = parsedRows[0] ?? [];
    const dataRows = parsedRows.slice(1);
    const sheetName = path.basename(displayFileName, ext) || 'Sheet 1';
    const sheet: KnowledgeSpreadsheetSheet = {
      name: sheetName.slice(0, 60),
      headers,
      rows: dataRows.slice(0, 500),
      totalRows: dataRows.length,
    };
    const mdTable = formatRowsAsMarkdownTable(headers, dataRows, 300);

    return {
      mimeType:
        ext === '.tsv'
          ? 'text/tab-separated-values'
          : ext === '.xls'
          ? 'application/vnd.ms-excel'
          : 'text/csv',
      formatKind: 'spreadsheet',
      formatBadge: ext === '.tsv' ? 'TSV' : ext === '.xls' ? 'XLS' : 'CSV',
      defaultSourceType: ext === '.xls' ? 'Excel Spreadsheet' : 'CSV Spreadsheet',
      extractedText: (mdTable || rawText).slice(0, 120000),
      summaryHint: `Spreadsheet data (${displayFileName}, ${dataRows.length} row${
        dataRows.length === 1 ? '' : 's'
      }).`,
      sheetCount: 1,
      rowCount: dataRows.length,
      sheets: headers.length > 0 ? [sheet] : undefined,
      isInlineMultimodalSupported: false,
    };
  }

  // 5. Images (PNG, JPG, JPEG, WEBP, GIF, BMP) — with Gemini Vision OCR & visual transcription
  if (mimeType.startsWith('image/')) {
    const sizeKb = Math.max(1, Math.round(bytes.length / 1024));
    if (enableVisionOcr) {
      const vision = await extractImageContentWithVision(bytes, mimeType, displayFileName);
      return {
        mimeType,
        ...formatMeta,
        extractedText: vision.extractedText,
        summaryHint: vision.usedVisionOcr
          ? `Image reference (${displayFileName}, ${sizeKb} KB — text & visual details extracted for search & AI grounding).`
          : `Image reference (${displayFileName}, ${sizeKb} KB).`,
        blocks: parseStructuredPreviewFromText(vision.extractedText).blocks,
        isInlineMultimodalSupported: true,
      };
    }

    return {
      mimeType,
      ...formatMeta,
      extractedText: `[Image reference: ${displayFileName} (${mimeType}, ${sizeKb} KB).]`,
      summaryHint: `Image reference (${displayFileName}, ${sizeKb} KB).`,
      isInlineMultimodalSupported: true,
    };
  }

  // 6. HTML Documents (.html, .htm)
  if (ext === '.html' || ext === '.htm' || mimeType === 'text/html') {
    const parsedHtml = parseHtmlTablesAndBlocks(decodeTextBufferWithBom(bytes));
    const cleaned = parsedHtml.plainText.slice(0, 120000);
    return {
      mimeType: 'text/html',
      formatKind: 'word',
      formatBadge: 'HTML',
      defaultSourceType: 'HTML Document',
      extractedText: cleaned,
      summaryHint: `HTML document (${displayFileName}, ${cleaned.length.toLocaleString()} characters).`,
      sheets: parsedHtml.sheets.length > 0 ? parsedHtml.sheets : undefined,
      blocks: parsedHtml.blocks,
      isInlineMultimodalSupported: false,
    };
  }

  // 7. Plain Text, Markdown, JSON, XML, YAML, Logs (.txt, .md, .json, .xml, etc.)
  try {
    let rawUtf8 = decodeTextBufferWithBom(bytes).replace(/\u0000/g, '').trim();
    if ((ext === '.json' || mimeType === 'application/json') && rawUtf8.startsWith('{')) {
      try {
        rawUtf8 = JSON.stringify(JSON.parse(rawUtf8), null, 2);
      } catch {
        // Keep original text if partial JSON
      }
    }
    const effectiveMime = mimeType !== 'application/octet-stream' ? mimeType : 'text/plain';
    const cleanText = rawUtf8.slice(0, 120000);
    const parsed = parseStructuredPreviewFromText(cleanText);
    return {
      mimeType: effectiveMime,
      ...formatMeta,
      extractedText: cleanText,
      summaryHint: `Text document (${displayFileName}, ${cleanText.length.toLocaleString()} characters).`,
      sheets: parsed.sheets.length > 0 ? parsed.sheets : undefined,
      blocks: parsed.blocks,
      isInlineMultimodalSupported: false,
    };
  } catch {
    return {
      mimeType,
      ...formatMeta,
      extractedText: `[Binary reference file attached: ${displayFileName}]`,
      summaryHint: `Attached file (${displayFileName}).`,
      isInlineMultimodalSupported: false,
    };
  }
}

/**
 * Builds a structured preview payload (worksheets, formatted document blocks, and metadata)
 * for the Knowledge Library inline viewer without triggering extra AI API calls.
 */
export async function buildKnowledgeFilePreview(params: {
  sourceId: string;
  fileName?: string;
  mimeType?: string;
  bytes?: Buffer;
  existingContentText?: string;
  pageCount?: number;
}): Promise<KnowledgeFilePreview> {
  const { sourceId, fileName, mimeType, bytes, existingContentText = '', pageCount } = params;
  const displayFileName = fileName || `${sourceId.toLowerCase()}.txt`;
  const resolvedMime = inferNormalizedMimeType(displayFileName, mimeType, bytes);
  const meta = classifyKnowledgeFormat(displayFileName, resolvedMime);

  // For PDFs and Images, avoid re-parsing heavy binaries or calling Vision API on preview;
  // use the stored extractedText + client binary viewer (/api/knowledge/:id/file).
  if (meta.formatKind === 'pdf' || meta.formatKind === 'image' || !bytes || bytes.length === 0) {
    const parsed = parseStructuredPreviewFromText(existingContentText, displayFileName);
    const totalRows = parsed.sheets.reduce((acc, s) => acc + s.totalRows, 0);
    return {
      sourceId,
      fileName: displayFileName,
      mimeType: resolvedMime,
      formatKind: meta.formatKind,
      formatBadge: meta.formatBadge,
      fileSizeBytes: bytes?.length,
      pageCount,
      sheetCount: parsed.sheets.length || undefined,
      rowCount: totalRows || undefined,
      sheets: parsed.sheets.length > 0 ? parsed.sheets : undefined,
      blocks: parsed.blocks.length > 0 ? parsed.blocks : undefined,
      extractedText: existingContentText,
    };
  }

  // For Word (.docx, .doc, .rtf), Excel (.xlsx, .xls, .csv, .tsv), HTML, and Text files on disk,
  // parse live structured worksheets and blocks directly from the original file!
  const extracted = await extractUploadedFileContent({
    bytes,
    fileName: displayFileName,
    declaredMimeType: resolvedMime,
    enableVisionOcr: false,
  });

  // If user manually edited contentText in Knowledge Library, reflect their edited text while keeping original sheets/blocks
  const effectiveText = existingContentText.trim() || extracted.extractedText;
  const fallbackParsed =
    (!extracted.sheets || extracted.sheets.length === 0) &&
    (!extracted.blocks || extracted.blocks.length === 0)
      ? parseStructuredPreviewFromText(effectiveText, displayFileName)
      : null;

  return {
    sourceId,
    fileName: displayFileName,
    mimeType: extracted.mimeType,
    formatKind: extracted.formatKind,
    formatBadge: extracted.formatBadge,
    fileSizeBytes: bytes.length,
    pageCount: pageCount ?? extracted.pageCount,
    sheetCount: extracted.sheetCount ?? fallbackParsed?.sheets.length,
    rowCount: extracted.rowCount,
    sheets: extracted.sheets ?? fallbackParsed?.sheets,
    blocks: extracted.blocks ?? fallbackParsed?.blocks,
    extractedText: effectiveText,
  };
}
