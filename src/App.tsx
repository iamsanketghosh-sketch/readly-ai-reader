import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from './services/firebase';
import {
  clearCompanionMessages,
  createBookWithPages,
  createSavedItem,
  deleteBookCompletely,
  deleteSavedItem,
  loadBookContent,
  loadInitialWorkspace,
  recordReadingActivity,
  saveBookMemory,
  saveCompanionMessage,
  savePageAnnotation,
  saveSettings,
  updateBookMetadata,
  updateBookProgress,
  updateSavedItem,
} from './services/repository';
import { localStore } from './services/localStore';
import type {
  AppTab,
  Book,
  BookMemory,
  BookPage,
  CompanionMessage,
  PageAnnotation,
  ReaderMode,
  ReaderSettings,
  ReadingActivity,
  SavedItem,
} from './types/readly';
import { DEFAULT_READER_SETTINGS } from './types/readly';
import { computeProgressPercent, makeSafeId } from './utils/storageValidation';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DesktopTopBar, MobileBottomNav } from './components/Navigation';
import { OfflineIndicator } from './components/PWAControls';
import { HomeView } from './components/HomeView';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { SavedView } from './components/SavedView';
import { ProfileView } from './components/ProfileView';
import { ImportBookModal } from './components/ImportBookModal';

function ReadlyApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [storageMode, setStorageMode] = useState<'cloud' | 'local'>('local');

  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [showImportModal, setShowImportModal] = useState(false);

  const [books, setBooks] = useState<Book[]>([]);
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [activity, setActivity] = useState<ReadingActivity[]>([]);
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);

  // Active reading book data
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [activePages, setActivePages] = useState<BookPage[]>([]);
  const [activeAnnotations, setActiveAnnotations] = useState<PageAnnotation[]>([]);
  const [activeMemory, setActiveMemory] = useState<BookMemory | null>(null);
  const [activeMessages, setActiveMessages] = useState<CompanionMessage[]>([]);
  const [loadingBook, setLoadingBook] = useState(false);
  const [isFullscreenReading, setIsFullscreenReading] = useState(false);
  const [resumeReaderMode, setResumeReaderMode] = useState<ReaderMode | undefined>(undefined);
  const pendingResumeRef = useRef<{ bookId: string; pageNumber: number; readerMode: ReaderMode } | null>(null);

  useEffect(() => {
    if (activeTab !== 'read' || !activeBookId) {
      setIsFullscreenReading(false);
    }
  }, [activeTab, activeBookId]);

  const booksRef = useRef<Book[]>(books);
  booksRef.current = books;
  const activeBookIdRef = useRef<string | null>(activeBookId);
  activeBookIdRef.current = activeBookId;
  const userRef = useRef<User | null>(user);
  userRef.current = user;

  // Apply reading theme to document root
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', settings.theme);
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        settings.theme === 'dark' ? '#181715' : settings.theme === 'light' ? '#FFFFFF' : '#F8F5EF'
      );
    }
  }, [settings.theme]);

  // Listen to Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Load workspace whenever auth state settles
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    loadInitialWorkspace(user)
      .then((ws) => {
        if (cancelled) return;
        setBooks(ws.books);
        setSavedItems(ws.savedItems);
        setActivity(ws.activity);
        setSettings(ws.settings);
        setStorageMode(ws.storageMode);

        // If the app reloaded seamlessly to refresh an idle proxy session, restore the reader position & mode
        try {
          const raw = window.sessionStorage.getItem('readly_resume_annotation');
          if (raw) {
            window.sessionStorage.removeItem('readly_resume_annotation');
            const parsed = JSON.parse(raw) as {
              bookId?: string;
              pageNumber?: number;
              readerMode?: ReaderMode;
              ts?: number;
            };
            if (
              parsed.bookId &&
              typeof parsed.ts === 'number' &&
              Date.now() - parsed.ts < 60_000 &&
              ws.books.some((b) => b.id === parsed.bookId)
            ) {
              pendingResumeRef.current = {
                bookId: parsed.bookId,
                pageNumber: parsed.pageNumber ?? 1,
                readerMode: parsed.readerMode === 'annotated' ? 'annotated' : 'original',
              };
            }
          }
        } catch {
          // Ignore sessionStorage restrictions
        }
      })
      .catch((err) => {
        console.error('Failed to load workspace:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  const activeBook = books.find((b) => b.id === activeBookId) ?? null;

  const openBookInReader = useCallback(
    async (bookId: string, pageOverride?: number) => {
      const targetBook = booksRef.current.find((b) => b.id === bookId);
      if (!targetBook) return;

      setActiveBookId(bookId);
      activeBookIdRef.current = bookId;
      setActiveTab('read');
      setLoadingBook(true);

      try {
        const content = await loadBookContent(userRef.current, bookId);
        // Ignore stale response if the reader already switched to another book
        if (activeBookIdRef.current !== bookId) return;

        setActivePages(content.pages);
        setActiveAnnotations(content.annotations);
        setActiveMemory(content.memory);
        setActiveMessages(content.messages);

        const nextPage = Math.min(
          Math.max(1, pageOverride ?? targetBook.currentPage),
          Math.max(1, targetBook.totalPages)
        );
        const now = new Date().toISOString();
        const updatedBook: Book = {
          ...targetBook,
          currentPage: nextPage,
          progressPercent: computeProgressPercent(nextPage, targetBook.totalPages),
          status:
            nextPage >= targetBook.totalPages && targetBook.totalPages > 1
              ? 'completed'
              : targetBook.status === 'want_to_read'
                ? 'reading'
                : targetBook.status,
          lastOpenedAt: now,
          updatedAt: now,
        };
        setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
        await updateBookProgress(userRef.current, updatedBook);
      } finally {
        if (activeBookIdRef.current === bookId) {
          setLoadingBook(false);
        }
      }
    },
    []
  );

  // Execute any queued session-reconnect resume once booksRef is populated
  useEffect(() => {
    const pending = pendingResumeRef.current;
    if (!pending || books.length === 0) return;
    if (!books.some((b) => b.id === pending.bookId)) return;
    pendingResumeRef.current = null;
    setResumeReaderMode(pending.readerMode);
    void openBookInReader(pending.bookId, pending.pageNumber);
  }, [books, openBookInReader]);

  const pendingReadingSecondsRef = useRef(0);

  const flushPendingReadingTime = useCallback((bookIdOverride?: string, pageOverride?: number) => {
    const secs = pendingReadingSecondsRef.current;
    if (secs <= 0) return;
    const targetId = bookIdOverride ?? activeBookIdRef.current;
    if (!targetId) return;
    const current = booksRef.current.find((b) => b.id === targetId);
    if (!current) return;

    pendingReadingSecondsRef.current = 0;
    const now = new Date().toISOString();
    const act: ReadingActivity = {
      id: makeSafeId('act'),
      userId: current.userId,
      bookId: current.id,
      bookTitle: current.title,
      action: 'read',
      pageNumber: Math.max(1, pageOverride ?? current.currentPage),
      durationSeconds: secs,
      createdAt: now,
    };
    setActivity((prev) => [act, ...prev].slice(0, 1500));
    recordReadingActivity(userRef.current, act).catch(() => {});
  }, []);

  // Track active reading time gently while reading tab is open and flush daily session logs
  useEffect(() => {
    if (activeTab !== 'read' || !activeBookId) return;
    const tickSeconds = 15;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const current = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      if (!current) return;

      pendingReadingSecondsRef.current += tickSeconds;
      const updated: Book = {
        ...current,
        readingTimeSeconds: (current.readingTimeSeconds || 0) + tickSeconds,
        updatedAt: new Date().toISOString(),
      };
      setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));

      // Persist book total & flush timestamped activity once a full minute has accumulated
      if (pendingReadingSecondsRef.current >= 60) {
        updateBookProgress(userRef.current, updated).catch(() => {});
        flushPendingReadingTime(updated.id, updated.currentPage);
      }
    }, tickSeconds * 1000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && pendingReadingSecondsRef.current > 0) {
        const current = booksRef.current.find((b) => b.id === activeBookIdRef.current);
        if (current) {
          updateBookProgress(userRef.current, current).catch(() => {});
          flushPendingReadingTime(current.id, current.currentPage);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (pendingReadingSecondsRef.current > 0) {
        const current = booksRef.current.find((b) => b.id === activeBookId);
        if (current) {
          updateBookProgress(userRef.current, current).catch(() => {});
          flushPendingReadingTime(current.id, current.currentPage);
        }
      }
    };
  }, [activeTab, activeBookId, flushPendingReadingTime]);

  const handleUpdateSettings = (next: ReaderSettings) => {
    setSettings(next);
    saveSettings(user, next).catch((err) => console.error('Failed saving settings:', err));
  };

  const handleImportComplete = async (
    newBook: Book,
    newPages: BookPage[],
    sourceBlob?: Blob,
    openImmediately = true
  ) => {
    await createBookWithPages(user, newBook, newPages, sourceBlob);
    const syncedBook: Book = {
      ...newBook,
      userId: user && user.emailVerified ? user.uid : 'local_reader',
    };
    setBooks((prev) => [syncedBook, ...prev]);

    const act: ReadingActivity = {
      id: makeSafeId('act'),
      userId: syncedBook.userId,
      bookId: syncedBook.id,
      bookTitle: syncedBook.title,
      action: 'imported',
      pageNumber: 1,
      durationSeconds: 0,
      createdAt: new Date().toISOString(),
    };
    setActivity((prev) => [act, ...prev].slice(0, 1500));
    await recordReadingActivity(user, act);

    if (openImmediately) {
      setActiveBookId(syncedBook.id);
      setActivePages(newPages);
      setActiveAnnotations([]);
      setActiveMemory(null);
      setActiveMessages([]);
      setActiveTab('read');
    }
  };

  const handleChangePage = async (pageNumber: number) => {
    if (!activeBook) return;
    const clamped = Math.min(Math.max(1, pageNumber), activeBook.totalPages);
    const progress = computeProgressPercent(clamped, activeBook.totalPages);
    const now = new Date().toISOString();
    const nextStatus =
      clamped >= activeBook.totalPages && activeBook.totalPages > 1
        ? 'completed'
        : activeBook.status === 'want_to_read'
          ? 'reading'
          : activeBook.status;

    const updated: Book = {
      ...activeBook,
      currentPage: clamped,
      progressPercent: progress,
      status: nextStatus,
      lastOpenedAt: now,
      updatedAt: now,
    };
    setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    await updateBookProgress(user, updated);

    const pendingSecs = pendingReadingSecondsRef.current;
    pendingReadingSecondsRef.current = 0;

    const act: ReadingActivity = {
      id: makeSafeId('act'),
      userId: updated.userId,
      bookId: updated.id,
      bookTitle: updated.title,
      action: nextStatus === 'completed' ? 'completed' : 'read',
      pageNumber: clamped,
      durationSeconds: pendingSecs,
      createdAt: now,
    };
    setActivity((prev) => [act, ...prev].slice(0, 1500));
    recordReadingActivity(user, act).catch(() => {});
  };

  const handleSaveAnnotation = async (annotation: PageAnnotation, updatedMemory: BookMemory) => {
    if (activeBookIdRef.current === annotation.bookId) {
      setActiveAnnotations((prev) => [
        ...prev.filter((a) => a.id !== annotation.id),
        annotation,
      ]);
      setActiveMemory(updatedMemory);
    }
    await savePageAnnotation(userRef.current, annotation);
    await saveBookMemory(userRef.current, updatedMemory);

    const targetBook = booksRef.current.find((b) => b.id === annotation.bookId);
    if (targetBook) {
      const act: ReadingActivity = {
        id: makeSafeId('act'),
        userId: targetBook.userId,
        bookId: targetBook.id,
        bookTitle: targetBook.title,
        action: 'annotated',
        pageNumber: annotation.pageNumber,
        durationSeconds: 0,
        createdAt: new Date().toISOString(),
      };
      setActivity((prev) => [act, ...prev].slice(0, 1500));
      recordReadingActivity(userRef.current, act).catch(() => {});
    }
  };

  const handleAddCompanionMessage = async (msg: CompanionMessage) => {
    setActiveMessages((prev) => [...prev, msg]);
    await saveCompanionMessage(user, msg);
  };

  const handleClearCompanion = async () => {
    if (!activeBook) return;
    setActiveMessages([]);
    await clearCompanionMessages(user, activeBook.id);
  };

  const handleToggleBookmark = async (page: BookPage) => {
    if (!activeBook) return;
    const existing = savedItems.find(
      (s) => s.bookId === activeBook.id && s.pageNumber === page.pageNumber && s.type === 'bookmark'
    );
    if (existing) {
      setSavedItems((prev) => prev.filter((s) => s.id !== existing.id));
      await deleteSavedItem(user, existing.id);
      return;
    }

    const cleanPreview = page.originalText.replace(/\s+/g, ' ').trim();
    const excerpt =
      cleanPreview.length > 220
        ? `${cleanPreview.slice(0, 220).replace(/\s+\S*$/, '')}…`
        : cleanPreview;

    const now = new Date().toISOString();
    const item: SavedItem = {
      id: makeSafeId('bm'),
      userId: activeBook.userId,
      bookId: activeBook.id,
      bookTitle: activeBook.title,
      type: 'bookmark',
      chapterTitle: page.chapterTitle,
      pageNumber: page.pageNumber,
      sourceRef: page.sourceRef,
      passage: excerpt,
      note: '',
      aiContent: '',
      createdAt: now,
      updatedAt: now,
    };
    setSavedItems((prev) => [item, ...prev]);
    await createSavedItem(user, item);
  };

  const handleCreateSavedFromReader = async (params: {
    type: SavedItem['type'];
    page: BookPage;
    passage: string;
    note: string;
    aiContent: string;
  }) => {
    if (!activeBook) return;
    const now = new Date().toISOString();
    const item: SavedItem = {
      id: makeSafeId('saved'),
      userId: activeBook.userId,
      bookId: activeBook.id,
      bookTitle: activeBook.title,
      type: params.type,
      chapterTitle: params.page.chapterTitle,
      pageNumber: params.page.pageNumber,
      sourceRef: params.page.sourceRef,
      passage: params.passage,
      note: params.note,
      aiContent: params.aiContent,
      createdAt: now,
      updatedAt: now,
    };
    setSavedItems((prev) => [item, ...prev]);
    await createSavedItem(user, item);

    const act: ReadingActivity = {
      id: makeSafeId('act'),
      userId: activeBook.userId,
      bookId: activeBook.id,
      bookTitle: activeBook.title,
      action: 'saved',
      pageNumber: params.page.pageNumber,
      durationSeconds: 0,
      createdAt: now,
    };
    setActivity((prev) => [act, ...prev].slice(0, 1500));
    recordReadingActivity(user, act).catch(() => {});
  };

  const handleUpdateBook = async (updated: Book) => {
    setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    await updateBookMetadata(user, updated);
  };

  const handleDeleteBook = async (bookId: string) => {
    await deleteBookCompletely(user, bookId);
    setBooks((prev) => prev.filter((b) => b.id !== bookId));
    setSavedItems((prev) => prev.filter((s) => s.bookId !== bookId));
    setActivity((prev) => prev.filter((a) => a.bookId !== bookId));
    if (activeBookId === bookId) {
      setActiveBookId(null);
      setActivePages([]);
      setActiveAnnotations([]);
      setActiveMemory(null);
      setActiveMessages([]);
    }
  };

  const handleSyncLocalToCloud = async (): Promise<number> => {
    if (!user || !user.emailVerified) return 0;
    const [localBooks, localSavedItems] = await Promise.all([
      localStore.getBooks(),
      localStore.getSavedItems(),
    ]);
    const cloudBookIds = new Set(books.map((b) => b.id));
    const cloudSavedIds = new Set(savedItems.map((s) => s.id));
    const syncedBookIds = new Set(cloudBookIds);
    let uploaded = 0;

    for (const localBook of localBooks) {
      if (cloudBookIds.has(localBook.id) && localBook.userId === user.uid) continue;
      const pages = await localStore.getBookPages(localBook.id);
      if (pages.length === 0) continue;

      await createBookWithPages(user, { ...localBook, userId: user.uid }, pages);
      syncedBookIds.add(localBook.id);

      const [annotations, memory, messages] = await Promise.all([
        localStore.getBookAnnotations(localBook.id),
        localStore.getBookMemory(localBook.id),
        localStore.getBookMessages(localBook.id),
      ]);

      for (const ann of annotations) {
        await savePageAnnotation(user, { ...ann, userId: user.uid });
      }
      if (memory) {
        await saveBookMemory(user, { ...memory, userId: user.uid });
      }
      for (const msg of messages) {
        await saveCompanionMessage(user, { ...msg, userId: user.uid });
      }

      uploaded++;
    }

    let uploadedSaved = 0;
    for (const item of localSavedItems) {
      if (cloudSavedIds.has(item.id) || !syncedBookIds.has(item.bookId)) continue;
      await createSavedItem(user, { ...item, userId: user.uid });
      uploadedSaved++;
    }

    if (uploaded > 0 || uploadedSaved > 0) {
      const ws = await loadInitialWorkspace(user);
      setBooks(ws.books);
      setSavedItems(ws.savedItems);
      setActivity(ws.activity);
    }
    return uploaded;
  };

  const handleUserRefreshed = async (refreshedUser: User | null) => {
    setUser(refreshedUser ? ({ ...refreshedUser } as User) : null);
    if (refreshedUser && refreshedUser.emailVerified) {
      const ws = await loadInitialWorkspace(refreshedUser);
      setBooks(ws.books);
      setSavedItems(ws.savedItems);
      setActivity(ws.activity);
      setSettings(ws.settings);
      setStorageMode(ws.storageMode);
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: 'var(--bg-main)', color: 'var(--text-primary)' }}
    >
      <OfflineIndicator />

      {!(activeTab === 'read' && Boolean(activeBookId) && isFullscreenReading) && (
        <DesktopTopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenImport={() => setShowImportModal(true)}
        />
      )}

      <div className="flex-1">
        {activeTab === 'home' && (
          <HomeView
            userName={user?.displayName}
            books={books}
            activity={activity}
            savedCount={savedItems.length}
            storageMode={storageMode}
            onOpenBook={openBookInReader}
            onOpenImport={() => setShowImportModal(true)}
            onGoToLibrary={() => setActiveTab('library')}
          />
        )}

        {activeTab === 'library' && (
          <LibraryView
            books={books}
            onOpenBook={openBookInReader}
            onOpenImport={() => setShowImportModal(true)}
            onUpdateBook={handleUpdateBook}
            onDeleteBook={handleDeleteBook}
          />
        )}

        {activeTab === 'read' && (
          <ReaderView
            books={books}
            activeBook={activeBook}
            pages={activePages}
            annotations={activeAnnotations}
            memory={activeMemory}
            messages={activeMessages}
            savedItems={savedItems}
            settings={settings}
            loadingBook={loadingBook}
            initialReaderMode={resumeReaderMode}
            isFullscreen={isFullscreenReading}
            onToggleFullscreen={() => setIsFullscreenReading((prev) => !prev)}
            onSelectBook={openBookInReader}
            onBackToLibrary={() => {
              setIsFullscreenReading(false);
              setActiveTab('library');
            }}
            onOpenImport={() => setShowImportModal(true)}
            onChangePage={handleChangePage}
            onUpdateSettings={handleUpdateSettings}
            onSaveAnnotation={handleSaveAnnotation}
            onAddCompanionMessage={handleAddCompanionMessage}
            onClearCompanionMessages={handleClearCompanion}
            onToggleBookmark={handleToggleBookmark}
            onCreateSavedItem={handleCreateSavedFromReader}
            onDeleteSavedItem={async (itemId) => {
              setSavedItems((prev) => prev.filter((s) => s.id !== itemId));
              await deleteSavedItem(user, itemId);
            }}
          />
        )}

        {activeTab === 'saved' && (
          <SavedView
            books={books}
            savedItems={savedItems}
            onJumpToLocation={openBookInReader}
            onCreateNote={async (item) => {
              setSavedItems((prev) => [item, ...prev]);
              await createSavedItem(user, item);
            }}
            onUpdateItem={async (item) => {
              setSavedItems((prev) => prev.map((s) => (s.id === item.id ? item : s)));
              await updateSavedItem(user, item);
            }}
            onDeleteItem={async (itemId) => {
              setSavedItems((prev) => prev.filter((s) => s.id !== itemId));
              await deleteSavedItem(user, itemId);
            }}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileView
            user={user}
            storageMode={storageMode}
            books={books}
            activity={activity}
            savedCount={savedItems.length}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onSyncLocalToCloud={handleSyncLocalToCloud}
            onUserRefreshed={handleUserRefreshed}
          />
        )}
      </div>

      <MobileBottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenImport={() => setShowImportModal(true)}
        hideMobileBar={activeTab === 'read' && Boolean(activeBookId)}
      />

      {showImportModal && (
        <ImportBookModal
          onClose={() => setShowImportModal(false)}
          onImportComplete={handleImportComplete}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ReadlyApp />
    </ErrorBoundary>
  );
}
