import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { localStore } from './localStore';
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
import { clampInt, clampNumber, sanitizeString } from '../utils/storageValidation';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

function canSyncCloud(user: User | null): user is User {
  return Boolean(user && user.uid && user.emailVerified);
}

export async function loadInitialWorkspace(user: User | null): Promise<{
  books: Book[];
  savedItems: SavedItem[];
  activity: ReadingActivity[];
  settings: ReaderSettings;
  storageMode: 'cloud' | 'local';
}> {
  const localSettings = await localStore.getSettings();

  if (!canSyncCloud(user)) {
    const [books, savedItems, activity] = await Promise.all([
      localStore.getBooks(),
      localStore.getSavedItems(),
      localStore.getActivity(),
    ]);
    return {
      books: books.sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt)),
      savedItems,
      activity,
      settings: localSettings,
      storageMode: 'local',
    };
  }

  const uid = user.uid;
  let mergedSettings = localSettings;

  // Load or bootstrap user profile in Firestore
  const userDocPath = `users/${uid}`;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      const d = userSnap.data();
      mergedSettings = {
        theme: d.theme ?? DEFAULT_READER_SETTINGS.theme,
        fontSize: Number(d.fontSize ?? DEFAULT_READER_SETTINGS.fontSize),
        fontFamily: d.fontFamily ?? DEFAULT_READER_SETTINGS.fontFamily,
        lineHeight: Number(d.lineHeight ?? DEFAULT_READER_SETTINGS.lineHeight),
        paragraphSpacing: Number(d.paragraphSpacing ?? DEFAULT_READER_SETTINGS.paragraphSpacing),
        annotationIntensity: d.annotationIntensity ?? DEFAULT_READER_SETTINGS.annotationIntensity,
      };
      await localStore.putSettings(mergedSettings);
    } else {
      await setDoc(doc(db, 'users', uid), {
        userId: uid,
        displayName: sanitizeString(user.displayName || 'Reader', 120, 'Reader'),
        theme: mergedSettings.theme,
        fontSize: clampNumber(mergedSettings.fontSize, 12, 32, 18),
        fontFamily: mergedSettings.fontFamily,
        lineHeight: clampNumber(mergedSettings.lineHeight, 1.2, 2.4, 1.75),
        paragraphSpacing: clampNumber(mergedSettings.paragraphSpacing, 8, 36, 20),
        annotationIntensity: mergedSettings.annotationIntensity,
        totalReadingSeconds: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userDocPath);
  }

  // Load books, savedItems, activity strictly scoped by userId
  const booksPath = `users/${uid}/books`;
  let cloudBooks: Book[] = [];
  try {
    const q = query(collection(db, 'users', uid, 'books'), where('userId', '==', uid), limit(200));
    const snap = await getDocs(q);
    cloudBooks = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: d.id,
        userId: d.userId,
        title: d.title,
        author: d.author,
        sourceType: d.sourceType,
        sourceFileName: d.sourceFileName,
        status: d.status,
        totalPages: d.totalPages,
        currentPage: d.currentPage,
        progressPercent: d.progressPercent,
        chapterCount: d.chapterCount,
        readingTimeSeconds: d.readingTimeSeconds ?? 0,
        coverDataUrl: d.coverDataUrl ?? '',
        lastOpenedAt: tsToIso(d.lastOpenedAt),
        createdAt: tsToIso(d.createdAt),
        updatedAt: tsToIso(d.updatedAt),
      } as Book;
    });
    for (const b of cloudBooks) {
      await localStore.putBook(b);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, booksPath);
  }

  const savedPath = `users/${uid}/savedItems`;
  let cloudSaved: SavedItem[] = [];
  try {
    const q = query(collection(db, 'users', uid, 'savedItems'), where('userId', '==', uid), limit(500));
    const snap = await getDocs(q);
    cloudSaved = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: d.id,
        userId: d.userId,
        bookId: d.bookId,
        bookTitle: d.bookTitle,
        type: d.type,
        chapterTitle: d.chapterTitle,
        pageNumber: d.pageNumber,
        sourceRef: d.sourceRef,
        passage: d.passage,
        note: d.note,
        aiContent: d.aiContent,
        createdAt: tsToIso(d.createdAt),
        updatedAt: tsToIso(d.updatedAt),
      } as SavedItem;
    });
    for (const item of cloudSaved) {
      await localStore.putSavedItem(item);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, savedPath);
  }

  const activityPath = `users/${uid}/activity`;
  let cloudActivity: ReadingActivity[] = [];
  try {
    const q = query(collection(db, 'users', uid, 'activity'), where('userId', '==', uid), limit(1000));
    const snap = await getDocs(q);
    cloudActivity = snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          id: d.id,
          userId: d.userId,
          bookId: d.bookId,
          bookTitle: d.bookTitle,
          action: d.action,
          pageNumber: d.pageNumber,
          durationSeconds: d.durationSeconds,
          createdAt: tsToIso(d.createdAt),
        } as ReadingActivity;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, activityPath);
  }

  return {
    books: cloudBooks.sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt)),
    savedItems: cloudSaved.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    activity: cloudActivity,
    settings: mergedSettings,
    storageMode: 'cloud',
  };
}

export async function saveSettings(user: User | null, settings: ReaderSettings): Promise<void> {
  await localStore.putSettings(settings);
  if (!canSyncCloud(user)) return;

  const uid = user.uid;
  const userRef = doc(db, 'users', uid);
  const path = `users/${uid}`;
  const settingsPayload = {
    displayName: sanitizeString(user.displayName || 'Reader', 120, 'Reader'),
    theme: settings.theme,
    fontSize: clampNumber(settings.fontSize, 12, 32, 18),
    fontFamily: settings.fontFamily,
    lineHeight: clampNumber(settings.lineHeight, 1.2, 2.4, 1.75),
    paragraphSpacing: clampNumber(settings.paragraphSpacing, 8, 36, 20),
    annotationIntensity: settings.annotationIntensity,
    updatedAt: serverTimestamp(),
  };
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      await updateDoc(userRef, settingsPayload);
    } else {
      await setDoc(userRef, {
        userId: uid,
        ...settingsPayload,
        totalReadingSeconds: 0,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createBookWithPages(
  user: User | null,
  book: Book,
  pages: BookPage[],
  sourceBlob?: Blob
): Promise<void> {
  const uid = canSyncCloud(user) ? user.uid : 'local_reader';
  const normalizedBook: Book = {
    ...book,
    userId: uid,
    title: sanitizeString(book.title.trim() || 'Untitled Book', 240),
    author: sanitizeString(book.author.trim() || 'Unknown Author', 180),
    sourceFileName: sanitizeString(book.sourceFileName, 260),
    coverDataUrl: sanitizeString(book.coverDataUrl, 195000),
    totalPages: clampInt(pages.length, 1, 10000, 1),
    currentPage: clampInt(book.currentPage, 1, Math.max(1, pages.length), 1),
  };

  const normalizedPages: BookPage[] = pages.map((p) => ({
    ...p,
    userId: uid,
    bookId: normalizedBook.id,
    chapterTitle: sanitizeString(p.chapterTitle, 240),
    sourceRef: sanitizeString(p.sourceRef, 120),
    originalText: sanitizeString(p.originalText, 59000),
    wordCount: clampInt(p.wordCount, 0, 50000, 0),
  }));

  await localStore.putBook(normalizedBook);
  await localStore.putBookPages(normalizedPages);
  if (sourceBlob) {
    await localStore.putSourceFile(
      normalizedBook.id,
      normalizedBook.sourceFileName,
      sourceBlob.type || 'application/octet-stream',
      sourceBlob
    );
  }

  if (!canSyncCloud(user)) return;

  const bookPath = `users/${uid}/books/${normalizedBook.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'books', normalizedBook.id), {
      id: normalizedBook.id,
      userId: uid,
      title: normalizedBook.title,
      author: normalizedBook.author,
      sourceType: normalizedBook.sourceType,
      sourceFileName: normalizedBook.sourceFileName,
      status: normalizedBook.status,
      totalPages: normalizedBook.totalPages,
      currentPage: normalizedBook.currentPage,
      progressPercent: normalizedBook.progressPercent,
      chapterCount: normalizedBook.chapterCount,
      readingTimeSeconds: normalizedBook.readingTimeSeconds,
      coverDataUrl: normalizedBook.coverDataUrl,
      lastOpenedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, bookPath);
  }

  for (const page of normalizedPages) {
    const pagePath = `users/${uid}/books/${normalizedBook.id}/pages/${page.id}`;
    try {
      await setDoc(doc(db, 'users', uid, 'books', normalizedBook.id, 'pages', page.id), {
        id: page.id,
        userId: uid,
        bookId: normalizedBook.id,
        pageNumber: page.pageNumber,
        chapterTitle: page.chapterTitle,
        sourceRef: page.sourceRef,
        originalText: page.originalText,
        wordCount: page.wordCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, pagePath);
    }
  }
}

export async function updateBookMetadata(
  user: User | null,
  book: Book
): Promise<void> {
  await localStore.putBook(book);
  if (!canSyncCloud(user)) return;

  const uid = user.uid;
  const path = `users/${uid}/books/${book.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'books', book.id), {
      title: sanitizeString(book.title.trim() || 'Untitled Book', 240),
      author: sanitizeString(book.author.trim() || 'Unknown Author', 180),
      coverDataUrl: sanitizeString(book.coverDataUrl, 195000),
      status: book.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateBookProgress(
  user: User | null,
  book: Book
): Promise<void> {
  await localStore.putBook(book);
  if (!canSyncCloud(user)) return;

  const uid = user.uid;
  const path = `users/${uid}/books/${book.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'books', book.id), {
      currentPage: clampInt(book.currentPage, 1, book.totalPages, 1),
      progressPercent: clampNumber(book.progressPercent, 0, 100, 0),
      status: book.status,
      readingTimeSeconds: clampNumber(book.readingTimeSeconds, 0, 100000000, 0),
      lastOpenedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBookCompletely(user: User | null, bookId: string): Promise<void> {
  await localStore.deleteBookCascade(bookId);
  if (!canSyncCloud(user)) return;

  const uid = user.uid;
  // Clean subcollections before deleting parent book
  for (const sub of ['pages', 'annotations', 'memory', 'messages'] as const) {
    const subPath = `users/${uid}/books/${bookId}/${sub}`;
    try {
      const q = query(
        collection(db, 'users', uid, 'books', bookId, sub),
        where('userId', '==', uid),
        where('bookId', '==', bookId),
        limit(2000)
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        await deleteDoc(d.ref);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, subPath);
    }
  }

  // Delete linked savedItems
  try {
    const sq = query(collection(db, 'users', uid, 'savedItems'), where('userId', '==', uid), limit(500));
    const sSnap = await getDocs(sq);
    for (const d of sSnap.docs) {
      if (d.data().bookId === bookId) {
        await deleteDoc(d.ref);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/savedItems`);
  }

  // Delete linked activity logs
  try {
    const aq = query(collection(db, 'users', uid, 'activity'), where('userId', '==', uid), limit(1000));
    const aSnap = await getDocs(aq);
    for (const d of aSnap.docs) {
      if (d.data().bookId === bookId) {
        await deleteDoc(d.ref);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/activity`);
  }

  try {
    await deleteDoc(doc(db, 'users', uid, 'books', bookId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/books/${bookId}`);
  }
}

export async function loadBookContent(user: User | null, bookId: string): Promise<{
  pages: BookPage[];
  annotations: PageAnnotation[];
  memory: BookMemory | null;
  messages: CompanionMessage[];
}> {
  const [localPages, localAnnotations, localMemory, localMessages] = await Promise.all([
    localStore.getBookPages(bookId),
    localStore.getBookAnnotations(bookId),
    localStore.getBookMemory(bookId),
    localStore.getBookMessages(bookId),
  ]);

  if (!canSyncCloud(user)) {
    return { pages: localPages, annotations: localAnnotations, memory: localMemory, messages: localMessages };
  }

  const uid = user.uid;
  let pages = localPages;
  if (pages.length === 0) {
    const path = `users/${uid}/books/${bookId}/pages`;
    try {
      const q = query(
        collection(db, 'users', uid, 'books', bookId, 'pages'),
        where('userId', '==', uid),
        where('bookId', '==', bookId),
        limit(2000)
      );
      const snap = await getDocs(q);
      pages = snap.docs
        .map((d) => {
          const v = d.data();
          return {
            id: v.id,
            userId: v.userId,
            bookId: v.bookId,
            pageNumber: v.pageNumber,
            chapterTitle: v.chapterTitle,
            sourceRef: v.sourceRef,
            originalText: v.originalText,
            wordCount: v.wordCount,
            createdAt: tsToIso(v.createdAt),
            updatedAt: tsToIso(v.updatedAt),
          } as BookPage;
        })
        .sort((a, b) => a.pageNumber - b.pageNumber);
      await localStore.putBookPages(pages);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  let annotations = localAnnotations;
  try {
    const aq = query(
      collection(db, 'users', uid, 'books', bookId, 'annotations'),
      where('userId', '==', uid),
      where('bookId', '==', bookId),
      limit(2000)
    );
    const aSnap = await getDocs(aq);
    if (!aSnap.empty) {
      annotations = aSnap.docs.map((d) => {
        const v = d.data();
        const rawNotes = v.contextNotes && typeof v.contextNotes === 'object' ? v.contextNotes : {};
        return {
          id: v.id,
          userId: v.userId,
          bookId: v.bookId,
          pageNumber: v.pageNumber,
          intensity: v.intensity,
          reconstructedOpening: typeof v.reconstructedOpening === 'string' ? v.reconstructedOpening : '',
          annotatedParagraphs: Array.isArray(v.annotatedParagraphs)
            ? v.annotatedParagraphs.map((p: unknown) => String(p ?? ''))
            : [],
          contextNotes: {
            whatHappened: String(rawNotes.whatHappened ?? ''),
            whyItMatters: String(rawNotes.whyItMatters ?? ''),
            characterAndThemes: String(rawNotes.characterAndThemes ?? ''),
            historicalContext: String(rawNotes.historicalContext ?? ''),
            connectionToPrevious: String(rawNotes.connectionToPrevious ?? ''),
          },
          modelUsed: typeof v.modelUsed === 'string' ? v.modelUsed : 'gemini',
          createdAt: tsToIso(v.createdAt),
          updatedAt: tsToIso(v.updatedAt),
        } as PageAnnotation;
      });
      for (const a of annotations) await localStore.putAnnotation(a);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/books/${bookId}/annotations`);
  }

  let memory = localMemory;
  try {
    const mSnap = await getDoc(doc(db, 'users', uid, 'books', bookId, 'memory', 'main'));
    if (mSnap.exists()) {
      const v = mSnap.data();
      memory = {
        id: 'main',
        userId: v.userId,
        bookId: v.bookId,
        chapters: Array.isArray(v.chapters) ? v.chapters : [],
        people: Array.isArray(v.people) ? v.people : [],
        concepts: Array.isArray(v.concepts) ? v.concepts : [],
        themes: Array.isArray(v.themes) ? v.themes.map((t: unknown) => String(t ?? '')).filter(Boolean) : [],
        chronology: Array.isArray(v.chronology) ? v.chronology : [],
        createdAt: tsToIso(v.createdAt),
        updatedAt: tsToIso(v.updatedAt),
      };
      await localStore.putBookMemory(memory);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}/books/${bookId}/memory/main`);
  }

  let messages = localMessages;
  try {
    const mq = query(
      collection(db, 'users', uid, 'books', bookId, 'messages'),
      where('userId', '==', uid),
      where('bookId', '==', bookId),
      limit(500)
    );
    const mSnap = await getDocs(mq);
    if (!mSnap.empty) {
      messages = mSnap.docs
        .map((d) => {
          const v = d.data();
          return {
            id: v.id,
            userId: v.userId,
            bookId: v.bookId,
            role: v.role,
            content: v.content,
            pageNumber: v.pageNumber,
            selectedPassage: v.selectedPassage,
            fromBook: v.fromBook,
            externalContext: v.externalContext,
            interpretation: v.interpretation,
            createdAt: tsToIso(v.createdAt),
          } as CompanionMessage;
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const m of messages) await localStore.putMessage(m);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/books/${bookId}/messages`);
  }

  return { pages, annotations, memory, messages };
}

export async function savePageAnnotation(user: User | null, annotation: PageAnnotation): Promise<void> {
  const uid = canSyncCloud(user) ? user.uid : 'local_reader';
  const safeParagraphs = Array.isArray(annotation.annotatedParagraphs) ? annotation.annotatedParagraphs : [];
  const safeNotes = annotation.contextNotes ?? {
    whatHappened: '',
    whyItMatters: '',
    characterAndThemes: '',
    historicalContext: '',
    connectionToPrevious: '',
  };
  const normalized: PageAnnotation = {
    ...annotation,
    userId: uid,
    reconstructedOpening: sanitizeString(annotation.reconstructedOpening, 2000),
    annotatedParagraphs: safeParagraphs.slice(0, 120).map((p) => sanitizeString(p, 12000)),
    contextNotes: {
      whatHappened: sanitizeString(safeNotes.whatHappened, 2000),
      whyItMatters: sanitizeString(safeNotes.whyItMatters, 2000),
      characterAndThemes: sanitizeString(safeNotes.characterAndThemes, 2000),
      historicalContext: sanitizeString(safeNotes.historicalContext, 2000),
      connectionToPrevious: sanitizeString(safeNotes.connectionToPrevious, 2000),
    },
    modelUsed: sanitizeString(annotation.modelUsed, 80),
  };

  await localStore.putAnnotation(normalized);
  if (!canSyncCloud(user)) return;

  const ref = doc(db, 'users', uid, 'books', normalized.bookId, 'annotations', normalized.id);
  const path = `users/${uid}/books/${normalized.bookId}/annotations/${normalized.id}`;
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        reconstructedOpening: normalized.reconstructedOpening,
        annotatedParagraphs: normalized.annotatedParagraphs,
        contextNotes: normalized.contextNotes,
        modelUsed: normalized.modelUsed,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: normalized.id,
        userId: uid,
        bookId: normalized.bookId,
        pageNumber: normalized.pageNumber,
        intensity: normalized.intensity,
        reconstructedOpening: normalized.reconstructedOpening,
        annotatedParagraphs: normalized.annotatedParagraphs,
        contextNotes: normalized.contextNotes,
        modelUsed: normalized.modelUsed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBookMemory(user: User | null, memory: BookMemory): Promise<void> {
  const uid = canSyncCloud(user) ? user.uid : 'local_reader';
  const normalized: BookMemory = {
    ...memory,
    id: 'main',
    userId: uid,
    chapters: (Array.isArray(memory.chapters) ? memory.chapters : []).slice(0, 140),
    people: (Array.isArray(memory.people) ? memory.people : []).slice(0, 140),
    concepts: (Array.isArray(memory.concepts) ? memory.concepts : []).slice(0, 180),
    themes: (Array.isArray(memory.themes) ? memory.themes : []).slice(0, 70).map((t) => sanitizeString(t, 300)),
    chronology: (Array.isArray(memory.chronology) ? memory.chronology : []).slice(0, 180),
  };
  await localStore.putBookMemory(normalized);
  if (!canSyncCloud(user)) return;

  const ref = doc(db, 'users', uid, 'books', normalized.bookId, 'memory', 'main');
  const path = `users/${uid}/books/${normalized.bookId}/memory/main`;
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        chapters: normalized.chapters,
        people: normalized.people,
        concepts: normalized.concepts,
        themes: normalized.themes,
        chronology: normalized.chronology,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: 'main',
        userId: uid,
        bookId: normalized.bookId,
        chapters: normalized.chapters,
        people: normalized.people,
        concepts: normalized.concepts,
        themes: normalized.themes,
        chronology: normalized.chronology,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCompanionMessage(user: User | null, message: CompanionMessage): Promise<void> {
  const uid = canSyncCloud(user) ? user.uid : 'local_reader';
  const normalized: CompanionMessage = {
    ...message,
    userId: uid,
    content: sanitizeString(message.content, 20000),
    selectedPassage: sanitizeString(message.selectedPassage, 4000),
    fromBook: sanitizeString(message.fromBook, 8000),
    externalContext: sanitizeString(message.externalContext, 8000),
    interpretation: sanitizeString(message.interpretation, 8000),
  };
  await localStore.putMessage(normalized);
  if (!canSyncCloud(user)) return;

  const path = `users/${uid}/books/${normalized.bookId}/messages/${normalized.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'books', normalized.bookId, 'messages', normalized.id), {
      id: normalized.id,
      userId: uid,
      bookId: normalized.bookId,
      role: normalized.role,
      content: normalized.content,
      pageNumber: normalized.pageNumber,
      selectedPassage: normalized.selectedPassage,
      fromBook: normalized.fromBook,
      externalContext: normalized.externalContext,
      interpretation: normalized.interpretation,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function clearCompanionMessages(user: User | null, bookId: string): Promise<void> {
  await localStore.clearBookMessages(bookId);
  if (!canSyncCloud(user)) return;

  const uid = user.uid;
  const path = `users/${uid}/books/${bookId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'books', bookId, 'messages'),
      where('userId', '==', uid),
      where('bookId', '==', bookId),
      limit(500)
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      await deleteDoc(d.ref);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createSavedItem(user: User | null, item: SavedItem): Promise<void> {
  const uid = canSyncCloud(user) ? user.uid : 'local_reader';
  const normalized: SavedItem = {
    ...item,
    userId: uid,
    bookTitle: sanitizeString(item.bookTitle, 240, 'Untitled Book'),
    chapterTitle: sanitizeString(item.chapterTitle, 240),
    sourceRef: sanitizeString(item.sourceRef, 120),
    passage: sanitizeString(item.passage, 4000),
    note: sanitizeString(item.note, 8000),
    aiContent: sanitizeString(item.aiContent, 12000),
  };
  await localStore.putSavedItem(normalized);
  if (!canSyncCloud(user)) return;

  const path = `users/${uid}/savedItems/${normalized.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'savedItems', normalized.id), {
      id: normalized.id,
      userId: uid,
      bookId: normalized.bookId,
      bookTitle: normalized.bookTitle,
      type: normalized.type,
      chapterTitle: normalized.chapterTitle,
      pageNumber: normalized.pageNumber,
      sourceRef: normalized.sourceRef,
      passage: normalized.passage,
      note: normalized.note,
      aiContent: normalized.aiContent,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSavedItem(user: User | null, item: SavedItem): Promise<void> {
  await localStore.putSavedItem(item);
  if (!canSyncCloud(user)) return;

  const uid = user.uid;
  const path = `users/${uid}/savedItems/${item.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'savedItems', item.id), {
      note: sanitizeString(item.note, 8000),
      passage: sanitizeString(item.passage, 4000),
      aiContent: sanitizeString(item.aiContent, 12000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSavedItem(user: User | null, itemId: string): Promise<void> {
  await localStore.deleteSavedItem(itemId);
  if (!canSyncCloud(user)) return;

  const uid = user.uid;
  try {
    await deleteDoc(doc(db, 'users', uid, 'savedItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/savedItems/${itemId}`);
  }
}

export async function recordReadingActivity(user: User | null, entry: ReadingActivity): Promise<void> {
  const uid = canSyncCloud(user) ? user.uid : 'local_reader';
  const normalized: ReadingActivity = {
    ...entry,
    userId: uid,
    bookTitle: sanitizeString(entry.bookTitle, 240, 'Untitled Book'),
    durationSeconds: clampNumber(entry.durationSeconds, 0, 86400, 0),
  };
  await localStore.putActivity(normalized);
  if (!canSyncCloud(user)) return;

  const path = `users/${uid}/activity/${normalized.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'activity', normalized.id), {
      id: normalized.id,
      userId: uid,
      bookId: normalized.bookId,
      bookTitle: normalized.bookTitle,
      action: normalized.action,
      pageNumber: normalized.pageNumber,
      durationSeconds: normalized.durationSeconds,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
