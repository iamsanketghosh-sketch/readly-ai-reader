import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChapterIndex,
  combineChapterLabelAndName,
  extractChapterHeadingFromPageText,
  findChapterForPage,
  findSubchapterForPage,
  formatHierarchicalChapterTitle,
  isGenericChapterLabel,
  splitChapterDisplayTitle,
} from './chapterIndex';
import type { BookPage } from '../types/readly';

function makePage(pageNumber: number, chapterTitle: string, originalText: string): BookPage {
  return {
    id: `p_${pageNumber}`,
    userId: 'u1',
    bookId: 'b1',
    pageNumber,
    chapterTitle,
    sourceRef: `${chapterTitle} · Part ${pageNumber}`,
    originalText,
    wordCount: originalText.split(/\s+/).filter(Boolean).length,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

test('isGenericChapterLabel distinguishes bare chapter numbers from named chapters', () => {
  assert.equal(isGenericChapterLabel('Chapter 1'), true);
  assert.equal(isGenericChapterLabel('CHAPTER IV'), true);
  assert.equal(isGenericChapterLabel('Part 2'), true);
  assert.equal(isGenericChapterLabel('Page 14'), true);
  assert.equal(isGenericChapterLabel('Chapter 1: Happiness Revisited'), false);
  assert.equal(isGenericChapterLabel('The Anatomy of Consciousness'), false);
});

test('combineChapterLabelAndName and splitChapterDisplayTitle format cleanly without duplication', () => {
  assert.equal(
    combineChapterLabelAndName('CHAPTER 1', 'HAPPINESS REVISITED'),
    'Chapter 1: Happiness Revisited'
  );
  assert.equal(
    combineChapterLabelAndName('Chapter 2', 'Chapter 2: The Anatomy of Consciousness'),
    'Chapter 2: The Anatomy of Consciousness'
  );

  assert.deepEqual(splitChapterDisplayTitle('Chapter 1: Happiness Revisited'), {
    chapterLabel: 'Chapter 1',
    chapterName: 'Happiness Revisited',
  });
  assert.deepEqual(splitChapterDisplayTitle('Prologue'), {
    chapterLabel: '',
    chapterName: 'Prologue',
  });
});

test('buildChapterIndex groups multi-page chapters and enriches generic labels from page subtitles', () => {
  const pages: BookPage[] = [
    makePage(1, 'Chapter 1', 'Happiness Revisited\n\nOver the course of human evolution, groups developed myths.'),
    makePage(2, 'Chapter 1', 'Later on page two of the first chapter the argument continues.'),
    makePage(3, 'Chapter 1', 'Page three concludes chapter one.'),
    makePage(4, 'Chapter 2', 'THE ANATOMY OF CONSCIOUSNESS\n\nPsychic energy is limited and must be directed.'),
    makePage(5, 'Chapter 2', 'Consciousness orders experience through attention.'),
  ];

  const chapters = buildChapterIndex(pages);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].displayTitle, 'Chapter 1: Happiness Revisited');
  assert.equal(chapters[0].chapterLabel, 'Chapter 1');
  assert.equal(chapters[0].chapterName, 'Happiness Revisited');
  assert.equal(chapters[0].startPage, 1);
  assert.equal(chapters[0].endPage, 3);
  assert.equal(chapters[0].pageCount, 3);
  assert.equal(chapters[0].subchapters.length, 0);

  assert.equal(chapters[1].displayTitle, 'Chapter 2: The Anatomy of Consciousness');
  assert.equal(chapters[1].startPage, 4);
  assert.equal(chapters[1].endPage, 5);

  const current = findChapterForPage(chapters, 4);
  assert.equal(current?.chapterName, 'The Anatomy of Consciousness');
});

test('buildChapterIndex enriches generic legacy chapter labels from front-matter Contents page', () => {
  const pages: BookPage[] = [
    makePage(
      1,
      'Contents',
      'Contents\n\n1. Happiness Revisited 1\n2. The Anatomy of Consciousness 23\n3. Enjoyment and the Quality of Life 43'
    ),
    makePage(2, 'Chapter 1', 'Over the course of human evolution, as each group became aware of its isolation, it developed myths.'),
    makePage(3, 'Chapter 1', 'Continuation of chapter one.'),
    makePage(4, 'Chapter 2', 'The optimal state of inner experience is one in which there is order in consciousness.'),
  ];

  const chapters = buildChapterIndex(pages);
  assert.equal(chapters.length, 3);
  assert.equal(chapters[1].displayTitle, 'Chapter 1: Happiness Revisited');
  assert.equal(chapters[2].displayTitle, 'Chapter 2: The Anatomy of Consciousness');
});

test('buildChapterIndex groups PDF pages with fallback "Page N" labels under detected chapters', () => {
  const pages: BookPage[] = [
    makePage(1, 'Page 1', 'Introduction\n\nThis book explores optimal experience.'),
    makePage(2, 'Page 2', 'Continuing the introductory overview of the research.'),
    makePage(3, 'Page 3', 'Chapter 1\n\nHappiness Revisited\n\nOver the course of human evolution...'),
    makePage(4, 'Page 4', 'Further discussion in chapter one.'),
    makePage(5, 'Page 5', 'Chapter 2: The Anatomy of Consciousness\n\nAttention shapes the self.'),
  ];

  const chapters = buildChapterIndex(pages);
  assert.equal(chapters.length, 3);
  assert.equal(chapters[0].displayTitle, 'Introduction');
  assert.equal(chapters[0].startPage, 1);
  assert.equal(chapters[0].endPage, 2);
  assert.equal(chapters[1].displayTitle, 'Chapter 1: Happiness Revisited');
  assert.equal(chapters[1].startPage, 3);
  assert.equal(chapters[1].endPage, 4);
  assert.equal(chapters[2].displayTitle, 'Chapter 2: The Anatomy of Consciousness');
  assert.equal(chapters[2].startPage, 5);
});

test('buildChapterIndex nests topics under parent chapters for legacy flat books (Chapter 1 -> Topic A/B/C)', () => {
  const pages: BookPage[] = [
    makePage(1, 'Introduction', 'Overview of the entire book.'),
    makePage(2, 'Chapter 1: Foundations of Focus', 'Opening thoughts of chapter one.'),
    makePage(3, 'Topic A: Deep Attention', 'First topic inside chapter one.'),
    makePage(4, 'Topic A: Deep Attention', 'Second page of topic A.'),
    makePage(5, 'Topic B: Cognitive Load', 'Second topic inside chapter one.'),
    makePage(6, 'Topic C: Flow Triggers', 'Third topic inside chapter one.'),
    makePage(7, 'Chapter 2: Building Habits', 'Opening thoughts of chapter two.'),
    makePage(8, 'Topic D: Cue Design', 'First topic inside chapter two.'),
    makePage(9, 'Topic E: Feedback Loops', 'Second topic inside chapter two.'),
    makePage(10, 'Conclusion', 'Final wrap-up section.'),
  ];

  const chapters = buildChapterIndex(pages);
  // Top-level chapters ONLY: Introduction, Chapter 1, Chapter 2, Conclusion
  assert.equal(chapters.length, 4);
  assert.equal(chapters[0].displayTitle, 'Introduction');
  assert.equal(chapters[0].subchapters.length, 0);

  assert.equal(chapters[1].displayTitle, 'Chapter 1: Foundations of Focus');
  assert.equal(chapters[1].startPage, 2);
  assert.equal(chapters[1].endPage, 6);
  assert.equal(chapters[1].pageCount, 5);
  assert.equal(chapters[1].subchapters.length, 3);
  assert.equal(chapters[1].subchapters[0].title, 'Topic A: Deep Attention');
  assert.equal(chapters[1].subchapters[0].startPage, 3);
  assert.equal(chapters[1].subchapters[0].endPage, 4);
  assert.equal(chapters[1].subchapters[1].title, 'Topic B: Cognitive Load');
  assert.equal(chapters[1].subchapters[1].startPage, 5);
  assert.equal(chapters[1].subchapters[2].title, 'Topic C: Flow Triggers');
  assert.equal(chapters[1].subchapters[2].startPage, 6);

  assert.equal(chapters[2].displayTitle, 'Chapter 2: Building Habits');
  assert.equal(chapters[2].startPage, 7);
  assert.equal(chapters[2].endPage, 9);
  assert.equal(chapters[2].subchapters.length, 2);
  assert.equal(chapters[2].subchapters[0].title, 'Topic D: Cue Design');
  assert.equal(chapters[2].subchapters[1].title, 'Topic E: Feedback Loops');

  assert.equal(chapters[3].displayTitle, 'Conclusion');
  assert.equal(chapters[3].startPage, 10);

  const activeCh = findChapterForPage(chapters, 5);
  assert.equal(activeCh?.id, chapters[1].id);
  const activeSub = findSubchapterForPage(activeCh, 5);
  assert.equal(activeSub?.title, 'Topic B: Cognitive Load');
});

test('buildChapterIndex handles explicit hierarchical EPUB/PDF delimiters and decimal subsections', () => {
  const pages: BookPage[] = [
    makePage(1, 'Chapter 1: Systems', 'Intro to systems.'),
    makePage(2, formatHierarchicalChapterTitle('Chapter 1: Systems', 'Topic A'), 'Inside topic A.'),
    makePage(3, formatHierarchicalChapterTitle('Chapter 1: Systems', 'Topic B'), 'Inside topic B.'),
    makePage(4, 'Chapter 2: Networks', 'Intro to networks.'),
    makePage(5, '2.1 Topology', 'Subheading with decimal numbering.'),
    makePage(6, '2.2 Latency', 'Second decimal subheading.'),
  ];

  const chapters = buildChapterIndex(pages);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].subchapters.map((s) => s.title).join(','), 'Topic A,Topic B');
  assert.equal(chapters[0].startPage, 1);
  assert.equal(chapters[0].endPage, 3);
  assert.equal(chapters[1].subchapters.map((s) => s.title).join(','), '2.1 Topology,2.2 Latency');
  assert.equal(chapters[1].startPage, 4);
  assert.equal(chapters[1].endPage, 6);
});

test('buildChapterIndex keeps unnumbered essay-style chapters separate when no explicit chapter markers exist', () => {
  const pages: BookPage[] = [
    makePage(1, 'The Origins of Flow', 'First essay body.'),
    makePage(2, 'The Body in Flow', 'Second essay body.'),
    makePage(3, 'The Flow of Thought', 'Third essay body.'),
  ];

  const chapters = buildChapterIndex(pages);
  assert.equal(chapters.length, 3);
  assert.equal(chapters[0].subchapters.length, 0);
  assert.equal(chapters[1].subchapters.length, 0);
  assert.equal(chapters[2].subchapters.length, 0);
});

test('extractChapterHeadingFromPageText handles split number + subtitle headings', () => {
  assert.equal(
    extractChapterHeadingFromPageText('Chapter 3\nEnjoyment and the Quality of Life\nPeople often confuse pleasure with enjoyment.'),
    'Chapter 3: Enjoyment and the Quality of Life'
  );
  assert.equal(
    extractChapterHeadingFromPageText('4\nTHE CONDITIONS OF FLOW\nFlow occurs when challenge meets skill.'),
    'Chapter 4: The Conditions of Flow'
  );
});
