import test from 'node:test';
import assert from 'node:assert/strict';
import type { Book, SavedItem } from '../types/readly';
import { filterSavedItems, formatSavedBreakdown, groupSavedItemsByBook } from './savedGrouping';

function makeBook(id: string, title: string, author: string): Book {
  return {
    id,
    userId: 'u1',
    title,
    author,
    sourceType: 'epub',
    sourceFileName: `${id}.epub`,
    status: 'reading',
    totalPages: 120,
    currentPage: 10,
    progressPercent: 8,
    chapterCount: 5,
    readingTimeSeconds: 900,
    coverDataUrl: '',
    lastOpenedAt: '2026-12-10T10:00:00Z',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-10T10:00:00Z',
  };
}

function makeSaved(overrides: Partial<SavedItem>): SavedItem {
  return {
    id: `s_${Math.random().toString(36).slice(2, 8)}`,
    userId: 'u1',
    bookId: 'b1',
    bookTitle: 'Flow',
    type: 'highlight',
    chapterTitle: 'Chapter 1',
    pageNumber: 5,
    sourceRef: 'Page 5',
    passage: 'Attention shapes consciousness.',
    note: '',
    aiContent: '',
    createdAt: '2026-12-10T10:00:00Z',
    updatedAt: '2026-12-10T10:00:00Z',
    ...overrides,
  };
}

test('groupSavedItemsByBook organizes items per book sorted by most recent activity', () => {
  const books = [
    makeBook('b1', 'Flow', 'Mihaly Csikszentmihalyi'),
    makeBook('b2', 'The Contrarian', 'Max Chafkin'),
  ];

  const saved: SavedItem[] = [
    makeSaved({ id: 's1', bookId: 'b1', bookTitle: 'Flow', type: 'highlight', pageNumber: 12, updatedAt: '2026-12-10T09:00:00Z' }),
    makeSaved({ id: 's2', bookId: 'b2', bookTitle: 'The Contrarian', type: 'note', pageNumber: 4, note: 'Key insight', updatedAt: '2026-12-11T12:00:00Z' }),
    makeSaved({ id: 's3', bookId: 'b1', bookTitle: 'Flow', type: 'bookmark', pageNumber: 18, updatedAt: '2026-12-10T14:00:00Z' }),
    makeSaved({ id: 's4', bookId: 'b3', bookTitle: 'Archived Classic', type: 'explanation', pageNumber: 2, updatedAt: '2026-12-09T08:00:00Z' }),
  ];

  const groups = groupSavedItemsByBook(saved, books);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].bookId, 'b2');
  assert.equal(groups[0].author, 'Max Chafkin');
  assert.equal(groups[0].totalCount, 1);
  assert.equal(groups[0].counts.note, 1);

  assert.equal(groups[1].bookId, 'b1');
  assert.equal(groups[1].totalCount, 2);
  assert.equal(groups[1].counts.highlight, 1);
  assert.equal(groups[1].counts.bookmark, 1);
  assert.equal(groups[1].items[0].id, 's3');

  // Orphaned/deleted book still preserves its original bookTitle cleanly
  assert.equal(groups[2].bookId, 'b3');
  assert.equal(groups[2].bookTitle, 'Archived Classic');
});

test('filterSavedItems and formatSavedBreakdown work accurately', () => {
  const items: SavedItem[] = [
    makeSaved({ id: 'a', type: 'highlight', passage: 'Optimal experience', pageNumber: 3 }),
    makeSaved({ id: 'b', type: 'note', note: 'Remember to revisit', pageNumber: 14 }),
  ];

  assert.equal(filterSavedItems(items, 'highlight', '').length, 1);
  assert.equal(filterSavedItems(items, 'all', 'page 14').length, 1);
  assert.equal(filterSavedItems(items, 'all', 'optimal')[0].id, 'a');

  assert.equal(
    formatSavedBreakdown({ highlight: 2, bookmark: 1, note: 0, explanation: 1 }),
    '2 highlights · 1 bookmark · 1 explanation'
  );
});
