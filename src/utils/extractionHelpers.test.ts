import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPdfExtraction,
  detectSourceTypeFromFile,
  findMatchingZipPath,
  normalizeExtractedText,
  rebuildPdfPageParagraphs,
  resolveRelativePath,
  safeParseJsonObject,
} from './extractionHelpers.ts';

describe('extractionHelpers', () => {
  it('normalizes ligatures and soft hyphens without altering prose', () => {
    const cleaned = normalizeExtractedText('The \uFB01rst \uFB02ight had a soft\u00ADhyphen.\u0000');
    assert.equal(cleaned, 'The first flight had a softhyphen.');
  });

  it('rebuilds PDF paragraphs, rejoins line-wrap hyphens, and preserves paragraph breaks', () => {
    const text = rebuildPdfPageParagraphs([
      { str: 'Chapter One', transform: [1, 0, 0, 1, 50, 720], hasEOL: true },
      { str: 'All states that have held sway over men are either re-', transform: [1, 0, 0, 1, 50, 680], hasEOL: true },
      { str: 'publics or principalities.', transform: [1, 0, 0, 1, 50, 666], hasEOL: true },
      { str: 'Hereditary states are far easier to maintain.', transform: [1, 0, 0, 1, 50, 630], hasEOL: true },
    ]);
    assert.ok(text.includes('republics or principalities.'));
    assert.equal(text.split('\n\n').length, 3);
  });

  it('resolves relative EPUB paths and matches zip entries across case, slashes, and encoding', () => {
    assert.equal(resolveRelativePath('OEBPS/Text', '../Styles/ch%201.xhtml#top'), 'OEBPS/Styles/ch 1.xhtml');
    assert.equal(resolveRelativePath('', '/OEBPS/content.opf'), 'OEBPS/content.opf');

    const files = ['META-INF/container.xml', 'OEBPS/Content.OPF', 'OEBPS/Text/Chapter 1.xhtml'];
    assert.equal(findMatchingZipPath(files, '/oebps/content.opf'), 'OEBPS/Content.OPF');
    assert.equal(findMatchingZipPath(files, 'OEBPS/Text/Chapter%201.xhtml'), 'OEBPS/Text/Chapter 1.xhtml');
  });

  it('classifies text PDFs with blank/cover front-matter as text PDFs rather than scanned PDFs', () => {
    // Cover (0), blank (0), half-title (9), then 10 full pages
    const counts = [0, 0, 9, 1200, 1400, 1100, 1300, 1250, 1150, 1000, 900, 850, 920];
    const res = classifyPdfExtraction(counts);
    assert.equal(res.isScannedPdf, false);
    assert.equal(res.readableTextPageCount, 10);
    assert.deepEqual(res.emptyOrSparsePages, [1, 2, 3]);
  });

  it('classifies image-only PDFs as scanned PDFs needing OCR', () => {
    const res = classifyPdfExtraction([0, 0, 0, 4, 0]);
    assert.equal(res.isScannedPdf, true);
    assert.equal(res.readableTextPageCount, 0);
  });

  it('auto-detects PDF, EPUB, and image files accurately', () => {
    assert.equal(detectSourceTypeFromFile({ name: 'book.PDF', type: '' }), 'pdf');
    assert.equal(detectSourceTypeFromFile({ name: 'novel.epub', type: 'application/octet-stream' }), 'epub');
    assert.equal(detectSourceTypeFromFile({ name: 'IMG_001.PNG', type: 'image/png' }), 'images');
    assert.equal(detectSourceTypeFromFile({ name: 'notes.txt', type: 'text/plain' }), null);
  });

  it('parses JSON safely even when wrapped in markdown fences', () => {
    const parsed = safeParseJsonObject('```json\n{"extractedText":"Hello world","confidence":"high"}\n```');
    assert.deepEqual(parsed, { extractedText: 'Hello world', confidence: 'high' });
  });
});
