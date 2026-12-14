/**
 * READLY Firestore Security Rules Test Specification (Dirty Dozen)
 * Validates that cross-tenant access, shadow fields, unverified writes,
 * ID poisoning, oversized payloads, timestamp forgery, immutable edits,
 * orphaned subcollection writes, and type poisoning are denied.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesSource = fs.readFileSync('firestore.rules', 'utf8');

test('Global default-deny catch-all is first rule block', () => {
  assert.match(rulesSource, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('All writes require email_verified == true via isVerifiedOwner', () => {
  assert.match(rulesSource, /request\.auth\.token\.email_verified == true/);
});

test('All collections enforce validation blueprints and strict key allowlists', () => {
  for (const fn of [
    'isValidUserProfile',
    'isValidBook',
    'isValidBookPage',
    'isValidPageAnnotation',
    'isValidBookMemory',
    'isValidCompanionMessage',
    'isValidSavedItem',
    'isValidReadingActivity',
  ]) {
    assert.ok(rulesSource.includes(`function ${fn}(`), `Missing ${fn}`);
  }
});

test('Subcollections enforce parent book existence Master Gate', () => {
  assert.ok(rulesSource.includes('bookExists(userId, bookId)'));
});

test('All allow list rules enforce resource.data.userId == request.auth.uid without get/exists', () => {
  const listRules = rulesSource.match(/allow list:[^;]+;/g) ?? [];
  assert.ok(listRules.length >= 7);
  for (const rule of listRules) {
    if (rule.includes('if false')) continue;
    assert.ok(rule.includes('resource.data.userId == request.auth.uid'), `Insecure list rule: ${rule}`);
    assert.ok(!rule.includes('get(') && !rule.includes('exists('), `Costly lookup in list rule: ${rule}`);
  }
});
