import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Book, ReadingActivity } from '../types/readly';
import {
  computeReadingAnalytics,
  formatDurationShort,
  type StatsMetric,
  type StatsPeriod,
  type TrendBucket,
} from '../utils/readingStats';
import { formatReadingDuration } from '../utils/storageValidation';

interface ReadingAnalyticsCardProps {
  books: Book[];
  activity: ReadingActivity[];
  savedCount: number;
}

const PERIOD_OPTIONS: Array<{
  id: StatsPeriod;
  label: string;
  unitWindow: string;
  prevUnitWindow: string;
}> = [
  { id: 'daily', label: 'Daily', unitWindow: '7 days', prevUnitWindow: 'prev 7d' },
  { id: 'weekly', label: 'Weekly', unitWindow: '6 weeks', prevUnitWindow: 'prev 6w' },
  { id: 'monthly', label: 'Monthly', unitWindow: '6 months', prevUnitWindow: 'prev 6m' },
];

function computeNiceMax(rawMax: number, metric: StatsMetric): number {
  if (rawMax <= 0) return metric === 'time' ? 1800 : 10;
  if (metric === 'time') {
    const mins = Math.ceil(rawMax / 60);
    if (mins <= 15) return 15 * 60;
    if (mins <= 30) return 30 * 60;
    if (mins <= 60) return 60 * 60;
    if (mins <= 120) return 120 * 60;
    const step = mins <= 300 ? 30 : 60;
    return Math.ceil(mins / step) * step * 60;
  }
  if (rawMax <= 5) return 5;
  if (rawMax <= 10) return 10;
  if (rawMax <= 25) return 25;
  if (rawMax <= 50) return 50;
  const step = rawMax <= 200 ? 25 : 50;
  return Math.ceil(rawMax / step) * step;
}

export const ReadingAnalyticsCard: React.FC<ReadingAnalyticsCardProps> = ({
  books,
  activity,
  savedCount,
}) => {
  const [period, setPeriod] = useState<StatsPeriod>('daily');
  const [metric, setMetric] = useState<StatsMetric>('time');
  const [windowOffset, setWindowOffset] = useState<number>(0);
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);

  const summary = useMemo(
    () => computeReadingAnalytics(activity, books, period, new Date(), windowOffset),
    [activity, books, period, windowOffset]
  );

  const periodMeta = PERIOD_OPTIONS.find((p) => p.id === period) ?? PERIOD_OPTIONS[0];
  const completedCount = books.filter((b) => b.status === 'completed').length;
  const readingCount = books.filter((b) => b.status === 'reading').length;

  const activeBucket: TrendBucket = useMemo(() => {
    if (selectedBucketKey) {
      const found = summary.buckets.find((b) => b.key === selectedBucketKey);
      if (found) return found;
    }
    // Prefer the most recent bucket with data if viewing an older period, else latest bucket
    if (windowOffset < 0) {
      const latestActive = [...summary.buckets]
        .reverse()
        .find((b) => b.durationSeconds > 0 || b.pagesRead > 0);
      if (latestActive) return latestActive;
    }
    return summary.currentBucket;
  }, [selectedBucketKey, summary, windowOffset]);

  const values = useMemo(
    () => summary.buckets.map((b) => (metric === 'time' ? b.durationSeconds : b.pagesRead)),
    [summary.buckets, metric]
  );

  const rawMax = useMemo(() => values.reduce((m, v) => Math.max(m, v), 0), [values]);
  const scaleMax = useMemo(() => computeNiceMax(rawMax, metric), [rawMax, metric]);
  const hasAnyWindowData = rawMax > 0;

  // Airy, uncluttered SVG chart geometry designed for 6–7 bars on mobile & desktop
  const svgWidth = 560;
  const svgHeight = 196;
  const padLeft = 44;
  const padRight = 12;
  const padTop = 14;
  const padBottom = period === 'daily' ? 42 : 34;
  const plotWidth = svgWidth - padLeft - padRight;
  const plotHeight = svgHeight - padTop - padBottom;
  const count = summary.buckets.length;
  const slotWidth = plotWidth / Math.max(1, count);
  const barWidth = Math.min(34, Math.max(18, slotWidth * 0.44));

  const getBarCenterX = (index: number) => padLeft + slotWidth * index + slotWidth / 2;

  const formatAxisTick = (val: number) => {
    if (metric === 'time') return formatDurationShort(val);
    return `${Math.round(val)}`;
  };

  const renderQuietDelta = (delta: number | null) => {
    if (delta === null) {
      return (
        <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
          {summary.activeDaysInWindow} {summary.activeDaysInWindow === 1 ? 'active day' : 'active days'}
        </span>
      );
    }
    const sign = delta > 0 ? '+' : '';
    return (
      <span
        className="text-[11px] font-mono-tabular"
        style={{ color: delta > 0 ? 'var(--success)' : 'var(--text-secondary)' }}
      >
        {delta === 0 ? `Flat vs ${periodMeta.prevUnitWindow}` : `${sign}${delta}% vs ${periodMeta.prevUnitWindow}`}
      </span>
    );
  };

  const handleChangePeriod = (nextPeriod: StatsPeriod) => {
    setPeriod(nextPeriod);
    setWindowOffset(0);
    setSelectedBucketKey(null);
  };

  const handleStepWindow = (delta: number) => {
    setWindowOffset((prev) => Math.min(0, prev + delta));
    setSelectedBucketKey(null);
  };

  return (
    <section
      aria-labelledby="stats-heading"
      className="rounded-2xl border p-5 sm:p-6 space-y-6"
      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
    >
      {/* Top Header + Clean Period Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 id="stats-heading" className="font-serif-editorial text-lg font-semibold">
          Reading Statistics
        </h2>

        <div
          role="tablist"
          aria-label="Reading statistics timeframe"
          className="inline-flex items-center p-1 rounded-xl border self-start sm:self-auto"
          style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
        >
          {PERIOD_OPTIONS.map((opt) => {
            const active = period === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleChangePeriod(opt.id)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: active ? '0 1px 2px rgba(0, 0, 0, 0.06)' : 'none',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Focused 3-Stat Hierarchy */}
      <div className="grid grid-cols-3 gap-3 sm:gap-6">
        <div className="space-y-1 min-w-0">
          <p className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--text-secondary)' }}>
            Time
          </p>
          <p className="font-mono-tabular text-xl sm:text-2xl font-semibold tracking-tight">
            {formatDurationShort(summary.windowTotalSeconds)}
          </p>
          <div className="truncate">{renderQuietDelta(summary.windowTimeDeltaPercent)}</div>
        </div>

        <div className="space-y-1 min-w-0">
          <p className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--text-secondary)' }}>
            Pages
          </p>
          <p className="font-mono-tabular text-xl sm:text-2xl font-semibold tracking-tight">
            {summary.windowTotalPages}
          </p>
          <div className="truncate">{renderQuietDelta(summary.windowPagesDeltaPercent)}</div>
        </div>

        <div className="space-y-1 min-w-0">
          <p className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--text-secondary)' }}>
            Streak
          </p>
          <p className="font-mono-tabular text-xl sm:text-2xl font-semibold tracking-tight">
            {summary.currentStreakDays}
            <span className="text-xs sm:text-sm font-normal ml-1" style={{ color: 'var(--text-secondary)' }}>
              {summary.currentStreakDays === 1 ? 'day' : 'days'}
            </span>
          </p>
          <p className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--text-secondary)' }}>
            {summary.averagePerActiveDaySeconds > 0
              ? `Avg ${formatDurationShort(summary.averagePerActiveDaySeconds)} / day`
              : `Best ${summary.longestStreakDays}d`}
          </p>
        </div>
      </div>

      {/* Period Window Navigation + Chart */}
      <div className="pt-5 border-t space-y-4" style={{ borderColor: 'var(--border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Previous / Date Range / Next Period Navigation */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleStepWindow(-1)}
              aria-label={`Previous ${periodMeta.unitWindow}`}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border cursor-pointer hover:opacity-80"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <span
              data-testid="stats-window-range"
              className="px-2 text-xs font-medium font-mono-tabular whitespace-nowrap"
              style={{ color: 'var(--text-primary)' }}
            >
              {summary.windowRangeLabel}
            </span>

            <button
              type="button"
              disabled={!summary.canGoForward}
              onClick={() => handleStepWindow(1)}
              aria-label={`Next ${periodMeta.unitWindow}`}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border cursor-pointer hover:opacity-80 disabled:opacity-35 disabled:cursor-not-allowed"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            {summary.canGoForward && (
              <button
                type="button"
                onClick={() => {
                  setWindowOffset(0);
                  setSelectedBucketKey(null);
                }}
                className="ml-1 text-xs font-medium hover:underline underline-offset-2 cursor-pointer"
                style={{ color: 'var(--accent-strong)' }}
              >
                Latest
              </button>
            )}
          </div>

          {/* Metric Switcher: Time | Pages */}
          <div
            role="group"
            aria-label="Chart metric"
            className="inline-flex items-center p-0.5 rounded-lg border shrink-0"
            style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
          >
            {(
              [
                { id: 'time', label: 'Time' },
                { id: 'pages', label: 'Pages' },
              ] as Array<{ id: StatsMetric; label: string }>
            ).map((opt) => {
              const active = metric === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMetric(opt.id)}
                  className="px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[30px] cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent)' : 'transparent',
                    color: active ? '#ffffff' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Bar Readout Strip */}
        <div className="flex items-center justify-between gap-2 text-xs" aria-live="polite">
          <span className="font-medium truncate">{activeBucket.rangeLabel}</span>
          <span className="font-mono-tabular shrink-0" style={{ color: 'var(--text-secondary)' }}>
            {formatDurationShort(activeBucket.durationSeconds)} · {activeBucket.pagesRead}{' '}
            {activeBucket.pagesRead === 1 ? 'page' : 'pages'}
          </span>
        </div>

        {/* Minimal, Uncluttered 7-Day / 6-Period Bar Chart */}
        <div className="w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label={`${periodMeta.label} ${metric === 'time' ? 'reading time' : 'pages read'} chart for ${summary.windowRangeLabel}`}
          >
            {/* Minimal Horizontal Gridlines */}
            {[0, 0.5, 1].map((ratio) => {
              const y = padTop + plotHeight - ratio * plotHeight;
              const tickVal = scaleMax * ratio;
              return (
                <g key={ratio}>
                  <line
                    x1={padLeft}
                    x2={svgWidth - padRight}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeWidth={ratio === 0 ? 1 : 0.75}
                    strokeDasharray={ratio === 0 ? undefined : '3 5'}
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="10.5"
                    fill="var(--text-secondary)"
                    style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
                  >
                    {formatAxisTick(tickVal)}
                  </text>
                </g>
              );
            })}

            {/* Wide, Clean Rounded Bars (every single bar gets a readable X-axis label) */}
            {summary.buckets.map((bucket, idx) => {
              const val = metric === 'time' ? bucket.durationSeconds : bucket.pagesRead;
              const ratio = scaleMax > 0 ? Math.min(1, val / scaleMax) : 0;
              const barHeight = val > 0 ? Math.max(7, ratio * plotHeight) : 3;
              const cx = getBarCenterX(idx);
              const x = cx - barWidth / 2;
              const y = padTop + plotHeight - barHeight;
              const isSelected = bucket.key === activeBucket.key;

              return (
                <g
                  key={bucket.key}
                  data-stats-bar={bucket.key}
                  role="button"
                  tabIndex={0}
                  aria-label={`${bucket.rangeLabel}: ${formatDurationShort(bucket.durationSeconds)}, ${bucket.pagesRead} ${bucket.pagesRead === 1 ? 'page' : 'pages'}`}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedBucketKey(bucket.key)}
                  onMouseEnter={() => setSelectedBucketKey(bucket.key)}
                  onFocus={() => setSelectedBucketKey(bucket.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedBucketKey(bucket.key);
                    }
                  }}
                  style={{ cursor: 'pointer', outline: 'none' }}
                >
                  {/* Generous mobile hit area */}
                  <rect
                    x={padLeft + idx * slotWidth}
                    y={padTop - 4}
                    width={slotWidth}
                    height={plotHeight + padBottom}
                    fill="transparent"
                  />

                  {/* Subtle active column tint */}
                  {isSelected && (
                    <rect
                      x={padLeft + idx * slotWidth + 6}
                      y={padTop}
                      width={Math.max(8, slotWidth - 12)}
                      height={plotHeight}
                      rx={8}
                      fill="var(--bg-secondary)"
                      opacity={0.7}
                    />
                  )}

                  {/* Rounded Bar */}
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barHeight}
                    rx={val > 0 ? 6 : 1.5}
                    fill={val > 0 ? 'var(--accent)' : 'var(--border)'}
                    opacity={val > 0 ? (isSelected ? 1 : 0.45) : 0.65}
                  />

                  {/* Primary X-axis Label (Mon / Tue / ... / Today) */}
                  <text
                    x={cx}
                    y={padTop + plotHeight + 18}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight={isSelected ? '600' : '500'}
                    fill={isSelected ? 'var(--text-primary)' : 'var(--text-secondary)'}
                  >
                    {bucket.shortLabel}
                  </text>

                  {/* Secondary Day Number for crisp daily clarity without clutter */}
                  {bucket.subLabel && (
                    <text
                      x={cx}
                      y={padTop + plotHeight + 33}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--text-secondary)"
                      opacity={0.8}
                      style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
                    >
                      {bucket.subLabel}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {!hasAnyWindowData && (
            <p className="mt-1 text-xs text-center" style={{ color: 'var(--text-secondary)' }}>
              No reading logged during {summary.windowRangeLabel}.
            </p>
          )}
        </div>
      </div>

      {/* Quiet Single-Line All-Time Summary */}
      <div
        className="pt-4 border-t flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-tabular"
        style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
      >
        <span>
          All-time <strong style={{ color: 'var(--text-primary)' }}>{formatReadingDuration(summary.allTimeBooksSeconds)}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <strong style={{ color: 'var(--text-primary)' }}>{summary.allTimePagesTurned}</strong> pages
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <strong style={{ color: 'var(--text-primary)' }}>{readingCount}</strong> reading
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <strong style={{ color: 'var(--text-primary)' }}>{completedCount}</strong> finished
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <strong style={{ color: 'var(--text-primary)' }}>{savedCount}</strong> saved
        </span>
      </div>
    </section>
  );
};
