export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function makeSafeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'id';
  return `${cleanPrefix}_${rand}`.slice(0, 128);
}

export function sanitizeString(value: unknown, maxLength: number, fallback = ''): string {
  const raw = typeof value === 'string' ? value : fallback;
  return raw.slice(0, maxLength);
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(value, min, max, fallback));
}

export function computeProgressPercent(currentPage: number, totalPages: number): number {
  if (totalPages <= 0) return 0;
  if (totalPages === 1) return currentPage >= 1 ? 100 : 0;
  const pct = Math.round((Math.min(currentPage, totalPages) / totalPages) * 100);
  return Math.min(100, Math.max(0, pct));
}

export function formatReadingDuration(totalSeconds: number): string {
  const mins = Math.floor(Math.max(0, totalSeconds) / 60);
  if (mins < 1) return '< 1 min';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

export function isValidFirestoreId(id: string): boolean {
  return ID_PATTERN.test(id);
}
