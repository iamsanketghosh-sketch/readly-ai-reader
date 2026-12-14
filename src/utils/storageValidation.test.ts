import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSafeId,
  sanitizeString,
  clampInt,
  computeProgressPercent,
  formatReadingDuration,
  isValidFirestoreId,
} from './storageValidation';

test('makeSafeId always produces valid Firestore IDs', () => {
  for (let i = 0; i < 10; i++) {
    const id = makeSafeId('book');
    assert.equal(isValidFirestoreId(id), true);
  }
  assert.equal(isValidFirestoreId('bad..id/slash'), false);
});

test('sanitizeString enforces blueprint maxLength', () => {
  assert.equal(sanitizeString('a'.repeat(500), 240).length, 240);
  assert.equal(sanitizeString(null, 50, 'default'), 'default');
});

test('computeProgressPercent and clampInt handle boundaries cleanly', () => {
  assert.equal(computeProgressPercent(1, 10), 10);
  assert.equal(computeProgressPercent(10, 10), 100);
  assert.equal(computeProgressPercent(1, 1), 100);
  assert.equal(clampInt(999, 1, 100, 1), 100);
  assert.equal(formatReadingDuration(45), '< 1 min');
  assert.equal(formatReadingDuration(125 * 60), '2h 5m');
});
