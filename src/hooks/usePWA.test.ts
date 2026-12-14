import test from 'node:test';
import assert from 'node:assert/strict';
import { detectIsEmbeddedFrame } from './usePWA';

test('detectIsEmbeddedFrame returns false for top-level window', () => {
  const win = {};
  assert.equal(detectIsEmbeddedFrame({ self: win, top: win }), false);
});

test('detectIsEmbeddedFrame returns true when self differs from top', () => {
  assert.equal(detectIsEmbeddedFrame({ self: {}, top: {} }), true);
});

test('detectIsEmbeddedFrame returns true when cross-origin top access throws', () => {
  const blocked = {
    get self() {
      return {};
    },
    get top() {
      throw new Error('Blocked a frame with origin from accessing a cross-origin frame');
    },
  };
  assert.equal(detectIsEmbeddedFrame(blocked), true);
});

test('detectIsEmbeddedFrame returns false when window is undefined', () => {
  assert.equal(detectIsEmbeddedFrame(undefined), false);
});
