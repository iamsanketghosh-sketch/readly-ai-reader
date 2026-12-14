import test from 'node:test';
import assert from 'node:assert/strict';
import type { Book, ReadingActivity } from '../types/readly';
import {
  aggregateReadingByDay,
  computePercentDelta,
  computeReadingAnalytics,
  computeReadingStreaks,
  formatDurationShort,
  toLocalDateKey,
} from './readingStats';

function makeActivity(overrides: Partial<ReadingActivity>): ReadingActivity {
  return {
    id: `act_${Math.random().toString(36).slice(2, 8)}`,
    userId: 'u1',
    bookId: 'book_1',
    bookTitle: 'The Contrarian',
    action: 'read',
    pageNumber: 1,
    durationSeconds: 0,
    createdAt: new Date(2026, 11, 8, 10, 0, 0).toISOString(),
    ...overrides,
  };
}

function makeBook(overrides: Partial<Book>): Book {
  return {
    id: 'book_1',
    userId: 'u1',
    title: 'The Contrarian',
    author: 'Max Chafkin',
    sourceType: 'pdf',
    sourceFileName: 'contrarian.pdf',
    status: 'reading',
    totalPages: 376,
    currentPage: 25,
    progressPercent: 7,
    chapterCount: 12,
    readingTimeSeconds: 3600,
    coverDataUrl: '',
    lastOpenedAt: new Date(2026, 11, 8, 10, 0, 0).toISOString(),
    createdAt: new Date(2026, 10, 1, 10, 0, 0).toISOString(),
    updatedAt: new Date(2026, 11, 8, 10, 0, 0).toISOString(),
    ...overrides,
  };
}

test('aggregateReadingByDay sums reading duration and deduplicates same-day repeated page visits', () => {
  const day1 = new Date(2026, 11, 8, 9, 0, 0).toISOString();
  const day1Later = new Date(2026, 11, 8, 14, 0, 0).toISOString();
  const activity: ReadingActivity[] = [
    makeActivity({ pageNumber: 2, durationSeconds: 60, createdAt: day1 }),
    makeActivity({ pageNumber: 2, action: 'annotated', durationSeconds: 0, createdAt: day1 }),
    makeActivity({ pageNumber: 3, durationSeconds: 120, createdAt: day1Later }),
    makeActivity({ bookId: 'book_2', pageNumber: 3, durationSeconds: 90, createdAt: day1Later }),
    makeActivity({ action: 'imported', pageNumber: 1, durationSeconds: 0, createdAt: day1 }),
    makeActivity({ action: 'saved', pageNumber: 4, durationSeconds: 0, createdAt: day1 }),
  ];

  const byDay = aggregateReadingByDay(activity);
  const key = toLocalDateKey(new Date(2026, 11, 8, 12, 0, 0));
  const stats = byDay.get(key);

  assert.ok(stats);
  assert.equal(stats.durationSeconds, 270);
  assert.equal(stats.pagesRead, 3);
  assert.equal(stats.booksCount, 2);
});

test('computeReadingStreaks computes current and longest streaks accurately', () => {
  const now = new Date(2026, 11, 8, 15, 0, 0);
  const activity: ReadingActivity[] = [
    makeActivity({ pageNumber: 1, durationSeconds: 300, createdAt: new Date(2026, 10, 20, 12).toISOString() }),
    makeActivity({ pageNumber: 2, durationSeconds: 300, createdAt: new Date(2026, 10, 21, 12).toISOString() }),
    makeActivity({ pageNumber: 3, durationSeconds: 300, createdAt: new Date(2026, 10, 22, 12).toISOString() }),
    makeActivity({ pageNumber: 4, durationSeconds: 300, createdAt: new Date(2026, 10, 23, 12).toISOString() }),
    makeActivity({ pageNumber: 10, durationSeconds: 600, createdAt: new Date(2026, 11, 6, 12).toISOString() }),
    makeActivity({ pageNumber: 11, durationSeconds: 600, createdAt: new Date(2026, 11, 7, 12).toISOString() }),
    makeActivity({ pageNumber: 12, durationSeconds: 600, createdAt: new Date(2026, 11, 8, 12).toISOString() }),
  ];

  const streaks = computeReadingStreaks(aggregateReadingByDay(activity), now);
  assert.equal(streaks.currentStreakDays, 3);
  assert.equal(streaks.longestStreakDays, 4);

  const withoutToday = activity.slice(0, -1);
  const streaksYesterday = computeReadingStreaks(aggregateReadingByDay(withoutToday), now);
  assert.equal(streaksYesterday.currentStreakDays, 2);
});

test('computeReadingAnalytics defaults to 7 days (daily), 6 weeks (weekly), 6 months (monthly) with period navigation', () => {
  const now = new Date(2026, 11, 8, 15, 0, 0); // Tue Dec 8, 2026
  const activity: ReadingActivity[] = [
    // Today (Dec 8): 1800s (30m), 10 pages
    ...Array.from({ length: 10 }, (_, idx) =>
      makeActivity({
        pageNumber: idx + 1,
        durationSeconds: idx === 0 ? 1800 : 0,
        createdAt: new Date(2026, 11, 8, 9, idx).toISOString(),
      })
    ),
    // Yesterday (Dec 7): 900s (15m), 5 pages
    ...Array.from({ length: 5 }, (_, idx) =>
      makeActivity({
        pageNumber: idx + 1,
        durationSeconds: idx === 0 ? 900 : 0,
        createdAt: new Date(2026, 11, 7, 9, idx).toISOString(),
      })
    ),
    // Inside current 7-day window (Dec 2): 1200s (20m), 6 pages
    ...Array.from({ length: 6 }, (_, idx) =>
      makeActivity({
        pageNumber: idx + 20,
        durationSeconds: idx === 0 ? 1200 : 0,
        createdAt: new Date(2026, 11, 2, 18, idx).toISOString(),
      })
    ),
    // Inside previous 7-day window (Nov 28): 1500s (25m), 8 pages
    ...Array.from({ length: 8 }, (_, idx) =>
      makeActivity({
        pageNumber: idx + 60,
        durationSeconds: idx === 0 ? 1500 : 0,
        createdAt: new Date(2026, 10, 28, 18, idx).toISOString(),
      })
    ),
    // Previous month (Nov 15): 2400s (40m), 12 pages
    ...Array.from({ length: 12 }, (_, idx) =>
      makeActivity({
        pageNumber: idx + 40,
        durationSeconds: idx === 0 ? 2400 : 0,
        createdAt: new Date(2026, 10, 15, 19, idx).toISOString(),
      })
    ),
  ];
  const books = [makeBook({ readingTimeSeconds: 7800, currentPage: 42 })];

  // Current 7-day window: Dec 2 – Dec 8
  const daily = computeReadingAnalytics(activity, books, 'daily', now, 0);
  assert.equal(daily.buckets.length, 7);
  assert.equal(daily.canGoForward, false);
  assert.equal(daily.windowRangeLabel, 'Dec 2 – 8');
  assert.equal(daily.currentBucket.isCurrent, true);
  assert.equal(daily.currentBucket.durationSeconds, 1800);
  assert.equal(daily.currentBucket.pagesRead, 10);
  assert.equal(daily.windowTotalSeconds, 3900); // Dec 2 + Dec 7 + Dec 8
  assert.equal(daily.previousWindowTotalSeconds, 1500); // Nov 28
  assert.equal(daily.timeDeltaPercent, 100);
  assert.equal(daily.pagesDeltaPercent, 100);

  // Navigate to previous 7-day window: Nov 25 – Dec 1
  const prevDaily = computeReadingAnalytics(activity, books, 'daily', now, -1);
  assert.equal(prevDaily.buckets.length, 7);
  assert.equal(prevDaily.canGoForward, true);
  assert.equal(prevDaily.windowRangeLabel, 'Nov 25 – Dec 1');
  assert.equal(prevDaily.windowTotalSeconds, 1500);
  assert.equal(prevDaily.windowTotalPages, 8);
  assert.equal(prevDaily.buckets.every((b) => !b.isCurrent), true);

  // Positive offset clamps safely to 0 (never navigates into the future)
  const clampedFuture = computeReadingAnalytics(activity, books, 'daily', now, 2);
  assert.equal(clampedFuture.windowOffset, 0);
  assert.equal(clampedFuture.canGoForward, false);

  const weekly = computeReadingAnalytics(activity, books, 'weekly', now, 0);
  assert.equal(weekly.buckets.length, 6);
  assert.equal(weekly.currentBucket.durationSeconds, 2700);
  assert.equal(weekly.currentBucket.pagesRead, 15);
  assert.equal(weekly.previousBucket?.durationSeconds, 1200);
  assert.equal(weekly.timeDeltaPercent, 125);

  const monthly = computeReadingAnalytics(activity, books, 'monthly', now, 0);
  assert.equal(monthly.buckets.length, 6);
  assert.equal(monthly.currentBucket.durationSeconds, 3900);
  assert.equal(monthly.currentBucket.pagesRead, 21);
  assert.equal(monthly.previousBucket?.durationSeconds, 3900); // Nov 15 + Nov 28
  assert.equal(monthly.previousBucket?.pagesRead, 20);
});

test('computePercentDelta and formatDurationShort handle zero and boundary cases cleanly', () => {
  assert.equal(computePercentDelta(600, 0), null);
  assert.equal(computePercentDelta(300, 600), -50);
  assert.equal(formatDurationShort(0), '0m');
  assert.equal(formatDurationShort(30), '< 1m');
  assert.equal(formatDurationShort(900), '15m');
  assert.equal(formatDurationShort(5400), '1h 30m');
});
