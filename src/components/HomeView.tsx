import React, { useState } from 'react';
import { ArrowRight, BookOpen, Plus } from 'lucide-react';
import type { Book, ReadingActivity } from '../types/readly';
import { BookCover } from './BookCover';
import { formatReadingDuration } from '../utils/storageValidation';
import emptyIllustrationUrl from '../assets/images/empty_library_book_1795100603650.jpg';

interface HomeViewProps {
  userName?: string | null;
  books: Book[];
  activity: ReadingActivity[];
  savedCount: number;
  storageMode: 'cloud' | 'local';
  onOpenBook: (bookId: string, pageNumber?: number) => void;
  onOpenImport: () => void;
  onGoToLibrary: () => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function describeActivity(entry: ReadingActivity): string {
  switch (entry.action) {
    case 'imported':
      return `Imported into your library`;
    case 'completed':
      return `Finished reading`;
    case 'annotated':
      return `Annotated page ${entry.pageNumber}`;
    case 'saved':
      return `Saved an insight on page ${entry.pageNumber}`;
    default:
      return `Read up to page ${entry.pageNumber}`;
  }
}

export const HomeView: React.FC<HomeViewProps> = ({
  userName,
  books,
  activity,
  savedCount,
  storageMode,
  onOpenBook,
  onOpenImport,
  onGoToLibrary,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const firstName = userName?.split(' ')[0];
  const greeting = firstName ? `${getGreeting()}, ${firstName}` : getGreeting();

  const sortedByRecent = [...books].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt));
  const continueBook =
    sortedByRecent.find((b) => b.status === 'reading') ?? sortedByRecent[0] ?? null;
  const recentBooks = sortedByRecent.filter((b) => b.id !== continueBook?.id).slice(0, 4);

  const readingCount = books.filter((b) => b.status === 'reading').length;
  const completedCount = books.filter((b) => b.status === 'completed').length;
  const totalSeconds = books.reduce((sum, b) => sum + (b.readingTimeSeconds || 0), 0);
  const existingBookIds = new Set(books.map((b) => b.id));
  const seenRecentKeys = new Set<string>();
  const validActivity = activity.filter((entry) => {
    if (!existingBookIds.has(entry.bookId)) return false;
    const dedupeKey = `${entry.bookId}::${entry.action}`;
    if (seenRecentKeys.has(dedupeKey)) return false;
    seenRecentKeys.add(dedupeKey);
    return true;
  });

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:py-10 space-y-10">
      {/* Header Row */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium tracking-wide" style={{ color: 'var(--text-secondary)' }}>
            {storageMode === 'cloud' ? 'Cloud Library' : 'Local Device Library'}
          </p>
          <h1
            className="mt-1 font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            {greeting}
          </h1>
        </div>
        {books.length > 0 && (
          <button
            type="button"
            onClick={onOpenImport}
            className="md:hidden inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] self-start cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Plus className="w-4 h-4" />
            <span>Import Book</span>
          </button>
        )}
      </section>

      {/* Authentic Empty State when user has zero books */}
      {books.length === 0 ? (
        <section
          className="rounded-2xl border overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-center">
            <p className="text-xs font-medium" style={{ color: 'var(--accent-strong)' }}>
              Your quiet reading desk awaits
            </p>
            <h2
              className="mt-2 font-serif-editorial text-2xl sm:text-3xl font-semibold leading-snug"
              style={{ textWrap: 'balance' }}
            >
              Bring your first book into READLY
            </h2>
            <p className="mt-3 text-sm sm:text-base leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              The reader reads the book. The AI makes the book understandable. Import a PDF, EPUB, or
              book page screenshots to read distraction-free with automatic inline annotations, context notes,
              and book-specific memory.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-medium text-white min-h-[46px] transition-opacity hover:opacity-90 cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Plus className="w-4 h-4" />
                <span>Import Your First Book</span>
              </button>
            </div>
            <p className="mt-5 text-xs" style={{ color: 'var(--text-secondary)' }}>
              Supports PDF documents · EPUB ebooks · Multi-page screenshots with OCR
            </p>
          </div>
          <div
            className="lg:col-span-6 min-h-[240px] lg:min-h-[360px] relative"
            style={{ backgroundColor: 'var(--bg-secondary)' }}
          >
            {!heroImgFailed ? (
              <img
                src={emptyIllustrationUrl}
                alt="An open linen-bound hardcover book resting on a warm cream desk in afternoon sunlight"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-10">
                <BookOpen className="w-16 h-16 opacity-30" style={{ color: 'var(--accent)' }} />
              </div>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* Continue Reading Focal Anchor */}
          {continueBook && (
            <section aria-labelledby="continue-reading-heading">
              <div className="flex items-center justify-between mb-3">
                <h2 id="continue-reading-heading" className="text-sm font-semibold">
                  Continue Reading
                </h2>
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Last opened {formatRelativeDate(continueBook.lastOpenedAt)}
                </span>
              </div>
              <div
                className="rounded-2xl border p-5 sm:p-7 flex flex-col sm:flex-row gap-6 items-start sm:items-center"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border)',
                }}
              >
                <BookCover
                  title={continueBook.title}
                  author={continueBook.author}
                  coverDataUrl={continueBook.coverDataUrl}
                  size="lg"
                />
                <div className="flex-1 min-w-0 w-full">
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {continueBook.sourceType.toUpperCase()} · Page {continueBook.currentPage} of{' '}
                    {continueBook.totalPages}
                  </p>
                  <h3 className="mt-1.5 font-serif-editorial text-xl sm:text-2xl font-semibold leading-snug">
                    {continueBook.title}
                  </h3>
                  <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                    {continueBook.author || 'Unknown Author'}
                  </p>

                  {/* Reading Progress Bar */}
                  <div className="mt-5 max-w-md">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span style={{ color: 'var(--text-secondary)' }}>Progress</span>
                      <span className="font-mono-tabular font-medium">
                        {continueBook.progressPercent}%
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--bg-secondary)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.max(2, continueBook.progressPercent)}%`,
                          backgroundColor: 'var(--accent)',
                        }}
                      />
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenBook(continueBook.id, continueBook.currentPage)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] transition-opacity hover:opacity-90 cursor-pointer"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      <BookOpen className="w-4 h-4" />
                      <span>Resume Page {continueBook.currentPage}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenImport}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium border min-h-[44px] transition-colors cursor-pointer"
                      style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                    >
                      <Plus className="w-4 h-4" />
                      <span>Add Book</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Quiet Reading Overview Strip */}
          <section
            aria-label="Reading summary"
            className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-y py-5"
            style={{ borderColor: 'var(--border)' }}
          >
            <div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Currently reading
              </p>
              <p className="mt-1 font-mono-tabular text-2xl font-medium">{readingCount}</p>
            </div>
            <div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Completed
              </p>
              <p className="mt-1 font-mono-tabular text-2xl font-medium">{completedCount}</p>
            </div>
            <div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Reading time
              </p>
              <p className="mt-1 font-mono-tabular text-2xl font-medium">
                {formatReadingDuration(totalSeconds)}
              </p>
            </div>
            <div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Saved notes
              </p>
              <p className="mt-1 font-mono-tabular text-2xl font-medium">{savedCount}</p>
            </div>
          </section>

          {/* Recently Opened / Library Preview */}
          {recentBooks.length > 0 && (
            <section aria-labelledby="recent-books-heading">
              <div className="flex items-center justify-between mb-4">
                <h2 id="recent-books-heading" className="text-sm font-semibold">
                  Recently Opened
                </h2>
                <button
                  type="button"
                  onClick={onGoToLibrary}
                  className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer min-h-[36px]"
                  style={{ color: 'var(--accent-strong)' }}
                >
                  <span>View full library</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-5">
                {recentBooks.map((book) => (
                  <button
                    key={book.id}
                    type="button"
                    onClick={() => onOpenBook(book.id, book.currentPage)}
                    className="group text-left flex flex-col focus-visible:outline-2 focus-visible:outline-offset-2 rounded-lg cursor-pointer"
                  >
                    <BookCover
                      title={book.title}
                      author={book.author}
                      coverDataUrl={book.coverDataUrl}
                      className="transition-transform duration-200 group-hover:-translate-y-0.5"
                    />
                    <h3 className="mt-3 font-serif-editorial text-sm font-semibold leading-snug line-clamp-2">
                      {book.title}
                    </h3>
                    <p className="mt-0.5 text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                      {book.author || 'Unknown Author'}
                    </p>
                    <p className="mt-1.5 text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                      {book.progressPercent}% · p.{book.currentPage}/{book.totalPages}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Recent Activity */}
          {validActivity.length > 0 && (
            <section aria-labelledby="activity-heading">
              <h2 id="activity-heading" className="text-sm font-semibold mb-3">
                Recent Activity
              </h2>
              <div
                className="divide-y rounded-xl border"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--bg-elevated)',
                }}
              >
                {validActivity.slice(0, 6).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenBook(item.bookId, item.pageNumber)}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-4 text-left hover:opacity-85 transition-opacity cursor-pointer"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{item.bookTitle}</p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {describeActivity(item)}
                      </p>
                    </div>
                    <span
                      className="text-xs whitespace-nowrap shrink-0 tabular-nums"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {formatRelativeDate(item.createdAt)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
