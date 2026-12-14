export type AppTab = 'home' | 'library' | 'read' | 'saved' | 'profile';

export type ReadingTheme = 'warm' | 'light' | 'dark';
export type ReaderFontFamily = 'lora' | 'source-serif' | 'jakarta' | 'georgia';
export type ReaderMode = 'original' | 'annotated';
export type AnnotationIntensity = 'light' | 'standard' | 'comprehensive';
export type BookSourceType = 'pdf' | 'epub' | 'images';
export type BookStatus = 'reading' | 'completed' | 'want_to_read';
export type SavedItemType = 'bookmark' | 'highlight' | 'note' | 'explanation';
export type ActivityAction = 'imported' | 'read' | 'completed' | 'annotated' | 'saved';

export interface ReaderSettings {
  theme: ReadingTheme;
  fontSize: number;
  fontFamily: ReaderFontFamily;
  lineHeight: number;
  paragraphSpacing: number;
  annotationIntensity: AnnotationIntensity;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'warm',
  fontSize: 18,
  fontFamily: 'lora',
  lineHeight: 1.75,
  paragraphSpacing: 20,
  annotationIntensity: 'comprehensive',
};

export interface Book {
  id: string;
  userId: string;
  title: string;
  author: string;
  sourceType: BookSourceType;
  sourceFileName: string;
  status: BookStatus;
  totalPages: number;
  currentPage: number;
  progressPercent: number;
  chapterCount: number;
  readingTimeSeconds: number;
  coverDataUrl: string;
  lastOpenedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookPage {
  id: string;
  userId: string;
  bookId: string;
  pageNumber: number;
  chapterTitle: string;
  sourceRef: string;
  originalText: string;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ContextNotes {
  whatHappened: string;
  whyItMatters: string;
  characterAndThemes: string;
  historicalContext: string;
  connectionToPrevious: string;
}

export interface PageAnnotation {
  id: string;
  userId: string;
  bookId: string;
  pageNumber: number;
  intensity: AnnotationIntensity;
  reconstructedOpening: string;
  annotatedParagraphs: string[];
  contextNotes: ContextNotes;
  modelUsed: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryChapter {
  chapterTitle: string;
  startPage: number;
  summary: string;
}

export interface MemoryPerson {
  name: string;
  role: string;
  relationships: string;
  actions: string;
  firstPage: number;
  lastPage: number;
}

export interface MemoryConcept {
  term: string;
  category: string;
  summary: string;
  pageNumber: number;
}

export interface MemoryChronologyEntry {
  pageNumber: number;
  event: string;
}

export interface BookMemory {
  id: string;
  userId: string;
  bookId: string;
  chapters: MemoryChapter[];
  people: MemoryPerson[];
  concepts: MemoryConcept[];
  themes: string[];
  chronology: MemoryChronologyEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface CompanionMessage {
  id: string;
  userId: string;
  bookId: string;
  role: 'user' | 'assistant';
  content: string;
  pageNumber: number;
  selectedPassage: string;
  fromBook: string;
  externalContext: string;
  interpretation: string;
  createdAt: string;
}

export interface SavedItem {
  id: string;
  userId: string;
  bookId: string;
  bookTitle: string;
  type: SavedItemType;
  chapterTitle: string;
  pageNumber: number;
  sourceRef: string;
  passage: string;
  note: string;
  aiContent: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReadingActivity {
  id: string;
  userId: string;
  bookId: string;
  bookTitle: string;
  action: ActivityAction;
  pageNumber: number;
  durationSeconds: number;
  createdAt: string;
}

export interface ExploreResponse {
  headline: string;
  explanation: string;
  inBookContext: string;
  externalBackground: string;
  modelUsed: string;
}

export interface ImportedPageDraft {
  pageNumber: number;
  chapterTitle: string;
  sourceRef: string;
  originalText: string;
  ocrUsed?: boolean;
  confidence?: string;
}
