import type {
  Book,
  BookMemory,
  BookPage,
  CompanionMessage,
  PageAnnotation,
  ReaderSettings,
  ReadingActivity,
  SavedItem,
} from '../types/readly';
import { DEFAULT_READER_SETTINGS } from '../types/readly';

const DB_NAME = 'readly_local_store_v1';
const DB_VERSION = 1;

const STORES = [
  'books',
  'pages',
  'annotations',
  'memory',
  'messages',
  'savedItems',
  'activity',
  'sourceFiles',
  'settings',
] as const;

type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: 'id' });
          if (name === 'pages' || name === 'annotations' || name === 'messages') {
            store.createIndex('bookId', 'bookId', { unique: false });
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function getAllFromStore<T>(storeName: StoreName): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

async function getByBookId<T>(storeName: 'pages' | 'annotations' | 'messages', bookId: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const idx = tx.objectStore(storeName).index('bookId');
    const req = idx.getAll(IDBKeyRange.only(bookId));
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

async function getOne<T>(storeName: StoreName, id: string): Promise<T | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function putOne<T extends { id: string }>(storeName: StoreName, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function putMany<T extends { id: string }>(storeName: StoreName, values: T[]): Promise<void> {
  if (values.length === 0) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const v of values) {
      store.put(v);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteOne(storeName: StoreName, id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteByBookId(storeName: 'pages' | 'annotations' | 'messages', bookId: string): Promise<void> {
  const items = await getByBookId<{ id: string }>(storeName, bookId);
  if (items.length === 0) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const item of items) {
      store.delete(item.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const localStore = {
  getBooks: () => getAllFromStore<Book>('books'),
  putBook: (book: Book) => putOne('books', book),
  deleteBookCascade: async (bookId: string) => {
    await deleteOne('books', bookId);
    await deleteByBookId('pages', bookId);
    await deleteByBookId('annotations', bookId);
    await deleteByBookId('messages', bookId);
    await deleteOne('memory', bookId);
    await deleteOne('sourceFiles', bookId);
    const saved = await getAllFromStore<SavedItem>('savedItems');
    for (const item of saved.filter((s) => s.bookId === bookId)) {
      await deleteOne('savedItems', item.id);
    }
    const activities = await getAllFromStore<ReadingActivity>('activity');
    for (const entry of activities.filter((a) => a.bookId === bookId)) {
      await deleteOne('activity', entry.id);
    }
  },

  getBookPages: async (bookId: string) => {
    const pages = await getByBookId<BookPage>('pages', bookId);
    return pages.sort((a, b) => a.pageNumber - b.pageNumber);
  },
  putBookPages: (pages: BookPage[]) => putMany('pages', pages),

  getBookAnnotations: (bookId: string) => getByBookId<PageAnnotation>('annotations', bookId),
  putAnnotation: (annotation: PageAnnotation) => putOne('annotations', annotation),

  getBookMemory: (bookId: string) => getOne<BookMemory>('memory', bookId),
  putBookMemory: (memory: BookMemory) => putOne('memory', { ...memory, id: memory.bookId }),

  getBookMessages: async (bookId: string) => {
    const msgs = await getByBookId<CompanionMessage>('messages', bookId);
    return msgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },
  putMessage: (msg: CompanionMessage) => putOne('messages', msg),
  clearBookMessages: (bookId: string) => deleteByBookId('messages', bookId),

  getSavedItems: async () => {
    const items = await getAllFromStore<SavedItem>('savedItems');
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  putSavedItem: (item: SavedItem) => putOne('savedItems', item),
  deleteSavedItem: (id: string) => deleteOne('savedItems', id),

  getActivity: async () => {
    const items = await getAllFromStore<ReadingActivity>('activity');
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 2000);
  },
  putActivity: (entry: ReadingActivity) => putOne('activity', entry),

  putSourceFile: async (bookId: string, fileName: string, mimeType: string, blob: Blob) => {
    await putOne('sourceFiles', {
      id: bookId,
      fileName,
      mimeType,
      size: blob.size,
      blob,
      savedAt: new Date().toISOString(),
    });
  },
  getSourceFile: (bookId: string) =>
    getOne<{ id: string; fileName: string; mimeType: string; size: number; blob: Blob; savedAt: string }>(
      'sourceFiles',
      bookId
    ),

  getSettings: async (): Promise<ReaderSettings> => {
    const saved = await getOne<{ id: string; settings: ReaderSettings }>('settings', 'reader_settings');
    return saved?.settings ? { ...DEFAULT_READER_SETTINGS, ...saved.settings } : DEFAULT_READER_SETTINGS;
  },
  putSettings: async (settings: ReaderSettings) => {
    await putOne('settings', { id: 'reader_settings', settings });
  },
};
