import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  ChevronRight,
  Edit3,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Book, SavedItem, SavedItemType } from '../types/readly';
import { makeSafeId } from '../utils/storageValidation';
import { HIERARCHY_DELIMITER } from '../utils/chapterIndex';
import {
  filterSavedItems,
  formatSavedBreakdown,
  groupSavedItemsByBook,
  type SavedTypeFilter,
} from '../utils/savedGrouping';

interface SavedViewProps {
  books: Book[];
  savedItems: SavedItem[];
  onJumpToLocation: (bookId: string, pageNumber: number) => void;
  onCreateNote: (item: SavedItem) => Promise<void>;
  onUpdateItem: (item: SavedItem) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
}

const TYPE_LABELS: Record<SavedItemType, string> = {
  bookmark: 'Bookmark',
  highlight: 'Highlight',
  note: 'Personal Note',
  explanation: 'Saved Explanation',
};

function formatChapterLabel(raw: string): string {
  if (!raw) return '';
  return raw.split(HIERARCHY_DELIMITER).join(' · ');
}

export const SavedView: React.FC<SavedViewProps> = ({
  books,
  savedItems,
  onJumpToLocation,
  onCreateNote,
  onUpdateItem,
  onDeleteItem,
}) => {
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<SavedTypeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNoteText, setEditNoteText] = useState('');

  const [showNewNote, setShowNewNote] = useState(false);
  const [noteBookId, setNoteBookId] = useState<string>('');
  const [notePage, setNotePage] = useState<number>(1);
  const [notePassage, setNotePassage] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [saving, setSaving] = useState(false);

  const bookGroups = useMemo(
    () => groupSavedItemsByBook(savedItems, books),
    [savedItems, books]
  );

  const activeGroup = useMemo(
    () => (selectedBookId ? bookGroups.find((g) => g.bookId === selectedBookId) ?? null : null),
    [bookGroups, selectedBookId]
  );

  // If all saved items for the currently opened book are removed, smoothly return to the books list
  useEffect(() => {
    if (selectedBookId && !activeGroup) {
      setSelectedBookId(null);
      setTypeFilter('all');
      setSearchQuery('');
    }
  }, [selectedBookId, activeGroup]);

  const selectedNoteBook = useMemo(
    () => books.find((b) => b.id === (noteBookId || books[0]?.id)) ?? null,
    [books, noteBookId]
  );

  useEffect(() => {
    if (!showNewNote) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) setShowNewNote(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showNewNote, saving]);

  const visibleItems = useMemo(() => {
    if (activeGroup) {
      return filterSavedItems(activeGroup.items, typeFilter, searchQuery);
    }
    if (searchQuery.trim()) {
      return filterSavedItems(savedItems, 'all', searchQuery);
    }
    return [];
  }, [activeGroup, savedItems, typeFilter, searchQuery]);

  const openBookGroup = (bookId: string) => {
    setSelectedBookId(bookId);
    setTypeFilter('all');
    setSearchQuery('');
    setEditingId(null);
  };

  const handleBackToBooks = () => {
    setSelectedBookId(null);
    setTypeFilter('all');
    setSearchQuery('');
    setEditingId(null);
  };

  const openNewNoteModal = (preferredBookId?: string) => {
    const targetBook =
      books.find((b) => b.id === preferredBookId) ?? books[0] ?? null;
    setNoteBookId(targetBook?.id ?? '');
    setNotePage(targetBook?.currentPage ?? 1);
    setShowNewNote(true);
  };

  const startEdit = (item: SavedItem) => {
    setEditingId(item.id);
    setEditNoteText(item.note);
  };

  const handleSaveEdit = async (item: SavedItem) => {
    setSaving(true);
    try {
      await onUpdateItem({
        ...item,
        note: editNoteText.trim(),
        updatedAt: new Date().toISOString(),
      });
      setEditingId(null);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenBook = books.find((b) => b.id === (noteBookId || books[0]?.id));
    if (!chosenBook || !noteBody.trim()) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const safePage = Math.min(Math.max(1, notePage), chosenBook.totalPages);
      const item: SavedItem = {
        id: makeSafeId('saved'),
        userId: chosenBook.userId,
        bookId: chosenBook.id,
        bookTitle: chosenBook.title,
        type: 'note',
        chapterTitle: `Page ${safePage}`,
        pageNumber: safePage,
        sourceRef: `Page ${safePage}`,
        passage: notePassage.trim(),
        note: noteBody.trim(),
        aiContent: '',
        createdAt: now,
        updatedAt: now,
      };
      await onCreateNote(item);
      setNotePassage('');
      setNoteBody('');
      setShowNewNote(false);
    } finally {
      setSaving(false);
    }
  };

  const renderSavedItemCard = (item: SavedItem) => {
    const isEditingThis = editingId === item.id;
    const cleanChapter = formatChapterLabel(item.chapterTitle);
    return (
      <article
        key={item.id}
        data-saved-item-id={item.id}
        className="rounded-2xl border p-4 sm:p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-semibold" style={{ color: 'var(--accent-strong)' }}>
                {TYPE_LABELS[item.type]}
              </span>{' '}
              · <span style={{ color: 'var(--text-primary)' }}>{item.bookTitle}</span> ·{' '}
              <span className="font-mono-tabular">Page {item.pageNumber}</span>
              {cleanChapter && cleanChapter.toLowerCase() !== `page ${item.pageNumber}`
                ? ` · ${cleanChapter}`
                : ''}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onJumpToLocation(item.bookId, item.pageNumber)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium min-h-[38px] cursor-pointer hover:opacity-85"
              style={{ borderColor: 'var(--border)' }}
            >
              <BookOpen className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>Open Page</span>
            </button>
            <button
              type="button"
              onClick={() => startEdit(item)}
              aria-label={`Edit note for ${item.bookTitle} page ${item.pageNumber}`}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteItem(item.id)}
              aria-label={`Delete saved item from ${item.bookTitle}`}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
              style={{ color: 'var(--danger)' }}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {item.passage && (
          <blockquote
            className="font-serif-editorial text-sm sm:text-base leading-relaxed italic rounded-xl p-3.5"
            style={{ backgroundColor: 'var(--bg-main)' }}
          >
            &ldquo;{item.passage}&rdquo;
          </blockquote>
        )}

        {item.aiContent && (
          <div className="text-xs sm:text-sm leading-relaxed whitespace-pre-line">
            <p className="text-xs font-semibold mb-1" style={{ color: 'var(--accent-strong)' }}>
              AI Explanation &amp; Context
            </p>
            <p>{item.aiContent}</p>
          </div>
        )}

        {isEditingThis ? (
          <div className="space-y-2.5 pt-1">
            <label htmlFor={`note-edit-${item.id}`} className="sr-only">
              Edit personal note
            </label>
            <textarea
              id={`note-edit-${item.id}`}
              rows={3}
              value={editNoteText}
              onChange={(e) => setEditNoteText(e.target.value)}
              placeholder="Add your personal thoughts..."
              className="w-full rounded-xl border p-3 text-sm"
              style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="px-3 py-1.5 rounded-lg border text-xs min-h-[38px] cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveEdit(item)}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white min-h-[38px] cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Note</span>
              </button>
            </div>
          </div>
        ) : (
          item.note && (
            <p
              className="text-sm leading-relaxed pt-2 border-t"
              style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            >
              {item.note}
            </p>
          )
        )}
      </article>
    );
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:py-10 space-y-6">
      {/* Header */}
      {activeGroup ? (
        <div className="space-y-3">
          <button
            type="button"
            onClick={handleBackToBooks}
            className="inline-flex items-center gap-1.5 text-xs font-medium min-h-[36px] hover:underline underline-offset-2 cursor-pointer"
            style={{ color: 'var(--accent-strong)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Books</span>
          </button>

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              {activeGroup.coverDataUrl ? (
                <img
                  src={activeGroup.coverDataUrl}
                  alt={activeGroup.bookTitle}
                  className="w-11 h-16 rounded-md object-cover border shrink-0"
                  style={{ borderColor: 'var(--border)' }}
                />
              ) : (
                <div
                  className="w-11 h-16 rounded-md border flex items-center justify-center font-serif-editorial text-base font-semibold shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-secondary)',
                    borderColor: 'var(--border)',
                    color: 'var(--accent-strong)',
                  }}
                >
                  {activeGroup.bookTitle.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <h1 className="font-serif-editorial text-xl sm:text-2xl font-semibold tracking-tight truncate">
                  {activeGroup.bookTitle}
                </h1>
                <p className="mt-0.5 text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                  {activeGroup.author ? `${activeGroup.author} · ` : ''}
                  {activeGroup.totalCount} saved {activeGroup.totalCount === 1 ? 'item' : 'items'}
                </p>
              </div>
            </div>

            {books.length > 0 && (
              <button
                type="button"
                onClick={() => openNewNoteModal(activeGroup.bookId)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Plus className="w-4 h-4" />
                <span>Add Note</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight">
              Saved
            </h1>
            <p className="mt-1 text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
              {bookGroups.length === 0
                ? 'Highlights, bookmarks, notes, and explanations organized by book'
                : `${savedItems.length} saved ${savedItems.length === 1 ? 'entry' : 'entries'} across ${bookGroups.length} ${bookGroups.length === 1 ? 'book' : 'books'}`}
            </p>
          </div>

          {books.length > 0 && (
            <button
              type="button"
              onClick={() => openNewNoteModal()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Plus className="w-4 h-4" />
              <span>Add Note</span>
            </button>
          )}
        </div>
      )}

      {/* Search & Filter Controls */}
      {savedItems.length > 0 && (
        <div className="space-y-3">
          <label className="relative block">
            <span className="sr-only">
              {activeGroup
                ? `Search saved items in ${activeGroup.bookTitle}`
                : 'Search saved passages, notes, or explanations across all books'}
            </span>
            <Search
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-secondary)' }}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeGroup
                  ? `Search highlights & notes in ${activeGroup.bookTitle}...`
                  : 'Search across all saved highlights, notes, and books...'
              }
              className="w-full min-h-[44px] pl-10 pr-4 rounded-lg border text-sm focus:outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border)',
              }}
            />
          </label>

          {activeGroup && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {(
                [
                  { id: 'all', label: `All (${activeGroup.totalCount})` },
                  { id: 'highlight', label: `Highlights (${activeGroup.counts.highlight})` },
                  { id: 'bookmark', label: `Bookmarks (${activeGroup.counts.bookmark})` },
                  { id: 'note', label: `Notes (${activeGroup.counts.note})` },
                  { id: 'explanation', label: `Explanations (${activeGroup.counts.explanation})` },
                ] as const
              ).map((tab) => {
                const active = typeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTypeFilter(tab.id)}
                    className="px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] cursor-pointer"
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
          )}
        </div>
      )}

      {/* Content Area: Empty -> Book List -> Book Scoped Items */}
      {savedItems.length === 0 ? (
        <div
          className="rounded-2xl border p-10 text-center space-y-3"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
        >
          <Bookmark className="w-9 h-9 mx-auto opacity-45" style={{ color: 'var(--accent)' }} />
          <h2 className="font-serif-editorial text-xl font-semibold">Nothing saved yet</h2>
          <p className="text-sm max-w-md mx-auto leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Highlight passages, bookmark pages, save AI explanations, or jot personal notes while reading.
            Every item stays organized neatly under its book.
          </p>
        </div>
      ) : activeGroup ? (
        visibleItems.length === 0 ? (
          <div
            className="rounded-xl border p-8 text-center"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <p className="text-sm">No saved items match your current filter in this book.</p>
            <button
              type="button"
              onClick={() => {
                setTypeFilter('all');
                setSearchQuery('');
              }}
              className="mt-2 text-xs font-medium underline cursor-pointer"
              style={{ color: 'var(--accent-strong)' }}
            >
              Clear filter
            </button>
          </div>
        ) : (
          <div className="space-y-4">{visibleItems.map(renderSavedItemCard)}</div>
        )
      ) : searchQuery.trim() ? (
        visibleItems.length === 0 ? (
          <div
            className="rounded-xl border p-8 text-center"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <p className="text-sm">No saved items match &ldquo;{searchQuery}&rdquo;.</p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-2 text-xs font-medium underline cursor-pointer"
              style={{ color: 'var(--accent-strong)' }}
            >
              Clear search
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
              {visibleItems.length} matching {visibleItems.length === 1 ? 'item' : 'items'} across your books
            </p>
            {visibleItems.map(renderSavedItemCard)}
          </div>
        )
      ) : (
        /* Book-Organized Saved List */
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5" data-testid="saved-books-list">
          {bookGroups.map((group) => {
            const breakdown = formatSavedBreakdown(group.counts);
            return (
              <button
                key={group.bookId}
                type="button"
                data-saved-book-card={group.bookId}
                onClick={() => openBookGroup(group.bookId)}
                className="w-full text-left rounded-2xl border p-4 flex items-center gap-4 transition-colors hover:opacity-90 cursor-pointer"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
              >
                {group.coverDataUrl ? (
                  <img
                    src={group.coverDataUrl}
                    alt={group.bookTitle}
                    className="w-12 h-[68px] rounded-md object-cover border shrink-0"
                    style={{ borderColor: 'var(--border)' }}
                  />
                ) : (
                  <div
                    className="w-12 h-[68px] rounded-md border flex items-center justify-center font-serif-editorial text-lg font-semibold shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-secondary)',
                      borderColor: 'var(--border)',
                      color: 'var(--accent-strong)',
                    }}
                  >
                    {group.bookTitle.slice(0, 1).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-1">
                  <h2 className="font-serif-editorial text-base font-semibold leading-snug line-clamp-2">
                    {group.bookTitle}
                  </h2>
                  {group.author && (
                    <p className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                      {group.author}
                    </p>
                  )}
                  <p className="text-xs font-mono-tabular pt-0.5" style={{ color: 'var(--accent-strong)' }}>
                    {breakdown || `${group.totalCount} saved`}
                  </p>
                </div>

                <ChevronRight
                  className="w-4 h-4 shrink-0 opacity-60"
                  style={{ color: 'var(--text-secondary)' }}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      )}

      {/* New Personal Note Modal */}
      {showNewNote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-note-title"
        >
          <div
            className="w-full max-w-md rounded-2xl border p-6 shadow-xl"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between">
              <h2 id="new-note-title" className="font-serif-editorial text-lg font-semibold">
                New Reading Note
              </h2>
              <button
                type="button"
                onClick={() => setShowNewNote(false)}
                aria-label="Close new note modal"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateNoteSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="new-note-book" className="block text-xs font-medium mb-1">
                  Book
                </label>
                <select
                  id="new-note-book"
                  value={noteBookId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setNoteBookId(nextId);
                    const nextBook = books.find((b) => b.id === nextId);
                    if (nextBook) {
                      setNotePage(Math.min(Math.max(1, nextBook.currentPage), nextBook.totalPages));
                    }
                  }}
                  className="w-full min-h-[44px] px-3 rounded-lg border text-sm"
                  style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                >
                  {books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="new-note-page" className="block text-xs font-medium mb-1">
                  Page Number{selectedNoteBook ? ` (1–${selectedNoteBook.totalPages})` : ''}
                </label>
                <input
                  id="new-note-page"
                  type="number"
                  min={1}
                  max={selectedNoteBook?.totalPages ?? 1}
                  value={notePage}
                  onChange={(e) => {
                    const maxPage = selectedNoteBook?.totalPages ?? 1;
                    const parsed = Number(e.target.value) || 1;
                    setNotePage(Math.min(maxPage, Math.max(1, parsed)));
                  }}
                  className="w-full min-h-[44px] px-3 rounded-lg border text-sm font-mono-tabular"
                  style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                />
              </div>
              <div>
                <label htmlFor="new-note-passage" className="block text-xs font-medium mb-1">
                  Passage (optional)
                </label>
                <textarea
                  id="new-note-passage"
                  rows={2}
                  value={notePassage}
                  onChange={(e) => setNotePassage(e.target.value)}
                  placeholder="Quote a line or passage..."
                  className="w-full rounded-lg border p-3 text-sm"
                  style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                />
              </div>
              <div>
                <label htmlFor="new-note-body" className="block text-xs font-medium mb-1">
                  Your Note
                </label>
                <textarea
                  id="new-note-body"
                  required
                  rows={3}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Write your reflection or takeaway..."
                  className="w-full rounded-lg border p-3 text-sm"
                  style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewNote(false)}
                  className="px-4 py-2 rounded-lg border text-sm min-h-[44px] cursor-pointer"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !noteBody.trim()}
                  className="px-5 py-2 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {saving ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
