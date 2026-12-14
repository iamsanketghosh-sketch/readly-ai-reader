import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeCompanionHistory,
  sanitizeRetrievedChunks,
  validateOcrPayload,
  MAX_OCR_IMAGE_BASE64_LENGTH,
} from './requestValidation';

test('sanitizeRetrievedChunks drops malformed items and caps count/fields', () => {
  const input = [
    null,
    'not-an-object',
    { pageNumber: 2, chapterTitle: 'Ch 1', excerpt: '   ' },
    { pageNumber: -5, chapterTitle: 'Ch 2', excerpt: 'Valid excerpt one' },
    { pageNumber: 4.9, chapterTitle: 'Ch 3', excerpt: 'Valid excerpt two' },
    ...Array.from({ length: 12 }, (_, i) => ({
      pageNumber: i + 5,
      chapterTitle: `Ch ${i + 4}`,
      excerpt: `Chunk ${i}`,
    })),
  ];

  const out = sanitizeRetrievedChunks(input);
  assert.equal(out.length, 8);
  assert.equal(out[0].pageNumber, 1);
  assert.equal(out[0].excerpt, 'Valid excerpt one');
  assert.equal(out[1].pageNumber, 4);
  assert.equal(out[1].excerpt, 'Valid excerpt two');
});

test('sanitizeCompanionHistory keeps only valid roles and non-empty messages capped at 10', () => {
  const input = [
    { role: 'system', content: 'should be stripped' },
    { role: 'user', content: '   ' },
    ...Array.from({ length: 14 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Turn ${i + 1}`,
    })),
  ];

  const out = sanitizeCompanionHistory(input);
  assert.equal(out.length, 10);
  assert.equal(out[0].content, 'Turn 5');
  assert.equal(out[9].content, 'Turn 14');
});

test('validateOcrPayload enforces mimeType allowlist and size limit', () => {
  assert.equal(validateOcrPayload('', 'image/jpeg').ok, false);
  assert.equal(validateOcrPayload('abc', 'image/svg+xml').ok, false);
  assert.equal(validateOcrPayload('abc', 'application/pdf').ok, false);
  assert.equal(
    validateOcrPayload('a'.repeat(MAX_OCR_IMAGE_BASE64_LENGTH + 1), 'image/png').ok,
    false
  );

  const valid = validateOcrPayload('data:image/png;base64,iVBORw0KGgo=', 'IMAGE/PNG');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.mimeType, 'image/png');
  }

  const defaulted = validateOcrPayload('abc123', undefined);
  assert.equal(defaulted.ok, true);
  if (defaulted.ok) {
    assert.equal(defaulted.mimeType, 'image/jpeg');
  }
});
