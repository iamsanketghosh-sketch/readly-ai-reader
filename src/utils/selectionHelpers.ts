import { cleanWordToken } from './annotationParser';

export interface WordAnchor {
  paragraphIndex: number;
  wordIndex: number;
}

export interface WordRange {
  start: WordAnchor;
  end: WordAnchor;
}

export interface WordTokenSpan {
  wordIndex: number;
  raw: string;
  clean: string;
  startOffset: number;
  endOffset: number;
}

/**
 * Tokenizes a clean paragraph into indexed word tokens matching the exact
 * word-counting rule used when rendering interactive words in ReaderView.
 */
export function tokenizeWordsWithRanges(paragraph: string): WordTokenSpan[] {
  if (!paragraph) return [];
  const result: WordTokenSpan[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  let wordIndex = 0;

  while ((match = regex.exec(paragraph)) !== null) {
    const raw = match[0];
    const clean = cleanWordToken(raw);
    if (!clean) continue;
    result.push({
      wordIndex,
      raw,
      clean,
      startOffset: match.index,
      endOffset: match.index + raw.length,
    });
    wordIndex++;
  }

  return result;
}

export function compareWordAnchors(a: WordAnchor, b: WordAnchor): number {
  if (a.paragraphIndex !== b.paragraphIndex) {
    return a.paragraphIndex - b.paragraphIndex;
  }
  return a.wordIndex - b.wordIndex;
}

export function normalizeWordRange(a: WordAnchor, b: WordAnchor): WordRange {
  return compareWordAnchors(a, b) <= 0 ? { start: a, end: b } : { start: b, end: a };
}

export function isWordInAnchorRange(
  paragraphIndex: number,
  wordIndex: number,
  range: WordRange | null
): boolean {
  if (!range) return false;
  const pos: WordAnchor = { paragraphIndex, wordIndex };
  return compareWordAnchors(pos, range.start) >= 0 && compareWordAnchors(pos, range.end) <= 0;
}

/**
 * Extracts clean readable prose between two word anchors (inclusive), supporting
 * single-word, partial-sentence, multi-sentence, and cross-paragraph ranges.
 */
export function extractTextBetweenWordAnchors(
  paragraphs: string[],
  anchorA: WordAnchor,
  anchorB: WordAnchor
): { text: string; range: WordRange } {
  const range = normalizeWordRange(anchorA, anchorB);
  const parts: string[] = [];

  for (let pIdx = range.start.paragraphIndex; pIdx <= range.end.paragraphIndex; pIdx++) {
    const para = paragraphs[pIdx];
    if (!para) continue;
    const words = tokenizeWordsWithRanges(para);
    if (words.length === 0) continue;

    const firstWordIdx = pIdx === range.start.paragraphIndex ? range.start.wordIndex : 0;
    const lastWordIdx = pIdx === range.end.paragraphIndex ? range.end.wordIndex : words.length - 1;

    const clampedFirst = Math.max(0, Math.min(firstWordIdx, words.length - 1));
    const clampedLast = Math.max(clampedFirst, Math.min(lastWordIdx, words.length - 1));

    const startChar = words[clampedFirst].startOffset;
    const endChar = words[clampedLast].endOffset;
    const slice = para.slice(startChar, endChar).trim();
    if (slice) {
      // Single-word selection strips surrounding punctuation; multi-word keeps interior punctuation clean
      if (range.start.paragraphIndex === range.end.paragraphIndex && clampedFirst === clampedLast) {
        parts.push(cleanWordToken(slice) || slice);
      } else {
        parts.push(
          slice
            .replace(/^[\s"'\u201C\u2018(\[]+/, '')
            .replace(/[\s,;:(\[]+$/, '')
            .trim() || slice
        );
      }
    }
  }

  return {
    text: parts.join('\n\n').trim(),
    range,
  };
}

const ABBREVIATIONS = new Set([
  'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'st.', 'vs.', 'etc.', 'e.g.', 'i.e.', 'jr.', 'sr.', 'vol.', 'no.', 'p.', 'pp.', 'ch.',
]);

function endsSentence(rawToken: string): boolean {
  const stripped = rawToken.replace(/["'\u201D\u2019)\]]+$/g, '');
  if (!/[.!?]$/.test(stripped)) return false;
  if (ABBREVIATIONS.has(stripped.toLowerCase())) return false;
  // Ignore single-letter initials like "J." or "U.S."
  if (/^(?:[A-Za-z]\.){1,4}$/.test(stripped)) return false;
  return true;
}

/**
 * Expands a word anchor to the full sentence containing that word within the paragraph.
 */
export function extractSentenceAtWord(
  paragraph: string,
  paragraphIndex: number,
  wordIndex: number
): { text: string; range: WordRange } {
  const words = tokenizeWordsWithRanges(paragraph);
  if (words.length === 0) {
    const anchor = { paragraphIndex, wordIndex: 0 };
    return { text: paragraph.trim(), range: { start: anchor, end: anchor } };
  }

  const clampedIdx = Math.max(0, Math.min(wordIndex, words.length - 1));

  let startIdx = clampedIdx;
  while (startIdx > 0 && !endsSentence(words[startIdx - 1].raw)) {
    startIdx--;
  }

  let endIdx = clampedIdx;
  while (endIdx < words.length - 1 && !endsSentence(words[endIdx].raw)) {
    endIdx++;
  }

  const startChar = words[startIdx].startOffset;
  const endChar = words[endIdx].endOffset;
  return {
    text: paragraph.slice(startChar, endChar).trim(),
    range: {
      start: { paragraphIndex, wordIndex: startIdx },
      end: { paragraphIndex, wordIndex: endIdx },
    },
  };
}

/**
 * Builds a WordRange covering an entire paragraph.
 */
export function buildParagraphWordRange(
  paragraph: string,
  paragraphIndex: number
): WordRange {
  const words = tokenizeWordsWithRanges(paragraph);
  const lastIdx = Math.max(0, words.length - 1);
  return {
    start: { paragraphIndex, wordIndex: 0 },
    end: { paragraphIndex, wordIndex: lastIdx },
  };
}
