import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildParagraphWordRange,
  extractSentenceAtWord,
  extractTextBetweenWordAnchors,
  isWordInAnchorRange,
  tokenizeWordsWithRanges,
} from './selectionHelpers';

test('tokenizeWordsWithRanges indexes words while skipping pure punctuation tokens', () => {
  const words = tokenizeWordsWithRanges('Over — the course, of evolution.');
  assert.deepEqual(
    words.map((w) => [w.wordIndex, w.clean]),
    [
      [0, 'Over'],
      [1, 'the'],
      [2, 'course'],
      [3, 'of'],
      [4, 'evolution'],
    ]
  );
});

test('extractTextBetweenWordAnchors extracts partial phrases forward, backward, and across paragraphs', () => {
  const paragraphs = [
    'Over the course of human evolution, groups developed myths to survive.',
    'Psychic entropy occurs whenever information conflicts with existing intentions.',
  ];

  const forward = extractTextBetweenWordAnchors(
    paragraphs,
    { paragraphIndex: 0, wordIndex: 2 },
    { paragraphIndex: 0, wordIndex: 5 }
  );
  assert.equal(forward.text, 'course of human evolution');

  const backward = extractTextBetweenWordAnchors(
    paragraphs,
    { paragraphIndex: 0, wordIndex: 5 },
    { paragraphIndex: 0, wordIndex: 2 }
  );
  assert.equal(backward.text, 'course of human evolution');
  assert.equal(isWordInAnchorRange(0, 3, backward.range), true);
  assert.equal(isWordInAnchorRange(0, 6, backward.range), false);

  const multiPara = extractTextBetweenWordAnchors(
    paragraphs,
    { paragraphIndex: 0, wordIndex: 8 },
    { paragraphIndex: 1, wordIndex: 2 }
  );
  assert.equal(multiPara.text, 'myths to survive.\n\nPsychic entropy occurs');
});

test('extractSentenceAtWord finds exact sentence bounds and handles abbreviations cleanly', () => {
  const para =
    'Dr. Csikszentmihalyi studied optimal experience in depth. Psychic entropy disrupts consciousness! Does flow restore order?';

  const first = extractSentenceAtWord(para, 0, 3);
  assert.equal(first.text, 'Dr. Csikszentmihalyi studied optimal experience in depth.');

  const second = extractSentenceAtWord(para, 0, 9);
  assert.equal(second.text, 'Psychic entropy disrupts consciousness!');

  const third = extractSentenceAtWord(para, 0, 12);
  assert.equal(third.text, 'Does flow restore order?');
});

test('buildParagraphWordRange spans every word in the paragraph', () => {
  const para = 'Order in consciousness creates optimal experience.';
  const range = buildParagraphWordRange(para, 2);
  assert.deepEqual(range, {
    start: { paragraphIndex: 2, wordIndex: 0 },
    end: { paragraphIndex: 2, wordIndex: 5 },
  });
});
