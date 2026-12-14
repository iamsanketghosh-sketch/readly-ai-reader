import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Edit3,
  Grid,
  List,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Book, BookStatus } from '../types/readly';
import { BookCover } from './BookCover';
import { formatReadingDuration } from '../utils/storageValidation';
import { compressCoverImageFile } from '../utils/coverImage';

interface LibraryViewProps {
  books: Book[];
  onOpenBook: (bookId: string, pageNumber?: number) => void;
  onOpenImport: () => void;
  onUpdateBook: (book: Book) => Promise<void>;
  onDeleteBook: (bookId: string) => Promise<void>;
}

type SortOption = 'recent' | 'title' | 'author' | 'progress';
type StatusFilter = 'all' | BookStatus;

const STATUS_LABELS: Record<BookStatus, string> = {
  reading: 'Currently Reading',
  completed: 'Completed',
  want_to_read: 'Want to Read',
};

export const LibraryView: React.FC<LibraryViewProps> = ({
  books,
  onOpenBook,
  onOpenImport,
  onUpdateBook,
  onDeleteBook,
}) => {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('recent');

  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editStatus, setEditStatus] = useState<BookStatus>('reading');
  const [editCover, setEditCover] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteBook, setConfirmDeleteBook] = useState<Book | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return books
      .filter((b) => (statusFilter === 'all' ? true : b.status === statusFilter))
      .filter((b) =>
        q
          ? b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q)
          : true
      )
      .sort((a, b) => {
        if (sortBy === 'title') return a.title.localeCompare(b.title);
        if (sortBy === 'author') return a.author.localeCompare(b.author);
        if (sortBy === 'progress') return b.progressPercent - a.progressPercent;
        return b.lastOpenedAt.localeCompare(a.lastOpenedAt);
      });
  }, [books, searchQuery, statusFilter, sortBy]);

  const openDetails = (book: Book) => {
    setSelectedBook(book);
    setEditTitle(book.title);
    setEditAuthor(book.author);
    setEditStatus(book.status);
    setEditCover(book.coverDataUrl);
    setIsEditing(false);
  };

  useEffect(() => {
    if (!selectedBook && !confirmDeleteBook) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDeleteBook && !deleting) {
        setConfirmDeleteBook(null);
      } else if (selectedBook && !savingEdit) {
        setSelectedBook(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBook, confirmDeleteBook, deleting, savingEdit]);

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressCoverImageFile(file);
      if (compressed) setEditCover(compressed);
    } catch {
      // Keep existing cover if file cannot be decoded
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBook || !editTitle.trim()) return;
    setSavingEdit(true);
    try {
      const updated: Book = {
        ...selectedBook,
        title: editTitle.trim(),
        author: editAuthor.trim() || 'Unknown Author',
        status: editStatus,
        coverDataUrl: editCover,
        updatedAt: new Date().toISOString(),
      };
      await onUpdateBook(updated);
      setSelectedBook(updated);
      setIsEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteBook) return;
    setDeleting(true);
    try {
      await onDeleteBook(confirmDeleteBook.id);
      setConfirmDeleteBook(null);
      setSelectedBook(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:py-10 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight">
            Library
          </h1>
          <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {books.length} {books.length === 1 ? 'book' : 'books'} in your personal collection
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          <Plus className="w-4 h-4" />
          <span>Add Book</span>
        </button>
      </div>

      {/* Controls Bar */}
      {books.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <label className="relative flex-1">
              <span className="sr-only">Search books by title or author</span>
              <Search
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-secondary)' }}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by title or author..."
                className="w-full min-h-[44px] pl-10 pr-4 rounded-lg border text-sm focus:outline-none focus:ring-2"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            <div className="flex items-center gap-2">
              <label className="sr-only" htmlFor="library-sort">
                Sort books
              </label>
              <select
                id="library-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="min-h-[44px] px-3 rounded-lg border text-sm cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="recent">Recently Opened</option>
                <option value="title">Title (A–Z)</option>
                <option value="author">Author (A–Z)</option>
                <option value="progress">Progress</option>
              </select>

              <div
                className="inline-flex rounded-lg border p-0.5"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-secondary)' }}
                role="group"
                aria-label="View layout"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  aria-pressed={viewMode === 'grid'}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md transition-colors cursor-pointer"
                  style={{
                    backgroundColor: viewMode === 'grid' ? 'var(--bg-elevated)' : 'transparent',
                    color: viewMode === 'grid' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <Grid className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  aria-pressed={viewMode === 'list'}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md transition-colors cursor-pointer"
                  style={{
                    backgroundColor: viewMode === 'list' ? 'var(--bg-elevated)' : 'transparent',
                    color: viewMode === 'list' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <List className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Reading Status Filters */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(
              [
                { id: 'all', label: 'All Books' },
                { id: 'reading', label: 'Currently Reading' },
                { id: 'completed', label: 'Completed' },
                { id: 'want_to_read', label: 'Want to Read' },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--text-primary)' : 'var(--bg-secondary)',
                    color: active ? 'var(--bg-main)' : 'var(--text-secondary)',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Empty Library State */}
      {books.length === 0 ? (
        <div
          className="rounded-2xl border p-10 text-center"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
        >
          <BookOpen className="w-10 h-10 mx-auto opacity-45" style={{ color: 'var(--accent)' }} />
          <h2 className="mt-4 font-serif-editorial text-xl font-semibold">Your library is empty</h2>
          <p className="mt-2 text-sm max-w-md mx-auto" style={{ color: 'var(--text-secondary)' }}>
            Import a PDF, EPUB, or book page screenshots to start reading with inline annotations and
            book-specific memory.
          </p>
          <button
            type="button"
            onClick={onOpenImport}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Plus className="w-4 h-4" />
            <span>Import Book</span>
          </button>
        </div>
      ) : filteredBooks.length === 0 ? (
        <div
          className="rounded-xl border p-8 text-center"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
        >
          <p className="text-sm font-medium">No books match your filter.</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('all');
            }}
            className="mt-3 text-xs font-medium underline cursor-pointer"
            style={{ color: 'var(--accent-strong)' }}
          >
            Reset search &amp; filters
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-6">
          {filteredBooks.map((book) => (
            <article key={book.id} className="flex flex-col">
              <button
                type="button"
                onClick={() => onOpenBook(book.id, book.currentPage)}
                className="group text-left cursor-pointer focus-visible:outline-2 rounded-lg"
                aria-label={`Read ${book.title}`}
              >
                <BookCover
                  title={book.title}
                  author={book.author}
                  coverDataUrl={book.coverDataUrl}
                  className="transition-transform duration-200 group-hover:-translate-y-0.5"
                />
              </button>
              <div className="mt-3 flex-1 flex flex-col justify-between">
                <div>
                  <button
                    type="button"
                    onClick={() => onOpenBook(book.id, book.currentPage)}
                    className="text-left font-serif-editorial text-sm font-semibold leading-snug line-clamp-2 hover:underline cursor-pointer"
                  >
                    {book.title}
                  </button>
                  <p className="mt-0.5 text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                    {book.author || 'Unknown Author'}
                  </p>
                </div>
                <div className="mt-2.5 space-y-2">
                  <div
                    className="h-1 w-full rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--bg-secondary)' }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(2, book.progressPercent)}%`,
                        backgroundColor: 'var(--accent)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <span className="font-mono-tabular">
                      {book.progressPercent}% · p.{book.currentPage}/{book.totalPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => openDetails(book)}
                      aria-label={`Details for ${book.title}`}
                      className="font-medium underline-offset-2 hover:underline cursor-pointer"
                      style={{ color: 'var(--accent-strong)' }}
                    >
                      Details
                    </button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div
          className="divide-y rounded-2xl border"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
        >
          {filteredBooks.map((book) => (
            <div
              key={book.id}
              className="p-4 flex items-center gap-4"
              style={{ borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                onClick={() => onOpenBook(book.id, book.currentPage)}
                className="cursor-pointer shrink-0"
                aria-label={`Open ${book.title}`}
              >
                <BookCover
                  title={book.title}
                  author={book.author}
                  coverDataUrl={book.coverDataUrl}
                  size="sm"
                />
              </button>
              <div className="flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenBook(book.id, book.currentPage)}
                  className="text-left font-serif-editorial text-base font-semibold truncate block max-w-full hover:underline cursor-pointer"
                >
                  {book.title}
                </button>
                <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                  {book.author || 'Unknown Author'} · {STATUS_LABELS[book.status]} ·{' '}
                  {book.sourceType.toUpperCase()}
                </p>
                <p className="text-xs font-mono-tabular mt-1" style={{ color: 'var(--text-secondary)' }}>
                  Page {book.currentPage} of {book.totalPages} ({book.progressPercent}%)
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenBook(book.id, book.currentPage)}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium text-white min-h-[40px] cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  Read
                </button>
                <button
                  type="button"
                  onClick={() => openDetails(book)}
                  className="px-3 py-2 rounded-lg text-xs font-medium border min-h-[40px] cursor-pointer"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                >
                  Details
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Book Details & Edit Modal */}
      {selectedBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="book-details-title"
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border p-6 shadow-xl"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-start justify-between gap-4">
              <h2 id="book-details-title" className="font-serif-editorial text-xl font-semibold">
                {isEditing ? 'Edit Book Details' : 'Book Details'}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedBook(null)}
                aria-label="Close book details"
                className="min-h-[40px] min-w-[40px] -mt-2 -mr-2 flex items-center justify-center rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isEditing ? (
              <div className="mt-5 space-y-6">
                <div className="flex gap-5 items-start">
                  <BookCover
                    title={selectedBook.title}
                    author={selectedBook.author}
                    coverDataUrl={selectedBook.coverDataUrl}
                    size="lg"
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <h3 className="font-serif-editorial text-lg font-semibold leading-snug">
                      {selectedBook.title}
                    </h3>
                    <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                      {selectedBook.author || 'Unknown Author'}
                    </p>
                    <div className="pt-2 space-y-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                      <p>Status: {STATUS_LABELS[selectedBook.status]}</p>
                      <p>Format: {selectedBook.sourceType.toUpperCase()} ({selectedBook.sourceFileName})</p>
                      <p className="font-mono-tabular">
                        Position: Page {selectedBook.currentPage} of {selectedBook.totalPages} ({selectedBook.progressPercent}%)
                      </p>
                      <p className="font-mono-tabular">
                        Reading time: {formatReadingDuration(selectedBook.readingTimeSeconds)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
                  <button
                    type="button"
                    onClick={() => {
                      const b = selectedBook;
                      setSelectedBook(null);
                      onOpenBook(b.id, b.currentPage);
                    }}
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    Continue Reading
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border text-sm font-medium cursor-pointer"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <Edit3 className="w-4 h-4" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteBook(selectedBook)}
                    aria-label={`Delete ${selectedBook.title}`}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border text-sm font-medium cursor-pointer"
                    style={{ borderColor: 'var(--border)', color: 'var(--danger)' }}
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveEdit} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="edit-book-title" className="block text-xs font-medium mb-1">
                    Title
                  </label>
                  <input
                    id="edit-book-title"
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-lg border text-sm"
                    style={{
                      backgroundColor: 'var(--bg-main)',
                      borderColor: 'var(--border)',
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="edit-book-author" className="block text-xs font-medium mb-1">
                    Author
                  </label>
                  <input
                    id="edit-book-author"
                    type="text"
                    value={editAuthor}
                    onChange={(e) => setEditAuthor(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-lg border text-sm"
                    style={{
                      backgroundColor: 'var(--bg-main)',
                      borderColor: 'var(--border)',
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="edit-book-status" className="block text-xs font-medium mb-1">
                    Reading Status
                  </label>
                  <select
                    id="edit-book-status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as BookStatus)}
                    className="w-full min-h-[44px] px-3.5 rounded-lg border text-sm"
                    style={{
                      backgroundColor: 'var(--bg-main)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    <option value="reading">Currently Reading</option>
                    <option value="want_to_read">Want to Read</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
                <div>
                  <span className="block text-xs font-medium mb-1.5">Cover Image</span>
                  <div className="flex items-center gap-4">
                    <BookCover title={editTitle} author={editAuthor} coverDataUrl={editCover} size="sm" />
                    <label
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer min-h-[40px]"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Cover</span>
                      <input type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
                    </label>
                    {editCover && (
                      <button
                        type="button"
                        onClick={() => setEditCover('')}
                        className="text-xs underline cursor-pointer"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-3 pt-3">
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="px-4 py-2 rounded-lg border text-sm min-h-[44px] cursor-pointer"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="px-5 py-2 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {savingEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {confirmDeleteBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-book-heading"
        >
          <div
            className="w-full max-w-md rounded-2xl border p-6 shadow-xl"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <h3 id="delete-book-heading" className="font-serif-editorial text-lg font-semibold">
              Delete &ldquo;{confirmDeleteBook.title}&rdquo;?
            </h3>
            <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Deleting this book permanently removes:
            </p>
            <ul className="mt-2 space-y-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              <li>· All extracted book pages and the stored original source file on this device</li>
              <li>· All cached AI inline annotations, context notes, and book-specific memory</li>
              <li>· All bookmarks, highlights, personal notes, and AI Companion conversations linked to this book</li>
            </ul>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteBook(null)}
                disabled={deleting}
                className="px-4 py-2 rounded-lg border text-sm min-h-[44px] cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="px-4 py-2 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--danger)' }}
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
