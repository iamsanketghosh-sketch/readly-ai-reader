import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { BookSourceType, ImportedPageDraft } from '../types/readly';
import { paginateParagraphs } from '../utils/bookRetrieval';
import {
  classifyPdfExtraction,
  detectSourceTypeFromFile,
  findMatchingZipPath,
  rebuildPdfPageParagraphs,
  resolveRelativePath,
  type PdfTextSpan,
} from '../utils/extractionHelpers';
import {
  combineChapterLabelAndName,
  extractChapterHeadingFromPageText,
  formatHierarchicalChapterTitle,
  HIERARCHY_DELIMITER,
  isGenericChapterLabel,
  looksLikeChapterSubtitle,
  normalizeHeadingCasing,
  splitHierarchicalTitle,
} from '../utils/chapterIndex';
import { requestImageOcr } from './aiService';

function configurePdfWorker() {
  if (typeof window === 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    return;
  }
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(pdfWorkerUrl, window.location.origin).href;
  } catch {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
}

configurePdfWorker();

export interface ExtractionProgress {
  stage: string;
  current: number;
  total: number;
  detail: string;
  extractedSoFar?: number;
}

export interface ExtractedBookResult {
  title: string;
  author: string;
  coverDataUrl: string;
  chapterCount: number;
  pages: ImportedPageDraft[];
  ocrPageCount: number;
  warnings: string[];
}

export interface ExtractionOptions {
  onProgress?: (progress: ExtractionProgress) => void;
  onPartialResult?: (partial: ExtractedBookResult) => void;
  signal?: AbortSignal;
  forceOcr?: boolean;
}

function cleanFileNameToTitle(fileName: string): string {
  return fileName
    .replace(/\.(pdf|epub|jpg|jpeg|png|webp|gif|bmp|avif)$/i, '')
    .replace(/[_\-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Inspects extension, MIME type, and file magic bytes (for extensionless Android URIs)
 * to reliably determine whether a file is PDF, EPUB, or Image.
 */
export async function detectBookFileFormat(file: File): Promise<BookSourceType | null> {
  const fromMeta = detectSourceTypeFromFile(file);
  if (fromMeta) return fromMeta;

  try {
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    // %PDF-
    if (header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46) {
      return 'pdf';
    }
    // PK\x03\x04 (ZIP / EPUB)
    if (header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04) {
      return 'epub';
    }
    // PNG
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) {
      return 'images';
    }
    // JPEG
    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
      return 'images';
    }
    // RIFF....WEBP
    if (
      header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46 &&
      header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50
    ) {
      return 'images';
    }
  } catch {
    // Ignore header inspection failure
  }
  return null;
}

async function compressBlobToDataUrl(blob: Blob, maxWidth = 360, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxWidth / Math.max(1, img.width));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve('');
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      resolve(dataUrl.length <= 180000 ? dataUrl : '');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Unable to read image file.'));
    };
    img.src = url;
  });
}

async function prepareImageForOcr(file: File, maxDim = 2000): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(1, img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable for image preparation.'));
        return;
      }
      // Paint solid white background first so transparent PNG screenshots never turn black-on-black
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({
        base64: canvas.toDataURL('image/jpeg', 0.88),
        mimeType: 'image/jpeg',
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not decode image "${file.name}".`));
    };
    img.src = url;
  });
}

/**
 * Renders a PDF page cleanly onto a white-backed canvas compatible with pdfjs-dist v5/v6.
 */
async function renderPdfPageToCanvas(
  page: pdfjsLib.PDFPageProxy,
  scale: number
): Promise<HTMLCanvasElement> {
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  try {
    await page.render({ canvas, viewport: vp, background: 'white' }).promise;
  } catch {
    // Backwards-compatible fallback path
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: null }).promise;
  }
  return canvas;
}

/**
 * Quickly checks whether a rendered page canvas is virtually blank (uniform color)
 * so blank verso pages do not waste OCR calls.
 */
function isCanvasMostlyBlank(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const sampleW = Math.min(120, canvas.width);
  const sampleH = Math.min(160, canvas.height);
  const tiny = document.createElement('canvas');
  tiny.width = sampleW;
  tiny.height = sampleH;
  const tctx = tiny.getContext('2d');
  if (!tctx) return false;
  tctx.drawImage(canvas, 0, 0, sampleW, sampleH);
  const data = tctx.getImageData(0, 0, sampleW, sampleH).data;
  const totalPixels = sampleW * sampleH;
  let nonWhite = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    // Any dark/colored pixel below brightness 232 counts as ink/content
    if (r < 232 || g < 232 || b < 232) {
      nonWhite++;
    }
  }
  return nonWhite / totalPixels < 0.0025;
}

function guessChapterHeading(extracted: string, fallbackLabel: string): string {
  return extractChapterHeadingFromPageText(extracted) || fallbackLabel;
}

async function extractPdfOutlinePageMap(pdf: pdfjsLib.PDFDocumentProxy): Promise<Map<number, string>> {
  const outlineMap = new Map<number, string>();
  const topLevelPages = new Set<number>();
  try {
    const outline = await pdf.getOutline();
    if (!Array.isArray(outline) || outline.length === 0) return outlineMap;

    const visit = async (items: typeof outline, depth: number, parentTitle = '') => {
      if (depth > 2) return;
      for (const item of items) {
        const rawTitle = (item.title || '').replace(/\s+/g, ' ').trim();
        const normalizedTitle = rawTitle ? normalizeHeadingCasing(rawTitle) : '';
        if (normalizedTitle && item.dest) {
          try {
            const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
            if (Array.isArray(dest) && dest[0]) {
              const pageIdx = await pdf.getPageIndex(dest[0] as Parameters<typeof pdf.getPageIndex>[0]);
              const pageNum = pageIdx + 1;
              if (pageNum >= 1) {
                if (depth === 0) {
                  if (!topLevelPages.has(pageNum)) {
                    outlineMap.set(pageNum, normalizedTitle);
                    topLevelPages.add(pageNum);
                  }
                } else if (!outlineMap.has(pageNum)) {
                  const formatted = parentTitle
                    ? formatHierarchicalChapterTitle(parentTitle, normalizedTitle)
                    : normalizedTitle;
                  outlineMap.set(pageNum, formatted);
                }
              }
            }
          } catch {
            // Skip unresolvable outline destination
          }
        }
        if (Array.isArray(item.items) && item.items.length > 0 && depth < 1) {
          const nextParent = depth === 0 ? (normalizedTitle || parentTitle) : parentTitle;
          await visit(item.items, depth + 1, nextParent);
        }
      }
    };

    await visit(outline, 0, '');
  } catch {
    // Outline is optional
  }
  return outlineMap;
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Extraction cancelled by user.', 'AbortError');
  }
}

export async function extractPdfBook(
  file: File,
  options: ExtractionOptions = {}
): Promise<ExtractedBookResult> {
  const { onProgress, onPartialResult, signal, forceOcr = false } = options;
  onProgress?.({ stage: 'Reading PDF', current: 0, total: 1, detail: 'Loading PDF structure...' });

  const buffer = await file.arrayBuffer();
  checkAborted(signal);

  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
    });
    pdf = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password/i.test(msg)) {
      throw new Error('This PDF is password-protected. Please unlock it before importing.');
    }
    if (/invalid pdf|missing pdf/i.test(msg)) {
      throw new Error('This file is not a valid or readable PDF document.');
    }
    throw new Error(`Could not open PDF: ${msg}`);
  }

  const totalPages = pdf.numPages;
  if (totalPages === 0) {
    throw new Error('This PDF contains zero pages.');
  }

  let detectedTitle = cleanFileNameToTitle(file.name);
  let detectedAuthor = '';
  try {
    const meta = await pdf.getMetadata();
    const info = (meta?.info ?? {}) as Record<string, unknown>;
    if (typeof info.Title === 'string' && info.Title.trim().length > 1) {
      detectedTitle = info.Title.trim();
    }
    if (typeof info.Author === 'string' && info.Author.trim().length > 1) {
      detectedAuthor = info.Author.trim();
    }
  } catch {
    // Metadata optional
  }

  let coverDataUrl = '';
  const warnings: string[] = [];

  // Render cover thumbnail from page 1 (non-fatal)
  try {
    const page1 = await pdf.getPage(1);
    const coverCanvas = await renderPdfPageToCanvas(page1, 0.55);
    const url = coverCanvas.toDataURL('image/jpeg', 0.72);
    if (url.length <= 180000) coverDataUrl = url;
  } catch {
    // Cover rendering is optional
  }

  // PASS 1: Fast native text extraction across ALL pages (never stalls on blank/cover pages)
  const nativeTexts: string[] = new Array(totalPages).fill('');
  const charCounts: number[] = new Array(totalPages).fill(0);

  if (!forceOcr) {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      checkAborted(signal);
      if (pageNum === 1 || pageNum % 5 === 0 || pageNum === totalPages) {
        onProgress?.({
          stage: 'Extracting PDF text',
          current: pageNum,
          total: totalPages,
          detail: `Reading page ${pageNum} of ${totalPages}...`,
        });
      }
      try {
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        const items: PdfTextSpan[] = [];
        for (const item of textContent.items) {
          if ('str' in item) {
            items.push({
              str: item.str,
              hasEOL: item.hasEOL,
              transform: item.transform,
            });
          }
        }
        const rebuilt = rebuildPdfPageParagraphs(items);
        nativeTexts[pageNum - 1] = rebuilt;
        charCounts[pageNum - 1] = rebuilt.replace(/\s+/g, '').length;
      } catch (err) {
        warnings.push(`Page ${pageNum} text layer could not be read (${err instanceof Error ? err.message : 'parse error'}).`);
      }
    }
  }

  const classification = classifyPdfExtraction(charCounts);
  const needsVisionOcr = forceOcr || classification.isScannedPdf;

  const pageMap = new Map<number, ImportedPageDraft>();
  let ocrPageCount = 0;

  const outlinePageMap = await extractPdfOutlinePageMap(pdf);

  // For selectable-text PDFs (normal digital books), assemble immediately without slow OCR stalls!
  if (!needsVisionOcr) {
    const skippedEmptyPages: number[] = [];
    let activeChapter = '';
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const text = nativeTexts[pageNum - 1].trim();
      const outlineHeading = outlinePageMap.get(pageNum);
      if (outlineHeading) {
        activeChapter = outlineHeading;
      }
      if (text.length > 0) {
        const detectedHeading = outlineHeading || extractChapterHeadingFromPageText(text);
        if (detectedHeading) {
          activeChapter = detectedHeading;
        }
        pageMap.set(pageNum, {
          pageNumber: pageMap.size + 1,
          chapterTitle: activeChapter || `Page ${pageNum}`,
          sourceRef: `PDF Page ${pageNum}`,
          originalText: text,
          ocrUsed: false,
        });
      } else {
        skippedEmptyPages.push(pageNum);
      }
    }

    if (skippedEmptyPages.length > 0) {
      const previewList = skippedEmptyPages.slice(0, 6).join(', ') + (skippedEmptyPages.length > 6 ? '...' : '');
      warnings.push(
        `Skipped ${skippedEmptyPages.length} image-only or blank ${skippedEmptyPages.length === 1 ? 'page' : 'pages'} (PDF page ${previewList}). Enable "Force Gemini OCR" if those pages contain scanned text.`
      );
    }
  } else {
    // PASS 2: Scanned / image-only PDF — run Gemini Vision OCR with concurrency=3, blank detection, and live partial results
    const pagesNeedingOcr: number[] = [];
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const native = nativeTexts[pageNum - 1].trim();
      if (!forceOcr && native.replace(/\s+/g, '').length >= 25) {
        pageMap.set(pageNum, {
          pageNumber: pageNum,
          chapterTitle: guessChapterHeading(native, `Page ${pageNum}`),
          sourceRef: `PDF Page ${pageNum}`,
          originalText: native,
          ocrUsed: false,
        });
      } else {
        pagesNeedingOcr.push(pageNum);
      }
    }

    const totalToOcr = pagesNeedingOcr.length;
    let completedOcr = 0;
    let skippedBlankCount = 0;

    const buildCurrentSnapshot = (): ExtractedBookResult => {
      const ordered = Array.from(pageMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, draft], idx) => ({ ...draft, pageNumber: idx + 1 }));
      return {
        title: detectedTitle || 'Untitled PDF',
        author: detectedAuthor || 'Unknown Author',
        coverDataUrl,
        chapterCount: Math.max(1, new Set(ordered.map((p) => p.chapterTitle)).size),
        pages: ordered,
        ocrPageCount,
        warnings: [...warnings],
      };
    };

    const concurrency = 3;
    let cursor = 0;

    const worker = async () => {
      while (cursor < pagesNeedingOcr.length) {
        if (signal?.aborted) return;
        const pageNum = pagesNeedingOcr[cursor++];
        onProgress?.({
          stage: 'Running Gemini Vision OCR',
          current: completedOcr,
          total: totalToOcr,
          detail: `Reading scanned PDF page ${pageNum} of ${totalPages}...`,
          extractedSoFar: pageMap.size,
        });

        try {
          const page = await pdf.getPage(pageNum);
          const canvas = await renderPdfPageToCanvas(page, 1.6);
          if (isCanvasMostlyBlank(canvas)) {
            skippedBlankCount++;
          } else {
            const imgBase64 = canvas.toDataURL('image/jpeg', 0.86);
            const ocr = await requestImageOcr(
              {
                imageBase64: imgBase64,
                mimeType: 'image/jpeg',
                pageHint: `Scanned PDF page ${pageNum} of "${detectedTitle}"`,
              },
              signal
            );
            if (ocr.extractedText.trim()) {
              if (pageNum === 1 && ocr.detectedTitle && detectedTitle === cleanFileNameToTitle(file.name)) {
                detectedTitle = ocr.detectedTitle;
              }
              if (pageNum === 1 && ocr.detectedAuthor && !detectedAuthor) {
                detectedAuthor = ocr.detectedAuthor;
              }
              pageMap.set(pageNum, {
                pageNumber: pageNum,
                chapterTitle: ocr.detectedTitle || guessChapterHeading(ocr.extractedText, `Page ${pageNum}`),
                sourceRef: `PDF Page ${pageNum}`,
                originalText: ocr.extractedText.trim(),
                ocrUsed: true,
                confidence: ocr.confidence,
              });
              ocrPageCount++;
              onPartialResult?.(buildCurrentSnapshot());
            } else {
              warnings.push(`Page ${pageNum} returned no readable text via OCR.`);
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          warnings.push(
            `Page ${pageNum} OCR failed (${err instanceof Error ? err.message : 'unknown error'}).`
          );
        } finally {
          completedOcr++;
          onProgress?.({
            stage: 'Running Gemini Vision OCR',
            current: completedOcr,
            total: totalToOcr,
            detail: `Processed ${completedOcr} of ${totalToOcr} scanned pages (${pageMap.size} readable)...`,
            extractedSoFar: pageMap.size,
          });
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, totalToOcr) }, () => worker()));
    checkAborted(signal);

    if (skippedBlankCount > 0) {
      warnings.push(`Skipped ${skippedBlankCount} blank ${skippedBlankCount === 1 ? 'page' : 'pages'}.`);
    }
  }

  const orderedPages: ImportedPageDraft[] = Array.from(pageMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, draft], idx) => ({
      ...draft,
      pageNumber: idx + 1,
    }));

  if (orderedPages.length === 0) {
    const firstWarn = warnings[0] ? ` Details: ${warnings[0]}` : '';
    throw new Error(
      `No readable text could be extracted from this PDF.${firstWarn} If it is a scanned PDF, check your connection and retry.`
    );
  }

  return {
    title: detectedTitle || 'Untitled PDF',
    author: detectedAuthor || 'Unknown Author',
    coverDataUrl,
    chapterCount: Math.max(1, new Set(orderedPages.map((p) => p.chapterTitle)).size),
    pages: orderedPages,
    ocrPageCount,
    warnings,
  };
}

/**
 * Namespace-safe XML element lookup (matches both <item> and <opf:item> / <dc:title>).
 */
function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const byNs = Array.from(root.getElementsByTagNameNS('*', localName));
  if (byNs.length > 0) return byNs;
  return Array.from(root.getElementsByTagName(localName));
}

function getZipEntry(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const exact = zip.file(targetPath);
  if (exact) return exact;
  const available = Object.keys(zip.files).filter((k) => !zip.files[k].dir);
  const matched = findMatchingZipPath(available, targetPath);
  return matched ? zip.file(matched) : null;
}

const BLOCK_CHILD_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, blockquote, li, pre, div, section, article, table';

interface ExtractedXhtmlSection {
  sectionTitle: string | null;
  paragraphs: string[];
}

function findMatchingFragmentTitle(
  node: Element,
  fragmentTitles: Map<string, string>,
  consumedIds: Set<string>
): string | null {
  if (fragmentTitles.size === 0) return null;

  const checkId = (rawId: string | null): string | null => {
    if (!rawId) return null;
    const key = rawId.trim().toLowerCase();
    if (!key || consumedIds.has(key)) return null;
    const found = fragmentTitles.get(key);
    if (found) {
      consumedIds.add(key);
      return found;
    }
    return null;
  };

  // 1. Direct id/name on the element itself
  const direct = checkId(node.getAttribute('id')) ?? checkId(node.getAttribute('name'));
  if (direct) return direct;

  // 2. Anchor <a id="..."> or nested span with id inside this leaf block
  const childWithId = node.querySelector('[id], a[name]');
  if (childWithId) {
    const childHit =
      checkId(childWithId.getAttribute('id')) ?? checkId(childWithId.getAttribute('name'));
    if (childHit) return childHit;
  }

  // 3. Parent <section id="..."> / <div id="..."> wrapper when visiting its first leaf block
  let parent = node.parentElement;
  while (parent && parent.tagName.toLowerCase() !== 'body') {
    const parentHit = checkId(parent.getAttribute('id'));
    if (parentHit) return parentHit;
    parent = parent.parentElement;
  }

  return null;
}

function extractParagraphsFromXhtml(
  xhtml: string,
  fragmentTitles?: Map<string, string>
): { heading: string; paragraphs: string[]; sections: ExtractedXhtmlSection[] } {
  const parser = new DOMParser();
  // Parsing as text/html gracefully handles HTML entities (&mdash;, &nbsp;, &rsquo;) and XHTML alike
  const htmlDoc = parser.parseFromString(xhtml, 'text/html');
  const body = htmlDoc.body || htmlDoc.documentElement;
  if (!body) return { heading: '', paragraphs: [], sections: [] };

  // Remove non-reading noise
  body.querySelectorAll('script, style, svg, nav, head').forEach((el) => el.remove());

  const headingNodes = Array.from(body.querySelectorAll('h1, h2, h3'))
    .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter(Boolean);

  const primaryHeading = headingNodes[0] ?? '';
  const secondaryHeading = headingNodes[1] ?? '';
  const matchedHeadingTexts = new Set<string>();
  let heading = primaryHeading;

  if (primaryHeading) {
    matchedHeadingTexts.add(primaryHeading.toLowerCase());
    if (
      isGenericChapterLabel(primaryHeading) &&
      secondaryHeading &&
      looksLikeChapterSubtitle(secondaryHeading)
    ) {
      heading = combineChapterLabelAndName(primaryHeading, secondaryHeading);
      matchedHeadingTexts.add(secondaryHeading.toLowerCase());
    } else {
      heading = normalizeHeadingCasing(primaryHeading);
    }
  }

  const totalBodyChars = (body.textContent ?? '').replace(/\s+/g, '').length;
  if (totalBodyChars === 0) {
    return { heading, paragraphs: [], sections: [] };
  }

  const candidateNodes = body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, blockquote, li, pre, div, section, article');
  const paragraphs: string[] = [];
  const sections: ExtractedXhtmlSection[] = [{ sectionTitle: null, paragraphs: [] }];
  const consumedFragmentIds = new Set<string>();
  const fragMap = fragmentTitles ?? new Map<string, string>();

  candidateNodes.forEach((node) => {
    const tag = node.tagName.toLowerCase();
    // Skip container elements that hold nested block children (we will collect their children instead)
    if ((tag === 'div' || tag === 'section' || tag === 'article' || tag === 'blockquote' || tag === 'li') && node.querySelector(BLOCK_CHILD_SELECTOR)) {
      return;
    }

    const matchedSectionTitle = findMatchingFragmentTitle(node, fragMap, consumedFragmentIds);
    if (matchedSectionTitle) {
      const currentSec = sections[sections.length - 1];
      if (currentSec.paragraphs.length === 0 && !currentSec.sectionTitle) {
        currentSec.sectionTitle = matchedSectionTitle;
      } else {
        sections.push({ sectionTitle: matchedSectionTitle, paragraphs: [] });
      }
    }

    // Preserve <br> line breaks inside leaf divs/paragraphs
    const clone = node.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    const rawText = (clone.textContent ?? '').trim();
    if (!rawText) return;

    const subBlocks = rawText
      .split(/\n{2,}/)
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    for (const text of subBlocks) {
      // Do not duplicate the chapter title heading or subtitle as the first body paragraph
      if (paragraphs.length === 0 && matchedHeadingTexts.has(text.toLowerCase())) {
        continue;
      }
      // If heading was still generic (e.g. <h1 class="num">Chapter 1</h1> + <p class="title">Happiness Revisited</p>), promote subtitle
      if (
        paragraphs.length === 0 &&
        heading &&
        isGenericChapterLabel(heading) &&
        looksLikeChapterSubtitle(text)
      ) {
        heading = combineChapterLabelAndName(heading, text);
        matchedHeadingTexts.add(text.toLowerCase());
        continue;
      }
      if (paragraphs[paragraphs.length - 1] !== text) {
        paragraphs.push(text);
        sections[sections.length - 1].paragraphs.push(text);
      }
    }
  });

  // Safety net: if structured extraction missed most of the page text (e.g. text nodes directly inside <body> or mixed inline/div markup)
  const capturedChars = paragraphs.join('').replace(/\s+/g, '').length;
  const headingChars = heading.replace(/\s+/g, '').length;
  const expectedBodyChars = Math.max(0, totalBodyChars - headingChars);

  if (paragraphs.length === 0 || (expectedBodyChars > 80 && capturedChars < expectedBodyChars * 0.4)) {
    const cloneBody = body.cloneNode(true) as HTMLElement;
    cloneBody.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    cloneBody.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, li, blockquote').forEach((el) => {
      el.append('\n\n');
    });
    const fallbackParagraphs = (cloneBody.textContent ?? '')
      .split(/\n{2,}/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const filteredFallback = fallbackParagraphs.filter((text, idx) => {
      if (idx <= 1 && matchedHeadingTexts.has(text.toLowerCase()) && fallbackParagraphs.length > 1) {
        return false;
      }
      return true;
    });

    if (filteredFallback.length > 0) {
      return {
        heading,
        paragraphs: filteredFallback,
        sections: [{ sectionTitle: null, paragraphs: filteredFallback }],
      };
    }
  }

  // If the chapter only contained a title/short text and nothing else, preserve it rather than dropping the page
  if (paragraphs.length === 0 && heading) {
    return {
      heading,
      paragraphs: [heading],
      sections: [{ sectionTitle: null, paragraphs: [heading] }],
    };
  }

  const nonEmptySections = sections.filter((s) => s.paragraphs.length > 0);
  return {
    heading,
    paragraphs,
    sections: nonEmptySections.length > 0 ? nonEmptySections : [{ sectionTitle: null, paragraphs }],
  };
}

function normalizeEpubTocPath(rawPath: string): string {
  const withoutHash = rawPath.split('#')[0].split('?')[0].replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    return decodeURIComponent(withoutHash).toLowerCase();
  } catch {
    return withoutHash.toLowerCase();
  }
}

function extractEpubHrefFragment(rawPath: string): string {
  const hashIdx = rawPath.indexOf('#');
  if (hashIdx === -1) return '';
  const frag = rawPath.slice(hashIdx + 1).split('?')[0].trim();
  try {
    return decodeURIComponent(frag).toLowerCase();
  } catch {
    return frag.toLowerCase();
  }
}

interface EpubTocData {
  fileMap: Map<string, string>;
  fragmentMap: Map<string, Map<string, string>>;
}

function getDirectChildrenByLocalName(parent: Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  return Array.from(parent.children).filter(
    (child) => (child.localName || child.tagName || '').toLowerCase() === target
  );
}

async function extractEpubTocMap(
  zip: JSZip,
  opfDir: string,
  manifestMap: Map<string, { href: string; mediaType: string; properties: string }>,
  parser: DOMParser
): Promise<EpubTocData> {
  const fileMap = new Map<string, string>();
  const fileDepthMap = new Map<string, number>();
  const fragmentMap = new Map<string, Map<string, string>>();

  const registerEntry = (
    baseDir: string,
    href: string,
    label: string,
    depth: number,
    parentTitle: string
  ) => {
    const cleanLabel = normalizeHeadingCasing(label.replace(/\s+/g, ' ').trim());
    if (!href || !cleanLabel) return;
    const resolved = normalizeEpubTocPath(resolveRelativePath(baseDir, href));
    if (!resolved) return;

    const fragment = extractEpubHrefFragment(href);
    const formattedTitle =
      depth > 0 && parentTitle
        ? formatHierarchicalChapterTitle(parentTitle, cleanLabel)
        : cleanLabel;

    if (fragment) {
      let fragEntries = fragmentMap.get(resolved);
      if (!fragEntries) {
        fragEntries = new Map<string, string>();
        fragmentMap.set(resolved, fragEntries);
      }
      if (!fragEntries.has(fragment)) {
        fragEntries.set(fragment, formattedTitle);
      }
    }

    const existing = fileMap.get(resolved);
    const existingDepth = fileDepthMap.get(resolved) ?? Number.POSITIVE_INFINITY;
    const shouldSetFile =
      !existing ||
      (depth < existingDepth) ||
      (depth === existingDepth && isGenericChapterLabel(existing) && !isGenericChapterLabel(cleanLabel));

    if (shouldSetFile && (!fragment || !existing)) {
      fileMap.set(resolved, formattedTitle);
      fileDepthMap.set(resolved, depth);
    }
  };

  // 1. Try EPUB3 Navigation Document (properties="nav") preserving nested <ol><li> hierarchy
  for (const item of manifestMap.values()) {
    const props = item.properties.toLowerCase().split(/\s+/);
    if (props.includes('nav')) {
      const navPath = resolveRelativePath(opfDir, item.href);
      const navEntry = getZipEntry(zip, navPath);
      if (navEntry) {
        try {
          const navHtml = await navEntry.async('string');
          const navDoc = parser.parseFromString(navHtml, 'text/html');
          const navDir = navEntry.name.includes('/')
            ? navEntry.name.slice(0, navEntry.name.lastIndexOf('/'))
            : '';
          const tocNav =
            Array.from(navDoc.querySelectorAll('nav')).find((n) => {
              const epubType = (n.getAttribute('epub:type') || n.getAttribute('type') || n.getAttribute('role') || '').toLowerCase();
              return epubType.includes('toc') || epubType.includes('doc-toc');
            }) ?? navDoc.querySelector('nav');

          const walkList = (listEl: Element, depth: number, parentTitle: string) => {
            const listItems = getDirectChildrenByLocalName(listEl, 'li');
            for (const li of listItems) {
              const directLink = Array.from(li.children).find(
                (el) => el.tagName.toLowerCase() === 'a' && el.hasAttribute('href')
              );
              const directSpan = Array.from(li.children).find(
                (el) => el.tagName.toLowerCase() === 'span'
              );
              const label = (directLink?.textContent || directSpan?.textContent || '').replace(/\s+/g, ' ').trim();
              const href = directLink?.getAttribute('href') || '';
              if (href && label) {
                registerEntry(navDir, href, label, depth, parentTitle);
              }
              const nextParent = depth === 0 ? (normalizeHeadingCasing(label) || parentTitle) : parentTitle;
              const childLists = Array.from(li.children).filter((el) => {
                const tag = el.tagName.toLowerCase();
                return tag === 'ol' || tag === 'ul';
              });
              for (const childList of childLists) {
                walkList(childList, depth + 1, nextParent);
              }
            }
          };

          if (tocNav) {
            const rootLists = Array.from(tocNav.children).filter((el) => {
              const tag = el.tagName.toLowerCase();
              return tag === 'ol' || tag === 'ul';
            });
            if (rootLists.length > 0) {
              for (const rootList of rootLists) {
                walkList(rootList, 0, '');
              }
            } else {
              for (const a of Array.from(tocNav.querySelectorAll('a[href]'))) {
                registerEntry(navDir, a.getAttribute('href') || '', a.textContent || '', 0, '');
              }
            }
          }
        } catch {
          // Ignore malformed nav doc
        }
      }
    }
  }

  // 2. Try EPUB2 NCX Table of Contents (toc.ncx) preserving nested <navPoint> hierarchy
  let ncxHref = '';
  for (const item of manifestMap.values()) {
    if (item.mediaType.toLowerCase().includes('dtbncx') || /\.ncx$/i.test(item.href)) {
      ncxHref = item.href;
      break;
    }
  }
  const ncxPath = ncxHref
    ? resolveRelativePath(opfDir, ncxHref)
    : Object.keys(zip.files).find((k) => !zip.files[k].dir && /\.ncx$/i.test(k)) || '';

  if (ncxPath) {
    const ncxEntry = getZipEntry(zip, ncxPath);
    if (ncxEntry) {
      try {
        const ncxXml = await ncxEntry.async('string');
        const ncxDoc = parser.parseFromString(ncxXml, 'application/xml');
        const ncxDir = ncxEntry.name.includes('/')
          ? ncxEntry.name.slice(0, ncxEntry.name.lastIndexOf('/'))
          : '';

        const walkNavPoints = (container: Element, depth: number, parentTitle: string) => {
          const directPoints = getDirectChildrenByLocalName(container, 'navPoint');
          for (const navPoint of directPoints) {
            const navLabelEl = getDirectChildrenByLocalName(navPoint, 'navLabel')[0];
            const textEl = navLabelEl ? getElementsByLocalName(navLabelEl, 'text')[0] : null;
            const contentEl = getDirectChildrenByLocalName(navPoint, 'content')[0];
            const label = (textEl?.textContent ?? '').replace(/\s+/g, ' ').trim();
            const src = contentEl?.getAttribute('src') ?? '';
            if (src && label) {
              registerEntry(ncxDir, src, label, depth, parentTitle);
            }
            const nextParent = depth === 0 ? (normalizeHeadingCasing(label) || parentTitle) : parentTitle;
            walkNavPoints(navPoint, depth + 1, nextParent);
          }
        };

        const navMapEl = getElementsByLocalName(ncxDoc, 'navMap')[0];
        if (navMapEl) {
          walkNavPoints(navMapEl, 0, '');
        }
      } catch {
        // Ignore malformed NCX
      }
    }
  }

  return { fileMap, fragmentMap };
}

function chooseBestEpubChapterTitle(
  tocTitle: string | undefined,
  heading: string,
  chapterIndex: number
): string {
  const cleanToc = (tocTitle || '').replace(/\s+/g, ' ').trim();
  const cleanHeading = (heading || '').replace(/\s+/g, ' ').trim();

  // Preserve hierarchical "Parent › Child" TOC titles intact
  if (cleanToc.includes(HIERARCHY_DELIMITER)) {
    const { parentTitle, childTitle } = splitHierarchicalTitle(cleanToc);
    if (parentTitle && childTitle) {
      return formatHierarchicalChapterTitle(parentTitle, childTitle);
    }
  }

  if (cleanToc && cleanHeading) {
    if (!isGenericChapterLabel(cleanToc)) {
      if (isGenericChapterLabel(cleanHeading)) {
        return combineChapterLabelAndName(cleanHeading, cleanToc);
      }
      return normalizeHeadingCasing(cleanToc);
    }
    if (!isGenericChapterLabel(cleanHeading)) {
      return combineChapterLabelAndName(cleanToc, cleanHeading);
    }
    return normalizeHeadingCasing(cleanToc);
  }

  if (cleanToc) return normalizeHeadingCasing(cleanToc);
  if (cleanHeading) return normalizeHeadingCasing(cleanHeading);
  return `Chapter ${chapterIndex}`;
}

export async function extractEpubBook(
  file: File,
  options: ExtractionOptions = {}
): Promise<ExtractedBookResult> {
  const { onProgress, signal } = options;
  onProgress?.({ stage: 'Unpacking EPUB', current: 0, total: 1, detail: 'Reading EPUB archive...' });

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new Error('Could not open EPUB archive. Verify that the file is a valid, DRM-free .epub ebook.');
  }
  checkAborted(signal);

  const parser = new DOMParser();
  let opfPath = '';

  const containerFile = getZipEntry(zip, 'META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('string');
    const containerDoc = parser.parseFromString(containerXml, 'application/xml');
    const rootfileEl = getElementsByLocalName(containerDoc, 'rootfile')[0];
    opfPath = rootfileEl?.getAttribute('full-path')?.trim() ?? '';
  }

  // Fallback: locate any .opf file in the archive if container.xml is absent or malformed
  if (!opfPath || !getZipEntry(zip, opfPath)) {
    const fallbackOpf = Object.keys(zip.files).find((k) => !zip.files[k].dir && /\.opf$/i.test(k));
    if (fallbackOpf) {
      opfPath = fallbackOpf;
    }
  }

  const opfEntry = opfPath ? getZipEntry(zip, opfPath) : null;
  if (!opfEntry) {
    throw new Error('Invalid EPUB file: could not locate the OPF package manifest.');
  }

  const opfXml = await opfEntry.async('string');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');
  const cleanOpfPath = opfEntry.name.replace(/\\/g, '/');
  const opfDir = cleanOpfPath.includes('/') ? cleanOpfPath.slice(0, cleanOpfPath.lastIndexOf('/')) : '';

  const titleEl = getElementsByLocalName(opfDoc, 'title')[0];
  const authorEl = getElementsByLocalName(opfDoc, 'creator')[0];
  const detectedTitle = titleEl?.textContent?.trim() || cleanFileNameToTitle(file.name) || 'Untitled EPUB';
  const detectedAuthor = authorEl?.textContent?.trim() || 'Unknown Author';

  const manifestMap = new Map<string, { href: string; mediaType: string; properties: string }>();
  for (const item of getElementsByLocalName(opfDoc, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      manifestMap.set(id, {
        href,
        mediaType: item.getAttribute('media-type') ?? '',
        properties: item.getAttribute('properties') ?? '',
      });
    }
  }

  // Attempt cover image extraction
  let coverDataUrl = '';
  try {
    const metaEls = getElementsByLocalName(opfDoc, 'meta');
    const coverMeta = metaEls.find((m) => (m.getAttribute('name') || '').toLowerCase() === 'cover');
    const coverId = coverMeta?.getAttribute('content');
    let coverItem = coverId ? manifestMap.get(coverId) : undefined;
    if (!coverItem) {
      for (const item of manifestMap.values()) {
        if (item.properties.includes('cover-image') || /cover.*\.(jpe?g|png|webp)$/i.test(item.href)) {
          coverItem = item;
          break;
        }
      }
    }
    if (coverItem && (coverItem.mediaType.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(coverItem.href))) {
      const fullCoverPath = resolveRelativePath(opfDir, coverItem.href);
      const coverEntry = getZipEntry(zip, fullCoverPath);
      if (coverEntry) {
        const blob = await coverEntry.async('blob');
        coverDataUrl = await compressBlobToDataUrl(blob);
      }
    }
  } catch {
    // Optional cover
  }

  let chapterPaths: string[] = [];
  const spineRefs = getElementsByLocalName(opfDoc, 'itemref')
    .map((ref) => ref.getAttribute('idref'))
    .filter((id): id is string => Boolean(id));

  for (const idref of spineRefs) {
    const manifestItem = manifestMap.get(idref);
    if (manifestItem) {
      chapterPaths.push(resolveRelativePath(opfDir, manifestItem.href));
    }
  }

  // Fallback if spine was empty or unparseable: collect all HTML/XHTML files in archive order
  if (chapterPaths.length === 0) {
    chapterPaths = Object.keys(zip.files)
      .filter((k) => !zip.files[k].dir && /\.(xhtml|html|htm)$/i.test(k) && !/toc|nav/i.test(k))
      .sort();
  }

  if (chapterPaths.length === 0) {
    throw new Error('This EPUB has no readable chapters in its spine.');
  }

  const { fileMap: tocMap, fragmentMap } = await extractEpubTocMap(zip, opfDir, manifestMap, parser);

  const pages: ImportedPageDraft[] = [];
  const warnings: string[] = [];
  let chapterCount = 0;

  for (let i = 0; i < chapterPaths.length; i++) {
    checkAborted(signal);
    onProgress?.({
      stage: 'Extracting EPUB chapters',
      current: i + 1,
      total: chapterPaths.length,
      detail: `Reading chapter ${i + 1} of ${chapterPaths.length}...`,
    });

    const chapterPath = chapterPaths[i];
    const entry = getZipEntry(zip, chapterPath);
    if (!entry) {
      warnings.push(`Missing chapter file "${chapterPath}" was skipped.`);
      continue;
    }

    const xhtml = await entry.async('string');
    const normalizedEntry = normalizeEpubTocPath(entry.name);
    const normalizedPath = normalizeEpubTocPath(chapterPath);
    const fileFragments = fragmentMap.get(normalizedEntry) ?? fragmentMap.get(normalizedPath);

    const { heading, paragraphs, sections } = extractParagraphsFromXhtml(xhtml, fileFragments);
    if (paragraphs.length === 0) continue;

    chapterCount++;
    const tocTitle = tocMap.get(normalizedEntry) ?? tocMap.get(normalizedPath);
    const baseChapterTitle = chooseBestEpubChapterTitle(tocTitle, heading, chapterCount);

    const hasDistinctFragmentSections =
      sections.length > 1 || (sections.length === 1 && Boolean(sections[0].sectionTitle));

    if (hasDistinctFragmentSections) {
      for (const sec of sections) {
        const secTitle = sec.sectionTitle || baseChapterTitle;
        const reflowed = paginateParagraphs(sec.paragraphs, secTitle, pages.length + 1, 1750);
        for (const p of reflowed) {
          pages.push({
            pageNumber: p.pageNumber,
            chapterTitle: p.chapterTitle,
            sourceRef: p.sourceRef,
            originalText: p.originalText,
          });
        }
      }
    } else {
      const reflowed = paginateParagraphs(paragraphs, baseChapterTitle, pages.length + 1, 1750);
      for (const p of reflowed) {
        pages.push({
          pageNumber: p.pageNumber,
          chapterTitle: p.chapterTitle,
          sourceRef: p.sourceRef,
          originalText: p.originalText,
        });
      }
    }
  }

  if (pages.length === 0) {
    throw new Error(
      'Could not extract readable text from this EPUB file. Check whether the file is DRM-protected or image-only.'
    );
  }

  return {
    title: detectedTitle,
    author: detectedAuthor,
    coverDataUrl,
    chapterCount: Math.max(1, chapterCount),
    pages,
    ocrPageCount: 0,
    warnings,
  };
}

export async function extractImagesBook(
  files: File[],
  options: ExtractionOptions = {}
): Promise<ExtractedBookResult> {
  const { onProgress, onPartialResult, signal } = options;
  if (files.length === 0) {
    throw new Error('Select at least one image or screenshot to import.');
  }

  let detectedTitle = cleanFileNameToTitle(files[0].name) || 'Imported Screenshots';
  let detectedAuthor = 'Unknown Author';
  let coverDataUrl = '';
  const warnings: string[] = [];

  try {
    coverDataUrl = await compressBlobToDataUrl(files[0], 340, 0.72);
  } catch {
    // Optional cover
  }

  const pageResults = new Map<number, ImportedPageDraft>();
  let completed = 0;

  const buildSnapshot = (): ExtractedBookResult => {
    const ordered = Array.from(pageResults.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, draft], idx) => ({ ...draft, pageNumber: idx + 1 }));
    return {
      title: detectedTitle,
      author: detectedAuthor,
      coverDataUrl,
      chapterCount: Math.max(1, ordered.length),
      pages: ordered,
      ocrPageCount: ordered.length,
      warnings: [...warnings],
    };
  };

  let cursor = 0;
  const concurrency = 2;

  const worker = async () => {
    while (cursor < files.length) {
      if (signal?.aborted) return;
      const idx = cursor++;
      const file = files[idx];

      onProgress?.({
        stage: 'Reading screenshots with Gemini Vision OCR',
        current: completed,
        total: files.length,
        detail: `Extracting text from image ${idx + 1} of ${files.length} (${file.name})...`,
        extractedSoFar: pageResults.size,
      });

      try {
        const prepared = await prepareImageForOcr(file);
        const ocr = await requestImageOcr(
          {
            imageBase64: prepared.base64,
            mimeType: prepared.mimeType,
            pageHint: `Screenshot ${idx + 1} of ${files.length} (${file.name})`,
          },
          signal
        );

        if (idx === 0) {
          if (ocr.detectedTitle) detectedTitle = ocr.detectedTitle;
          if (ocr.detectedAuthor) detectedAuthor = ocr.detectedAuthor;
        }

        if (!ocr.extractedText.trim()) {
          warnings.push(`Image ${idx + 1} (${file.name}) returned little or no text. You can edit it manually below.`);
        }

        pageResults.set(idx, {
          pageNumber: idx + 1,
          chapterTitle: ocr.detectedTitle || `Image ${idx + 1}`,
          sourceRef: `Image ${idx + 1} · ${file.name}`,
          originalText: ocr.extractedText || '',
          ocrUsed: true,
          confidence: ocr.confidence,
        });
        onPartialResult?.(buildSnapshot());
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        warnings.push(`Image ${idx + 1} (${file.name}) failed: ${err instanceof Error ? err.message : 'OCR error'}.`);
        pageResults.set(idx, {
          pageNumber: idx + 1,
          chapterTitle: `Image ${idx + 1}`,
          sourceRef: `Image ${idx + 1} · ${file.name}`,
          originalText: '',
          ocrUsed: true,
          confidence: 'low',
        });
      } finally {
        completed++;
        onProgress?.({
          stage: 'Reading screenshots with Gemini Vision OCR',
          current: completed,
          total: files.length,
          detail: `Processed ${completed} of ${files.length} images...`,
          extractedSoFar: pageResults.size,
        });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, () => worker()));
  checkAborted(signal);

  const orderedPages = Array.from(pageResults.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, draft], idx) => ({ ...draft, pageNumber: idx + 1 }));

  const hasAnyText = orderedPages.some((p) => p.originalText.trim().length > 0);
  if (!hasAnyText) {
    const firstWarn = warnings[0] ? ` (${warnings[0]})` : '';
    throw new Error(
      `OCR could not detect readable text in the uploaded images${firstWarn}. Try clearer screenshots or retry.`
    );
  }

  return {
    title: detectedTitle,
    author: detectedAuthor,
    coverDataUrl,
    chapterCount: orderedPages.length,
    pages: orderedPages,
    ocrPageCount: orderedPages.length,
    warnings,
  };
}
