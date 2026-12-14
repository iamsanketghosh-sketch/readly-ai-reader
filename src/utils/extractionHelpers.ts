import type { BookSourceType } from '../types/readly';

export interface PdfTextSpan {
  str: string;
  hasEOL?: boolean;
  transform?: number[];
}

/**
 * Normalizes common PDF ligatures, soft hyphens, and control characters
 * while keeping the author's wording and punctuation intact.
 */
export function normalizeExtractedText(input: string): string {
  return input
    .replace(/\u0000/g, '')
    .replace(/\u00AD/g, '')
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/\r\n?/g, '\n');
}

/**
 * Rebuilds readable paragraphs from pdf.js text items on a single page.
 */
export function rebuildPdfPageParagraphs(items: PdfTextSpan[]): string {
  const lines: Array<{ text: string; y: number }> = [];
  let currentLine = '';
  let currentY: number | null = null;

  for (const item of items) {
    const str = normalizeExtractedText(item.str ?? '');
    const y: number = Array.isArray(item.transform) && typeof item.transform[5] === 'number'
      ? item.transform[5]
      : currentY ?? 0;

    if (currentY !== null && Math.abs(y - currentY) > 6 && currentLine.trim()) {
      lines.push({ text: currentLine.trim(), y: currentY });
      currentLine = str;
      currentY = y;
    } else {
      if (currentLine && str && !currentLine.endsWith(' ') && !str.startsWith(' ')) {
        // Avoid injecting a space before punctuation or inside hyphenated splits
        if (!/^[,.;:!?)\]}]/.test(str) && !currentLine.endsWith('(') && !currentLine.endsWith('[')) {
          currentLine += ' ';
        }
      }
      currentLine += str;
      currentY = y;
    }

    if (item.hasEOL && currentLine.trim()) {
      lines.push({ text: currentLine.trim(), y: currentY ?? 0 });
      currentLine = '';
      currentY = null;
    }
  }
  if (currentLine.trim()) {
    lines.push({ text: currentLine.trim(), y: currentY ?? 0 });
  }

  if (lines.length === 0) return '';

  // Estimate normal line spacing using the lower quartile so pages with few lines
  // (e.g. chapter openings) do not let paragraph gaps inflate the baseline line height.
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const g = Math.abs(lines[i - 1].y - lines[i].y);
    if (g > 2 && g < 80) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const baseLineGap = gaps.length > 0 ? gaps[Math.floor(gaps.length * 0.25)] : 14;

  const paragraphs: string[] = [];
  let para = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text;
    if (!para) {
      para = line;
    } else {
      const gap = Math.abs(lines[i - 1].y - lines[i].y);
      const startsNewPara = gap > baseLineGap * 1.45;
      if (startsNewPara) {
        paragraphs.push(para.trim());
        para = line;
      } else if (para.endsWith('-') && /^[a-z]/.test(line)) {
        para = para.slice(0, -1) + line;
      } else {
        para += ' ' + line;
      }
    }
  }
  if (para.trim()) paragraphs.push(para.trim());

  return paragraphs
    .map((p) => p.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

/**
 * Resolves a relative href inside an EPUB archive against the OPF directory.
 */
export function resolveRelativePath(baseDir: string, href: string): string {
  const withoutHash = href.split('#')[0].split('?')[0].replace(/\\/g, '/');
  let cleanHref = withoutHash;
  try {
    cleanHref = decodeURIComponent(withoutHash);
  } catch {
    cleanHref = withoutHash;
  }

  if (cleanHref.startsWith('/')) {
    cleanHref = cleanHref.replace(/^\/+/, '');
  }

  const combined = baseDir ? `${baseDir.replace(/^\/+|\/+$/g, '')}/${cleanHref}` : cleanHref;
  const parts = combined.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

/**
 * Finds the matching key in a list of ZIP file paths, tolerating leading slashes,
 * percent-encoding differences, backslash separators, and casing mismatches.
 */
export function findMatchingZipPath(availablePaths: string[], targetPath: string): string | null {
  const normalizedTarget = targetPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalizedTarget) return null;

  const candidates = new Set<string>([normalizedTarget]);
  try {
    candidates.add(decodeURIComponent(normalizedTarget));
  } catch {
    // ignore invalid URI sequences
  }
  try {
    candidates.add(
      normalizedTarget
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/')
    );
  } catch {
    // ignore
  }

  // 1. Exact match against candidate forms
  for (const c of candidates) {
    if (availablePaths.includes(c)) return c;
  }

  // 2. Case-insensitive match
  const lowerCandidates = new Set(Array.from(candidates).map((c) => c.toLowerCase()));
  for (const p of availablePaths) {
    const cleanP = p.replace(/\\/g, '/').replace(/^\/+/, '');
    if (lowerCandidates.has(cleanP.toLowerCase())) {
      return p;
    }
    try {
      if (lowerCandidates.has(decodeURIComponent(cleanP).toLowerCase())) {
        return p;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Decides whether a PDF should be treated as a selectable-text PDF or a scanned PDF.
 * Prevents normal books with cover/blank/divider pages from stalling on unnecessary OCR.
 */
export function classifyPdfExtraction(pageCharCounts: number[]): {
  isScannedPdf: boolean;
  readableTextPageCount: number;
  emptyOrSparsePages: number[];
} {
  const total = pageCharCounts.length;
  const readableTextPageCount = pageCharCounts.filter((c) => c >= 15).length;
  const emptyOrSparsePages: number[] = [];
  pageCharCounts.forEach((count, idx) => {
    if (count < 15) emptyOrSparsePages.push(idx + 1);
  });

  if (total === 0) {
    return { isScannedPdf: false, readableTextPageCount: 0, emptyOrSparsePages };
  }

  // If no pages have selectable text, or <25% of pages have selectable text (and fewer than 3 text pages),
  // treat as a scanned PDF needing Vision OCR.
  const ratio = readableTextPageCount / total;
  const isScannedPdf =
    readableTextPageCount === 0 || (ratio < 0.25 && readableTextPageCount < 3);

  return { isScannedPdf, readableTextPageCount, emptyOrSparsePages };
}

/**
 * Auto-detects the BookSourceType from a file's name and MIME type.
 */
export function detectSourceTypeFromFile(file: { name: string; type: string }): BookSourceType | null {
  const lower = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();

  if (lower.endsWith('.pdf') || mime === 'application/pdf') {
    return 'pdf';
  }
  if (lower.endsWith('.epub') || mime === 'application/epub+zip' || mime === 'application/epub') {
    return 'epub';
  }
  if (
    /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(lower) ||
    mime.startsWith('image/')
  ) {
    return 'images';
  }
  return null;
}

/**
 * Safely parses JSON from an LLM response, tolerating markdown code fences or leading/trailing text.
 */
export function safeParseJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Strip ```json ... ``` fences if present
  const fenceStripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(fenceStripped);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Attempt extracting the outermost {...} object
    const firstBrace = fenceStripped.indexOf('{');
    const lastBrace = fenceStripped.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        const sliced = fenceStripped.slice(firstBrace, lastBrace + 1);
        const parsed = JSON.parse(sliced);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}
