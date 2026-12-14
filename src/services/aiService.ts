import type { AnnotationIntensity, ContextNotes, ExploreResponse } from '../types/readly';
import { validateAnnotationFidelity } from '../utils/annotationParser';
import {
  isRetryableError,
  normalizeAnnotationPayload,
  parseApiJsonResponse,
  RetryableApiError,
} from '../utils/apiResponse';

export interface AnnotateResponse {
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
  fidelityScore: number;
}

export interface CompanionApiResponse {
  summary: string;
  fromBook: string;
  externalContext: string;
  interpretation: string;
  modelUsed: string;
}

export interface OcrApiResponse {
  extractedText: string;
  detectedTitle: string;
  detectedAuthor: string;
  confidence: string;
  modelUsed: string;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Operation cancelled.', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Operation cancelled.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function warmUpApiSession(signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!ct.includes('application/json')) return false;
    const data = (await res.json()) as { ok?: boolean };
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

async function postJsonOnce<T>(
  url: string,
  body: unknown,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 90_000;
  const timer = setTimeout(() => controller.abort(new Error('Request timed out.')), timeoutMs);

  const onExternalAbort = () => controller.abort(options?.signal?.reason);
  if (options?.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Operation cancelled.', 'AbortError');
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const rawText = await res.text();
    return parseApiJsonResponse<T>({
      rawText,
      status: res.status,
      ok: res.ok,
      contentType: res.headers.get('content-type'),
    });
  } catch (err) {
    if (options?.signal?.aborted) {
      throw new DOMException('Operation cancelled.', 'AbortError');
    }
    if (controller.signal.aborted) {
      throw new RetryableApiError('The AI service took too long to respond. Please retry.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

async function postJson<T>(
  url: string,
  body: unknown,
  options?: { signal?: AbortSignal; timeoutMs?: number; maxRetries?: number }
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 1;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await postJsonOnce<T>(url, body, options);
    } catch (err) {
      lastError = err;
      if (options?.signal?.aborted || !isRetryableError(err) || attempt === maxRetries) {
        throw err;
      }
      if (err instanceof RetryableApiError && err.needsSessionWarmup) {
        const sessionHealthy = await warmUpApiSession(options?.signal);
        if (!sessionHealthy && err.isSessionExpired) {
          throw err;
        }
      }
      await sleepWithSignal(450 * (attempt + 1), options?.signal);
    }
  }

  throw lastError;
}

export async function checkAiHealth(): Promise<{ ok: boolean; model: string; configured: boolean }> {
  const res = await fetch('/api/health', { cache: 'no-store', credentials: 'include' });
  if (!res.ok) {
    return { ok: false, model: 'unavailable', configured: false };
  }
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!ct.includes('application/json')) {
    return { ok: false, model: 'unavailable', configured: false };
  }
  return res.json();
}

export async function requestPageAnnotation(
  params: {
    bookTitle: string;
    author: string;
    pageNumber: number;
    totalPages: number;
    chapterTitle: string;
    pageText: string;
    previousPageText: string;
    intensity: AnnotationIntensity;
    bookMemorySummary: string;
  },
  options?: { signal?: AbortSignal }
): Promise<AnnotateResponse> {
  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const rawData = await postJsonOnce<Record<string, unknown>>('/api/ai/annotate', params, {
        signal: options?.signal,
        timeoutMs: 90_000,
      });
      const normalized = normalizeAnnotationPayload(rawData);
      const check = validateAnnotationFidelity(params.pageText, normalized.annotatedParagraphs);
      if (!check.valid) {
        throw new RetryableApiError(
          'The AI annotation altered too much of the original prose. Please regenerate to preserve the author’s exact wording.'
        );
      }
      return {
        ...normalized,
        fidelityScore: check.fidelityScore,
      };
    } catch (err) {
      lastError = err;
      if (options?.signal?.aborted || !isRetryableError(err) || attempt === maxAttempts - 1) {
        throw err;
      }
      if (err instanceof RetryableApiError && err.needsSessionWarmup) {
        const sessionHealthy = await warmUpApiSession(options?.signal);
        // If /api/health also returns HTML instead of JSON, background fetch cannot refresh the proxy cookie;
        // surface immediately so the reader can trigger a seamless top-level reconnect.
        if (!sessionHealthy && err.isSessionExpired) {
          throw err;
        }
      }
      await sleepWithSignal(600 * (attempt + 1), options?.signal);
    }
  }

  throw lastError;
}

export async function requestSelectionExplore(params: {
  bookTitle: string;
  author: string;
  action: 'explain' | 'context' | 'simplify';
  selectedText: string;
  surroundingText: string;
  pageNumber: number;
  chapterTitle: string;
  bookMemorySummary: string;
}): Promise<ExploreResponse> {
  return postJson<ExploreResponse>('/api/ai/explore', params);
}

export async function requestCompanionReply(params: {
  bookTitle: string;
  author: string;
  question: string;
  currentPage: number;
  totalPages: number;
  currentPageText: string;
  selectedPassage: string;
  retrievedChunks: Array<{ pageNumber: number; chapterTitle: string; excerpt: string }>;
  memorySummary: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  allowSpoilers: boolean;
}): Promise<CompanionApiResponse> {
  return postJson<CompanionApiResponse>('/api/ai/companion', params);
}

export async function requestImageOcr(
  params: {
    imageBase64: string;
    mimeType: string;
    pageHint?: string;
  },
  signal?: AbortSignal
): Promise<OcrApiResponse> {
  return postJson<OcrApiResponse>('/api/ai/ocr', params, { signal, timeoutMs: 60_000 });
}
