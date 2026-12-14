import type { BookPage } from '../types/readly';

export const HIERARCHY_DELIMITER = ' › ';

export interface SubchapterEntry {
  id: string;
  title: string;
  rawTitle: string;
  startPage: number;
  endPage: number;
  pageCount: number;
  preview: string;
}

export interface ChapterEntry {
  id: string;
  index: number;
  rawTitle: string;
  displayTitle: string;
  chapterLabel: string;
  chapterName: string;
  startPage: number;
  endPage: number;
  pageCount: number;
  preview: string;
  subchapters: SubchapterEntry[];
}

const GENERIC_CHAPTER_REGEX =
  /^(?:chapter|ch\.?|part|section|book|unit|lesson|module|page|p\.?|image|img\.?)\s*(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|twenty[- ]?one|twenty[- ]?two|twenty[- ]?three|twenty[- ]?four|twenty[- ]?five|thirty|forty|fifty)?\s*[:.\-\u2013\u2014]?$/i;

const BARE_NUMBER_REGEX = /^(?:\d+|[ivxlcdm]+)\.?\s*$/i;

const EXPLICIT_CHAPTER_PREFIX_REGEX =
  /^(?:(chapter|ch\.?|part|book|unit|lesson)\s+(\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty))\b(?:[\s:.\-\u2013\u2014]+(.+))?$/i;

const NUMBERED_CHAPTER_REGEX = /^(\d+|[IVXLCDM]+)\s*[:.\-\u2013\u2014]\s+([A-Za-z].+)$/;

const DECIMAL_SUBHEADING_REGEX =
  /^(?:(?:section|sec\.?|topic|subchapter)\s+)?(\d+(?:\.\d+)+|[A-Z]\.\d+)\b(?:[\s:.\-\u2013\u2014]+(.+))?$/i;

const EXPLICIT_SUBSECTION_PREFIX_REGEX =
  /^(?:section|sec\.?|topic|subchapter|subsection|module)\s+(?:\d+(?:\.\d+)*|[a-z])\b/i;

const SPECIAL_SECTION_REGEX =
  /^(prologue|epilogue|introduction|preface|foreword|afterword|acknowledgments?|acknowledgements?|conclusion|appendix(?:\s+[a-z0-9]+)?|notes|endnotes|bibliography|references|glossary|index|contents|table of contents|about the author|dedication|copyright|title page)\b(?:[\s:.\-\u2013\u2014]+(.+))?$/i;

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};

function parseRomanOrNumber(token: string): number | null {
  const clean = token.trim().toLowerCase();
  if (/^\d+$/.test(clean)) return Number(clean);
  if (WORD_NUMBERS[clean] !== undefined) return WORD_NUMBERS[clean];
  if (/^[ivxlcdm]+$/i.test(clean)) {
    const vals: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
    let total = 0;
    for (let i = 0; i < clean.length; i++) {
      const curr = vals[clean[i]];
      const next = vals[clean[i + 1]] ?? 0;
      total += curr < next ? -curr : curr;
    }
    return total > 0 ? total : null;
  }
  return null;
}

/**
 * Combines a parent chapter title and child topic/subchapter title into a single
 * Firestore-safe string (<= 230 chars) using the canonical hierarchy delimiter.
 */
export function formatHierarchicalChapterTitle(parentTitle: string, childTitle: string): string {
  const cleanParent = normalizeHeadingCasing(parentTitle).trim();
  const cleanChild = normalizeHeadingCasing(childTitle).trim();
  if (!cleanParent) return cleanChild.slice(0, 230);
  if (!cleanChild || cleanParent.toLowerCase() === cleanChild.toLowerCase()) {
    return cleanParent.slice(0, 230);
  }
  const combined = `${cleanParent}${HIERARCHY_DELIMITER}${cleanChild}`;
  return combined.length <= 230 ? combined : combined.slice(0, 230).trim();
}

/**
 * Splits a raw chapter title into parent chapter and optional subchapter/topic
 * if an explicit hierarchy delimiter is present.
 */
export function splitHierarchicalTitle(rawTitle: string): {
  parentTitle: string;
  childTitle: string | null;
} {
  const clean = (rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { parentTitle: '', childTitle: null };

  const delimIdx = clean.indexOf(HIERARCHY_DELIMITER);
  if (delimIdx > 0) {
    const parentTitle = clean.slice(0, delimIdx).trim();
    const childTitle = clean.slice(delimIdx + HIERARCHY_DELIMITER.length).trim();
    if (parentTitle && childTitle && parentTitle.toLowerCase() !== childTitle.toLowerCase()) {
      return { parentTitle, childTitle };
    }
    return { parentTitle: parentTitle || clean, childTitle: null };
  }

  return { parentTitle: clean, childTitle: null };
}

/**
 * Returns true if a heading is purely a generic number/label (e.g. "Chapter 1", "Part II", "Page 14")
 * with no descriptive chapter name attached.
 */
export function isGenericChapterLabel(title: string): boolean {
  const clean = (title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return true;
  return GENERIC_CHAPTER_REGEX.test(clean) || BARE_NUMBER_REGEX.test(clean);
}

/**
 * Returns true if a heading looks like a numbered decimal subsection (e.g. "1.1 Overview", "2.3.1 Case Study").
 */
export function isDecimalSubheading(title: string): boolean {
  const clean = (title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  return DECIMAL_SUBHEADING_REGEX.test(clean);
}

/**
 * Returns true if a heading is an explicit top-level chapter marker
 * (e.g. "Chapter 1", "Chapter 2: Flow", "Part I", "1. Happiness Revisited").
 */
export function isExplicitMajorChapterHeading(title: string): boolean {
  const clean = (title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  if (isDecimalSubheading(clean)) return false;
  if (EXPLICIT_CHAPTER_PREFIX_REGEX.test(clean)) return true;
  if (NUMBERED_CHAPTER_REGEX.test(clean)) {
    const match = clean.match(NUMBERED_CHAPTER_REGEX);
    if (match) {
      const num = parseRomanOrNumber(match[1]);
      if (num !== null && num >= 1 && num <= 150) return true;
    }
  }
  return false;
}

/**
 * Returns true if a heading is a standard front-matter or back-matter top-level section
 * (e.g. "Introduction", "Preface", "Contents", "Epilogue", "Appendix A").
 */
export function isSpecialTopLevelSection(title: string): boolean {
  const clean = (title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  return SPECIAL_SECTION_REGEX.test(clean);
}

/**
 * Converts shouting ALL CAPS headings (e.g. "HAPPINESS REVISITED") into readable Title Case
 * while keeping normal mixed-case titles untouched.
 */
export function normalizeHeadingCasing(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const letters = clean.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && letters === letters.toUpperCase()) {
    const minorWords = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'the', 'to', 'with']);
    return clean
      .toLowerCase()
      .split(' ')
      .map((word, idx) => {
        if (idx > 0 && minorWords.has(word)) return word;
        return word.replace(/^([^a-z]*)([a-z])/, (_, pre: string, ch: string) => `${pre}${ch.toUpperCase()}`);
      })
      .join(' ');
  }
  return clean;
}

/**
 * Checks whether a short standalone line/paragraph at the start of a chapter looks like
 * a descriptive chapter subtitle (e.g. "Happiness Revisited") rather than body prose.
 */
export function looksLikeChapterSubtitle(candidate: string): boolean {
  const clean = candidate.replace(/\s+/g, ' ').trim();
  if (!clean || clean.length < 2 || clean.length > 95) return false;
  if (isGenericChapterLabel(clean)) return false;

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 13) return false;

  // Body prose sentences almost always end in period/comma/semicolon or start with quotes
  if (/[.,;:]$/.test(clean)) return false;
  if (/^["'\u201C\u2018]/.test(clean) && words.length > 6) return false;
  // Exclude copyright/ISBN/page-number noise
  if (/^(copyright|isbn|all rights reserved|published by|printed in|\d+\s*$)/i.test(clean)) {
    return false;
  }

  return true;
}

/**
 * Combines a chapter number/label (e.g. "Chapter 1") and a descriptive title
 * (e.g. "Happiness Revisited") without duplicating prefixes.
 */
export function combineChapterLabelAndName(label: string, name: string): string {
  const cleanLabel = normalizeHeadingCasing(label).replace(/[:.\-\u2013\u2014]+$/, '').trim();
  const cleanName = normalizeHeadingCasing(name).replace(/^[:.\-\u2013\u2014]+/, '').trim();

  if (!cleanLabel) return cleanName;
  if (!cleanName) return cleanLabel;
  if (cleanName.toLowerCase().includes(cleanLabel.toLowerCase())) return cleanName;
  if (cleanLabel.toLowerCase().includes(cleanName.toLowerCase())) return cleanLabel;

  return `${cleanLabel}: ${cleanName}`;
}

/**
 * Splits a full chapter display title like "Chapter 1: Happiness Revisited" into
 * { chapterLabel: "Chapter 1", chapterName: "Happiness Revisited" } for clean UI rendering.
 */
export function splitChapterDisplayTitle(displayTitle: string): {
  chapterLabel: string;
  chapterName: string;
} {
  const clean = (displayTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { chapterLabel: '', chapterName: '' };

  const match = clean.match(EXPLICIT_CHAPTER_PREFIX_REGEX);
  if (match && match[3]?.trim()) {
    return {
      chapterLabel: `${normalizeHeadingCasing(match[1])} ${match[2]}`,
      chapterName: normalizeHeadingCasing(match[3].trim()),
    };
  }

  // Handle "1. Happiness Revisited" or "1: Happiness Revisited" (but not decimal "1.1 Topic")
  if (!isDecimalSubheading(clean)) {
    const numMatch = clean.match(/^(\d+|[IVXLCDM]+)\s*[:.\-\u2013\u2014]\s+(.+)$/);
    if (numMatch && numMatch[2]?.trim()) {
      return {
        chapterLabel: `Chapter ${numMatch[1]}`,
        chapterName: normalizeHeadingCasing(numMatch[2].trim()),
      };
    }
  }

  return { chapterLabel: '', chapterName: normalizeHeadingCasing(clean) };
}

/**
 * Extracts a chapter heading from the top lines of a page (useful for PDFs and OCR pages).
 */
export function extractChapterHeadingFromPageText(text: string): string | null {
  const blocks = (text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (blocks.length === 0) return null;

  const first = blocks[0];
  const second = blocks[1] ?? '';

  if (first.length <= 100 && EXPLICIT_CHAPTER_PREFIX_REGEX.test(first)) {
    const match = first.match(EXPLICIT_CHAPTER_PREFIX_REGEX);
    if (match && match[3]?.trim()) {
      return combineChapterLabelAndName(`${match[1]} ${match[2]}`, match[3]);
    }
    if (second && looksLikeChapterSubtitle(second)) {
      return combineChapterLabelAndName(first, second);
    }
    return normalizeHeadingCasing(first);
  }

  if (first.length <= 80 && SPECIAL_SECTION_REGEX.test(first)) {
    return normalizeHeadingCasing(first);
  }

  // Pattern: bare chapter number on line 1 ("1" or "ONE") + short title on line 2 ("HAPPINESS REVISITED")
  if (BARE_NUMBER_REGEX.test(first) && second && looksLikeChapterSubtitle(second)) {
    const num = parseRomanOrNumber(first);
    if (num !== null && num >= 1 && num <= 100) {
      return combineChapterLabelAndName(`Chapter ${num}`, second);
    }
  }

  return null;
}

/**
 * Scans the first ~15 pages of an already-imported book for a printed "Contents" / "Table of Contents"
 * page and returns a map of chapterNumber -> descriptive chapter title (e.g. 1 -> "Happiness Revisited").
 */
export function extractFrontMatterTocMap(pages: BookPage[]): Map<number, string> {
  const tocMap = new Map<number, string>();
  const scanPages = pages.slice(0, 15);

  for (const page of scanPages) {
    const heading = (page.chapterTitle || '').toLowerCase();
    const text = page.originalText || '';
    const isTocPage =
      /\bcontents\b/i.test(heading) ||
      /^\s*(?:table of )?contents\b/im.test(text.slice(0, 260));
    if (!isTocPage) continue;

    const lines = text
      .replace(/\r\n/g, '\n')
      .split(/\n+/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    for (const line of lines) {
      // Strip trailing page numbers & dot leaders: "1. Happiness Revisited ..... 1"
      const cleanedLine = line.replace(/(?:\s*\.{2,}\s*|\s+)\d+\s*$/, '').trim();
      if (!cleanedLine || cleanedLine.length > 110) continue;
      if (isDecimalSubheading(cleanedLine)) continue;

      const chMatch = cleanedLine.match(
        /^(?:chapter\s+)?(\d+|[ivxlcdm]+)\s*[:.\-\u2013\u2014]?\s+([A-Za-z][^\d]{1,90})$/i
      );
      if (chMatch) {
        const num = parseRomanOrNumber(chMatch[1]);
        const name = normalizeHeadingCasing(chMatch[2].trim());
        if (num !== null && num >= 1 && num <= 120 && name.length >= 2 && !tocMap.has(num)) {
          tocMap.set(num, name);
        }
      }
    }
  }

  return tocMap;
}

function getChapterNumberFromLabel(label: string): number | null {
  const match = (label || '').trim().match(/^(?:chapter|ch\.?)\s+(\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i);
  if (!match) return null;
  return parseRomanOrNumber(match[1]);
}

function enrichGenericChapterTitle(
  rawTitle: string,
  firstPageText: string,
  frontMatterToc: Map<number, string>
): string {
  const cleanRaw = (rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!isGenericChapterLabel(cleanRaw)) {
    return normalizeHeadingCasing(cleanRaw);
  }

  // 1. Check first page's opening lines for a chapter subtitle (very common when h1="Chapter 1" & h2="Title")
  const blocks = (firstPageText || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}|\n/)
    .map((b) => b.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  for (let i = 0; i < Math.min(2, blocks.length); i++) {
    const candidate = blocks[i];
    if (candidate.toLowerCase() === cleanRaw.toLowerCase()) continue;
    if (looksLikeChapterSubtitle(candidate)) {
      return combineChapterLabelAndName(cleanRaw, candidate);
    }
  }

  // 2. Check front-matter Table of Contents map (works for already-imported books!)
  const chNum = getChapterNumberFromLabel(cleanRaw);
  if (chNum !== null) {
    const tocName = frontMatterToc.get(chNum);
    if (tocName) {
      return combineChapterLabelAndName(cleanRaw, tocName);
    }
  }

  return normalizeHeadingCasing(cleanRaw);
}

function buildChapterPreview(firstPageText: string, displayTitle: string, chapterName: string): string {
  const blocks = (firstPageText || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}|\n/)
    .map((b) => b.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  for (const block of blocks) {
    const lower = block.toLowerCase();
    if (
      lower === displayTitle.toLowerCase() ||
      lower === chapterName.toLowerCase() ||
      isGenericChapterLabel(block)
    ) {
      continue;
    }
    return block.length > 95 ? `${block.slice(0, 95).replace(/\s+\S*$/, '')}…` : block;
  }
  return (blocks[0] || '').slice(0, 95);
}

interface RawPageGroup {
  rawTitle: string;
  parentTitle: string;
  childTitle: string | null;
  pages: BookPage[];
}

interface ChapterBuilder {
  rawTitle: string;
  displayTitle: string;
  chapterLabel: string;
  chapterName: string;
  isExplicitMajor: boolean;
  isSpecialSection: boolean;
  pages: BookPage[];
  subchapters: Array<{
    rawTitle: string;
    title: string;
    pages: BookPage[];
  }>;
}

function normalizeMatchKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Groups book pages into a clean, hierarchical Chapter Index where top-level chapters
 * contain their nested subchapters/topics with exact page ranges. Works for both newly
 * imported hierarchical EPUBs/PDFs and existing legacy books with flat headings.
 */
export function buildChapterIndex(pages: BookPage[]): ChapterEntry[] {
  if (!Array.isArray(pages) || pages.length === 0) return [];

  const frontMatterToc = extractFrontMatterTocMap(pages);

  // Detect PDFs/OCR books where pages only have per-page labels ("Page 1", "Page 2", ...)
  const pageLabelCount = pages.filter((p) => /^(page|image)\s+\d+$/i.test((p.chapterTitle || '').trim())).length;
  const mostlyPerPageLabels = pageLabelCount >= Math.max(2, Math.floor(pages.length * 0.6));

  // Assign an effective grouping title to every page
  const effectiveTitles: string[] = [];
  let activePdfChapter = '';

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const stored = (page.chapterTitle || '').replace(/\s+/g, ' ').trim();

    if (mostlyPerPageLabels) {
      const isPageFallback = !stored || /^(page|image)\s+\d+$/i.test(stored);
      if (!isPageFallback) {
        activePdfChapter = stored;
      } else {
        const detected = extractChapterHeadingFromPageText(page.originalText);
        if (detected) {
          activePdfChapter = detected;
        }
      }
      effectiveTitles.push(activePdfChapter || (i === 0 ? 'Opening Pages' : effectiveTitles[i - 1] || 'Opening Pages'));
    } else {
      effectiveTitles.push(stored || `Section ${i + 1}`);
    }
  }

  // Group contiguous pages sharing the same effective title
  const rawGroups: RawPageGroup[] = [];
  for (let i = 0; i < pages.length; i++) {
    const title = effectiveTitles[i];
    const prev = rawGroups[rawGroups.length - 1];
    if (prev && prev.rawTitle.toLowerCase() === title.toLowerCase()) {
      prev.pages.push(pages[i]);
    } else {
      const { parentTitle, childTitle } = splitHierarchicalTitle(title);
      rawGroups.push({ rawTitle: title, parentTitle, childTitle, pages: [pages[i]] });
    }
  }

  // Detect whether the book uses explicit major chapter markers (e.g. "Chapter 1: X", "1. X")
  // so that unnumbered topics appearing between explicit chapters nest cleanly underneath them.
  const explicitMajorGroupCount = rawGroups.filter(
    (g) => !g.childTitle && isExplicitMajorChapterHeading(g.parentTitle)
  ).length;
  const bookUsesExplicitChapters = explicitMajorGroupCount >= 2;

  // Also collect normalized names of chapters listed in printed front-matter Contents (if present)
  const frontMatterChapterNames = new Set(
    Array.from(frontMatterToc.values()).map((name) => normalizeMatchKey(name))
  );

  const builders: ChapterBuilder[] = [];

  const createChapterBuilder = (
    rawParentTitle: string,
    firstPage: BookPage,
    initialPages: BookPage[]
  ): ChapterBuilder => {
    const displayTitle = enrichGenericChapterTitle(
      rawParentTitle,
      firstPage.originalText,
      frontMatterToc
    );
    const { chapterLabel, chapterName } = splitChapterDisplayTitle(displayTitle);
    const isExplicitMajor =
      isExplicitMajorChapterHeading(rawParentTitle) ||
      isExplicitMajorChapterHeading(displayTitle) ||
      frontMatterChapterNames.has(normalizeMatchKey(chapterName));
    const isSpecialSection = isSpecialTopLevelSection(rawParentTitle) || isSpecialTopLevelSection(displayTitle);

    return {
      rawTitle: rawParentTitle,
      displayTitle,
      chapterLabel,
      chapterName: chapterName || displayTitle,
      isExplicitMajor,
      isSpecialSection,
      pages: [...initialPages],
      subchapters: [],
    };
  };

  const appendSubchapter = (
    parent: ChapterBuilder,
    rawSubTitle: string,
    subPages: BookPage[]
  ) => {
    const cleanSub = normalizeHeadingCasing(rawSubTitle);
    parent.pages.push(...subPages);
    const existing = parent.subchapters[parent.subchapters.length - 1];
    if (existing && normalizeMatchKey(existing.title) === normalizeMatchKey(cleanSub)) {
      existing.pages.push(...subPages);
    } else {
      parent.subchapters.push({
        rawTitle: rawSubTitle,
        title: cleanSub,
        pages: [...subPages],
      });
    }
  };

  for (const group of rawGroups) {
    const prevChapter = builders[builders.length - 1] ?? null;

    // Case 1: Explicit hierarchical title from EPUB TOC or PDF outline ("Parent › Child")
    if (group.childTitle) {
      const parentKey = normalizeMatchKey(group.parentTitle);
      const enrichedParent = enrichGenericChapterTitle(
        group.parentTitle,
        group.pages[0].originalText,
        frontMatterToc
      );
      const matchesPrev =
        prevChapter &&
        (normalizeMatchKey(prevChapter.rawTitle) === parentKey ||
          normalizeMatchKey(prevChapter.displayTitle) === parentKey ||
          normalizeMatchKey(prevChapter.displayTitle) === normalizeMatchKey(enrichedParent));

      if (matchesPrev && prevChapter) {
        appendSubchapter(prevChapter, group.childTitle, group.pages);
      } else {
        const nextParent = createChapterBuilder(group.parentTitle, group.pages[0], []);
        appendSubchapter(nextParent, group.childTitle, group.pages);
        builders.push(nextParent);
      }
      continue;
    }

    // Case 2: Decimal subsection heading (e.g. "1.1 Overview", "2.3.1 Results", "Section 1.2")
    if (prevChapter && isDecimalSubheading(group.parentTitle)) {
      appendSubchapter(prevChapter, group.parentTitle, group.pages);
      continue;
    }

    // Case 3: Explicit subsection prefix ("Topic A", "Section 1", "Subsection B") inside an active chapter
    if (
      prevChapter &&
      (prevChapter.isExplicitMajor || bookUsesExplicitChapters) &&
      !isExplicitMajorChapterHeading(group.parentTitle) &&
      !isSpecialTopLevelSection(group.parentTitle) &&
      EXPLICIT_SUBSECTION_PREFIX_REGEX.test(group.parentTitle)
    ) {
      appendSubchapter(prevChapter, group.parentTitle, group.pages);
      continue;
    }

    // Case 4: Book uses explicit chapters ("Chapter 1: X", "Chapter 2: Y"), and this unnumbered
    // heading appears under an active explicit chapter (e.g. "Topic A", "Topic B", "Topic C")
    const matchesFrontMatterChapter = frontMatterChapterNames.has(
      normalizeMatchKey(group.parentTitle)
    );
    if (
      bookUsesExplicitChapters &&
      prevChapter &&
      prevChapter.isExplicitMajor &&
      !isExplicitMajorChapterHeading(group.parentTitle) &&
      !isSpecialTopLevelSection(group.parentTitle) &&
      !matchesFrontMatterChapter
    ) {
      appendSubchapter(prevChapter, group.parentTitle, group.pages);
      continue;
    }

    // Default: Top-level chapter (merge if identical parent title as previous chapter)
    if (
      prevChapter &&
      normalizeMatchKey(prevChapter.rawTitle) === normalizeMatchKey(group.parentTitle) &&
      prevChapter.subchapters.length === 0
    ) {
      prevChapter.pages.push(...group.pages);
    } else {
      builders.push(createChapterBuilder(group.parentTitle, group.pages[0], group.pages));
    }
  }

  return builders.map((b, idx) => {
    const firstPage = b.pages[0];
    const lastPage = b.pages[b.pages.length - 1];
    const preview = buildChapterPreview(firstPage.originalText, b.displayTitle, b.chapterName);

    const subchapters: SubchapterEntry[] = b.subchapters.map((sub, subIdx) => {
      const subFirst = sub.pages[0];
      const subLast = sub.pages[sub.pages.length - 1];
      return {
        id: `ch_${idx + 1}_sub_${subIdx + 1}_p${subFirst.pageNumber}`,
        title: sub.title,
        rawTitle: sub.rawTitle,
        startPage: subFirst.pageNumber,
        endPage: subLast.pageNumber,
        pageCount: sub.pages.length,
        preview: buildChapterPreview(subFirst.originalText, sub.title, sub.title),
      };
    });

    return {
      id: `ch_${idx + 1}_p${firstPage.pageNumber}`,
      index: idx + 1,
      rawTitle: b.rawTitle,
      displayTitle: b.displayTitle,
      chapterLabel: b.chapterLabel,
      chapterName: b.chapterName || b.displayTitle,
      startPage: firstPage.pageNumber,
      endPage: lastPage.pageNumber,
      pageCount: b.pages.length,
      preview,
      subchapters,
    };
  });
}

export function findChapterForPage(
  chapters: ChapterEntry[],
  pageNumber: number
): ChapterEntry | null {
  if (!chapters.length) return null;
  return (
    chapters.find((ch) => pageNumber >= ch.startPage && pageNumber <= ch.endPage) ??
    chapters[0]
  );
}

export function findSubchapterForPage(
  chapter: ChapterEntry | null,
  pageNumber: number
): SubchapterEntry | null {
  if (!chapter || chapter.subchapters.length === 0) return null;
  return (
    chapter.subchapters.find((sub) => pageNumber >= sub.startPage && pageNumber <= sub.endPage) ??
    null
  );
}
