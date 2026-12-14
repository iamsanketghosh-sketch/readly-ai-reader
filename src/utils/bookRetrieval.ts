import type { BookMemory, BookPage } from '../types/readly';

export interface RetrievedChunk {
  pageNumber: number;
  chapterTitle: string;
  excerpt: string;
  score: number;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'were', 'been',
  'what', 'when', 'where', 'which', 'while', 'about', 'into', 'your', 'their',
  'there', 'these', 'those', 'would', 'could', 'should', 'does', 'did', 'why',
  'how', 'who', 'mean', 'explain', 'book', 'page', 'chapter', 'author', 'story',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

/**
 * Reflows a chapter's raw paragraphs into balanced, readable pages without cutting mid-paragraph
 * unless a single paragraph exceeds the target character budget.
 */
export function paginateParagraphs(
  paragraphs: string[],
  chapterTitle: string,
  startPageNumber: number,
  targetCharsPerPage = 1650
): Array<{ pageNumber: number; chapterTitle: string; sourceRef: string; originalText: string; wordCount: number }> {
  const cleanParagraphs = paragraphs.map((p) => p.trim()).filter(Boolean);
  if (cleanParagraphs.length === 0) return [];

  const pages: Array<{ pageNumber: number; chapterTitle: string; sourceRef: string; originalText: string; wordCount: number }> = [];
  let buffer: string[] = [];
  let charCount = 0;
  let sectionIndex = 1;

  const flush = () => {
    if (buffer.length === 0) return;
    const text = buffer.join('\n\n');
    const words = text.split(/\s+/).filter(Boolean).length;
    pages.push({
      pageNumber: startPageNumber + pages.length,
      chapterTitle,
      sourceRef: `${chapterTitle || 'Section'} · Part ${sectionIndex}`,
      originalText: text,
      wordCount: words,
    });
    buffer = [];
    charCount = 0;
    sectionIndex++;
  };

  for (const para of cleanParagraphs) {
    if (para.length > targetCharsPerPage * 1.6) {
      if (buffer.length > 0) flush();
      // Split an unusually long single paragraph on sentence boundaries
      const sentences = para.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [para];
      let sentenceChunk = '';
      for (const sentence of sentences) {
        if (sentenceChunk.length + sentence.length > targetCharsPerPage && sentenceChunk.length > 300) {
          buffer.push(sentenceChunk.trim());
          flush();
          sentenceChunk = sentence;
        } else {
          sentenceChunk += sentence;
        }
      }
      if (sentenceChunk.trim()) {
        buffer.push(sentenceChunk.trim());
        charCount += sentenceChunk.length;
      }
      continue;
    }

    if (charCount + para.length > targetCharsPerPage && buffer.length > 0) {
      flush();
    }
    buffer.push(para);
    charCount += para.length;
  }

  flush();
  return pages;
}

/**
 * Retrieves the most relevant book pages for a user's question using keyword overlap and recency bias.
 * Strictly respects the spoiler boundary: never returns pages beyond `currentPage` unless `allowSpoilers` is true.
 */
export function retrieveRelevantChunks(
  pages: BookPage[],
  question: string,
  currentPage: number,
  allowSpoilers: boolean,
  maxChunks = 5
): RetrievedChunk[] {
  const queryTerms = Array.from(new Set(tokenize(question)));
  const eligiblePages = allowSpoilers
    ? pages
    : pages.filter((p) => p.pageNumber <= currentPage);

  const scored: RetrievedChunk[] = [];

  for (const page of eligiblePages) {
    if (page.pageNumber === currentPage) {
      // Current page is already passed directly to the companion prompt
      continue;
    }

    const haystack = `${page.chapterTitle} ${page.originalText}`.toLowerCase();
    let score = 0;

    for (const term of queryTerms) {
      if (haystack.includes(term)) {
        // Count occurrences capped at 4 per term
        const matches = haystack.split(term).length - 1;
        score += Math.min(matches, 4) * 3;
      }
    }

    // Mild recency boost for pages immediately preceding currentPage so continuity questions work well
    const distance = Math.abs(currentPage - page.pageNumber);
    if (page.pageNumber < currentPage && distance <= 3) {
      score += 4 - distance;
    }

    if (score > 0) {
      scored.push({
        pageNumber: page.pageNumber,
        chapterTitle: page.chapterTitle,
        excerpt: page.originalText.slice(0, 950),
        score,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.pageNumber - a.pageNumber);
  return scored.slice(0, maxChunks);
}

/**
 * Formats structured BookMemory into a compact, spoiler-safe textual brief for Gemini prompts.
 */
export function formatMemoryForPrompt(
  memory: BookMemory | null,
  currentPage: number,
  allowSpoilers = false
): string {
  if (!memory) return '';

  const safeChapters = Array.isArray(memory.chapters) ? memory.chapters : [];
  const safePeople = Array.isArray(memory.people) ? memory.people : [];
  const safeConcepts = Array.isArray(memory.concepts) ? memory.concepts : [];
  const safeThemes = Array.isArray(memory.themes)
    ? memory.themes.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];
  const safeChronology = Array.isArray(memory.chronology) ? memory.chronology : [];

  const lines: string[] = [];

  const chapters = allowSpoilers
    ? safeChapters
    : safeChapters.filter((c) => c.startPage <= currentPage);
  if (chapters.length > 0) {
    lines.push(
      'Chapter Summaries:\n' +
        chapters
          .slice(-8)
          .map((c) => `- ${c.chapterTitle} (p.${c.startPage}): ${c.summary}`)
          .join('\n')
    );
  }

  const people = allowSpoilers
    ? safePeople
    : safePeople.filter((p) => p.firstPage <= currentPage);
  if (people.length > 0) {
    lines.push(
      'People & Characters:\n' +
        people
          .slice(-14)
          .map((p) => `- ${p.name} (${p.role}): ${p.relationships ? `${p.relationships}. ` : ''}${p.actions}`)
          .join('\n')
    );
  }

  const concepts = allowSpoilers
    ? safeConcepts
    : safeConcepts.filter((c) => c.pageNumber <= currentPage);
  if (concepts.length > 0) {
    lines.push(
      'Key Concepts & References:\n' +
        concepts
          .slice(-14)
          .map((c) => `- ${c.term} [${c.category}]: ${c.summary}`)
          .join('\n')
    );
  }

  if (safeThemes.length > 0) {
    lines.push(`Recurring Themes: ${safeThemes.slice(0, 12).join(', ')}`);
  }

  const chronology = allowSpoilers
    ? safeChronology
    : safeChronology.filter((e) => e.pageNumber <= currentPage);
  if (chronology.length > 0) {
    lines.push(
      'Chronology:\n' +
        chronology
          .slice(-10)
          .map((e) => `- p.${e.pageNumber}: ${e.event}`)
          .join('\n')
    );
  }

  return lines.join('\n\n').slice(0, 5500);
}

/**
 * Merges newly extracted page memory updates into existing BookMemory without duplicates,
 * keeping array sizes safely bounded within firebase-blueprint.json limits.
 */
export function mergeBookMemory(
  existing: BookMemory,
  pageNumber: number,
  chapterTitle: string,
  update?: {
    chapterSummary?: string;
    people?: Array<{ name: string; role: string; relationships: string; actions: string }>;
    concepts?: Array<{ term: string; category: string; summary: string }>;
    themes?: string[];
    chronologyEvent?: string;
  } | null
): BookMemory {
  const safeUpdate = update ?? {};
  const nextChapters = Array.isArray(existing.chapters) ? [...existing.chapters] : [];
  if (typeof safeUpdate.chapterSummary === 'string' && safeUpdate.chapterSummary.trim()) {
    const label = chapterTitle || `Page ${pageNumber}`;
    const idx = nextChapters.findIndex((c) => (c.chapterTitle || '').toLowerCase() === label.toLowerCase());
    if (idx >= 0) {
      nextChapters[idx] = {
        ...nextChapters[idx],
        summary: `${nextChapters[idx].summary} ${safeUpdate.chapterSummary.trim()}`.slice(0, 900),
      };
    } else {
      nextChapters.push({
        chapterTitle: label.slice(0, 180),
        startPage: pageNumber,
        summary: safeUpdate.chapterSummary.trim().slice(0, 900),
      });
    }
  }

  const nextPeople = Array.isArray(existing.people) ? [...existing.people] : [];
  for (const person of Array.isArray(safeUpdate.people) ? safeUpdate.people : []) {
    const name = typeof person?.name === 'string' ? person.name.trim() : '';
    if (!name) continue;
    const idx = nextPeople.findIndex((p) => (p.name || '').toLowerCase() === name.toLowerCase());
    if (idx >= 0) {
      nextPeople[idx] = {
        ...nextPeople[idx],
        role: person.role?.trim() || nextPeople[idx].role,
        relationships: person.relationships?.trim() || nextPeople[idx].relationships,
        actions: person.actions?.trim() || nextPeople[idx].actions,
        lastPage: Math.max(nextPeople[idx].lastPage, pageNumber),
      };
    } else {
      nextPeople.push({
        name: name.slice(0, 120),
        role: (person.role || '').trim().slice(0, 160),
        relationships: (person.relationships || '').trim().slice(0, 240),
        actions: (person.actions || '').trim().slice(0, 320),
        firstPage: pageNumber,
        lastPage: pageNumber,
      });
    }
  }

  const nextConcepts = Array.isArray(existing.concepts) ? [...existing.concepts] : [];
  for (const concept of Array.isArray(safeUpdate.concepts) ? safeUpdate.concepts : []) {
    const term = typeof concept?.term === 'string' ? concept.term.trim() : '';
    if (!term) continue;
    const idx = nextConcepts.findIndex((c) => (c.term || '').toLowerCase() === term.toLowerCase());
    if (idx >= 0) {
      nextConcepts[idx] = {
        ...nextConcepts[idx],
        summary: concept.summary?.trim() || nextConcepts[idx].summary,
      };
    } else {
      nextConcepts.push({
        term: term.slice(0, 120),
        category: (concept.category || 'Concept').trim().slice(0, 80),
        summary: (concept.summary || '').trim().slice(0, 320),
        pageNumber,
      });
    }
  }

  const existingThemes = Array.isArray(existing.themes)
    ? existing.themes.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];
  const themeSet = new Set(existingThemes.map((t) => t.toLowerCase()));
  const nextThemes = [...existingThemes];
  for (const theme of Array.isArray(safeUpdate.themes) ? safeUpdate.themes : []) {
    const clean = typeof theme === 'string' ? theme.trim().slice(0, 180) : '';
    if (clean && !themeSet.has(clean.toLowerCase())) {
      themeSet.add(clean.toLowerCase());
      nextThemes.push(clean);
    }
  }

  const nextChronology = Array.isArray(existing.chronology) ? [...existing.chronology] : [];
  if (typeof safeUpdate.chronologyEvent === 'string' && safeUpdate.chronologyEvent.trim()) {
    const existsForPage = nextChronology.some((e) => e.pageNumber === pageNumber);
    if (!existsForPage) {
      nextChronology.push({
        pageNumber,
        event: safeUpdate.chronologyEvent.trim().slice(0, 360),
      });
      nextChronology.sort((a, b) => a.pageNumber - b.pageNumber);
    }
  }

  return {
    ...existing,
    chapters: nextChapters.slice(-140),
    people: nextPeople.slice(-140),
    concepts: nextConcepts.slice(-180),
    themes: nextThemes.slice(-70),
    chronology: nextChronology.slice(-180),
    updatedAt: new Date().toISOString(),
  };
}
