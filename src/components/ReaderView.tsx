import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Brain,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  List,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AnnotationIntensity,
  Book,
  BookMemory,
  BookPage,
  CompanionMessage,
  ExploreResponse,
  PageAnnotation,
  ReaderFontFamily,
  ReaderMode,
  ReaderSettings,
  ReadingTheme,
  SavedItem,
} from '../types/readly';
import {
  applyHighlightsToAnnotatedSegments,
  cleanSelectionText,
  cleanWordToken,
  extractAnnotatedTermBeforeBracket,
  parseAnnotatedParagraph,
  splitIntoParagraphs,
  splitParagraphWithHighlights,
  stripInlineAnnotations,
  type HighlightChunk,
} from '../utils/annotationParser';
import {
  extractTextBetweenWordAnchors,
  isWordInAnchorRange,
  type WordAnchor,
  type WordRange,
} from '../utils/selectionHelpers';
import {
  buildChapterIndex,
  findChapterForPage,
  findSubchapterForPage,
  HIERARCHY_DELIMITER,
} from '../utils/chapterIndex';
import { formatMemoryForPrompt, mergeBookMemory } from '../utils/bookRetrieval';
import { isSessionExpiredError } from '../utils/apiResponse';
import { requestPageAnnotation, requestSelectionExplore } from '../services/aiService';
import { computeProgressPercent } from '../utils/storageValidation';
import { CompanionDrawer } from './CompanionDrawer';

interface ReaderViewProps {
  books: Book[];
  activeBook: Book | null;
  pages: BookPage[];
  annotations: PageAnnotation[];
  memory: BookMemory | null;
  messages: CompanionMessage[];
  savedItems: SavedItem[];
  settings: ReaderSettings;
  loadingBook: boolean;
  initialReaderMode?: ReaderMode;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onSelectBook: (bookId: string, pageNumber?: number) => void;
  onBackToLibrary: () => void;
  onOpenImport: () => void;
  onChangePage: (pageNumber: number) => void;
  onUpdateSettings: (next: ReaderSettings) => void;
  onSaveAnnotation: (annotation: PageAnnotation, updatedMemory: BookMemory) => Promise<void>;
  onAddCompanionMessage: (msg: CompanionMessage) => Promise<void>;
  onClearCompanionMessages: () => Promise<void>;
  onToggleBookmark: (page: BookPage) => Promise<void>;
  onCreateSavedItem: (params: {
    type: SavedItem['type'];
    page: BookPage;
    passage: string;
    note: string;
    aiContent: string;
  }) => Promise<void>;
  onDeleteSavedItem: (itemId: string) => Promise<void>;
}

const FONT_CLASS_MAP: Record<ReaderFontFamily, string> = {
  lora: 'font-reader-lora',
  'source-serif': 'font-reader-source-serif',
  jakarta: 'font-reader-jakarta',
  georgia: 'font-reader-georgia',
};

export const ReaderView: React.FC<ReaderViewProps> = ({
  books,
  activeBook,
  pages,
  annotations,
  memory,
  messages,
  savedItems,
  settings,
  loadingBook,
  initialReaderMode,
  isFullscreen = false,
  onToggleFullscreen,
  onSelectBook,
  onBackToLibrary,
  onOpenImport,
  onChangePage,
  onUpdateSettings,
  onSaveAnnotation,
  onAddCompanionMessage,
  onClearCompanionMessages,
  onToggleBookmark,
  onCreateSavedItem,
  onDeleteSavedItem,
}) => {
  const [readerMode, setReaderMode] = useState<ReaderMode>(initialReaderMode ?? 'original');
  const [annotating, setAnnotating] = useState(false);
  const [annotationError, setAnnotationError] = useState<{
    key: string;
    message: string;
    isSessionExpired?: boolean;
  } | null>(null);

  useEffect(() => {
    if (initialReaderMode) {
      setReaderMode(initialReaderMode);
    }
  }, [initialReaderMode]);

  const [showSettings, setShowSettings] = useState(false);
  const [showContents, setShowContents] = useState(false);
  const [contentsTab, setContentsTab] = useState<'chapters' | 'pages' | 'memory'>('chapters');
  const [chapterQuery, setChapterQuery] = useState('');
  const [expandedChapterIds, setExpandedChapterIds] = useState<Set<string>>(() => new Set());
  const [jumpPageInput, setJumpPageInput] = useState('');
  const [showCompanion, setShowCompanion] = useState(false);
  const [companionPassage, setCompanionPassage] = useState('');

  // Selection & inline lookup state (active in both Original and AI Annotated modes)
  const [selectedText, setSelectedText] = useState('');
  const [selectedParagraphContext, setSelectedParagraphContext] = useState('');
  const [activeSelectionKey, setActiveSelectionKey] = useState<string | null>(null);
  const [selectedWordRange, setSelectedWordRange] = useState<WordRange | null>(null);
  const [selectionAnchor, setSelectionAnchor] = useState<WordAnchor | null>(null);
  const [highlightPickingEnd, setHighlightPickingEnd] = useState(false);
  const [exploring, setExploring] = useState(false);
  const [exploreResult, setExploreResult] = useState<ExploreResponse | null>(null);
  const [exploreError, setExploreError] = useState<string | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
  const [scrubPage, setScrubPage] = useState<number | null>(null);

  const inFlightKeyRef = useRef<string | null>(null);
  const annotationAbortRef = useRef<AbortController | null>(null);
  const contentTopRef = useRef<HTMLDivElement | null>(null);
  const proseContainerRef = useRef<HTMLElement | null>(null);
  const pendingScrollAnchorRef = useRef<number | null>(null);
  const isScrubbingRef = useRef(false);
  const isPointerDraggingRef = useRef(false);

  const currentPageNumber = activeBook?.currentPage ?? 1;
  const currentPage = useMemo(
    () => pages.find((p) => p.pageNumber === currentPageNumber) ?? pages[0] ?? null,
    [pages, currentPageNumber]
  );

  const previousPage = useMemo(
    () => (currentPage ? pages.find((p) => p.pageNumber === currentPage.pageNumber - 1) ?? null : null),
    [pages, currentPage]
  );

  const currentTargetKey =
    activeBook && currentPage
      ? `${activeBook.id}_${currentPage.pageNumber}_${settings.annotationIntensity}`
      : null;

  const currentAnnotationError =
    currentTargetKey && annotationError?.key === currentTargetKey ? annotationError : null;

  const cachedAnnotation = useMemo(() => {
    if (!currentPage) return null;
    const match =
      annotations.find(
        (a) => a.pageNumber === currentPage.pageNumber && a.intensity === settings.annotationIntensity
      ) ?? null;
    if (!match || !Array.isArray(match.annotatedParagraphs) || match.annotatedParagraphs.length === 0) {
      return null;
    }
    return match;
  }, [annotations, currentPage, settings.annotationIntensity]);

  const chapters = useMemo(() => buildChapterIndex(pages), [pages]);
  const currentChapter = useMemo(
    () => findChapterForPage(chapters, currentPageNumber),
    [chapters, currentPageNumber]
  );
  const currentSubchapter = useMemo(
    () => findSubchapterForPage(currentChapter, currentPageNumber),
    [currentChapter, currentPageNumber]
  );
  const currentChapterIdx = useMemo(
    () => (currentChapter ? chapters.findIndex((c) => c.id === currentChapter.id) : -1),
    [chapters, currentChapter]
  );
  const prevChapter = currentChapterIdx > 0 ? chapters[currentChapterIdx - 1] : null;
  const nextChapter =
    currentChapterIdx >= 0 && currentChapterIdx < chapters.length - 1
      ? chapters[currentChapterIdx + 1]
      : null;

  const filteredChapters = useMemo(() => {
    const q = chapterQuery.trim().toLowerCase();
    if (!q) return chapters;
    return chapters.filter((ch) => {
      const chapterMatches =
        ch.displayTitle.toLowerCase().includes(q) ||
        ch.chapterName.toLowerCase().includes(q) ||
        ch.chapterLabel.toLowerCase().includes(q) ||
        String(ch.index) === q ||
        String(ch.startPage) === q;
      if (chapterMatches) return true;
      return ch.subchapters.some(
        (sub) => sub.title.toLowerCase().includes(q) || String(sub.startPage) === q
      );
    });
  }, [chapters, chapterQuery]);

  const activeChapterButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (showContents && contentsTab === 'chapters') {
      window.setTimeout(() => {
        activeChapterButtonRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 60);
    }
  }, [showContents, contentsTab]);

  // Preserve exact reading line position when toggling full-screen reading mode
  useLayoutEffect(() => {
    const prevTop = pendingScrollAnchorRef.current;
    if (prevTop === null) return;
    pendingScrollAnchorRef.current = null;
    const proseEl = proseContainerRef.current;
    if (!proseEl) return;
    const nextTop = proseEl.getBoundingClientRect().top;
    const delta = nextTop - prevTop;
    if (Math.abs(delta) > 1) {
      window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
    }
  }, [isFullscreen]);

  const handleToggleFullscreenPreservingPosition = () => {
    if (!onToggleFullscreen) return;
    if (proseContainerRef.current) {
      pendingScrollAnchorRef.current = proseContainerRef.current.getBoundingClientRect().top;
    }
    const entering = !isFullscreen;
    onToggleFullscreen();
    if (entering) {
      showToast('Full-screen mode · Tap empty space or top-right button to show controls');
    }
  };

  const toggleChapterExpanded = (chapterId: string) => {
    setExpandedChapterIds((prev) => {
      const next = new Set(prev);
      if (next.has(chapterId)) {
        next.delete(chapterId);
      } else {
        next.add(chapterId);
      }
      return next;
    });
  };

  const originalParagraphs = useMemo(() => {
    const raw = currentPage ? splitIntoParagraphs(currentPage.originalText) : [];
    const headingCandidates = new Set(
      [
        currentPage?.chapterTitle,
        currentChapter?.displayTitle,
        currentChapter?.chapterName,
        currentSubchapter?.title,
      ]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => v.trim().toLowerCase())
    );
    if (raw.length > 1 && headingCandidates.has(raw[0].trim().toLowerCase())) {
      return raw.slice(1);
    }
    return raw;
  }, [currentPage, currentChapter, currentSubchapter]);

  const visibleAnnotatedParagraphs = useMemo(() => {
    if (!cachedAnnotation || !currentPage) return [];
    const headingCandidates = new Set(
      [
        currentPage.chapterTitle,
        currentChapter?.displayTitle,
        currentChapter?.chapterName,
        currentSubchapter?.title,
      ]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => v.trim().toLowerCase())
    );
    return cachedAnnotation.annotatedParagraphs.filter((para, idx) => {
      if (idx !== 0) return true;
      return !headingCandidates.has(stripInlineAnnotations(para).trim().toLowerCase());
    });
  }, [cachedAnnotation, currentPage, currentChapter, currentSubchapter]);

  const displayedCleanParagraphs = useMemo(() => {
    if (readerMode === 'annotated' && cachedAnnotation && visibleAnnotatedParagraphs.length > 0) {
      return visibleAnnotatedParagraphs.map((p) => stripInlineAnnotations(p));
    }
    return originalParagraphs;
  }, [readerMode, cachedAnnotation, visibleAnnotatedParagraphs, originalParagraphs]);

  const pageHighlights = useMemo(() => {
    if (!activeBook || !currentPage) return [];
    return savedItems.filter(
      (s) => s.bookId === activeBook.id && s.pageNumber === currentPage.pageNumber && s.type === 'highlight' && s.passage
    );
  }, [savedItems, activeBook, currentPage]);

  const matchedSavedHighlight = useMemo(() => {
    const normalized = selectedText.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!normalized) return null;
    return (
      pageHighlights.find((h) => h.passage.replace(/\s+/g, ' ').trim().toLowerCase() === normalized) ??
      null
    );
  }, [pageHighlights, selectedText]);

  const isBookmarked = useMemo(() => {
    if (!activeBook || !currentPage) return false;
    return savedItems.some(
      (s) => s.bookId === activeBook.id && s.pageNumber === currentPage.pageNumber && s.type === 'bookmark'
    );
  }, [savedItems, activeBook, currentPage]);

  const showToast = (msg: string) => {
    setFeedbackToast(msg);
    setTimeout(() => setFeedbackToast((curr) => (curr === msg ? null : curr)), 2600);
  };

  // Scroll cleanly to top when changing page
  useEffect(() => {
    contentTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setSelectedText('');
    setSelectedParagraphContext('');
    setActiveSelectionKey(null);
    setSelectedWordRange(null);
    setSelectionAnchor(null);
    setHighlightPickingEnd(false);
    setExploreResult(null);
    setExploreError(null);
    setScrubPage(null);
    isScrubbingRef.current = false;
  }, [currentPage?.pageNumber, activeBook?.id]);

  // Clear stale annotation error when user changes mode or annotation depth
  useEffect(() => {
    setAnnotationError(null);
    setSelectedWordRange(null);
    setSelectionAnchor(null);
    setHighlightPickingEnd(false);
    setActiveSelectionKey(null);
  }, [readerMode, settings.annotationIntensity]);

  // Capture native multi-word / multi-line / multi-paragraph selections cleanly without interrupting active drags
  useEffect(() => {
    let debounceTimer: number | null = null;
    const commitNativeSelection = () => {
      if (isPointerDraggingRef.current) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const container = proseContainerRef.current;
      if (!container) return;
      const anchorInside = sel.anchorNode && container.contains(sel.anchorNode);
      const focusInside = sel.focusNode && container.contains(sel.focusNode);
      if (!anchorInside && !focusInside) return;

      const rawSel = sel.toString().trim();
      if (rawSel.length < 2 || rawSel.length > 3900) return;
      const cleaned = cleanSelectionText(rawSel, readerMode === 'annotated');
      if (cleaned.length < 2) return;

      setSelectedText((prev) => {
        if (prev === cleaned) return prev;
        return cleaned;
      });
      setSelectedParagraphContext(currentPage?.originalText ?? '');
      setActiveSelectionKey(null);
      setSelectedWordRange(null);
      setSelectionAnchor(null);
      setHighlightPickingEnd(false);
      setExploreResult(null);
      setExploreError(null);
    };

    const handleSelectionChange = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      // Wait for handle/finger drag to pause (~260ms) before updating React state so multi-line drags stay smooth
      debounceTimer = window.setTimeout(commitNativeSelection, 260);
    };

    const handlePointerEnd = () => {
      if (!isPointerDraggingRef.current) return;
      isPointerDraggingRef.current = false;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(commitNativeSelection, 60);
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [readerMode, currentPage?.originalText]);

  // Abort any in-flight annotation request if the reader navigates away or unmounts
  useEffect(() => {
    return () => {
      annotationAbortRef.current?.abort();
      annotationAbortRef.current = null;
      inFlightKeyRef.current = null;
    };
  }, []);

  // Keyboard navigation (Left / Right arrows + Escape to dismiss overlays/selection/full-screen)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSettings) {
          setShowSettings(false);
          return;
        }
        if (showContents) {
          setShowContents(false);
          return;
        }
        if (!showCompanion && (selectedText || highlightPickingEnd)) {
          setSelectedText('');
          setSelectedParagraphContext('');
          setActiveSelectionKey(null);
          setSelectedWordRange(null);
          setSelectionAnchor(null);
          setHighlightPickingEnd(false);
          setExploreResult(null);
          setExploreError(null);
          return;
        }
        if (isFullscreen && onToggleFullscreen) {
          handleToggleFullscreenPreservingPosition();
          return;
        }
      }
      if (!activeBook || pages.length === 0) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (showCompanion || showSettings || showContents) return;
      if (e.key === 'ArrowRight' && currentPageNumber < activeBook.totalPages) {
        onChangePage(currentPageNumber + 1);
      } else if (e.key === 'ArrowLeft' && currentPageNumber > 1) {
        onChangePage(currentPageNumber - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeBook,
    pages.length,
    currentPageNumber,
    onChangePage,
    showCompanion,
    showSettings,
    showContents,
    selectedText,
    highlightPickingEnd,
    isFullscreen,
    onToggleFullscreen,
  ]);

  const runAnnotationGeneration = async (forceRegenerate = false) => {
    if (!activeBook || !currentPage) return;
    const targetKey = `${activeBook.id}_${currentPage.pageNumber}_${settings.annotationIntensity}`;
    if (!forceRegenerate && cachedAnnotation) return;
    if (inFlightKeyRef.current === targetKey) return;

    // Cancel any previous page's in-flight annotation request so mobile connections stay free
    if (annotationAbortRef.current) {
      annotationAbortRef.current.abort();
    }
    const abortController = new AbortController();
    annotationAbortRef.current = abortController;

    inFlightKeyRef.current = targetKey;
    setAnnotating(true);
    setAnnotationError((prev) => (prev?.key === targetKey ? null : prev));

    try {
      const memoryBrief = formatMemoryForPrompt(memory, Math.max(1, currentPage.pageNumber - 1), false);
      const result = await requestPageAnnotation(
        {
          bookTitle: activeBook.title,
          author: activeBook.author,
          pageNumber: currentPage.pageNumber,
          totalPages: activeBook.totalPages,
          chapterTitle: currentPage.chapterTitle,
          pageText: currentPage.originalText,
          previousPageText: previousPage?.originalText ?? '',
          intensity: settings.annotationIntensity,
          bookMemorySummary: memoryBrief,
        },
        { signal: abortController.signal }
      );

      if (abortController.signal.aborted || inFlightKeyRef.current !== targetKey) {
        return;
      }

      const now = new Date().toISOString();
      const annotationDoc: PageAnnotation = {
        id: `p${currentPage.pageNumber}_${settings.annotationIntensity}`,
        userId: activeBook.userId,
        bookId: activeBook.id,
        pageNumber: currentPage.pageNumber,
        intensity: settings.annotationIntensity,
        reconstructedOpening: result.reconstructedOpening,
        annotatedParagraphs: result.annotatedParagraphs,
        contextNotes: result.contextNotes,
        modelUsed: result.modelUsed,
        createdAt: cachedAnnotation?.createdAt ?? now,
        updatedAt: now,
      };

      const baseMemory: BookMemory = memory ?? {
        id: 'main',
        userId: activeBook.userId,
        bookId: activeBook.id,
        chapters: [],
        people: [],
        concepts: [],
        themes: [],
        chronology: [],
        createdAt: now,
        updatedAt: now,
      };

      const mergedMemory = mergeBookMemory(
        baseMemory,
        currentPage.pageNumber,
        currentPage.chapterTitle,
        result.memoryUpdate
      );

      await onSaveAnnotation(annotationDoc, mergedMemory);
    } catch (err) {
      const isAbort =
        abortController.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAbort) return;

      if (inFlightKeyRef.current === targetKey) {
        const sessionExpired = isSessionExpiredError(err);
        if (sessionExpired && activeBook && currentPage) {
          try {
            const lastReconnect = Number(window.sessionStorage.getItem('readly_last_reconnect_ts') || '0');
            if (Date.now() - lastReconnect > 20_000) {
              window.sessionStorage.setItem('readly_last_reconnect_ts', String(Date.now()));
              window.sessionStorage.setItem(
                'readly_resume_annotation',
                JSON.stringify({
                  bookId: activeBook.id,
                  pageNumber: currentPage.pageNumber,
                  readerMode: 'annotated',
                  ts: Date.now(),
                })
              );
              window.location.reload();
              return;
            }
          } catch {
            // Fall through to manual Reconnect button if sessionStorage/reload is restricted
          }
        }
        setAnnotationError({
          key: targetKey,
          message:
            err instanceof Error
              ? err.message
              : 'Unable to generate annotations right now. You can keep reading the original text.',
          isSessionExpired: sessionExpired,
        });
      }
    } finally {
      if (inFlightKeyRef.current === targetKey) {
        inFlightKeyRef.current = null;
        if (annotationAbortRef.current === abortController) {
          annotationAbortRef.current = null;
        }
        setAnnotating(false);
      }
    }
  };

  // Automatic annotation when entering Annotated mode or turning to an unannotated page
  useEffect(() => {
    if (
      !loadingBook &&
      readerMode === 'annotated' &&
      activeBook &&
      currentPage &&
      !cachedAnnotation &&
      !currentAnnotationError
    ) {
      runAnnotationGeneration(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingBook, readerMode, activeBook?.id, currentPage?.pageNumber, settings.annotationIntensity, cachedAnnotation]);

  const clearSelection = () => {
    setSelectedText('');
    setSelectedParagraphContext('');
    setActiveSelectionKey(null);
    setSelectedWordRange(null);
    setSelectionAnchor(null);
    setHighlightPickingEnd(false);
    setExploreResult(null);
    setExploreError(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection clear issues on restricted browsers
    }
  };

  // Capture native multi-word / multi-line text selection immediately on mouseup / touchend
  const handleTextSelectionCommit = () => {
    isPointerDraggingRef.current = false;
    window.setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const container = proseContainerRef.current;
      if (container && sel.anchorNode && !container.contains(sel.anchorNode)) return;
      const rawSel = sel.toString().trim();
      if (rawSel.length < 2 || rawSel.length > 3900) return;
      const cleaned = cleanSelectionText(rawSel, readerMode === 'annotated');
      if (cleaned.length < 2) return;
      setSelectedText(cleaned);
      setSelectedParagraphContext(currentPage?.originalText ?? '');
      setActiveSelectionKey(null);
      setSelectedWordRange(null);
      setSelectionAnchor(null);
      setHighlightPickingEnd(false);
      setExploreResult(null);
      setExploreError(null);
    }, 30);
  };

  const commitPassageHighlight = async (passageText: string) => {
    if (!currentPage || !passageText.trim()) return;
    await onCreateSavedItem({
      type: 'highlight',
      page: currentPage,
      passage: passageText.trim(),
      note: '',
      aiContent: '',
    });
    clearSelection();
    showToast('Highlighted on page & saved');
  };

  const handleTapWord = async (
    rawWord: string,
    cleanParagraph: string,
    tokenKey: string,
    anchor: WordAnchor
  ) => {
    // Do not override an active multi-word drag/long-press selection
    const activeNativeSel = window.getSelection()?.toString().trim() ?? '';
    if (activeNativeSel.length >= 2) return;

    const clean = cleanWordToken(rawWord);
    if (!clean) return;

    // Start-to-end highlight flow: user already tapped start word + Highlight, now taps the ending word
    if (highlightPickingEnd && selectionAnchor) {
      const { text } = extractTextBetweenWordAnchors(
        displayedCleanParagraphs,
        selectionAnchor,
        anchor
      );
      if (text) {
        await commitPassageHighlight(text);
        return;
      }
    }

    if (
      activeSelectionKey === tokenKey &&
      !highlightPickingEnd &&
      selectedText.toLowerCase() === clean.toLowerCase()
    ) {
      clearSelection();
      return;
    }

    setSelectedText(clean);
    setSelectedParagraphContext(cleanParagraph);
    setActiveSelectionKey(tokenKey);
    setSelectionAnchor(anchor);
    setSelectedWordRange({ start: anchor, end: anchor });
    setHighlightPickingEnd(false);
    setExploreResult(null);
    setExploreError(null);
  };

  const handleTapInlineAnnotation = (
    precedingText: string,
    gloss: string,
    cleanParagraph: string,
    tokenKey: string,
    paragraphIndex: number,
    wordIndex: number
  ) => {
    const activeNativeSel = window.getSelection()?.toString().trim() ?? '';
    if (activeNativeSel.length >= 2) return;

    const targetTerm = extractAnnotatedTermBeforeBracket(precedingText, gloss);
    if (!targetTerm) return;

    if (activeSelectionKey === tokenKey && selectedText.toLowerCase() === targetTerm.toLowerCase()) {
      clearSelection();
      return;
    }

    setSelectedText(targetTerm);
    setSelectedParagraphContext(
      `${cleanParagraph}\n\nInline note for "${targetTerm}": ${gloss}`
    );
    setActiveSelectionKey(tokenKey);
    setSelectionAnchor({ paragraphIndex, wordIndex: Math.max(0, wordIndex) });
    setSelectedWordRange(null);
    setHighlightPickingEnd(false);
    setExploreResult(null);
    setExploreError(null);
  };

  const handleExploreAction = async (action: 'explain' | 'context' | 'simplify') => {
    if (!activeBook || !currentPage || !selectedText.trim()) return;
    setHighlightPickingEnd(false);
    setExploring(true);
    setExploreError(null);
    try {
      const memoryBrief = formatMemoryForPrompt(memory, currentPage.pageNumber, false);
      const res = await requestSelectionExplore({
        bookTitle: activeBook.title,
        author: activeBook.author,
        action,
        selectedText: selectedText.trim(),
        surroundingText: selectedParagraphContext || currentPage.originalText,
        pageNumber: currentPage.pageNumber,
        chapterTitle: currentPage.chapterTitle,
        bookMemorySummary: memoryBrief,
      });
      setExploreResult(res);
    } catch (err) {
      setExploreError(err instanceof Error ? err.message : 'Failed to explain selection.');
    } finally {
      setExploring(false);
    }
  };

  const handleHighlightSelection = async () => {
    if (!currentPage || !selectedText.trim()) return;

    if (matchedSavedHighlight) {
      await onDeleteSavedItem(matchedSavedHighlight.id);
      clearSelection();
      showToast('Highlight removed');
      return;
    }

    // If the user started by tapping a single word, enter start-to-end highlight mode
    if (selectionAnchor) {
      setHighlightPickingEnd(true);
      setExploreResult(null);
      setExploreError(null);
      return;
    }

    // Native multi-word drag selection highlights immediately
    await commitPassageHighlight(selectedText);
  };

  const handleSaveExploreResult = async () => {
    if (!currentPage || !selectedText.trim()) return;
    const aiText = exploreResult
      ? [
          exploreResult.explanation,
          exploreResult.inBookContext ? `In this book: ${exploreResult.inBookContext}` : '',
          exploreResult.externalBackground ? `Background: ${exploreResult.externalBackground}` : '',
        ]
          .filter(Boolean)
          .join('\n\n')
      : '';

    await onCreateSavedItem({
      type: exploreResult ? 'explanation' : 'highlight',
      page: currentPage,
      passage: selectedText.trim(),
      note: '',
      aiContent: aiText,
    });
    showToast(exploreResult ? 'Explanation saved' : 'Passage saved');
  };

  const renderInteractiveWords = (
    text: string,
    cleanParagraph: string,
    keyPrefix: string,
    paragraphIndex: number,
    wordCounterRef: { current: number },
    insideHighlight = false
  ) => {
    const tokens = text.split(/(\s+)/);
    return tokens.map((tok, tIdx) => {
      if (!tok || /^\s+$/.test(tok)) {
        return <React.Fragment key={`${keyPrefix}-s-${tIdx}`}>{tok}</React.Fragment>;
      }
      const clean = cleanWordToken(tok);
      if (!clean) {
        return <React.Fragment key={`${keyPrefix}-p-${tIdx}`}>{tok}</React.Fragment>;
      }
      const wordIndex = wordCounterRef.current++;
      const tokenKey = `${keyPrefix}-w-${tIdx}`;
      const isSelected =
        activeSelectionKey === tokenKey ||
        isWordInAnchorRange(paragraphIndex, wordIndex, selectedWordRange);
      return (
        <span
          key={tokenKey}
          onClick={() => handleTapWord(tok, cleanParagraph, tokenKey, { paragraphIndex, wordIndex })}
          data-word-token={clean.toLowerCase()}
          data-word-pos={`${paragraphIndex}-${wordIndex}`}
          data-word-selected={isSelected ? 'true' : undefined}
          className="rounded-[3px] transition-colors duration-150 cursor-pointer hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          style={{
            backgroundColor: isSelected
              ? 'var(--selection-bg)'
              : insideHighlight
                ? 'transparent'
                : undefined,
            boxShadow: isSelected ? 'inset 0 -1.5px 0 var(--selection-border)' : undefined,
          }}
        >
          {tok}
        </span>
      );
    });
  };

  const renderHighlightChunks = (
    chunks: HighlightChunk[],
    cleanParagraph: string,
    keyPrefix: string,
    paragraphIndex: number,
    wordCounterRef: { current: number }
  ) => {
    return chunks.map((chunk, cIdx) => {
      const content = renderInteractiveWords(
        chunk.text,
        cleanParagraph,
        `${keyPrefix}-${cIdx}`,
        paragraphIndex,
        wordCounterRef,
        chunk.highlighted
      );
      if (chunk.highlighted) {
        return (
          <mark
            key={`${keyPrefix}-hl-${cIdx}`}
            data-saved-highlight="true"
            className="rounded-[3px] px-0.5"
            style={{
              backgroundColor: 'var(--highlight-bg)',
              color: 'var(--highlight-text)',
              borderBottom: '2px solid var(--highlight-border)',
              boxDecorationBreak: 'clone',
              WebkitBoxDecorationBreak: 'clone',
            }}
          >
            {content}
          </mark>
        );
      }
      return <React.Fragment key={`${keyPrefix}-txt-${cIdx}`}>{content}</React.Fragment>;
    });
  };

  const renderOriginalParagraph = (paragraph: string, pIdx: number) => {
    const highlightPassages = pageHighlights.map((h) => h.passage);
    const chunks = splitParagraphWithHighlights(paragraph, highlightPassages);
    const wordCounterRef = { current: 0 };
    return renderHighlightChunks(chunks, paragraph, `orig-${pIdx}`, pIdx, wordCounterRef);
  };

  // Empty state if no book is open
  if (!activeBook) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-8 pb-24 md:py-12">
        <div
          className="rounded-2xl border p-8 sm:p-10 text-center space-y-4"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
        >
          <BookOpen className="w-10 h-10 mx-auto opacity-45" style={{ color: 'var(--accent)' }} />
          <h1 className="font-serif-editorial text-2xl font-semibold">Open a book to begin reading</h1>
          <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--text-secondary)' }}>
            {books.length > 0
              ? 'Select any book from your library below to resume right where you left off.'
              : 'Import your first PDF, EPUB, or book page screenshots to enter READLY’s distraction-free reader.'}
          </p>
          {books.length > 0 ? (
            <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
              {books.slice(0, 4).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onSelectBook(b.id, b.currentPage)}
                  className="p-4 rounded-xl border hover:opacity-85 transition-opacity cursor-pointer"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
                >
                  <p className="font-serif-editorial text-sm font-semibold truncate">{b.title}</p>
                  <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                    {b.author} · Page {b.currentPage}/{b.totalPages}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenImport}
              className="mt-2 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Plus className="w-4 h-4" />
              <span>Import Book</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const fontClass = FONT_CLASS_MAP[settings.fontFamily] || 'font-reader-lora';

  const handleCanvasBackgroundClick = (e: React.MouseEvent<HTMLElement>) => {
    if (!isFullscreen || !onToggleFullscreen) return;
    if (highlightPickingEnd) return;
    const activeNativeSel = window.getSelection()?.toString().trim() ?? '';
    if (activeNativeSel.length >= 2) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    // Never hijack clicks on interactive words, annotations, buttons, links, or inputs
    if (
      target.closest(
        '[data-word-token], [data-inline-annotation], button, a, input, textarea, select, [role="region"]'
      )
    ) {
      return;
    }
    handleToggleFullscreenPreservingPosition();
  };

  return (
    <div
      className={isFullscreen ? 'min-h-screen flex flex-col' : 'min-h-[calc(100vh-4rem)] flex flex-col'}
      data-fullscreen-reading={isFullscreen ? 'true' : 'false'}
    >
      <div ref={contentTopRef} />

      {/* Discreet Floating Exit Control in Distraction-Free Full-Screen Mode */}
      {isFullscreen && onToggleFullscreen && (
        <button
          type="button"
          onClick={handleToggleFullscreenPreservingPosition}
          aria-label="Exit full-screen reading mode"
          title="Show reading controls"
          data-testid="exit-fullscreen-btn"
          className="fixed top-3 right-3 z-30 min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border opacity-60 hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shadow-sm"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border)',
            color: 'var(--text-primary)',
          }}
        >
          <Minimize2 className="w-4 h-4" />
        </button>
      )}

      {/* Reader Top Control Bar (hidden cleanly in distraction-free full-screen mode) */}
      {!isFullscreen && (
        <div
          data-testid="reader-top-bar"
          className="sticky top-0 md:top-16 z-20 border-b transition-all duration-200"
          style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
        >
          <div className="max-w-4xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={onBackToLibrary}
                aria-label="Return to Library"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75 shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <p className="font-serif-editorial text-sm font-semibold truncate">{activeBook.title}</p>
                <button
                  type="button"
                  onClick={() => {
                    setContentsTab('chapters');
                    setChapterQuery('');
                    setShowContents(true);
                  }}
                  aria-label="Switch chapter"
                  className="inline-flex items-center gap-1 max-w-full text-[11px] hover:underline underline-offset-2 cursor-pointer text-left"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span className="truncate">
                    {currentChapter?.displayTitle ||
                      (currentPage?.chapterTitle || `Page ${currentPageNumber}`).split(HIERARCHY_DELIMITER)[0]}
                  </span>
                  <ChevronDown className="w-3 h-3 shrink-0 opacity-75" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              {onToggleFullscreen && (
                <button
                  type="button"
                  onClick={handleToggleFullscreenPreservingPosition}
                  aria-label="Enter full-screen reading mode"
                  title="Distraction-free full screen"
                  data-testid="enter-fullscreen-btn"
                  className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => currentPage && onToggleBookmark(currentPage)}
                aria-label={isBookmarked ? 'Remove bookmark for this page' : 'Bookmark this page'}
                aria-pressed={isBookmarked}
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg cursor-pointer"
                style={{ color: isBookmarked ? 'var(--accent)' : 'var(--text-secondary)' }}
              >
                <Bookmark className="w-4 h-4" fill={isBookmarked ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setContentsTab('chapters');
                  setChapterQuery('');
                  setShowContents(true);
                }}
                aria-label="Open chapters and table of contents"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                aria-label="Open reading settings"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Settings className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowCompanion(true)}
                aria-label="Open AI Book Companion"
                className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-medium cursor-pointer"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                <MessageSquare className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span className="hidden sm:inline">Companion</span>
              </button>
            </div>
          </div>

          {/* Reading Mode Switcher Row */}
          <div className="max-w-4xl mx-auto px-3 sm:px-6 pb-2.5 flex items-center justify-between gap-3">
            <div
              className="inline-flex p-0.5 rounded-lg border"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-secondary)' }}
              role="tablist"
              aria-label="Reading mode"
            >
              {(
                [
                  { id: 'original', label: 'Original' },
                  { id: 'annotated', label: 'AI Annotated' },
                ] as const
              ).map((mode) => {
                const active = readerMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setReaderMode(mode.id)}
                    className="px-4 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>

            <span
              className="hidden sm:inline text-xs font-mono-tabular truncate max-w-[260px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {currentPage?.sourceRef || `Page ${currentPageNumber}`}
            </span>
          </div>
        </div>
      )}

      {/* Feedback Toast */}
      {feedbackToast && (
        <div
          role="status"
          className={`fixed ${isFullscreen ? 'bottom-6' : 'bottom-24 md:bottom-8'} right-4 z-40 rounded-lg border px-4 py-2.5 text-xs font-medium shadow-md`}
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border)',
            color: 'var(--success)',
          }}
        >
          {feedbackToast}
        </div>
      )}

      {/* Main Reading Canvas */}
      <main
        onClick={handleCanvasBackgroundClick}
        className={`flex-1 w-full mx-auto px-5 sm:px-8 transition-[padding,max-width] duration-200 ${
          isFullscreen
            ? 'max-w-[760px] pt-8 pb-20'
            : 'max-w-[700px] pt-8 pb-32 md:pb-24'
        }`}
      >
        {loadingBook || !currentPage ? (
          <div className="py-20 text-center space-y-3">
            <Loader2 className="w-6 h-6 mx-auto animate-spin" style={{ color: 'var(--accent)' }} />
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Opening book...
            </p>
          </div>
        ) : (
          <div
            onPointerDown={() => {
              isPointerDraggingRef.current = true;
            }}
            onMouseUp={handleTextSelectionCommit}
            onTouchEnd={handleTextSelectionCommit}
          >
            {/* Chapter & Subchapter Heading */}
            {(currentChapter?.displayTitle || currentPage.chapterTitle) && (
              <div className="mb-7 pb-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                    Page {currentPage.pageNumber} of {activeBook.totalPages}
                    {currentPage.sourceRef && !currentPage.sourceRef.includes(HIERARCHY_DELIMITER)
                      ? ` · ${currentPage.sourceRef}`
                      : ''}
                  </p>
                  {!isFullscreen && chapters.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setContentsTab('chapters');
                        setChapterQuery('');
                        setShowContents(true);
                      }}
                      className="text-xs font-medium inline-flex items-center gap-1 hover:underline underline-offset-2 cursor-pointer shrink-0"
                      style={{ color: 'var(--accent-strong)' }}
                    >
                      <span>Chapters</span>
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <h1 className="mt-1.5 font-serif-editorial text-xl sm:text-2xl font-semibold">
                  {currentChapter?.displayTitle ||
                    currentPage.chapterTitle.split(HIERARCHY_DELIMITER)[0]}
                </h1>
                {currentSubchapter && (
                  <p
                    className="mt-1 font-serif-editorial text-sm sm:text-base font-medium"
                    style={{ color: 'var(--accent-strong)' }}
                    data-testid="active-subchapter-heading"
                  >
                    {currentSubchapter.title}
                  </p>
                )}
              </div>
            )}

            {/* AI Annotated Status Strip (Non-blocking!) */}
            {readerMode === 'annotated' && (
              <div className="mb-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    Annotation depth:{' '}
                    <strong className="capitalize" style={{ color: 'var(--text-primary)' }}>
                      {settings.annotationIntensity}
                    </strong>
                    {cachedAnnotation ? ` · Cached` : ''}
                  </span>
                  <div className="flex items-center gap-3">
                    {annotating && (
                      <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--accent-strong)' }}>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Annotating page...</span>
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={annotating}
                      onClick={() => runAnnotationGeneration(true)}
                      className="inline-flex items-center gap-1.5 font-medium underline-offset-2 hover:underline disabled:opacity-45 cursor-pointer"
                      style={{ color: 'var(--accent-strong)' }}
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Regenerate</span>
                    </button>
                  </div>
                </div>

                {currentAnnotationError && (
                  <div
                    role="alert"
                    className="rounded-xl border p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    style={{
                      borderColor: 'var(--danger)',
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--danger)',
                    }}
                  >
                    <span>
                      {currentAnnotationError.message} Original book text remains fully readable below.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (currentAnnotationError.isSessionExpired && activeBook && currentPage) {
                          try {
                            window.sessionStorage.setItem('readly_last_reconnect_ts', String(Date.now()));
                            window.sessionStorage.setItem(
                              'readly_resume_annotation',
                              JSON.stringify({
                                bookId: activeBook.id,
                                pageNumber: currentPage.pageNumber,
                                readerMode: 'annotated',
                                ts: Date.now(),
                              })
                            );
                          } catch {
                            // Ignore storage errors
                          }
                          window.location.reload();
                          return;
                        }
                        runAnnotationGeneration(true);
                      }}
                      className="px-3 py-1.5 rounded-lg border font-medium whitespace-nowrap self-start sm:self-auto cursor-pointer"
                      style={{ borderColor: 'var(--danger)' }}
                    >
                      {currentAnnotationError.isSessionExpired ? 'Reconnect & Annotate' : 'Retry'}
                    </button>
                  </div>
                )}

              </div>
            )}

            {/* BOOK PROSE AREA */}
            <article
              ref={proseContainerRef}
              className={`${fontClass}`}
              style={{
                fontSize: `${settings.fontSize}px`,
                lineHeight: settings.lineHeight,
                color: 'var(--text-primary)',
              }}
              data-testid="reader-prose"
            >
              {/* AI ANNOTATED PROSE (falls back seamlessly to original text while loading or on error) */}
              {readerMode === 'annotated' && cachedAnnotation ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: `${settings.paragraphSpacing}px` }}>
                  {visibleAnnotatedParagraphs.map((para, pIdx) => {
                    const parsedSegments = parseAnnotatedParagraph(para);
                    const highlightPassages = pageHighlights.map((h) => h.passage);
                    const segments = applyHighlightsToAnnotatedSegments(parsedSegments, highlightPassages);
                    const cleanParagraph = stripInlineAnnotations(para);
                    const wordCounterRef = { current: 0 };
                    return (
                      <p key={pIdx}>
                        {segments.map((seg, sIdx) => {
                          if (seg.type === 'annotation') {
                            const prevSeg = sIdx > 0 ? segments[sIdx - 1] : null;
                            const precedingText = prevSeg?.type === 'text' ? prevSeg.content : '';
                            const tokenKey = `ann-${pIdx}-${sIdx}`;
                            const isSelected = activeSelectionKey === tokenKey;
                            return (
                              <React.Fragment key={tokenKey}>
                                {' '}
                                <span
                                  onClick={() =>
                                    handleTapInlineAnnotation(
                                      precedingText,
                                      seg.content,
                                      cleanParagraph,
                                      tokenKey,
                                      pIdx,
                                      Math.max(0, wordCounterRef.current - 1)
                                    )
                                  }
                                  data-inline-annotation="true"
                                  title="Tap to explain this annotated term"
                                  className="select-none font-bold rounded-[3px] px-0.5 transition-colors duration-150 cursor-pointer hover:underline underline-offset-2"
                                  style={{
                                    color: 'var(--annotation-text)',
                                    backgroundColor: isSelected ? 'var(--selection-bg)' : undefined,
                                  }}
                                >
                                  [{seg.content}]
                                </span>
                              </React.Fragment>
                            );
                          }
                          return (
                            <React.Fragment key={`prose-${pIdx}-${sIdx}`}>
                              {renderHighlightChunks(
                                seg.chunks ?? [{ text: seg.content, highlighted: false }],
                                cleanParagraph,
                                `ann-txt-${pIdx}-${sIdx}`,
                                pIdx,
                                wordCounterRef
                              )}
                            </React.Fragment>
                          );
                        })}
                      </p>
                    );
                  })}
                </div>
              ) : (
                /* ORIGINAL READING (with unified saved highlights + single-tap word & phrase lookup) */
                <div style={{ display: 'flex', flexDirection: 'column', gap: `${settings.paragraphSpacing}px` }}>
                  {originalParagraphs.map((para, pIdx) => (
                    <p key={pIdx}>{renderOriginalParagraph(para, pIdx)}</p>
                  ))}
                </div>
              )}
            </article>

            {/* CONTEXT NOTES (Mode 2, after annotated page) */}
            {readerMode === 'annotated' && cachedAnnotation && (
              <section
                aria-labelledby="context-notes-heading"
                className="mt-12 pt-8 border-t space-y-5"
                style={{ borderColor: 'var(--border)' }}
                data-testid="context-notes"
              >
                <div>
                  <h2 id="context-notes-heading" className="font-serif-editorial text-lg font-semibold">
                    Context Notes
                  </h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    Page {currentPage.pageNumber} synthesis · generated with {cachedAnnotation.modelUsed}
                  </p>
                </div>

                <div
                  className="rounded-2xl border p-5 sm:p-6 space-y-4 text-sm leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border)',
                  }}
                >
                  {cachedAnnotation.contextNotes?.whatHappened && (
                    <div>
                      <h3 className="text-xs font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        1. What happened on this page
                      </h3>
                      <p className="mt-1" style={{ color: 'var(--text-primary)' }}>
                        {cachedAnnotation.contextNotes.whatHappened}
                      </p>
                    </div>
                  )}
                  {cachedAnnotation.contextNotes?.whyItMatters && (
                    <div className="pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
                      <h3 className="text-xs font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        2. Why it matters
                      </h3>
                      <p className="mt-1" style={{ color: 'var(--text-primary)' }}>
                        {cachedAnnotation.contextNotes.whyItMatters}
                      </p>
                    </div>
                  )}
                  {cachedAnnotation.contextNotes?.characterAndThemes && (
                    <div className="pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
                      <h3 className="text-xs font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        3. Character development &amp; themes
                      </h3>
                      <p className="mt-1" style={{ color: 'var(--text-primary)' }}>
                        {cachedAnnotation.contextNotes.characterAndThemes}
                      </p>
                    </div>
                  )}
                  {cachedAnnotation.contextNotes?.historicalContext && (
                    <div className="pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
                      <h3 className="text-xs font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        4. Historical &amp; real-world context
                      </h3>
                      <p className="mt-1" style={{ color: 'var(--text-primary)' }}>
                        {cachedAnnotation.contextNotes.historicalContext}
                      </p>
                    </div>
                  )}
                  {cachedAnnotation.contextNotes?.connectionToPrevious && (
                    <div className="pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
                      <h3 className="text-xs font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        5. Connection to previous pages
                      </h3>
                      <p className="mt-1" style={{ color: 'var(--text-primary)' }}>
                        {cachedAnnotation.contextNotes.connectionToPrevious}
                      </p>
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {/* Simplified Selection, Start-to-End Highlight & AI Explanation Bar */}
      {selectedText && currentPage && (
        highlightPickingEnd ? (
          <div
            className={`fixed ${isFullscreen ? 'bottom-5' : 'bottom-16 md:bottom-16'} left-1/2 -translate-x-1/2 z-30 w-[calc(100%-1.5rem)] max-w-lg rounded-2xl border shadow-xl px-4 py-3 space-y-2.5`}
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--accent)' }}
            role="region"
            aria-label="Highlight range selection"
            data-testid="highlight-end-picker"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Tap the ending word to highlight
                </p>
                <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Starting from &ldquo;{selectedText}&rdquo; — works across lines and paragraphs
                </p>
              </div>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={clearSelection}
                aria-label="Cancel highlight selection"
                className="p-1 rounded-lg cursor-pointer shrink-0 hover:opacity-75"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commitPassageHighlight(selectedText)}
                className="px-3 py-1.5 rounded-lg border text-xs font-medium min-h-[36px] cursor-pointer hover:opacity-85"
                style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              >
                Highlight single word
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={clearSelection}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium min-h-[36px] cursor-pointer hover:opacity-85"
                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`fixed ${isFullscreen ? 'bottom-5' : 'bottom-16 md:bottom-16'} left-1/2 -translate-x-1/2 z-30 w-[calc(100%-1.5rem)] max-w-lg rounded-2xl border shadow-xl overflow-hidden`}
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            role="region"
            aria-label="Selection actions"
          >
            {/* Compact Header + Actions Row */}
            <div className="px-3.5 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <p className="font-serif-editorial text-xs sm:text-sm font-medium truncate">
                    &ldquo;{selectedText.replace(/\s+/g, ' ')}&rdquo;
                  </p>
                  {selectedText.trim().split(/\s+/).length > 3 && (
                    <span
                      className="text-[10px] font-mono-tabular shrink-0"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      ({selectedText.trim().split(/\s+/).length} words)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={clearSelection}
                  aria-label="Dismiss selection panel"
                  className="p-1 rounded-lg cursor-pointer shrink-0 hover:opacity-75"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Single AI Explain Button + Highlight Action */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleExploreAction('explain')}
                  disabled={exploring}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white whitespace-nowrap min-h-[38px] cursor-pointer disabled:opacity-60"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {exploring ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{exploring ? 'Explaining…' : 'Explain Simply'}</span>
                </button>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleHighlightSelection}
                  aria-pressed={Boolean(matchedSavedHighlight)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] cursor-pointer transition-colors"
                  style={{
                    borderColor: matchedSavedHighlight ? 'var(--highlight-border)' : 'var(--border)',
                    backgroundColor: matchedSavedHighlight ? 'var(--highlight-bg)' : 'transparent',
                    color: matchedSavedHighlight ? 'var(--highlight-text)' : 'var(--text-primary)',
                  }}
                >
                  <Highlighter className="w-3.5 h-3.5" />
                  <span>{matchedSavedHighlight ? 'Highlighted' : 'Highlight'}</span>
                </button>
              </div>
            </div>

            {/* AI Explanation Body */}
            {(exploring || exploreError || exploreResult) && (
              <div
                className="px-4 py-3 max-h-64 overflow-y-auto border-t text-sm leading-relaxed space-y-2"
                style={{ borderColor: 'var(--border)' }}
              >
                {exploring && (
                  <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
                    <span>Explaining simply in the context of &ldquo;{activeBook.title}&rdquo;…</span>
                  </div>
                )}
                {exploreError && (
                  <p className="text-xs" style={{ color: 'var(--danger)' }}>
                    {exploreError}
                  </p>
                )}
                {exploreResult && (
                  <>
                    <p className="font-serif-editorial font-semibold text-sm">{exploreResult.headline}</p>
                    <p className="text-xs sm:text-sm leading-relaxed">{exploreResult.explanation}</p>
                    {exploreResult.inBookContext && (
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        <strong style={{ color: 'var(--text-primary)' }}>In this book:</strong>{' '}
                        {exploreResult.inBookContext}
                      </p>
                    )}
                    {exploreResult.externalBackground && (
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        <strong style={{ color: 'var(--text-primary)' }}>Background:</strong>{' '}
                        {exploreResult.externalBackground}
                      </p>
                    )}
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleSaveExploreResult}
                        className="text-xs font-medium hover:underline underline-offset-2 cursor-pointer"
                        style={{ color: 'var(--accent-strong)' }}
                      >
                        Save explanation
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )
      )}

      {/* Bottom Page Navigation Bar (hidden cleanly in distraction-free full-screen mode) */}
      {!isFullscreen && (
        <footer
          data-testid="reader-bottom-bar"
          className="fixed bottom-0 left-0 right-0 z-20 border-t pb-safe transition-all duration-200"
          style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
        >
          <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
            <button
              type="button"
              disabled={currentPageNumber <= 1}
              onClick={() => onChangePage(currentPageNumber - 1)}
              className="inline-flex items-center gap-1 px-3 min-h-[42px] rounded-lg text-xs font-medium disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <div className="flex-1 max-w-xs flex flex-col items-center">
              {(() => {
                const displayedPage = scrubPage ?? currentPageNumber;
                const displayedProgress =
                  scrubPage !== null
                    ? computeProgressPercent(displayedPage, activeBook.totalPages)
                    : activeBook.progressPercent;
                const commitScrub = (nextPage: number | null) => {
                  isScrubbingRef.current = false;
                  if (nextPage !== null && nextPage !== currentPageNumber) {
                    onChangePage(nextPage);
                  }
                  setScrubPage(null);
                };
                return (
                  <>
                    <span className="text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                      Page {displayedPage} of {activeBook.totalPages} · {displayedProgress}%
                    </span>
                    <input
                      type="range"
                      aria-label="Reading position"
                      min={1}
                      max={Math.max(1, activeBook.totalPages)}
                      value={displayedPage}
                      onPointerDown={() => {
                        isScrubbingRef.current = true;
                      }}
                      onChange={(e) => {
                        const nextVal = Number(e.target.value);
                        if (isScrubbingRef.current) {
                          setScrubPage(nextVal);
                        } else {
                          setScrubPage(null);
                          onChangePage(nextVal);
                        }
                      }}
                      onPointerUp={(e) => commitScrub(Number((e.target as HTMLInputElement).value))}
                      onMouseUp={(e) => {
                        if (isScrubbingRef.current) {
                          commitScrub(Number((e.target as HTMLInputElement).value));
                        }
                      }}
                      onTouchEnd={(e) => {
                        if (isScrubbingRef.current) {
                          commitScrub(Number((e.target as HTMLInputElement).value));
                        }
                      }}
                      onBlur={() => {
                        if (scrubPage !== null) commitScrub(scrubPage);
                      }}
                      className="w-full h-1 mt-1 accent-[#A67C52] cursor-pointer"
                    />
                  </>
                );
              })()}
            </div>

            <button
              type="button"
              disabled={currentPageNumber >= activeBook.totalPages}
              onClick={() => onChangePage(currentPageNumber + 1)}
              className="inline-flex items-center gap-1 px-3 min-h-[42px] rounded-lg text-xs font-medium disabled:opacity-35 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </footer>
      )}

      {/* Reader Settings Sheet */}
      {showSettings && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reader-settings-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSettings(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border p-6 space-y-5 max-h-[88vh] overflow-y-auto"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between">
              <h2 id="reader-settings-title" className="font-serif-editorial text-lg font-semibold">
                Reading Settings
              </h2>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                aria-label="Close reading settings"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Theme Selection */}
            <div className="space-y-2">
              <span className="text-xs font-medium">Reading Theme</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'warm', label: 'Warm Paper', bg: '#F8F5EF', fg: '#292722' },
                    { id: 'light', label: 'Light', bg: '#FFFFFF', fg: '#1F1E1B' },
                    { id: 'dark', label: 'Dark', bg: '#181715', fg: '#EAE5DC' },
                  ] as Array<{ id: ReadingTheme; label: string; bg: string; fg: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, theme: t.id })}
                    className="py-3 px-2 rounded-xl border text-xs font-medium min-h-[44px] cursor-pointer"
                    style={{
                      backgroundColor: t.bg,
                      color: t.fg,
                      borderColor: settings.theme === t.id ? 'var(--accent)' : '#CFC8BC',
                      boxShadow: settings.theme === t.id ? '0 0 0 2px var(--accent)' : 'none',
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Font Family */}
            <div className="space-y-2">
              <label htmlFor="reader-font-select" className="text-xs font-medium block">
                Typography
              </label>
              <select
                id="reader-font-select"
                value={settings.fontFamily}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, fontFamily: e.target.value as ReaderFontFamily })
                }
                className="w-full min-h-[44px] px-3 rounded-lg border text-sm"
                style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
              >
                <option value="lora">Lora (Editorial Serif)</option>
                <option value="source-serif">Source Serif 4 (Book Serif)</option>
                <option value="georgia">Georgia (Classic Serif)</option>
                <option value="jakarta">Plus Jakarta Sans (Clean Sans)</option>
              </select>
            </div>

            {/* Font Size */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="reader-font-size">Font Size</label>
                <span className="font-mono-tabular">{settings.fontSize}px</span>
              </div>
              <input
                id="reader-font-size"
                type="range"
                min={14}
                max={26}
                step={1}
                value={settings.fontSize}
                onChange={(e) => onUpdateSettings({ ...settings, fontSize: Number(e.target.value) })}
                className="w-full accent-[#A67C52]"
              />
            </div>

            {/* Line Spacing */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="reader-line-height">Line Spacing</label>
                <span className="font-mono-tabular">{settings.lineHeight.toFixed(2)}</span>
              </div>
              <input
                id="reader-line-height"
                type="range"
                min={1.4}
                max={2.2}
                step={0.05}
                value={settings.lineHeight}
                onChange={(e) => onUpdateSettings({ ...settings, lineHeight: Number(e.target.value) })}
                className="w-full accent-[#A67C52]"
              />
            </div>

            {/* Paragraph Spacing */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="reader-para-spacing">Paragraph Spacing</label>
                <span className="font-mono-tabular">{settings.paragraphSpacing}px</span>
              </div>
              <input
                id="reader-para-spacing"
                type="range"
                min={10}
                max={32}
                step={2}
                value={settings.paragraphSpacing}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, paragraphSpacing: Number(e.target.value) })
                }
                className="w-full accent-[#A67C52]"
              />
            </div>

            {/* Annotation Intensity */}
            <div className="space-y-2">
              <span className="text-xs font-medium">AI Annotation Intensity</span>
              <div className="grid grid-cols-3 gap-2">
                {(['light', 'standard', 'comprehensive'] as AnnotationIntensity[]).map((level) => {
                  const active = settings.annotationIntensity === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      onClick={() => onUpdateSettings({ ...settings, annotationIntensity: level })}
                      className="py-2.5 px-2 rounded-lg border text-xs font-medium capitalize min-h-[42px] cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--border)',
                        backgroundColor: active ? 'var(--bg-secondary)' : 'transparent',
                      }}
                    >
                      {level}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Table of Contents & Book Memory Drawer */}
      {showContents && (
        <div
          className="fixed inset-0 z-50 flex justify-start bg-black/40"
          role="dialog"
          aria-modal="true"
          aria-labelledby="contents-drawer-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowContents(false);
          }}
        >
          <div
            className="w-full max-w-sm h-full flex flex-col border-r shadow-xl"
            style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
          >
            <div
              className="px-5 py-4 border-b flex items-center justify-between"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
            >
              <div className="min-w-0">
                <h2 id="contents-drawer-title" className="font-serif-editorial text-lg font-semibold truncate">
                  {contentsTab === 'chapters'
                    ? 'Chapters'
                    : contentsTab === 'pages'
                      ? 'All Pages'
                      : 'Book Memory'}
                </h2>
                <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                  {activeBook.title} · {chapters.length} {chapters.length === 1 ? 'chapter' : 'chapters'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowContents(false)}
                aria-label="Close contents"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2.5 border-b flex gap-1.5" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={() => setContentsTab('chapters')}
                className="flex-1 py-2 px-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: contentsTab === 'chapters' ? 'var(--text-primary)' : 'var(--bg-secondary)',
                  color: contentsTab === 'chapters' ? 'var(--bg-main)' : 'var(--text-secondary)',
                }}
              >
                Chapters ({chapters.length})
              </button>
              <button
                type="button"
                onClick={() => setContentsTab('pages')}
                className="flex-1 py-2 px-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: contentsTab === 'pages' ? 'var(--text-primary)' : 'var(--bg-secondary)',
                  color: contentsTab === 'pages' ? 'var(--bg-main)' : 'var(--text-secondary)',
                }}
              >
                Pages ({pages.length})
              </button>
              <button
                type="button"
                onClick={() => setContentsTab('memory')}
                className="flex-1 inline-flex items-center justify-center gap-1 py-2 px-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: contentsTab === 'memory' ? 'var(--text-primary)' : 'var(--bg-secondary)',
                  color: contentsTab === 'memory' ? 'var(--bg-main)' : 'var(--text-secondary)',
                }}
              >
                <Brain className="w-3.5 h-3.5" />
                <span>Memory</span>
              </button>
            </div>

            {/* Chapter Search Filter when book has multiple chapters or topics */}
            {contentsTab === 'chapters' && (chapters.length >= 4 || chapters.some((c) => c.subchapters.length > 0)) && (
              <div className="px-4 pt-3 pb-1">
                <div
                  className="flex items-center gap-2 px-3 rounded-lg border"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
                >
                  <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                  <input
                    type="search"
                    value={chapterQuery}
                    onChange={(e) => setChapterQuery(e.target.value)}
                    placeholder="Filter chapters or topics..."
                    aria-label="Filter chapters and topics"
                    className="w-full py-2 text-xs bg-transparent outline-none"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {contentsTab === 'chapters' ? (
                filteredChapters.length === 0 ? (
                  <p className="py-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                    No chapters or topics match &ldquo;{chapterQuery}&rdquo;.
                  </p>
                ) : (
                  filteredChapters.map((ch) => {
                    const isCurrent = currentChapter?.id === ch.id;
                    const hasSubchapters = ch.subchapters.length > 0;
                    const q = chapterQuery.trim().toLowerCase();
                    const visibleSubchapters =
                      q && hasSubchapters
                        ? ch.subchapters.filter(
                            (sub) =>
                              sub.title.toLowerCase().includes(q) ||
                              String(sub.startPage) === q ||
                              ch.displayTitle.toLowerCase().includes(q) ||
                              ch.chapterName.toLowerCase().includes(q)
                          )
                        : ch.subchapters;
                    const isExpanded =
                      hasSubchapters &&
                      (expandedChapterIds.has(ch.id) || (Boolean(q) && visibleSubchapters.length > 0));
                    const pageLabel =
                      ch.startPage === ch.endPage
                        ? `p. ${ch.startPage}`
                        : `pp. ${ch.startPage}–${ch.endPage}`;

                    return (
                      <div
                        key={ch.id}
                        data-chapter-item={ch.index}
                        className="rounded-xl border transition-colors overflow-hidden"
                        style={{
                          borderColor: isCurrent ? 'var(--accent)' : 'var(--border)',
                          backgroundColor: isCurrent ? 'var(--bg-elevated)' : 'transparent',
                        }}
                      >
                        <button
                          ref={isCurrent ? activeChapterButtonRef : undefined}
                          type="button"
                          aria-expanded={hasSubchapters ? isExpanded : undefined}
                          onClick={() => {
                            if (hasSubchapters) {
                              toggleChapterExpanded(ch.id);
                            } else {
                              onChangePage(ch.startPage);
                              setShowContents(false);
                            }
                          }}
                          className="w-full text-left px-3.5 py-3 cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {ch.chapterLabel && (
                                <p
                                  className="text-[11px] font-medium"
                                  style={{ color: isCurrent ? 'var(--accent-strong)' : 'var(--text-secondary)' }}
                                >
                                  {ch.chapterLabel}
                                </p>
                              )}
                              <p className="font-serif-editorial text-sm font-semibold leading-snug">
                                {ch.chapterName}
                              </p>
                              {hasSubchapters && (
                                <p
                                  className="mt-1 text-[11px] inline-flex items-center gap-1 max-w-full"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  <span className="shrink-0">
                                    {ch.subchapters.length}{' '}
                                    {ch.subchapters.length === 1 ? 'topic' : 'topics'}
                                  </span>
                                  {isCurrent && currentSubchapter && !isExpanded && (
                                    <span
                                      className="truncate"
                                      style={{ color: 'var(--accent-strong)' }}
                                    >
                                      · {currentSubchapter.title}
                                    </span>
                                  )}
                                  <ChevronDown
                                    className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
                                      isExpanded ? 'rotate-180' : ''
                                    }`}
                                  />
                                </p>
                              )}
                            </div>
                            <div className="shrink-0 text-right">
                              <span
                                className="text-[11px] font-mono-tabular block"
                                style={{ color: isCurrent ? 'var(--accent-strong)' : 'var(--text-secondary)' }}
                              >
                                {pageLabel}
                              </span>
                              {isCurrent && (
                                <span
                                  className="text-[10px] font-medium block mt-0.5"
                                  style={{ color: 'var(--accent)' }}
                                >
                                  Reading
                                </span>
                              )}
                            </div>
                          </div>
                          {!hasSubchapters && ch.preview && (
                            <p
                              className="mt-1 text-[11px] line-clamp-1"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {ch.preview}
                            </p>
                          )}
                        </button>

                        {/* Expandable Subchapters & Topics List */}
                        {isExpanded && (
                          <div
                            className="border-t px-2.5 py-2 space-y-1"
                            style={{
                              borderColor: 'var(--border)',
                              backgroundColor: 'var(--bg-main)',
                            }}
                            data-chapter-subchapters={ch.index}
                          >
                            {ch.subchapters[0] && ch.subchapters[0].startPage > ch.startPage && !q && (
                              <button
                                type="button"
                                onClick={() => {
                                  onChangePage(ch.startPage);
                                  setShowContents(false);
                                }}
                                className="w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors hover:opacity-85"
                                style={{
                                  backgroundColor:
                                    isCurrent && !currentSubchapter ? 'var(--bg-secondary)' : 'transparent',
                                  color:
                                    isCurrent && !currentSubchapter
                                      ? 'var(--accent-strong)'
                                      : 'var(--text-secondary)',
                                }}
                              >
                                <span className="truncate font-medium">Chapter overview</span>
                                <span className="text-[11px] font-mono-tabular shrink-0">
                                  p. {ch.startPage}
                                </span>
                              </button>
                            )}

                            {visibleSubchapters.map((sub) => {
                              const isCurrentSub = currentSubchapter?.id === sub.id;
                              return (
                                <button
                                  key={sub.id}
                                  type="button"
                                  data-subchapter-item={sub.id}
                                  onClick={() => {
                                    onChangePage(sub.startPage);
                                    setShowContents(false);
                                  }}
                                  className="w-full text-left pl-3.5 pr-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors hover:opacity-85 border-l-2"
                                  style={{
                                    borderLeftColor: isCurrentSub ? 'var(--accent)' : 'var(--border)',
                                    backgroundColor: isCurrentSub ? 'var(--bg-secondary)' : 'transparent',
                                    color: isCurrentSub ? 'var(--accent-strong)' : 'var(--text-primary)',
                                  }}
                                >
                                  <span className={`truncate ${isCurrentSub ? 'font-semibold' : 'font-medium'}`}>
                                    {sub.title}
                                  </span>
                                  <span
                                    className="text-[11px] font-mono-tabular shrink-0"
                                    style={{ color: isCurrentSub ? 'var(--accent-strong)' : 'var(--text-secondary)' }}
                                  >
                                    p. {sub.startPage}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )
              ) : contentsTab === 'pages' ? (
                pages.map((p) => {
                  const isCurrent = p.pageNumber === currentPageNumber;
                  const ch = findChapterForPage(chapters, p.pageNumber);
                  const sub = findSubchapterForPage(ch, p.pageNumber);
                  const rowHeading = sub
                    ? `${ch?.displayTitle || ''} · ${sub.title}`
                    : ch?.displayTitle || p.chapterTitle.split(HIERARCHY_DELIMITER).join(' · ');
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onChangePage(p.pageNumber);
                        setShowContents(false);
                      }}
                      className="w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer"
                      style={{
                        borderColor: isCurrent ? 'var(--accent)' : 'var(--border)',
                        backgroundColor: isCurrent ? 'var(--bg-elevated)' : 'transparent',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium truncate">{rowHeading}</span>
                        <span className="text-[11px] font-mono-tabular shrink-0" style={{ color: 'var(--text-secondary)' }}>
                          p.{p.pageNumber}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                        {p.originalText.slice(0, 75)}
                      </p>
                    </button>
                  );
                })
              ) : !memory ||
                (memory.people.length === 0 &&
                  memory.concepts.length === 0 &&
                  memory.chapters.length === 0) ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-sm font-medium">Book memory grows as you read</p>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    Switch to AI Annotated mode on any page and READLY will automatically track characters,
                    key concepts, chapter summaries, and recurring themes for this book.
                  </p>
                </div>
              ) : (
                <div className="space-y-5 text-xs">
                  {memory.people.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        People &amp; Characters ({memory.people.length})
                      </h3>
                      {memory.people.map((person) => (
                        <div
                          key={person.name}
                          className="p-3 rounded-xl border space-y-0.5"
                          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
                        >
                          <p className="font-semibold">{person.name}</p>
                          <p style={{ color: 'var(--text-secondary)' }}>
                            {person.role} · p.{person.firstPage}
                            {person.lastPage > person.firstPage ? `–${person.lastPage}` : ''}
                          </p>
                          {person.actions && <p className="pt-1 leading-relaxed">{person.actions}</p>}
                        </div>
                      ))}
                    </div>
                  )}

                  {memory.concepts.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        Key Concepts &amp; References ({memory.concepts.length})
                      </h3>
                      {memory.concepts.map((c) => (
                        <div
                          key={c.term}
                          className="p-3 rounded-xl border space-y-0.5"
                          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
                        >
                          <p className="font-semibold">
                            {c.term}{' '}
                            <span className="font-normal" style={{ color: 'var(--text-secondary)' }}>
                              · {c.category}
                            </span>
                          </p>
                          <p className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {c.summary}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {memory.themes.length > 0 && (
                    <div className="space-y-1.5">
                      <h3 className="font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        Recurring Themes
                      </h3>
                      <p className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {memory.themes.join(' · ')}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Quick Chapter Hop & Direct Page Jump Footer inside Drawer */}
            {contentsTab !== 'memory' && (
              <div
                className="p-3.5 border-t space-y-2.5 pb-safe"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
              >
                {chapters.length > 1 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!prevChapter}
                      onClick={() => {
                        if (!prevChapter) return;
                        onChangePage(prevChapter.startPage);
                        setShowContents(false);
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-2 px-2.5 rounded-lg border text-xs font-medium disabled:opacity-35 cursor-pointer"
                      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev Chapter</span>
                    </button>
                    <button
                      type="button"
                      disabled={!nextChapter}
                      onClick={() => {
                        if (!nextChapter) return;
                        onChangePage(nextChapter.startPage);
                        setShowContents(false);
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-2 px-2.5 rounded-lg border text-xs font-medium disabled:opacity-35 cursor-pointer"
                      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
                    >
                      <span>Next Chapter</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = parseInt(jumpPageInput, 10);
                    if (!Number.isFinite(parsed)) return;
                    const clamped = Math.min(Math.max(1, parsed), activeBook.totalPages);
                    onChangePage(clamped);
                    setJumpPageInput('');
                    setShowContents(false);
                  }}
                >
                  <input
                    type="number"
                    min={1}
                    max={activeBook.totalPages}
                    value={jumpPageInput}
                    onChange={(e) => setJumpPageInput(e.target.value)}
                    placeholder={`Go to page (1–${activeBook.totalPages})`}
                    aria-label="Go to page number"
                    className="flex-1 px-3 py-2 rounded-lg border text-xs outline-none"
                    style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-lg text-xs font-medium text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    Go
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* AI Book Companion Drawer */}
      {showCompanion && currentPage && (
        <CompanionDrawer
          book={activeBook}
          pages={pages}
          currentPage={currentPage}
          memory={memory}
          messages={messages}
          initialPassage={companionPassage}
          onClearInitialPassage={() => setCompanionPassage('')}
          onAddMessage={onAddCompanionMessage}
          onClearConversation={onClearCompanionMessages}
          onSaveResponse={async (passage, aiContent, note) => {
            await onCreateSavedItem({
              type: 'explanation',
              page: currentPage,
              passage,
              note,
              aiContent,
            });
            showToast('Companion insight saved');
          }}
          onClose={() => setShowCompanion(false)}
        />
      )}
    </div>
  );
};
