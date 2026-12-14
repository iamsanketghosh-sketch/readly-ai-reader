export const ALLOWED_OCR_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

// ~18 MB base64 string cap (well under Express 25mb JSON body limit)
export const MAX_OCR_IMAGE_BASE64_LENGTH = 18_000_000;

export interface SanitizedChunk {
  pageNumber: number;
  chapterTitle: string;
  excerpt: string;
}

export interface SanitizedHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export function sanitizeRetrievedChunks(raw: unknown): SanitizedChunk[] {
  if (!Array.isArray(raw)) return [];
  const result: SanitizedChunk[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const excerpt = typeof rec.excerpt === 'string' ? rec.excerpt.trim().slice(0, 1800) : '';
    if (!excerpt) continue;
    const rawPage = Number(rec.pageNumber);
    const pageNumber = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const chapterTitle = typeof rec.chapterTitle === 'string' ? rec.chapterTitle.trim().slice(0, 200) : '';
    result.push({ pageNumber, chapterTitle, excerpt });
    if (result.length >= 8) break;
  }
  return result;
}

export function sanitizeCompanionHistory(raw: unknown): SanitizedHistoryMessage[] {
  if (!Array.isArray(raw)) return [];
  const result: SanitizedHistoryMessage[] = [];
  for (const item of raw.slice(-20)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role === 'user' || rec.role === 'assistant' ? rec.role : null;
    const content = typeof rec.content === 'string' ? rec.content.trim().slice(0, 2500) : '';
    if (!role || !content) continue;
    result.push({ role, content });
  }
  return result.slice(-10);
}

export function validateOcrPayload(
  imageBase64: unknown,
  mimeType: unknown
): { ok: true; imageBase64: string; mimeType: string } | { ok: false; error: string } {
  if (!imageBase64 || typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    return { ok: false, error: 'Image payload is required for OCR.' };
  }
  if (imageBase64.length > MAX_OCR_IMAGE_BASE64_LENGTH) {
    return { ok: false, error: 'Image is too large for OCR. Please upload a smaller page photo.' };
  }

  const normalizedMime =
    typeof mimeType === 'string' && mimeType.trim()
      ? mimeType.trim().toLowerCase()
      : 'image/jpeg';

  if (!ALLOWED_OCR_MIME_TYPES.has(normalizedMime)) {
    return {
      ok: false,
      error: 'Unsupported image format. Please use JPEG, PNG, WebP, or GIF.',
    };
  }

  return { ok: true, imageBase64, mimeType: normalizedMime };
}
