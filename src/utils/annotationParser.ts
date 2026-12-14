export interface AnnotatedSegment {
  type: 'text' | 'annotation';
  content: string;
}

/**
 * Parses a paragraph containing inline [explanation] annotations into ordered text and annotation segments.
 * Preserves all original prose outside brackets and extracts concise bracketed explanations cleanly.
 */
export function parseAnnotatedParagraph(paragraph: string): AnnotatedSegment[] {
  if (!paragraph) return [];
  const segments: AnnotatedSegment[] = [];
  const regex = /\[([^\[\]]+)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(paragraph)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        content: paragraph.slice(lastIndex, match.index),
      });
    }
    const inner = match[1].trim();
    if (inner.length > 0) {
      segments.push({
        type: 'annotation',
        content: inner,
      });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < paragraph.length) {
    segments.push({
      type: 'text',
      content: paragraph.slice(lastIndex),
    });
  }

  return segments;
}

/**
 * Strips inline [explanation] brackets to recover the underlying prose text for validation.
 */
export function stripInlineAnnotations(annotatedParagraph: string): string {
  return annotatedParagraph
    .replace(/\s*\[[^\[\]]+\]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Cleans a user's selected text while strictly preserving paragraph breaks (\n)
 * so multi-line and multi-paragraph selections highlight every selected line accurately.
 * Also strips complete or partial inline [annotation] brackets when selecting in AI Annotated mode.
 */
export function cleanSelectionText(rawSelection: string, stripAnnotations: boolean): string {
  if (!rawSelection) return '';
  const normalizedLines = rawSelection
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((line) => {
      let cleaned = line;
      if (stripAnnotations) {
        cleaned = cleaned
          .replace(/\s*\[[^\[\]]+\]/g, '')
          // Handle dragging that started or ended partway inside a [bracket]
          .replace(/^[^\[\]]*\]\s*/, '')
          .replace(/\s*\[[^\[\]]*$/, '');
      }
      return cleaned
        .replace(/\u00A0/g, ' ')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
    })
    .filter(Boolean);

  return normalizedLines.join('\n\n').trim();
}

/**
 * Normalizes a string to lowercase word tokens for fidelity comparison.
 */
function toWordTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Validates that annotated paragraphs preserved the author's original text without rewriting it.
 * Returns { valid, fidelityScore } where fidelityScore is token retention ratio [0..1].
 */
export function validateAnnotationFidelity(
  originalText: string,
  annotatedParagraphs: string[] | undefined | null
): { valid: boolean; fidelityScore: number; annotationCount: number } {
  if (!Array.isArray(annotatedParagraphs)) {
    return { valid: false, fidelityScore: 0, annotationCount: 0 };
  }

  const safeParagraphs = annotatedParagraphs
    .map((p) => (typeof p === 'string' ? p : String(p ?? '')))
    .filter((p) => p.trim().length > 0);

  const originalTokens = toWordTokens(typeof originalText === 'string' ? originalText : '');
  if (originalTokens.length === 0) {
    return { valid: safeParagraphs.length === 0, fidelityScore: 1, annotationCount: 0 };
  }

  let annotationCount = 0;
  const strippedAll = safeParagraphs
    .map((p) => {
      const segs = parseAnnotatedParagraph(p);
      annotationCount += segs.filter((s) => s.type === 'annotation').length;
      return stripInlineAnnotations(p);
    })
    .join(' ');

  const strippedTokens = new Set(toWordTokens(strippedAll));
  let matched = 0;
  for (const token of originalTokens) {
    if (strippedTokens.has(token)) {
      matched++;
    }
  }

  const fidelityScore = matched / originalTokens.length;
  return {
    valid: fidelityScore >= 0.72 && safeParagraphs.length > 0,
    fidelityScore: Number(fidelityScore.toFixed(3)),
    annotationCount,
  };
}

/**
 * Detects whether a page likely starts in the middle of a sentence (e.g., lowercase opening or leading punctuation).
 */
export function startsMidSentence(pageText: string): boolean {
  const trimmed = pageText.trim();
  if (!trimmed) return false;
  const firstChar = trimmed[0];
  if (firstChar >= 'a' && firstChar <= 'z') return true;
  if (/^[,;:\-\u2014)\]]/.test(trimmed)) return true;
  return false;
}

/**
 * Splits raw page text cleanly into readable paragraphs.
 */
export function splitIntoParagraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Strips outer punctuation from a single tapped word token while preserving internal apostrophes and hyphens.
 */
export function cleanWordToken(token: string): string {
  return token
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+$/u, '')
    .trim();
}

const PROPER_NOUN_CONNECTORS = new Set(['of', 'de', "de'", 'da', 'di', 'del', 'della', 'van', 'von', 'la', 'le', 'du', 'des', 'and', '&']);
const LEADING_ARTICLES = new Set(['the', 'a', 'an']);

/**
 * Given the prose segment immediately preceding an inline [explanation] bracket,
 * extracts the annotated word or multi-word proper-noun phrase (e.g. "formidable",
 * "Treaty of Westphalia", "Cesare Borgia"). Falls back to the bracket gloss if empty.
 */
export function extractAnnotatedTermBeforeBracket(precedingText: string, fallbackGloss: string): string {
  const trimmed = precedingText.replace(/[\s,.;:!?\u2014\u2013\-"'\u201C\u201D\u2018\u2019()]+$/g, '').trim();
  if (!trimmed) return fallbackGloss.trim();

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 0) return fallbackGloss.trim();

  const lastClean = cleanWordToken(words[words.length - 1]);
  if (!lastClean) return fallbackGloss.trim();

  const isCapitalized = (w: string) => /^[A-Z\u00C0-\u00DE]/.test(w);

  // Walk backwards to capture a multi-word capitalized proper noun (e.g. "Treaty of Westphalia", "Cesare Borgia")
  if (isCapitalized(lastClean)) {
    const collected: string[] = [lastClean];
    let idx = words.length - 2;
    while (idx >= 0 && collected.length < 5) {
      const raw = words[idx];
      // Stop if the previous word ended a sentence or clause
      if (/[,.!?;\u2014:]$/.test(raw)) break;
      const cleaned = cleanWordToken(raw);
      if (!cleaned) break;

      if (isCapitalized(cleaned)) {
        // Don't swallow a sentence-opening article like "The" in "The Senate"
        if (idx === 0 && LEADING_ARTICLES.has(cleaned.toLowerCase())) break;
        collected.unshift(cleaned);
        idx--;
      } else if (PROPER_NOUN_CONNECTORS.has(cleaned.toLowerCase()) && idx > 0) {
        const beforeConnector = cleanWordToken(words[idx - 1]);
        if (beforeConnector && isCapitalized(beforeConnector) && !/[,.!?;\u2014:]$/.test(words[idx - 1])) {
          collected.unshift(cleaned);
          idx--;
        } else {
          break;
        }
      } else {
        break;
      }
    }
    // Strip any stray leading article
    while (collected.length > 1 && LEADING_ARTICLES.has(collected[0].toLowerCase())) {
      collected.shift();
    }
    return collected.join(' ');
  }

  return lastClean;
}

export interface HighlightChunk {
  text: string;
  highlighted: boolean;
}

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a forgiving case-insensitive regex for a saved highlight passage that tolerates:
 * - straight vs curly quotes/apostrophes and hyphen/en-dash/em-dash variants
 * - minor whitespace variance around punctuation (e.g., around stripped inline [annotations])
 * - strict word boundaries for single-word highlights so highlighting "flow" doesn't highlight "overflow"
 */
function buildHighlightRegex(passage: string): RegExp | null {
  const trimmed = passage.trim();
  if (!trimmed) return null;

  const isSingleWord = /^[\p{L}\p{N}'’\-]+$/u.test(trimmed);

  // Split into non-space tokens so we allow flexible whitespace and quote/dash equivalence
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;

  const encodePiece = (piece: string) =>
    escapeRegexLiteral(piece)
      .replace(/['\u2018\u2019]/g, "['\\u2018\\u2019]")
      .replace(/["\u201C\u201D]/g, '["\\u201C\\u201D]')
      .replace(/[\-\u2013\u2014]/g, '[\\-\\u2013\\u2014]');

  const tokenPatterns = parts.map((part) => {
    const m = /^([\s\S]*?)([,.;:!?\)\]"'\u201D\u2019]+)$/.exec(part);
    if (m && m[1].length > 0) {
      return `${encodePiece(m[1])}\\s*${encodePiece(m[2])}`;
    }
    return encodePiece(part);
  });

  const body = tokenPatterns.join('\\s+');
  if (isSingleWord) {
    return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu');
  }
  return new RegExp(body, 'giu');
}

/**
 * Splits a multi-paragraph or long passage into candidate sub-passages so every line
 * matches cleanly against its corresponding paragraph.
 */
function expandHighlightCandidates(highlightPassages: string[]): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();

  const pushCandidate = (s: string) => {
    const trimmed = s.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(trimmed);
  };

  for (const raw of highlightPassages) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    pushCandidate(trimmed);

    // Multi-paragraph saved highlights: match each paragraph slice independently
    if (trimmed.includes('\n')) {
      for (const sub of trimmed.split(/\n+/).map((s) => s.trim()).filter(Boolean)) {
        pushCandidate(sub);
      }
    }
  }

  return candidates;
}

function findMergedHighlightRanges(
  text: string,
  highlightPassages: string[]
): Array<{ start: number; end: number }> {
  if (!text) return [];

  const candidates = expandHighlightCandidates(highlightPassages);
  if (candidates.length === 0) return [];

  const ranges: Array<{ start: number; end: number }> = [];
  for (const passage of candidates) {
    const regex = buildHighlightRegex(passage);
    if (!regex) continue;
    let match: RegExpExecArray | null;
    let matchedAny = false;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      matchedAny = true;
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }

    // Fallback for long passages (>= 12 words) that span a paragraph boundary where newlines were flattened
    if (!matchedAny && !passage.includes('\n') && passage.length >= 80) {
      const sentenceParts = passage
        .split(/(?<=[.!?]["'\u201D\u2019)\]]?)\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 12);
      if (sentenceParts.length >= 2) {
        for (const sp of sentenceParts) {
          const spRegex = buildHighlightRegex(sp);
          if (!spRegex) continue;
          let spMatch: RegExpExecArray | null;
          while ((spMatch = spRegex.exec(text)) !== null) {
            if (spMatch[0].length === 0) {
              spRegex.lastIndex++;
              continue;
            }
            ranges.push({ start: spMatch.index, end: spMatch.index + spMatch[0].length });
          }
        }
      }
    }
  }

  if (ranges.length === 0) return [];

  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (!prev || r.start > prev.end) {
      merged.push({ ...r });
    } else if (r.end > prev.end) {
      prev.end = r.end;
    }
  }
  return merged;
}

function sliceTextByRanges(
  text: string,
  ranges: Array<{ start: number; end: number }>
): HighlightChunk[] {
  if (!text) return [];
  if (ranges.length === 0) {
    return [{ text, highlighted: false }];
  }

  const chunks: HighlightChunk[] = [];
  let cursor = 0;
  for (const r of ranges) {
    const start = Math.max(0, Math.min(r.start, text.length));
    const end = Math.max(start, Math.min(r.end, text.length));
    if (start > cursor) {
      chunks.push({ text: text.slice(cursor, start), highlighted: false });
    }
    if (end > start) {
      chunks.push({ text: text.slice(start, end), highlighted: true });
    }
    cursor = end;
  }
  if (cursor < text.length) {
    chunks.push({ text: text.slice(cursor), highlighted: false });
  }
  return chunks;
}

/**
 * Splits a paragraph into non-overlapping highlighted and plain chunks so saved highlights
 * render cleanly alongside interactive word tokens.
 */
export function splitParagraphWithHighlights(
  paragraph: string,
  highlightPassages: string[]
): HighlightChunk[] {
  if (!paragraph) return [];
  const merged = findMergedHighlightRanges(paragraph, highlightPassages);
  return sliceTextByRanges(paragraph, merged);
}

export interface HighlightedAnnotatedSegment {
  type: 'text' | 'annotation';
  content: string;
  chunks?: HighlightChunk[];
}

/**
 * Applies saved highlights across an entire AI-annotated paragraph so that multi-word
 * phrases, sentences, and paragraphs spanning inline [annotations] highlight seamlessly
 * across every prose segment on both sides of each bracket.
 */
export function applyHighlightsToAnnotatedSegments(
  segments: AnnotatedSegment[],
  highlightPassages: string[]
): HighlightedAnnotatedSegment[] {
  const segBounds: Array<{ segIdx: number; start: number; end: number }> = [];
  let virtualProse = '';

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.type !== 'text') continue;
    const start = virtualProse.length;
    virtualProse += seg.content;
    segBounds.push({ segIdx: i, start, end: virtualProse.length });
  }

  const mergedRanges = findMergedHighlightRanges(virtualProse, highlightPassages);

  const chunksBySeg = new Map<number, HighlightChunk[]>();
  for (const bound of segBounds) {
    const localRanges: Array<{ start: number; end: number }> = [];
    for (const r of mergedRanges) {
      if (r.end <= bound.start || r.start >= bound.end) continue;
      localRanges.push({
        start: Math.max(bound.start, r.start) - bound.start,
        end: Math.min(bound.end, r.end) - bound.start,
      });
    }
    chunksBySeg.set(bound.segIdx, sliceTextByRanges(segments[bound.segIdx].content, localRanges));
  }

  return segments.map((seg, idx) =>
    seg.type === 'text'
      ? { ...seg, chunks: chunksBySeg.get(idx) ?? [{ text: seg.content, highlighted: false }] }
      : { ...seg }
  );
}

