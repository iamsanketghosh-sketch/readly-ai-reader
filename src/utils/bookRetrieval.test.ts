import test from 'node:test';
import assert from 'node:assert/strict';
import {
  paginateParagraphs,
  retrieveRelevantChunks,
  formatMemoryForPrompt,
  mergeBookMemory,
} from './bookRetrieval';
import type { BookMemory, BookPage } from '../types/readly';

function makePage(pageNumber: number, chapterTitle: string, originalText: string): BookPage {
  return {
    id: `p_${pageNumber}`,
    userId: 'u1',
    bookId: 'b1',
    pageNumber,
    chapterTitle,
    sourceRef: `Page ${pageNumber}`,
    originalText,
    wordCount: originalText.split(/\s+/).length,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

test('paginateParagraphs splits long chapters cleanly into ordered pages', () => {
  const paras = [
    'A'.repeat(600) + '.',
    'B'.repeat(600) + '.',
    'C'.repeat(600) + '.',
  ];
  const pages = paginateParagraphs(paras, 'Chapter 1', 1, 1000);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].pageNumber, 1);
  assert.equal(pages[2].pageNumber, 3);
  assert.equal(pages[0].chapterTitle, 'Chapter 1');
});

test('retrieveRelevantChunks enforces strict spoiler-free boundary by default', () => {
  const pages = [
    makePage(1, 'Ch 1', 'Marcus Aurelius reflects on Stoicism and duty in Carnuntum.'),
    makePage(2, 'Ch 1', 'He discusses the discipline of perception and civic virtue.'),
    makePage(3, 'Ch 2', 'The current page discusses impermanence and river metaphors.'),
    makePage(4, 'Ch 3', 'SPOILER: In the final battle Marcus Aurelius reveals a secret decree about Stoicism.'),
  ];

  const spoilerFree = retrieveRelevantChunks(pages, 'What did Marcus Aurelius say about Stoicism?', 3, false);
  assert.ok(spoilerFree.every((c) => c.pageNumber <= 3));
  assert.ok(spoilerFree.some((c) => c.pageNumber === 1));
  assert.ok(!spoilerFree.some((c) => c.pageNumber === 4));

  const withSpoilers = retrieveRelevantChunks(pages, 'What secret decree about Stoicism appears?', 3, true);
  assert.ok(withSpoilers.some((c) => c.pageNumber === 4));
});

test('mergeBookMemory deduplicates people and concepts while preserving chronology', () => {
  const base: BookMemory = {
    id: 'main',
    userId: 'u1',
    bookId: 'b1',
    chapters: [],
    people: [],
    concepts: [],
    themes: [],
    chronology: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const m1 = mergeBookMemory(base, 1, 'Prologue', {
    chapterSummary: 'Introduces Athens.',
    people: [{ name: 'Pericles', role: 'Statesman', relationships: 'Leader of Athens', actions: 'Delivered oration' }],
    concepts: [{ term: 'Polis', category: 'Political', summary: 'Greek city-state' }],
    themes: ['Civic duty'],
    chronologyEvent: 'Funeral oration begins.',
  });

  const m2 = mergeBookMemory(m1, 4, 'Chapter 1', {
    people: [{ name: 'pericles', role: 'General & Statesman', relationships: 'Leader of Athens', actions: 'Defended strategy' }],
    themes: ['civic duty', 'Empire'],
    chronologyEvent: 'Plague arrives in Athens.',
  });

  assert.equal(m2.people.length, 1);
  assert.equal(m2.people[0].firstPage, 1);
  assert.equal(m2.people[0].lastPage, 4);
  assert.equal(m2.themes.length, 2);
  assert.equal(m2.chronology.length, 2);

  // Format memory spoiler-safely at page 2 should omit page 4 chronology
  const briefAtPage2 = formatMemoryForPrompt(m2, 2, false);
  assert.ok(briefAtPage2.includes('Funeral oration'));
  assert.ok(!briefAtPage2.includes('Plague arrives'));
});

test('formatMemoryForPrompt and mergeBookMemory handle partial legacy memory without throwing', () => {
  const partialMemory = {
    id: 'main',
    userId: 'u1',
    bookId: 'b1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as unknown as BookMemory;

  assert.equal(formatMemoryForPrompt(partialMemory, 5, false), '');

  const merged = mergeBookMemory(partialMemory, 2, 'Chapter 1', {
    themes: ['Optimal Experience'],
    chronologyEvent: 'Flow defined.',
  });
  assert.deepEqual(merged.themes, ['Optimal Experience']);
  assert.equal(merged.chronology.length, 1);
  assert.deepEqual(merged.people, []);
  assert.deepEqual(merged.concepts, []);
});
