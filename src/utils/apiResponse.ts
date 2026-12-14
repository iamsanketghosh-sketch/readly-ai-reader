import type { ContextNotes } from '../types/readly';

export class RetryableApiError extends Error {
  readonly retryable = true;
  readonly status?: number;
  readonly needsSessionWarmup: boolean;
  readonly isSessionExpired: boolean;

  constructor(
    message: string,
    options?: { status?: number; needsSessionWarmup?: boolean; isSessionExpired?: boolean }
  ) {
    super(message);
    this.name = 'RetryableApiError';
    this.status = options?.status;
    this.needsSessionWarmup = Boolean(options?.needsSessionWarmup);
    this.isSessionExpired = Boolean(options?.isSessionExpired);
  }
}

export function isSessionExpiredError(err: unknown): boolean {
  return err instanceof RetryableApiError && err.isSessionExpired;
}

/**
 * Unwraps nested upstream JSON error strings (e.g. raw Gemini 503 payloads) into clean,
 * readable prose for the reader UI.
 */
export function extractReadableApiError(rawMessage: string): string {
  let msg = (rawMessage ?? '').trim();
  if (!msg) return 'The AI service is temporarily unavailable. Please tap Retry in a moment.';

  if (msg.startsWith('{') && msg.endsWith('}')) {
    try {
      const nested = JSON.parse(msg) as Record<string, unknown>;
      const innerErr =
        nested.error && typeof nested.error === 'object'
          ? (nested.error as Record<string, unknown>)
          : nested;
      if (typeof innerErr.message === 'string' && innerErr.message.trim()) {
        msg = innerErr.message.trim();
      }
    } catch {
      // Leave msg as-is if not valid JSON
    }
  }

  const lower = msg.toLowerCase();
  if (lower.includes('high demand') || lower.includes('unavailable') || lower.includes('503')) {
    return 'The AI model is temporarily busy due to high demand. Please tap Retry in a few seconds.';
  }
  if (lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('429')) {
    return 'AI request limit reached for the moment. Please wait a few seconds and tap Retry.';
  }
  return msg;
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

export function isRetryableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return false;
  if (err instanceof RetryableApiError) return true;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return false;
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('network request failed') ||
      msg.includes('took too long') ||
      msg.includes('unexpected non-json') ||
      msg.includes('empty response') ||
      msg.includes('temporarily unavailable')
    );
  }
  return false;
}

/**
 * Strictly parses a fetch response body as a JSON object.
 * Never silently falls back to `{}` on HTTP 200 HTML/empty/truncated responses
 * (such as mobile proxy redirects or cold-start interstitials); instead throws a
 * RetryableApiError so the client can warm up, reconnect, and retry transparently.
 */
export function parseApiJsonResponse<T>(params: {
  rawText: string;
  status: number;
  ok: boolean;
  contentType?: string | null;
}): T {
  const { rawText, status, ok, contentType } = params;
  const trimmed = (rawText ?? '').trim();

  let parsed: unknown = null;
  let parseSucceeded = false;
  if (trimmed.length > 0) {
    try {
      parsed = JSON.parse(trimmed);
      parseSucceeded = true;
    } catch {
      parseSucceeded = false;
    }
  }

  const parsedObj =
    parseSucceeded && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  if (!ok) {
    const rawServerError =
      typeof parsedObj?.error === 'string' && parsedObj.error.trim()
        ? parsedObj.error.trim()
        : `Request failed (${status})`;
    const serverError = extractReadableApiError(rawServerError);
    if (RETRYABLE_HTTP_STATUSES.has(status)) {
      throw new RetryableApiError(serverError, {
        status,
        needsSessionWarmup: status === 502 || status === 503 || status === 504,
      });
    }
    throw new Error(serverError);
  }

  if (!parsedObj) {
    const looksLikeHtml =
      (contentType ?? '').toLowerCase().includes('text/html') ||
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<HTML');
    throw new RetryableApiError(
      looksLikeHtml
        ? 'Your reading session expired while the app was idle. Tap Reconnect to refresh and annotate this page.'
        : 'Received an empty response from the AI service. Please tap Retry.',
      { status, needsSessionWarmup: true, isSessionExpired: looksLikeHtml }
    );
  }

  return parsedObj as T;
}

export interface NormalizedAnnotationPayload {
  reconstructedOpening: string;
  annotatedParagraphs: string[];
  contextNotes: ContextNotes;
  memoryUpdate: {
    chapterSummary: string;
    people: Array<{ name: string; role: string; relationships: string; actions: string }>;
    concepts: Array<{ term: string; category: string; summary: string }>;
    themes: string[];
    chronologyEvent: string;
  };
  modelUsed: string;
}

/**
 * Validates and normalizes the raw JSON object returned by POST /api/ai/annotate.
 * Throws a RetryableApiError if `annotatedParagraphs` is missing or empty rather than
 * letting downstream code crash with `Cannot read properties of undefined (reading 'map')`.
 */
export function normalizeAnnotationPayload(raw: unknown): NormalizedAnnotationPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RetryableApiError('The AI service returned an incomplete annotation response.');
  }

  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.annotatedParagraphs)) {
    throw new RetryableApiError('The AI service returned an incomplete annotation response.', {
      needsSessionWarmup: true,
    });
  }

  const annotatedParagraphs = rec.annotatedParagraphs
    .map((p) => (typeof p === 'string' ? p : String(p ?? '')).trim())
    .filter((p) => p.length > 0);

  if (annotatedParagraphs.length === 0) {
    throw new RetryableApiError('The AI service returned empty annotated paragraphs.');
  }

  const rawNotes =
    rec.contextNotes && typeof rec.contextNotes === 'object' && !Array.isArray(rec.contextNotes)
      ? (rec.contextNotes as Record<string, unknown>)
      : {};

  const rawMemory =
    rec.memoryUpdate && typeof rec.memoryUpdate === 'object' && !Array.isArray(rec.memoryUpdate)
      ? (rec.memoryUpdate as Record<string, unknown>)
      : {};

  const people = Array.isArray(rawMemory.people)
    ? rawMemory.people
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          name: String(item.name ?? ''),
          role: String(item.role ?? ''),
          relationships: String(item.relationships ?? ''),
          actions: String(item.actions ?? ''),
        }))
    : [];

  const concepts = Array.isArray(rawMemory.concepts)
    ? rawMemory.concepts
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          term: String(item.term ?? ''),
          category: String(item.category ?? 'Concept'),
          summary: String(item.summary ?? ''),
        }))
    : [];

  const themes = Array.isArray(rawMemory.themes)
    ? rawMemory.themes.map((t) => String(t ?? '').trim()).filter(Boolean)
    : [];

  return {
    reconstructedOpening: typeof rec.reconstructedOpening === 'string' ? rec.reconstructedOpening : '',
    annotatedParagraphs,
    contextNotes: {
      whatHappened: String(rawNotes.whatHappened ?? ''),
      whyItMatters: String(rawNotes.whyItMatters ?? ''),
      characterAndThemes: String(rawNotes.characterAndThemes ?? ''),
      historicalContext: String(rawNotes.historicalContext ?? ''),
      connectionToPrevious: String(rawNotes.connectionToPrevious ?? ''),
    },
    memoryUpdate: {
      chapterSummary: String(rawMemory.chapterSummary ?? ''),
      people,
      concepts,
      themes,
      chronologyEvent: String(rawMemory.chronologyEvent ?? ''),
    },
    modelUsed: typeof rec.modelUsed === 'string' && rec.modelUsed ? rec.modelUsed : 'gemini',
  };
}
