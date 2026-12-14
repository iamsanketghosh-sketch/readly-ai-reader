import type { Book, ReadingActivity } from '../types/readly';

export type StatsPeriod = 'daily' | 'weekly' | 'monthly';
export type StatsMetric = 'time' | 'pages';

export interface DailyAggregate {
  dateKey: string; // YYYY-MM-DD in local time
  durationSeconds: number;
  pagesRead: number;
  booksCount: number;
}

export interface TrendBucket {
  key: string;
  label: string;
  shortLabel: string;
  subLabel: string;
  rangeLabel: string;
  durationSeconds: number;
  pagesRead: number;
  activeDays: number;
  isCurrent: boolean;
}

export interface ReadingAnalyticsSummary {
  period: StatsPeriod;
  windowOffset: number;
  canGoForward: boolean;
  windowRangeLabel: string;
  buckets: TrendBucket[];
  currentBucket: TrendBucket;
  previousBucket: TrendBucket | null;
  windowTotalSeconds: number;
  windowTotalPages: number;
  previousWindowTotalSeconds: number;
  previousWindowTotalPages: number;
  windowTimeDeltaPercent: number | null;
  windowPagesDeltaPercent: number | null;
  timeDeltaPercent: number | null;
  pagesDeltaPercent: number | null;
  currentStreakDays: number;
  longestStreakDays: number;
  averagePerActiveDaySeconds: number;
  averagePerActiveDayPages: number;
  activeDaysInWindow: number;
  peakTimeBucket: TrendBucket | null;
  peakPagesBucket: TrendBucket | null;
  pagesPerHour: number | null;
  allTimeBooksSeconds: number;
  allTimeLoggedSeconds: number;
  allTimePagesTurned: number;
  hasUntrackedLegacyTime: boolean;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function toLocalDateKey(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function addLocalDays(date: Date, deltaDays: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  next.setDate(next.getDate() + deltaDays);
  return next;
}

/**
 * Returns the Monday (local 12:00) of the week containing `date`.
 */
export function startOfLocalWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  const day = d.getDay(); // 0=Sun .. 6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  return d;
}

/**
 * Aggregates raw ReadingActivity logs into deduplicated local calendar-day totals.
 */
export function aggregateReadingByDay(activity: ReadingActivity[]): Map<string, DailyAggregate> {
  const dayMap = new Map<
    string,
    { durationSeconds: number; pageKeys: Set<string>; bookIds: Set<string> }
  >();

  for (const entry of activity) {
    if (!entry || !entry.createdAt) continue;
    const key = toLocalDateKey(entry.createdAt);
    if (!key) continue;

    let bucket = dayMap.get(key);
    if (!bucket) {
      bucket = { durationSeconds: 0, pageKeys: new Set(), bookIds: new Set() };
      dayMap.set(key, bucket);
    }

    const secs =
      typeof entry.durationSeconds === 'number' && Number.isFinite(entry.durationSeconds)
        ? Math.max(0, entry.durationSeconds)
        : 0;
    if (secs > 0) {
      bucket.durationSeconds += secs;
      if (entry.bookId) bucket.bookIds.add(entry.bookId);
    }

    if (
      (entry.action === 'read' || entry.action === 'completed' || entry.action === 'annotated') &&
      typeof entry.pageNumber === 'number' &&
      entry.pageNumber >= 1
    ) {
      const pageKey = `${entry.bookId || 'book'}::${entry.pageNumber}`;
      bucket.pageKeys.add(pageKey);
      if (entry.bookId) bucket.bookIds.add(entry.bookId);
    }
  }

  const result = new Map<string, DailyAggregate>();
  for (const [dateKey, data] of dayMap.entries()) {
    result.set(dateKey, {
      dateKey,
      durationSeconds: Math.round(data.durationSeconds),
      pagesRead: data.pageKeys.size,
      booksCount: data.bookIds.size,
    });
  }
  return result;
}

export function computeReadingStreaks(
  dailyMap: Map<string, DailyAggregate>,
  now: Date = new Date()
): { currentStreakDays: number; longestStreakDays: number } {
  const activeKeys = Array.from(dailyMap.values())
    .filter((d) => d.durationSeconds > 0 || d.pagesRead > 0)
    .map((d) => d.dateKey)
    .sort();

  if (activeKeys.length === 0) {
    return { currentStreakDays: 0, longestStreakDays: 0 };
  }

  const activeSet = new Set(activeKeys);

  const todayKey = toLocalDateKey(now);
  const yesterdayKey = toLocalDateKey(addLocalDays(now, -1));
  let currentStreakDays = 0;

  if (activeSet.has(todayKey) || activeSet.has(yesterdayKey)) {
    let cursor = activeSet.has(todayKey) ? now : addLocalDays(now, -1);
    while (activeSet.has(toLocalDateKey(cursor))) {
      currentStreakDays += 1;
      cursor = addLocalDays(cursor, -1);
    }
  }

  let longestStreakDays = 1;
  let running = 1;
  for (let i = 1; i < activeKeys.length; i++) {
    const prevDate = parseLocalDateKey(activeKeys[i - 1]);
    const expectedNext = toLocalDateKey(addLocalDays(prevDate, 1));
    if (activeKeys[i] === expectedNext) {
      running += 1;
      if (running > longestStreakDays) longestStreakDays = running;
    } else {
      running = 1;
    }
  }

  return { currentStreakDays, longestStreakDays };
}

export function computePercentDelta(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/**
 * Builds an uncluttered reading trend series:
 * - daily: 7 days (default most recent 7 days, shifted by windowOffset * 7 days)
 * - weekly: 6 weeks (shifted by windowOffset * 6 weeks)
 * - monthly: 6 months (shifted by windowOffset * 6 months)
 */
export function buildReadingTrendSeries(
  dailyMap: Map<string, DailyAggregate>,
  period: StatsPeriod,
  now: Date = new Date(),
  windowOffset = 0
): { buckets: TrendBucket[]; windowRangeLabel: string } {
  const safeOffset = Math.min(0, Math.trunc(windowOffset));
  const todayAnchor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const todayKey = toLocalDateKey(todayAnchor);

  if (period === 'daily') {
    const daysCount = 7;
    const endDate = addLocalDays(todayAnchor, safeOffset * daysCount);
    const startDate = addLocalDays(endDate, -(daysCount - 1));
    const buckets: TrendBucket[] = [];

    for (let offset = daysCount - 1; offset >= 0; offset--) {
      const date = addLocalDays(endDate, -offset);
      const key = toLocalDateKey(date);
      const agg = dailyMap.get(key);
      const isCurrent = key === todayKey;
      const weekday = WEEKDAY_SHORT[date.getDay()];
      const monthDay = `${MONTH_SHORT[date.getMonth()]} ${date.getDate()}`;
      buckets.push({
        key,
        label: isCurrent ? 'Today' : `${weekday}, ${monthDay}`,
        shortLabel: isCurrent ? 'Today' : weekday,
        subLabel: `${date.getDate()}`,
        rangeLabel: isCurrent ? `Today · ${monthDay}` : `${weekday}, ${monthDay}`,
        durationSeconds: agg?.durationSeconds ?? 0,
        pagesRead: agg?.pagesRead ?? 0,
        activeDays: agg && (agg.durationSeconds > 0 || agg.pagesRead > 0) ? 1 : 0,
        isCurrent,
      });
    }

    const sameMonth = startDate.getMonth() === endDate.getMonth() && startDate.getFullYear() === endDate.getFullYear();
    const startStr = `${MONTH_SHORT[startDate.getMonth()]} ${startDate.getDate()}`;
    const endStr = sameMonth
      ? `${endDate.getDate()}`
      : `${MONTH_SHORT[endDate.getMonth()]} ${endDate.getDate()}`;
    const yearSuffix = endDate.getFullYear() !== todayAnchor.getFullYear() ? `, ${endDate.getFullYear()}` : '';

    return {
      buckets,
      windowRangeLabel: `${startStr} – ${endStr}${yearSuffix}`,
    };
  }

  if (period === 'weekly') {
    const weeksCount = 6;
    const currentWeekStart = startOfLocalWeek(todayAnchor);
    const currentWeekKey = toLocalDateKey(currentWeekStart);
    const endWeekStart = addLocalDays(currentWeekStart, safeOffset * weeksCount * 7);
    const buckets: TrendBucket[] = [];

    for (let offset = weeksCount - 1; offset >= 0; offset--) {
      const weekStart = addLocalDays(endWeekStart, -offset * 7);
      const weekEnd = addLocalDays(weekStart, 6);
      const weekKey = toLocalDateKey(weekStart);
      const isCurrent = weekKey === currentWeekKey;

      let durationSeconds = 0;
      let pagesRead = 0;
      let activeDays = 0;

      for (let d = 0; d < 7; d++) {
        const dayKey = toLocalDateKey(addLocalDays(weekStart, d));
        const agg = dailyMap.get(dayKey);
        if (agg) {
          durationSeconds += agg.durationSeconds;
          pagesRead += agg.pagesRead;
          if (agg.durationSeconds > 0 || agg.pagesRead > 0) activeDays += 1;
        }
      }

      const startLabel = `${MONTH_SHORT[weekStart.getMonth()]} ${weekStart.getDate()}`;
      const endLabel =
        weekStart.getMonth() === weekEnd.getMonth()
          ? `${weekEnd.getDate()}`
          : `${MONTH_SHORT[weekEnd.getMonth()]} ${weekEnd.getDate()}`;

      buckets.push({
        key: weekKey,
        label: isCurrent ? 'This week' : `Week of ${startLabel}`,
        shortLabel: isCurrent ? 'This wk' : startLabel,
        subLabel: '',
        rangeLabel: `${startLabel} – ${endLabel}`,
        durationSeconds,
        pagesRead,
        activeDays,
        isCurrent,
      });
    }

    const firstStart = addLocalDays(endWeekStart, -(weeksCount - 1) * 7);
    const lastEnd = addLocalDays(endWeekStart, 6);
    const rangeStart = `${MONTH_SHORT[firstStart.getMonth()]} ${firstStart.getDate()}`;
    const rangeEnd = `${MONTH_SHORT[lastEnd.getMonth()]} ${lastEnd.getDate()}`;
    const yearSuffix = lastEnd.getFullYear() !== todayAnchor.getFullYear() ? `, ${lastEnd.getFullYear()}` : '';

    return {
      buckets,
      windowRangeLabel: `${rangeStart} – ${rangeEnd}${yearSuffix}`,
    };
  }

  // Monthly: 6 calendar months
  const monthsCount = 6;
  const endMonthAnchor = new Date(
    todayAnchor.getFullYear(),
    todayAnchor.getMonth() + safeOffset * monthsCount,
    1,
    12,
    0,
    0,
    0
  );
  const currentMonthKey = `${todayAnchor.getFullYear()}-${String(todayAnchor.getMonth() + 1).padStart(2, '0')}`;
  const buckets: TrendBucket[] = [];

  for (let offset = monthsCount - 1; offset >= 0; offset--) {
    const monthStart = new Date(
      endMonthAnchor.getFullYear(),
      endMonthAnchor.getMonth() - offset,
      1,
      12,
      0,
      0,
      0
    );
    const year = monthStart.getFullYear();
    const month = monthStart.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
    const isCurrent = monthKey === currentMonthKey;

    let durationSeconds = 0;
    let pagesRead = 0;
    let activeDays = 0;

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dayKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const agg = dailyMap.get(dayKey);
      if (agg) {
        durationSeconds += agg.durationSeconds;
        pagesRead += agg.pagesRead;
        if (agg.durationSeconds > 0 || agg.pagesRead > 0) activeDays += 1;
      }
    }

    const monthName = MONTH_SHORT[month];

    buckets.push({
      key: monthKey,
      label: isCurrent ? `${monthName} (This month)` : `${monthName} ${year}`,
      shortLabel: monthName,
      subLabel: year !== todayAnchor.getFullYear() ? `${year}` : '',
      rangeLabel: `${monthName} ${year}`,
      durationSeconds,
      pagesRead,
      activeDays,
      isCurrent,
    });
  }

  const firstMonth = new Date(endMonthAnchor.getFullYear(), endMonthAnchor.getMonth() - (monthsCount - 1), 1);
  const startLabel =
    firstMonth.getFullYear() === endMonthAnchor.getFullYear()
      ? MONTH_SHORT[firstMonth.getMonth()]
      : `${MONTH_SHORT[firstMonth.getMonth()]} ${firstMonth.getFullYear()}`;
  const endLabel = `${MONTH_SHORT[endMonthAnchor.getMonth()]} ${endMonthAnchor.getFullYear()}`;

  return {
    buckets,
    windowRangeLabel: `${startLabel} – ${endLabel}`,
  };
}

export function computeReadingAnalytics(
  activity: ReadingActivity[],
  books: Book[],
  period: StatsPeriod,
  now: Date = new Date(),
  windowOffset = 0
): ReadingAnalyticsSummary {
  const safeOffset = Math.min(0, Math.trunc(windowOffset));
  const dailyMap = aggregateReadingByDay(activity);
  const { buckets, windowRangeLabel } = buildReadingTrendSeries(dailyMap, period, now, safeOffset);
  const { buckets: prevWindowBuckets } = buildReadingTrendSeries(dailyMap, period, now, safeOffset - 1);

  const currentBucket = buckets[buckets.length - 1];
  const previousBucket = buckets.length >= 2 ? buckets[buckets.length - 2] : null;

  let windowTotalSeconds = 0;
  let windowTotalPages = 0;
  let activeDaysInWindow = 0;
  let peakTimeBucket: TrendBucket | null = null;
  let peakPagesBucket: TrendBucket | null = null;

  for (const b of buckets) {
    windowTotalSeconds += b.durationSeconds;
    windowTotalPages += b.pagesRead;
    activeDaysInWindow += b.activeDays;
    if (b.durationSeconds > 0 && (!peakTimeBucket || b.durationSeconds > peakTimeBucket.durationSeconds)) {
      peakTimeBucket = b;
    }
    if (b.pagesRead > 0 && (!peakPagesBucket || b.pagesRead > peakPagesBucket.pagesRead)) {
      peakPagesBucket = b;
    }
  }

  let previousWindowTotalSeconds = 0;
  let previousWindowTotalPages = 0;
  for (const b of prevWindowBuckets) {
    previousWindowTotalSeconds += b.durationSeconds;
    previousWindowTotalPages += b.pagesRead;
  }

  const { currentStreakDays, longestStreakDays } = computeReadingStreaks(dailyMap, now);
  const averagePerActiveDaySeconds =
    activeDaysInWindow > 0 ? Math.round(windowTotalSeconds / activeDaysInWindow) : 0;
  const averagePerActiveDayPages =
    activeDaysInWindow > 0 ? Math.round((windowTotalPages / activeDaysInWindow) * 10) / 10 : 0;

  let allTimeLoggedSeconds = 0;
  for (const agg of dailyMap.values()) {
    allTimeLoggedSeconds += agg.durationSeconds;
  }

  const allTimeBooksSeconds = books.reduce((sum, b) => sum + Math.max(0, b.readingTimeSeconds || 0), 0);
  const allTimePagesTurned = books.reduce((sum, b) => sum + Math.max(0, (b.currentPage || 1) - 1), 0);

  const pagesPerHour =
    windowTotalSeconds >= 60 && windowTotalPages > 0
      ? Math.round((windowTotalPages / (windowTotalSeconds / 3600)) * 10) / 10
      : null;

  return {
    period,
    windowOffset: safeOffset,
    canGoForward: safeOffset < 0,
    windowRangeLabel,
    buckets,
    currentBucket,
    previousBucket,
    windowTotalSeconds,
    windowTotalPages,
    previousWindowTotalSeconds,
    previousWindowTotalPages,
    windowTimeDeltaPercent: computePercentDelta(windowTotalSeconds, previousWindowTotalSeconds),
    windowPagesDeltaPercent: computePercentDelta(windowTotalPages, previousWindowTotalPages),
    timeDeltaPercent: previousBucket
      ? computePercentDelta(currentBucket.durationSeconds, previousBucket.durationSeconds)
      : null,
    pagesDeltaPercent: previousBucket
      ? computePercentDelta(currentBucket.pagesRead, previousBucket.pagesRead)
      : null,
    currentStreakDays,
    longestStreakDays,
    averagePerActiveDaySeconds,
    averagePerActiveDayPages,
    activeDaysInWindow,
    peakTimeBucket,
    peakPagesBucket,
    pagesPerHour,
    allTimeBooksSeconds: Math.max(allTimeBooksSeconds, allTimeLoggedSeconds),
    allTimeLoggedSeconds,
    allTimePagesTurned,
    hasUntrackedLegacyTime: allTimeBooksSeconds > allTimeLoggedSeconds + 60,
  };
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe === 0) return '0m';
  if (safe < 60) return '< 1m';
  const mins = Math.round(safe / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

export function formatDeltaLabel(deltaPercent: number | null, comparisonTarget: string): string {
  if (deltaPercent === null) return `vs ${comparisonTarget}`;
  if (deltaPercent === 0) return `Same as ${comparisonTarget}`;
  const sign = deltaPercent > 0 ? '+' : '';
  return `${sign}${deltaPercent}% vs ${comparisonTarget}`;
}
