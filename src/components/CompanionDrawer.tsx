import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Loader2,
  MessageSquare,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Book,
  BookMemory,
  BookPage,
  CompanionMessage,
} from '../types/readly';
import { requestCompanionReply } from '../services/aiService';
import { formatMemoryForPrompt, retrieveRelevantChunks } from '../utils/bookRetrieval';
import { makeSafeId } from '../utils/storageValidation';

interface CompanionDrawerProps {
  book: Book;
  pages: BookPage[];
  currentPage: BookPage;
  memory: BookMemory | null;
  messages: CompanionMessage[];
  initialPassage?: string;
  onClearInitialPassage: () => void;
  onAddMessage: (msg: CompanionMessage) => Promise<void>;
  onClearConversation: () => Promise<void>;
  onSaveResponse: (passage: string, aiContent: string, note: string) => Promise<void>;
  onClose: () => void;
}

const SUGGESTED_QUESTIONS = [
  'What is the author trying to communicate on this page?',
  'How does this connect with earlier pages?',
  'Explain the key argument here in simpler English.',
  'Who are the most important figures mentioned so far?',
];

export const CompanionDrawer: React.FC<CompanionDrawerProps> = ({
  book,
  pages,
  currentPage,
  memory,
  messages,
  initialPassage = '',
  onClearInitialPassage,
  onAddMessage,
  onClearConversation,
  onSaveResponse,
  onClose,
}) => {
  const [question, setQuestion] = useState('');
  const [selectedPassage, setSelectedPassage] = useState(initialPassage);
  const [allowSpoilers, setAllowSpoilers] = useState(false);
  const [sending, setSending] = useState(false);
  const [pendingUserMsg, setPendingUserMsg] = useState<CompanionMessage | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialPassage) {
      setSelectedPassage(initialPassage);
    }
  }, [initialPassage]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, pendingUserMsg]);

  const handleAsk = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    setError(null);
    setLastFailedPrompt(null);
    setQuestion('');
    setSending(true);

    const now = new Date().toISOString();
    const userMsg: CompanionMessage = {
      id: makeSafeId('msg'),
      userId: book.userId,
      bookId: book.id,
      role: 'user',
      content: trimmed,
      pageNumber: currentPage.pageNumber,
      selectedPassage,
      fromBook: '',
      externalContext: '',
      interpretation: '',
      createdAt: now,
    };

    setPendingUserMsg(userMsg);

    try {
      const retrievedChunks = retrieveRelevantChunks(
        pages,
        `${trimmed} ${selectedPassage}`,
        currentPage.pageNumber,
        allowSpoilers,
        5
      ).map((c) => ({
        pageNumber: c.pageNumber,
        chapterTitle: c.chapterTitle,
        excerpt: c.excerpt,
      }));

      const memorySummary = formatMemoryForPrompt(memory, currentPage.pageNumber, allowSpoilers);
      const history = [...messages, userMsg].slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const reply = await requestCompanionReply({
        bookTitle: book.title,
        author: book.author,
        question: trimmed,
        currentPage: currentPage.pageNumber,
        totalPages: book.totalPages,
        currentPageText: currentPage.originalText,
        selectedPassage,
        retrievedChunks,
        memorySummary,
        history,
        allowSpoilers,
      });

      const assistantMsg: CompanionMessage = {
        id: makeSafeId('msg'),
        userId: book.userId,
        bookId: book.id,
        role: 'assistant',
        content: reply.summary,
        pageNumber: currentPage.pageNumber,
        selectedPassage,
        fromBook: reply.fromBook,
        externalContext: reply.externalContext,
        interpretation: reply.interpretation,
        createdAt: new Date().toISOString(),
      };

      // Persist both turns together only after a valid reply so failed API calls never orphan messages
      await onAddMessage(userMsg);
      await onAddMessage(assistantMsg);
      if (selectedPassage) {
        setSelectedPassage('');
        onClearInitialPassage();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Companion right now.');
      setLastFailedPrompt(trimmed);
      setQuestion(trimmed);
    } finally {
      setPendingUserMsg(null);
      setSending(false);
    }
  };

  const handleSaveMsg = async (msg: CompanionMessage) => {
    const sections = [
      msg.content,
      msg.fromBook ? `From the book: ${msg.fromBook}` : '',
      msg.externalContext ? `External context: ${msg.externalContext}` : '',
      msg.interpretation ? `Interpretation: ${msg.interpretation}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    await onSaveResponse(msg.selectedPassage || currentPage.originalText.slice(0, 220), sections, '');
    setSavedIds((prev) => ({ ...prev, [msg.id]: true }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="companion-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-lg h-full flex flex-col border-l shadow-xl"
        style={{
          backgroundColor: 'var(--bg-main)',
          borderColor: 'var(--border)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Drawer Header */}
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="min-w-0">
            <h2 id="companion-title" className="font-serif-editorial text-lg font-semibold truncate">
              Book Companion
            </h2>
            <p className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
              {book.title} · Page {currentPage.pageNumber} of {book.totalPages}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={onClearConversation}
                aria-label="Clear conversation"
                title="Clear conversation"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Book Companion"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Spoiler Guard Bar */}
        <div
          className="px-5 py-2.5 border-b flex items-center justify-between gap-3 text-xs shrink-0"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-secondary)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
            <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
              {allowSpoilers
                ? 'Full book context allowed (spoilers enabled)'
                : `Spoiler-safe through Page ${currentPage.pageNumber}`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setAllowSpoilers((s) => !s)}
            className="font-medium underline whitespace-nowrap shrink-0 cursor-pointer"
            style={{ color: 'var(--accent-strong)' }}
          >
            {allowSpoilers ? 'Enable guard' : 'Allow spoilers'}
          </button>
        </div>

        {/* Conversation Feed */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {messages.length === 0 && !pendingUserMsg && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <p className="font-serif-editorial text-base font-medium">
                  Ask anything about what you&apos;re reading
                </p>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Your companion draws on earlier pages and your book&apos;s memory, clearly distinguishing
                  what the book states, historical context, and interpretation.
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Suggested questions
                </p>
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleAsk(q)}
                    className="w-full text-left px-4 py-3 rounded-xl border text-xs leading-relaxed transition-colors hover:opacity-85 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={msg.role === 'user' ? 'flex justify-end' : 'space-y-3'}
            >
              {msg.role === 'user' ? (
                <div
                  className="max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {msg.selectedPassage && (
                    <p
                      className="mb-2 text-xs italic line-clamp-3 pb-2 border-b"
                      style={{ color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                    >
                      &ldquo;{msg.selectedPassage}&rdquo;
                    </p>
                  )}
                  <p>{msg.content}</p>
                </div>
              ) : (
                <article
                  className="rounded-2xl border p-4 space-y-3.5 text-sm leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border)',
                  }}
                >
                  <p>{msg.content}</p>

                  {msg.fromBook && (
                    <div className="pt-3 border-t space-y-1" style={{ borderColor: 'var(--border)' }}>
                      <p className="text-xs font-semibold" style={{ color: 'var(--accent-strong)' }}>
                        Explicitly in the book
                      </p>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {msg.fromBook}
                      </p>
                    </div>
                  )}

                  {msg.externalContext && (
                    <div className="pt-3 border-t space-y-1" style={{ borderColor: 'var(--border)' }}>
                      <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        External &amp; historical context
                      </p>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {msg.externalContext}
                      </p>
                    </div>
                  )}

                  {msg.interpretation && (
                    <div className="pt-3 border-t space-y-1" style={{ borderColor: 'var(--border)' }}>
                      <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Interpretation
                      </p>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {msg.interpretation}
                      </p>
                    </div>
                  )}

                  <div className="pt-2 flex items-center justify-between text-xs">
                    <span style={{ color: 'var(--text-secondary)' }}>Page {msg.pageNumber}</span>
                    <button
                      type="button"
                      onClick={() => handleSaveMsg(msg)}
                      disabled={Boolean(savedIds[msg.id])}
                      className="inline-flex items-center gap-1.5 font-medium cursor-pointer disabled:opacity-65"
                      style={{ color: 'var(--accent-strong)' }}
                    >
                      {savedIds[msg.id] ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Saved</span>
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          <span>Save insight</span>
                        </>
                      )}
                    </button>
                  </div>
                </article>
              )}
            </div>
          ))}

          {pendingUserMsg && (
            <div className="flex justify-end">
              <div
                className="max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed opacity-85"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                }}
              >
                {pendingUserMsg.selectedPassage && (
                  <p
                    className="mb-2 text-xs italic line-clamp-3 pb-2 border-b"
                    style={{ color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                  >
                    &ldquo;{pendingUserMsg.selectedPassage}&rdquo;
                  </p>
                )}
                <p>{pendingUserMsg.content}</p>
              </div>
            </div>
          )}

          {sending && (
            <div
              className="rounded-2xl border p-4 flex items-center gap-3 text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <Loader2 className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
              <span>Consulting book passages and memory...</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border p-3.5 text-xs flex items-center justify-between gap-3"
              style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
            >
              <span>{error}</span>
              {lastFailedPrompt && (
                <button
                  type="button"
                  onClick={() => handleAsk(lastFailedPrompt)}
                  className="px-2.5 py-1 rounded-lg border font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  style={{ borderColor: 'var(--danger)' }}
                >
                  Retry
                </button>
              )}
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Selected Passage Context Banner */}
        {selectedPassage && (
          <div
            className="mx-4 mb-2 rounded-xl border px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs"
            style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border)' }}
          >
            <div className="min-w-0">
              <p className="font-medium" style={{ color: 'var(--accent-strong)' }}>
                Asking about selected passage
              </p>
              <p className="mt-0.5 italic line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                &ldquo;{selectedPassage}&rdquo;
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedPassage('');
                onClearInitialPassage();
              }}
              aria-label="Clear selected passage"
              className="p-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAsk(question);
          }}
          className="p-4 border-t flex items-center gap-2 shrink-0 pb-safe"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <label htmlFor="companion-input" className="sr-only">
            Ask a question about {book.title}
          </label>
          <input
            id="companion-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about a character, reference, or argument..."
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border text-sm focus:outline-none"
            style={{
              backgroundColor: 'var(--bg-main)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="submit"
            disabled={!question.trim() || sending}
            aria-label="Send question"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-white disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </form>
      </div>
    </div>
  );
};
