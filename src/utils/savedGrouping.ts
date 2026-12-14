import type { Book, SavedItem, SavedItemType } from '../types/readly';

export interface SavedBookGroup {
  bookId: string;
  bookTitle: string;
  author: string;
  coverDataUrl: string;
  totalCount: number;
  counts: Record<SavedItemType, number>;
  latestUpdatedAt: string;
  items: SavedItem[];
}

export type SavedTypeFilter = 'all' | SavedItemType;

/**
 * Organizes saved highlights, bookmarks, notes, and explanations strictly by source book,
 * ordered by the most recently updated saved item per book.
 */
export function groupSavedItemsByBook(
  savedItems: SavedItem[],
  books: Book[]
): SavedBookGroup[] {
  const bookLookup = new Map<string, Book>();
  for (const book of books) {
    bookLookup.set(book.id, book);
  }

  const groupMap = new Map<string, SavedBookGroup>();

  for (const item of savedItems) {
    const key = item.bookId || `unknown_${item.bookTitle}`;
    const matchedBook = bookLookup.get(item.bookId);
    const updatedAt = item.updatedAt || item.createdAt || '';

    let group = groupMap.get(key);
    if (!group) {
      group = {
        bookId: item.bookId,
        bookTitle: matchedBook?.title || item.bookTitle || 'Untitled Book',
        author: matchedBook?.author || '',
        coverDataUrl: matchedBook?.coverDataUrl || '',
        totalCount: 0,
        counts: {
          highlight: 0,
          bookmark: 0,
          note: 0,
          explanation: 0,
        },
        latestUpdatedAt: updatedAt,
        items: [],
      };
      groupMap.set(key, group);
    }

    group.items.push(item);
    group.totalCount += 1;
    group.counts[item.type] = (group.counts[item.type] || 0) + 1;
    if (updatedAt > group.latestUpdatedAt) {
      group.latestUpdatedAt = updatedAt;
    }
  }

  const groups = Array.from(groupMap.values());
  for (const g of groups) {
    g.items.sort((a, b) => {
      const aTime = a.updatedAt || a.createdAt || '';
      const bTime = b.updatedAt || b.createdAt || '';
      if (aTime !== bTime) return bTime.localeCompare(aTime);
      return a.pageNumber - b.pageNumber;
    });
  }

  groups.sort((a, b) => b.latestUpdatedAt.localeCompare(a.latestUpdatedAt));
  return groups;
}

/**
 * Filters a list of saved items by type and search query.
 */
export function filterSavedItems(
  items: SavedItem[],
  typeFilter: SavedTypeFilter,
  query: string
): SavedItem[] {
  const q = query.trim().toLowerCase();
  return items
    .filter((item) => (typeFilter === 'all' ? true : item.type === typeFilter))
    .filter((item) => {
      if (!q) return true;
      return (
        item.bookTitle.toLowerCase().includes(q) ||
        item.passage.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q) ||
        item.aiContent.toLowerCase().includes(q) ||
        item.chapterTitle.toLowerCase().includes(q) ||
        `page ${item.pageNumber}`.includes(q)
      );
    });
}

/**
 * Formats a concise, zero-pill breakdown string like "3 highlights · 2 notes · 1 bookmark".
 */
export function formatSavedBreakdown(counts: Record<SavedItemType, number>): string {
  const parts: string[] = [];
  if (counts.highlight > 0) {
    parts.push(`${counts.highlight} ${counts.highlight === 1 ? 'highlight' : 'highlights'}`);
  }
  if (counts.bookmark > 0) {
    parts.push(`${counts.bookmark} ${counts.bookmark === 1 ? 'bookmark' : 'bookmarks'}`);
  }
  if (counts.note > 0) {
    parts.push(`${counts.note} ${counts.note === 1 ? 'note' : 'notes'}`);
  }
  if (counts.explanation > 0) {
    parts.push(`${counts.explanation} ${counts.explanation === 1 ? 'explanation' : 'explanations'}`);
  }
  return parts.join(' · ');
}
