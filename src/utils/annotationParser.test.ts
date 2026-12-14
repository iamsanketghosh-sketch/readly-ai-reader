import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHighlightsToAnnotatedSegments,
  cleanSelectionText,
  parseAnnotatedParagraph,
  stripInlineAnnotations,
  validateAnnotationFidelity,
  startsMidSentence,
  splitIntoParagraphs,
  cleanWordToken,
  extractAnnotatedTermBeforeBracket,
  splitParagraphWithHighlights,
} from './annotationParser';

test('parseAnnotatedParagraph splits prose and inline [explanation] segments cleanly', () => {
  const input = 'He was a formidable [extremely powerful and difficult to defeat] opponent in the Senate [upper legislative chamber].';
  const segments = parseAnnotatedParagraph(input);

  assert.equal(segments.length, 5);
  assert.deepEqual(segments[0], { type: 'text', content: 'He was a formidable ' });
  assert.deepEqual(segments[1], { type: 'annotation', content: 'extremely powerful and difficult to defeat' });
  assert.deepEqual(segments[2], { type: 'text', content: ' opponent in the Senate ' });
  assert.deepEqual(segments[3], { type: 'annotation', content: 'upper legislative chamber' });
  assert.deepEqual(segments[4], { type: 'text', content: '.' });
});

test('stripInlineAnnotations recovers original sentence text', () => {
  const annotated = 'The dialectic [method of examining opposing ideas to reach truth] shaped Hegel’s legacy.';
  assert.equal(stripInlineAnnotations(annotated), 'The dialectic shaped Hegel’s legacy.');
});

test('validateAnnotationFidelity accepts faithful inline annotations and rejects rewritten prose', () => {
  const original = 'The Treaty of Westphalia established the principle of territorial sovereignty across Europe.';
  const faithful = [
    'The Treaty of Westphalia [1648 peace agreements ending the Thirty Years War] established the principle of territorial sovereignty [exclusive authority of a state over its land] across Europe.',
  ];
  const rewritten = ['Completely unrelated summary talking about modern economics instead.'];

  const good = validateAnnotationFidelity(original, faithful);
  assert.equal(good.valid, true);
  assert.equal(good.annotationCount, 2);
  assert.ok(good.fidelityScore >= 0.95);

  const bad = validateAnnotationFidelity(original, rewritten);
  assert.equal(bad.valid, false);

  const missing = validateAnnotationFidelity(original, undefined);
  assert.equal(missing.valid, false);
  assert.equal(missing.fidelityScore, 0);

  const nullish = validateAnnotationFidelity(original, null);
  assert.equal(nullish.valid, false);
});

test('startsMidSentence detects continuation pages accurately', () => {
  assert.equal(startsMidSentence('and therefore the council voted to adjourn.'), true);
  assert.equal(startsMidSentence(', though she hesitated before answering.'), true);
  assert.equal(startsMidSentence('Chapter One begins in winter.'), false);
});

test('splitIntoParagraphs cleans line breaks and collapses empty gaps', () => {
  const raw = 'First paragraph\nwith soft wrap.\n\n\nSecond paragraph here.\r\n\r\nThird.';
  assert.deepEqual(splitIntoParagraphs(raw), [
    'First paragraph with soft wrap.',
    'Second paragraph here.',
    'Third.',
  ]);
});

test('cleanWordToken strips outer punctuation while preserving apostrophes and hyphens', () => {
  assert.equal(cleanWordToken('“formidable,”'), 'formidable');
  assert.equal(cleanWordToken("self-protection."), 'self-protection');
  assert.equal(cleanWordToken("Hegel’s,"), "Hegel’s");
  assert.equal(cleanWordToken('—'), '');
});

test('extractAnnotatedTermBeforeBracket resolves single words and multi-word proper nouns cleanly', () => {
  assert.equal(
    extractAnnotatedTermBeforeBracket('He was a formidable ', 'extremely powerful'),
    'formidable'
  );
  assert.equal(
    extractAnnotatedTermBeforeBracket('The Treaty of Westphalia ', '1648 peace agreements'),
    'Treaty of Westphalia'
  );
  assert.equal(
    extractAnnotatedTermBeforeBracket('In Florence, Cesare Borgia ', 'Renaissance statesman'),
    'Cesare Borgia'
  );
  assert.equal(
    extractAnnotatedTermBeforeBracket('opponent in the Senate ', 'upper legislative chamber'),
    'Senate'
  );
  assert.equal(
    extractAnnotatedTermBeforeBracket('', 'fallback gloss'),
    'fallback gloss'
  );
});

test('splitParagraphWithHighlights splits multiple non-overlapping and overlapping highlights cleanly', () => {
  const para = 'All states and dominions are either republics or principalities.';
  const chunks = splitParagraphWithHighlights(para, ['dominions', 'republics or principalities']);
  assert.deepEqual(chunks, [
    { text: 'All states and ', highlighted: false },
    { text: 'dominions', highlighted: true },
    { text: ' are either ', highlighted: false },
    { text: 'republics or principalities', highlighted: true },
    { text: '.', highlighted: false },
  ]);
});

test('splitParagraphWithHighlights respects word boundaries for single-word highlights', () => {
  const para = 'Flow brings clarity without overflow of anxiety.';
  const chunks = splitParagraphWithHighlights(para, ['flow']);
  assert.deepEqual(chunks, [
    { text: 'Flow', highlighted: true },
    { text: ' brings clarity without overflow of anxiety.', highlighted: false },
  ]);
});

test('applyHighlightsToAnnotatedSegments highlights phrases spanning across inline [annotations]', () => {
  const annotated =
    'Over the course of human evolution [gradual development], as each group became aware of precariousness [fragility] in survival.';
  const segments = parseAnnotatedParagraph(annotated);
  const highlighted = applyHighlightsToAnnotatedSegments(segments, [
    'human evolution, as each group',
  ]);

  // First prose segment should highlight "human evolution "
  assert.equal(highlighted[0].type, 'text');
  assert.deepEqual(highlighted[0].chunks, [
    { text: 'Over the course of ', highlighted: false },
    { text: 'human evolution ', highlighted: true },
  ]);
  // Annotation segment stays untouched
  assert.equal(highlighted[1].type, 'annotation');
  // Next prose segment should highlight ", as each group"
  assert.equal(highlighted[2].type, 'text');
  assert.deepEqual(highlighted[2].chunks, [
    { text: ', as each group', highlighted: true },
    { text: ' became aware of precariousness ', highlighted: false },
  ]);
});

test('cleanSelectionText preserves paragraph breaks and strips complete or partial inline annotations', () => {
  const raw = 'First paragraph with isolation [being alone] and\n\npartial] second paragraph about myths [old stories].';
  assert.equal(
    cleanSelectionText(raw, true),
    'First paragraph with isolation and\n\nsecond paragraph about myths.'
  );
  assert.equal(
    cleanSelectionText('Line one.\n\nLine two.', false),
    'Line one.\n\nLine two.'
  );
});

test('splitParagraphWithHighlights highlights long 5+ line passages spanning quotes, dashes, and multiple paragraphs', () => {
  const para1 =
    'Over the course of human evolution, as each group of people became gradually aware of the enormity of its isolation in the cosmos—and of the precariousness of its hold on survival—it developed myths and beliefs to transform the random, crushing forces of the universe into manageable patterns.';
  const para2 =
    '“Every culture,” the author observes, builds protective rituals so that attention can remain ordered rather than fractured by fear.';

  const multiParaHighlight = `${para1}\n\n${para2}`;
  const chunks1 = splitParagraphWithHighlights(para1, [multiParaHighlight]);
  const chunks2 = splitParagraphWithHighlights(para2, [multiParaHighlight]);

  assert.deepEqual(chunks1, [{ text: para1, highlighted: true }]);
  assert.deepEqual(chunks2, [{ text: para2, highlighted: true }]);

  // Also test when newlines were flattened between paragraphs
  const flattened = `${para1} ${para2}`;
  const flatChunks1 = splitParagraphWithHighlights(para1, [flattened]);
  const flatChunks2 = splitParagraphWithHighlights(para2, [flattened]);
  assert.equal(flatChunks1.some((c) => c.highlighted && c.text.includes('enormity')), true);
  assert.equal(flatChunks2.some((c) => c.highlighted && c.text.includes('protective rituals')), true);
});

