import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractReadableApiError,
  isRetryableError,
  isSessionExpiredError,
  normalizeAnnotationPayload,
  parseApiJsonResponse,
  RetryableApiError,
} from './apiResponse';

test('parseApiJsonResponse rejects HTTP 200 HTML or empty body as retryable instead of returning {}', () => {
  assert.throws(
    () =>
      parseApiJsonResponse({
        rawText: '<!DOCTYPE html><html><body>Auth refresh</body></html>',
        status: 200,
        ok: true,
        contentType: 'text/html; charset=utf-8',
      }),
    (err: unknown) =>
      err instanceof RetryableApiError &&
      err.needsSessionWarmup === true &&
      err.isSessionExpired === true &&
      isSessionExpiredError(err) === true &&
      isRetryableError(err) === true
  );

  assert.throws(
    () =>
      parseApiJsonResponse({
        rawText: '',
        status: 200,
        ok: true,
        contentType: 'application/json',
      }),
    (err: unknown) =>
      err instanceof RetryableApiError &&
      err.isSessionExpired === false &&
      isRetryableError(err) === true
  );
});

test('parseApiJsonResponse classifies 5xx as retryable, unwraps nested Gemini 503 JSON, and treats 400 as non-retryable', () => {
  assert.throws(
    () =>
      parseApiJsonResponse({
        rawText: JSON.stringify({ error: 'Upstream Gemini timeout' }),
        status: 502,
        ok: false,
        contentType: 'application/json',
      }),
    (err: unknown) =>
      err instanceof RetryableApiError &&
      err.message === 'Upstream Gemini timeout' &&
      isRetryableError(err) === true
  );

  assert.throws(
    () =>
      parseApiJsonResponse({
        rawText: JSON.stringify({
          error:
            '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}',
        }),
        status: 502,
        ok: false,
        contentType: 'application/json',
      }),
    (err: unknown) =>
      err instanceof RetryableApiError &&
      err.message.toLowerCase().includes('high demand') &&
      !err.message.includes('{"error"')
  );

  assert.throws(
    () =>
      parseApiJsonResponse({
        rawText: JSON.stringify({ error: 'Page text is required for annotation.' }),
        status: 400,
        ok: false,
        contentType: 'application/json',
      }),
    (err: unknown) =>
      err instanceof Error &&
      !(err instanceof RetryableApiError) &&
      err.message === 'Page text is required for annotation.' &&
      isRetryableError(err) === false
  );
});

test('extractReadableApiError converts raw Gemini JSON errors to user-friendly messages', () => {
  const friendly = extractReadableApiError(
    '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
  );
  assert.equal(friendly.includes('{'), false);
  assert.equal(friendly.toLowerCase().includes('retry'), true);
});

test('normalizeAnnotationPayload throws RetryableApiError when annotatedParagraphs is missing', () => {
  assert.throws(
    () => normalizeAnnotationPayload({}),
    (err: unknown) => err instanceof RetryableApiError && isRetryableError(err) === true
  );

  assert.throws(
    () => normalizeAnnotationPayload({ annotatedParagraphs: [] }),
    (err: unknown) => err instanceof RetryableApiError
  );

  const normalized = normalizeAnnotationPayload({
    annotatedParagraphs: ['Over the course of human evolution [gradual development over time].'],
    modelUsed: 'gemini-3.1-flash-lite',
  });
  assert.equal(normalized.annotatedParagraphs.length, 1);
  assert.deepEqual(normalized.memoryUpdate.people, []);
  assert.deepEqual(normalized.memoryUpdate.themes, []);
  assert.equal(normalized.contextNotes.whatHappened, '');
});

test('isRetryableError never retries AbortError', () => {
  const abortErr = new DOMException('Cancelled', 'AbortError');
  assert.equal(isRetryableError(abortErr), false);
  assert.equal(isRetryableError(new TypeError('Failed to fetch')), true);
});
