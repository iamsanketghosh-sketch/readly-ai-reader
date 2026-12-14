import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Book, BookPage, BookSourceType, BookStatus, ImportedPageDraft } from '../types/readly';
import {
  detectBookFileFormat,
  extractEpubBook,
  extractImagesBook,
  extractPdfBook,
  type ExtractedBookResult,
  type ExtractionProgress,
} from '../services/fileProcessor';
import { BookCover } from './BookCover';
import { makeSafeId } from '../utils/storageValidation';
import { compressCoverImageFile } from '../utils/coverImage';

interface ImportBookModalProps {
  onClose: () => void;
  onImportComplete: (book: Book, pages: BookPage[], sourceBlob?: Blob, openImmediately?: boolean) => Promise<void>;
}

type ImportStep = 'select' | 'extracting' | 'review' | 'done';

export const ImportBookModal: React.FC<ImportBookModalProps> = ({
  onClose,
  onImportComplete,
}) => {
  const [sourceType, setSourceType] = useState<BookSourceType>('pdf');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [forcePdfOcr, setForcePdfOcr] = useState(false);
  const [step, setStep] = useState<ImportStep>('select');
  const [progress, setProgress] = useState<ExtractionProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Extracted draft state
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [status, setStatus] = useState<BookStatus>('reading');
  const [coverDataUrl, setCoverDataUrl] = useState('');
  const [chapterCount, setChapterCount] = useState(1);
  const [pages, setPages] = useState<ImportedPageDraft[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [ocrPageCount, setOcrPageCount] = useState(0);
  const [editingPageIndex, setEditingPageIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [importedBookId, setImportedBookId] = useState<string | null>(null);
  const [partialDraft, setPartialDraft] = useState<ExtractedBookResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Android file pickers often treat EPUB as application/octet-stream
  const acceptForType =
    sourceType === 'pdf'
      ? '.pdf,application/pdf'
      : sourceType === 'epub'
        ? '.epub,application/epub+zip,application/octet-stream'
        : 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

  const applyExtractedResult = (result: ExtractedBookResult) => {
    setTitle(result.title);
    setAuthor(result.author);
    setCoverDataUrl(result.coverDataUrl);
    setChapterCount(result.chapterCount);
    setPages(result.pages);
    setWarnings(result.warnings);
    setOcrPageCount(result.ocrPageCount);
    setEditingPageIndex(0);
    setPartialDraft(null);
    setStep('review');
  };

  const handleSelectFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMessage(null);
    const incoming = Array.from(fileList);

    // Auto-detect format (including magic bytes for extensionless mobile files) so users are never blocked by tab mismatch
    const detectedFirst = await detectBookFileFormat(incoming[0]);
    const effectiveType = detectedFirst ?? sourceType;

    if (detectedFirst && detectedFirst !== sourceType) {
      setSourceType(detectedFirst);
      setSelectedFiles([]);
    }

    if (effectiveType === 'images') {
      const checks = await Promise.all(incoming.map((f) => detectBookFileFormat(f)));
      const validImages = incoming.filter((_, idx) => checks[idx] === 'images');
      if (validImages.length === 0) {
        setErrorMessage('Please select JPG, JPEG, PNG, or WebP images.');
        return;
      }
      setSelectedFiles((prev) => (detectedFirst && detectedFirst !== sourceType ? validImages : [...prev, ...validImages]));
    } else if (effectiveType === 'pdf') {
      if (detectedFirst !== 'pdf') {
        setErrorMessage('Please choose a valid .pdf document.');
        return;
      }
      setSelectedFiles([incoming[0]]);
    } else {
      if (detectedFirst !== 'epub') {
        setErrorMessage('Please choose a valid .epub ebook file.');
        return;
      }
      setSelectedFiles([incoming[0]]);
    }
  };

  const moveImage = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= selectedFiles.length) return;
    const copy = [...selectedFiles];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setSelectedFiles(copy);
  };

  const removeFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const cancelExtraction = (usePartial: boolean) => {
    const savedPartial = partialDraft;
    abortRef.current?.abort();
    abortRef.current = null;
    if (usePartial && savedPartial && savedPartial.pages.length > 0) {
      applyExtractedResult({
        ...savedPartial,
        warnings: [...savedPartial.warnings, 'Extraction stopped early — showing pages extracted so far.'],
      });
    } else {
      setPartialDraft(null);
      setStep('select');
    }
  };

  const runExtraction = async () => {
    if (selectedFiles.length === 0) {
      setErrorMessage('Select at least one file before extracting.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setStep('extracting');
    setErrorMessage(null);
    setPartialDraft(null);
    setProgress({ stage: 'Starting import', current: 0, total: selectedFiles.length, detail: 'Preparing file...' });

    try {
      let result: ExtractedBookResult;
      const opts = {
        onProgress: setProgress,
        onPartialResult: setPartialDraft,
        signal: controller.signal,
        forceOcr: forcePdfOcr,
      };
      if (sourceType === 'pdf') {
        result = await extractPdfBook(selectedFiles[0], opts);
      } else if (sourceType === 'epub') {
        result = await extractEpubBook(selectedFiles[0], opts);
      } else {
        result = await extractImagesBook(selectedFiles, opts);
      }

      if (controller.signal.aborted) return;
      applyExtractedResult(result);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : 'Extraction failed. Please retry.');
      setStep('select');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const handleClose = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saving]);

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressCoverImageFile(file);
      if (compressed) setCoverDataUrl(compressed);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not process cover image.');
    }
  };

  const updateDraftPageText = (index: number, newText: string) => {
    setPages((prev) =>
      prev.map((p, idx) => (idx === index ? { ...p, originalText: newText } : p))
    );
  };

  const handleFinalizeImport = async (openImmediately: boolean) => {
    const nonEmptyPages = pages.filter((p) => p.originalText.trim().length > 0);
    if (!title.trim()) {
      setErrorMessage('Please enter a book title.');
      return;
    }
    if (nonEmptyPages.length === 0) {
      setErrorMessage('At least one page must contain readable text.');
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    try {
      const now = new Date().toISOString();
      const bookId = makeSafeId('book');
      const sourceFileName =
        selectedFiles.length === 1
          ? selectedFiles[0].name
          : `${selectedFiles.length} screenshots (${selectedFiles[0]?.name || 'images'})`;

      const bookPages: BookPage[] = nonEmptyPages.map((draft, idx) => {
        const cleanText = draft.originalText.trim();
        return {
          id: makeSafeId(`p${idx + 1}`),
          userId: 'local_reader',
          bookId,
          pageNumber: idx + 1,
          chapterTitle: draft.chapterTitle || `Page ${idx + 1}`,
          sourceRef: draft.sourceRef || `Page ${idx + 1}`,
          originalText: cleanText,
          wordCount: cleanText.split(/\s+/).filter(Boolean).length,
          createdAt: now,
          updatedAt: now,
        };
      });

      const computedChapterCount = Math.max(
        1,
        new Set(bookPages.map((p) => p.chapterTitle)).size
      );

      const newBook: Book = {
        id: bookId,
        userId: 'local_reader',
        title: title.trim(),
        author: author.trim() || 'Unknown Author',
        sourceType,
        sourceFileName,
        status,
        totalPages: bookPages.length,
        currentPage: 1,
        progressPercent: 0,
        chapterCount: Math.min(Math.max(1, chapterCount), computedChapterCount),
        readingTimeSeconds: 0,
        coverDataUrl,
        lastOpenedAt: now,
        createdAt: now,
        updatedAt: now,
      };

      const sourceBlob = selectedFiles.length === 1 ? selectedFiles[0] : undefined;
      await onImportComplete(newBook, bookPages, sourceBlob, openImmediately);
      setImportedBookId(bookId);
      if (openImmediately) {
        onClose();
      } else {
        setStep('done');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not save book to library.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border shadow-xl"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        {/* Top Bar */}
        <div
          className="sticky top-0 z-10 px-6 py-4 border-b flex items-center justify-between"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
        >
          <div>
            <h2 id="import-modal-title" className="font-serif-editorial text-xl font-semibold">
              Import Book
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {step === 'select' && 'Choose a PDF, EPUB, or book page screenshots'}
              {step === 'extracting' && 'Extracting text and preserving page structure'}
              {step === 'review' && 'Review metadata and extracted text before saving'}
              {step === 'done' && 'Added to your personal library'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close import modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border p-4 flex items-start gap-3 text-sm"
              style={{
                borderColor: 'var(--danger)',
                backgroundColor: 'var(--bg-main)',
                color: 'var(--danger)',
              }}
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="flex-1">
                <p className="font-medium">Import Error</p>
                <p className="text-xs mt-1 leading-relaxed">{errorMessage}</p>
                {selectedFiles.length > 0 && step === 'select' && (
                  <button
                    type="button"
                    onClick={runExtraction}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium underline cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry extraction</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STEP 1: FILE SELECTION */}
          {step === 'select' && (
            <>
              <div
                className="grid grid-cols-3 gap-1.5 p-1 rounded-xl"
                style={{ backgroundColor: 'var(--bg-secondary)' }}
                role="tablist"
                aria-label="Book import format"
              >
                {(
                  [
                    { id: 'pdf', label: 'PDF Document', icon: FileText },
                    { id: 'epub', label: 'EPUB Ebook', icon: BookOpen },
                    { id: 'images', label: 'Screenshots / OCR', icon: ImageIcon },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = sourceType === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setSourceType(tab.id);
                        setSelectedFiles([]);
                        setErrorMessage(null);
                      }}
                      className="flex items-center justify-center gap-2 py-2.5 px-2 rounded-lg text-xs font-medium transition-colors min-h-[42px] cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Dropzone (entire area is clickable and keyboard-accessible) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleSelectFiles(e.dataTransfer.files);
                }}
                className="rounded-xl border border-dashed p-8 text-center transition-colors cursor-pointer"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
              >
                <Upload className="w-7 h-7 mx-auto" style={{ color: 'var(--accent)' }} />
                <p className="mt-3 text-sm font-medium">
                  {sourceType === 'pdf' && 'Drop a PDF book or click to browse'}
                  {sourceType === 'epub' && 'Drop an EPUB ebook or click to browse'}
                  {sourceType === 'images' && 'Drop one or more book page screenshots (JPG, PNG)'}
                </p>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {sourceType === 'pdf' && 'Extracts selectable text instantly, with automatic Gemini Vision OCR for scanned PDFs.'}
                  {sourceType === 'epub' && 'Preserves chapter order, headings, paragraph structure, and cover art.'}
                  {sourceType === 'images' && 'Extracts text via Gemini Vision OCR in your chosen order with manual review.'}
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={acceptForType}
                  multiple={sourceType === 'images'}
                  onChange={(e) => {
                    void handleSelectFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="sr-only"
                  aria-label="Choose book files to import"
                  data-testid="book-file-input"
                />
                <span
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border text-xs font-medium min-h-[42px]"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
                >
                  <span>Choose {sourceType === 'images' ? 'Images' : sourceType.toUpperCase()} File</span>
                </span>
              </div>

              {sourceType === 'pdf' && (
                <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none" style={{ color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={forcePdfOcr}
                    onChange={(e) => setForcePdfOcr(e.target.checked)}
                    className="rounded"
                  />
                  <span>Force Gemini Vision OCR on all pages (useful for scanned PDFs or garbled fonts)</span>
                </label>
              )}

              {/* File Preview List */}
              {selectedFiles.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium">
                      Selected ({selectedFiles.length})
                    </p>
                    {sourceType === 'images' && (
                      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        Pages will be assembled in this order
                      </p>
                    )}
                  </div>
                  <div
                    className="divide-y rounded-xl border"
                    style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
                  >
                    {selectedFiles.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">
                            {sourceType === 'images' ? `${idx + 1}. ` : ''}
                            {file.name}
                          </p>
                          <p className="text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                            {(file.size / 1024).toFixed(1)} KB
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {sourceType === 'images' && (
                            <>
                              <button
                                type="button"
                                onClick={() => moveImage(idx, -1)}
                                disabled={idx === 0}
                                aria-label={`Move ${file.name} up`}
                                className="p-2 rounded disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveImage(idx, 1)}
                                disabled={idx === selectedFiles.length - 1}
                                aria-label={`Move ${file.name} down`}
                                className="p-2 rounded disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => removeFile(idx)}
                            aria-label={`Remove ${file.name}`}
                            className="p-2 rounded cursor-pointer"
                            style={{ color: 'var(--danger)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2.5 rounded-lg border text-sm min-h-[44px] cursor-pointer"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={runExtraction}
                  disabled={selectedFiles.length === 0}
                  className="px-5 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  Extract Text
                </button>
              </div>
            </>
          )}

          {/* STEP 2: EXTRACTING PROGRESS */}
          {step === 'extracting' && (
            <div className="py-10 text-center space-y-4">
              <Loader2 className="w-8 h-8 mx-auto animate-spin" style={{ color: 'var(--accent)' }} />
              <div>
                <p className="font-serif-editorial text-lg font-semibold">
                  {progress?.stage || 'Processing book...'}
                </p>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {progress?.detail}
                </p>
              </div>
              {progress && progress.total > 0 && (
                <div className="max-w-sm mx-auto">
                  <div
                    className="h-2 rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--bg-secondary)' }}
                  >
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((progress.current / progress.total) * 100))}%`,
                        backgroundColor: 'var(--accent)',
                      }}
                    />
                  </div>
                  <p className="mt-1.5 text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                    {progress.current} / {progress.total}
                  </p>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                {partialDraft && partialDraft.pages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => cancelExtraction(true)}
                    className="px-4 py-2 rounded-lg text-xs font-medium text-white min-h-[40px] cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    Use {partialDraft.pages.length} Extracted {partialDraft.pages.length === 1 ? 'Page' : 'Pages'} Now
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => cancelExtraction(false)}
                  className="px-4 py-2 rounded-lg border text-xs font-medium min-h-[40px] cursor-pointer"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: REVIEW METADATA & OCR TEXT */}
          {step === 'review' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row gap-5 items-start">
                <div className="space-y-2 shrink-0">
                  <BookCover
                    title={title}
                    author={author}
                    coverDataUrl={coverDataUrl}
                    size="lg"
                  />
                  <label
                    className="block text-center text-xs font-medium underline cursor-pointer"
                    style={{ color: 'var(--accent-strong)' }}
                  >
                    Change cover
                    <input type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
                  </label>
                </div>

                <div className="flex-1 w-full space-y-3.5">
                  <div>
                    <label htmlFor="import-title" className="block text-xs font-medium mb-1">
                      Book Title
                    </label>
                    <input
                      id="import-title"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-lg border text-sm"
                      style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                    />
                  </div>
                  <div>
                    <label htmlFor="import-author" className="block text-xs font-medium mb-1">
                      Author
                    </label>
                    <input
                      id="import-author"
                      type="text"
                      value={author}
                      onChange={(e) => setAuthor(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-lg border text-sm"
                      style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                    />
                  </div>
                  <div>
                    <label htmlFor="import-status" className="block text-xs font-medium mb-1">
                      Shelf Status
                    </label>
                    <select
                      id="import-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as BookStatus)}
                      className="w-full min-h-[44px] px-3.5 rounded-lg border text-sm"
                      style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                    >
                      <option value="reading">Currently Reading</option>
                      <option value="want_to_read">Want to Read</option>
                      <option value="completed">Completed</option>
                    </select>
                  </div>
                  <p className="text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                    Extracted {pages.length} readable {pages.length === 1 ? 'page' : 'pages'}
                    {ocrPageCount > 0 ? ` · ${ocrPageCount} via Gemini OCR` : ''}
                  </p>
                </div>
              </div>

              {warnings.length > 0 && (
                <div
                  className="rounded-xl border p-3.5 text-xs space-y-1"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)', color: 'var(--text-secondary)' }}
                >
                  <p className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    Extraction notes
                  </p>
                  {warnings.map((w, idx) => (
                    <p key={idx}>· {w}</p>
                  ))}
                </div>
              )}

              {/* Extracted Text / OCR Correction Preview */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ocr-page-editor" className="text-xs font-semibold">
                    {ocrPageCount > 0 ? 'Review & Correct Extracted OCR Text' : 'Extracted Text Preview'}
                  </label>
                  <div className="flex items-center gap-2 text-xs font-mono-tabular">
                    <button
                      type="button"
                      disabled={editingPageIndex === 0}
                      onClick={() => setEditingPageIndex((i) => Math.max(0, i - 1))}
                      className="px-2 py-1 rounded border disabled:opacity-35 cursor-pointer"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      Prev
                    </button>
                    <span>
                      Page {editingPageIndex + 1} / {pages.length}
                    </span>
                    <button
                      type="button"
                      disabled={editingPageIndex >= pages.length - 1}
                      onClick={() => setEditingPageIndex((i) => Math.min(pages.length - 1, i + 1))}
                      className="px-2 py-1 rounded border disabled:opacity-35 cursor-pointer"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      Next
                    </button>
                  </div>
                </div>
                <textarea
                  id="ocr-page-editor"
                  rows={6}
                  value={pages[editingPageIndex]?.originalText ?? ''}
                  onChange={(e) => updateDraftPageText(editingPageIndex, e.target.value)}
                  className="w-full rounded-xl border p-3.5 font-serif-editorial text-sm leading-relaxed"
                  style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
                <button
                  type="button"
                  onClick={() => setStep('select')}
                  className="px-4 py-2.5 rounded-lg border text-sm min-h-[44px] cursor-pointer"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Back
                </button>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleFinalizeImport(false)}
                    className="px-4 py-2.5 rounded-lg border text-sm font-medium min-h-[44px] cursor-pointer disabled:opacity-50"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    Save to Library
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleFinalizeImport(true)}
                    className="px-5 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {saving ? 'Saving...' : 'Import & Start Reading'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: CONFIRMATION */}
          {step === 'done' && (
            <div className="py-8 text-center space-y-4">
              <CheckCircle2 className="w-10 h-10 mx-auto" style={{ color: 'var(--success)' }} />
              <div>
                <h3 className="font-serif-editorial text-xl font-semibold">
                  &ldquo;{title}&rdquo; imported successfully
                </h3>
                <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                  {pages.length} pages ready in your library.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                  data-imported-book-id={importedBookId ?? ''}
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
