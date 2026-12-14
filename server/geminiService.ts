import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

export type AnnotationIntensity = 'light' | 'standard' | 'comprehensive';
export type ExploreAction = 'explain' | 'context' | 'simplify';

export function getActiveModel(): string {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
}

export function getCandidateModels(): string[] {
  const primary = getActiveModel();
  const fallback = primary === 'gemini-4-hydrogen' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
  return primary === fallback ? [primary] : [primary, fallback];
}

function getFastThinkingLevel(model: string): ThinkingLevel {
  return model.includes('flash-lite') ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
}

export function formatGeminiServerError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  let unwrapped = raw.trim();
  if (unwrapped.startsWith('{') && unwrapped.endsWith('}')) {
    try {
      const parsed = JSON.parse(unwrapped) as Record<string, unknown>;
      const inner =
        parsed.error && typeof parsed.error === 'object'
          ? (parsed.error as Record<string, unknown>)
          : parsed;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        unwrapped = inner.message.trim();
      }
    } catch {
      // Keep original string
    }
  }
  const lower = (raw + ' ' + unwrapped).toLowerCase();
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return {
      status: 503,
      message: 'The AI model is temporarily busy due to high demand. Please tap Retry in a few seconds.',
    };
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'AI request limit reached for the moment. Please wait a few seconds and tap Retry.',
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied')) {
    return {
      status: 502,
      message: 'The AI API key could not be verified. Check Settings > Secrets.',
    };
  }
  return {
    status: 502,
    message: unwrapped || 'Failed to reach the AI service. Please tap Retry.',
  };
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRetryableGeminiError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('fetch failed') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('empty annotation response') ||
    msg.includes('empty explanation') ||
    msg.includes('malformed JSON') ||
    msg.includes('invalid annotated paragraphs')
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (!isRetryableGeminiError(error) || attempt === maxRetries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 550 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

async function withModelFallback<T>(
  runForModel: (model: string) => Promise<T>,
  retriesPerModel = 1
): Promise<{ result: T; modelUsed: string }> {
  const models = getCandidateModels();
  let lastError: unknown;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      const result = await withRetry(() => runForModel(model), retriesPerModel);
      return { result, modelUsed: model };
    } catch (error) {
      lastError = error;
      if (!isRetryableGeminiError(error) || i === models.length - 1) {
        throw error;
      }
      console.warn(`[geminiService] Model ${model} temporarily unavailable, falling back to ${models[i + 1]}`);
    }
  }
  throw lastError;
}

function parseModelJson(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(stripped) as Record<string, unknown>;
  } catch {
    const first = stripped.indexOf('{');
    const last = stripped.lastIndexOf('}');
    if (first !== -1 && last > first) {
      return JSON.parse(stripped.slice(first, last + 1)) as Record<string, unknown>;
    }
    throw new Error('Model returned malformed JSON.');
  }
}

const CORE_ANNOTATION_SYSTEM_PROMPT = `You are the user's personal annotated reading companion.
Your objective is to help the reader understand books without interrupting the reading experience.

A. CONTINUITY
- Maintain knowledge of previous pages and chronological/contextual continuity across chapters.
- Never invent missing text.

B. PRESERVE ORIGINAL TEXT
- Never rewrite the author's sentences.
- Preserve original wording, punctuation, and paragraph structure verbatim.
- Never silently correct the author's grammar.

C. ANNOTATION CRITERIA
Proactively explain unfamiliar:
- English vocabulary, archaic or literary terms
- Slang and regional expressions
- Idioms and colloquialisms
- Political, legal, and economic terminology
- Academic concepts
- Historical events and historical figures
- Philosophers, authors, politicians, and investors
- Religious and philosophical concepts
- Cultural and geographical references
- Companies and organizations
Do NOT explain extremely common everyday words (such as "house", "walked", "good", "time", "said", "people").

D. ANNOTATION FORMAT
Use exactly this inline format immediately after the relevant word or phrase:
[Single concise explanation]
Example: "He was a formidable [extremely powerful and difficult to defeat] opponent."
- Never replace the original word with its definition.
- Do not create separate vocabulary lists.
- Do not use multiple alternative definitions inside one bracket.
- Do not nest square brackets inside square brackets.

E. CONTEXT NOTES
After annotating the page, provide insightful, conversational, intellectually engaging Context Notes:
1. whatHappened: 1-2 sentences summarizing what happened on this page.
2. whyItMatters: 1-2 sentences explaining why it matters to the book's arc or argument.
3. characterAndThemes: 1-2 sentences on character development and themes.
4. historicalContext: Historical and real-world context when relevant (or empty string if none applies).
5. connectionToPrevious: Explain relevant continuity with previous pages or earlier chapters.
Do not oversimplify complex ideas merely because they are difficult.

F. BOOK MEMORY EXTRACTION
Extract structured updates for the book's persistent memory: notable people/characters appearing on this page, key concepts/references introduced, recurring themes touched on, and a 1-sentence chronological milestone if a meaningful event occurred.`;

export interface AnnotatePageInput {
  bookTitle: string;
  author: string;
  pageNumber: number;
  totalPages: number;
  chapterTitle: string;
  pageText: string;
  previousPageText: string;
  intensity: AnnotationIntensity;
  bookMemorySummary: string;
}

export async function generatePageAnnotation(input: AnnotatePageInput) {
  const ai = getClient();

  const intensityInstruction =
    input.intensity === 'light'
      ? 'INTENSITY: LIGHT — Explain ONLY genuinely difficult vocabulary, obscure historical figures, or essential technical references (roughly 2-5 annotations per page).'
      : input.intensity === 'standard'
        ? 'INTENSITY: STANDARD — Explain unfamiliar vocabulary, idioms, and significant historical, cultural, or conceptual references (roughly 5-10 annotations per page).'
        : 'INTENSITY: COMPREHENSIVE — Proactively explain all unfamiliar vocabulary, idioms, nuanced terms, historical/political/philosophical references, people, and organizations (without explaining basic everyday words).';

  const paragraphs = input.pageText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const prompt = `Book: "${input.bookTitle}" by ${input.author || 'Unknown Author'}
Page: ${input.pageNumber} of ${input.totalPages}
Chapter: ${input.chapterTitle || 'Main Text'}
${intensityInstruction}

Existing Book Memory (up to previous page):
${input.bookMemorySummary || 'Beginning of book — no prior memory recorded yet.'}

Preceding Page Ending (for narrative context only — DO NOT repeat or annotate the preceding page):
${input.previousPageText ? input.previousPageText.slice(-900) : 'N/A (First page)'}

Current Page Paragraphs to Annotate (this is a published book excerpt or front-matter/contents page for scholarly reading; preserve exact paragraph count of ${paragraphs.length} and exact original wording, adding [concise explanation] inline immediately after relevant words/phrases):
${paragraphs.map((p, idx) => `Paragraph ${idx + 1}: ${p}`).join('\n\n')}`;

  const { result: parsed, modelUsed } = await withModelFallback(async (model) => {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction: CORE_ANNOTATION_SYSTEM_PROMPT,
        thinkingConfig: { thinkingLevel: getFastThinkingLevel(model) },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            annotatedParagraphs: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                'Array of annotated paragraphs matching the exact count and wording of the original paragraphs, with [concise explanation] inserted immediately after relevant words/phrases.',
            },
            contextNotes: {
              type: Type.OBJECT,
              properties: {
                whatHappened: { type: Type.STRING },
                whyItMatters: { type: Type.STRING },
                characterAndThemes: { type: Type.STRING },
                historicalContext: { type: Type.STRING },
                connectionToPrevious: { type: Type.STRING },
              },
              required: [
                'whatHappened',
                'whyItMatters',
                'characterAndThemes',
                'historicalContext',
                'connectionToPrevious',
              ],
            },
            memoryUpdate: {
              type: Type.OBJECT,
              properties: {
                chapterSummary: { type: Type.STRING },
                people: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      role: { type: Type.STRING },
                      relationships: { type: Type.STRING },
                      actions: { type: Type.STRING },
                    },
                    required: ['name', 'role', 'relationships', 'actions'],
                  },
                },
                concepts: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      term: { type: Type.STRING },
                      category: { type: Type.STRING },
                      summary: { type: Type.STRING },
                    },
                    required: ['term', 'category', 'summary'],
                  },
                },
                themes: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                chronologyEvent: { type: Type.STRING },
              },
              required: ['chapterSummary', 'people', 'concepts', 'themes', 'chronologyEvent'],
            },
          },
          required: ['annotatedParagraphs', 'contextNotes', 'memoryUpdate'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Gemini returned an empty annotation response.');
    }

    const json = parseModelJson(rawText) as {
      annotatedParagraphs?: unknown[];
      contextNotes?: Record<string, unknown>;
      memoryUpdate?: Record<string, unknown>;
    };
    if (!Array.isArray(json.annotatedParagraphs) || json.annotatedParagraphs.length === 0) {
      throw new Error('Gemini returned invalid annotated paragraphs.');
    }
    return json;
  });

  const cleanParagraphs = (parsed.annotatedParagraphs ?? [])
    .map((p: unknown) => String(p ?? '').trim())
    .filter(Boolean);

  return {
    reconstructedOpening: '',
    annotatedParagraphs: cleanParagraphs,
    contextNotes: {
      whatHappened: String(parsed.contextNotes?.whatHappened ?? ''),
      whyItMatters: String(parsed.contextNotes?.whyItMatters ?? ''),
      characterAndThemes: String(parsed.contextNotes?.characterAndThemes ?? ''),
      historicalContext: String(parsed.contextNotes?.historicalContext ?? ''),
      connectionToPrevious: String(parsed.contextNotes?.connectionToPrevious ?? ''),
    },
    memoryUpdate: {
      chapterSummary: String(parsed.memoryUpdate?.chapterSummary ?? ''),
      people: Array.isArray(parsed.memoryUpdate?.people) ? parsed.memoryUpdate.people.slice(0, 8) : [],
      concepts: Array.isArray(parsed.memoryUpdate?.concepts) ? parsed.memoryUpdate.concepts.slice(0, 10) : [],
      themes: Array.isArray(parsed.memoryUpdate?.themes) ? parsed.memoryUpdate.themes.slice(0, 6) : [],
      chronologyEvent: String(parsed.memoryUpdate?.chronologyEvent ?? ''),
    },
    modelUsed,
  };
}

export interface ExploreSelectionInput {
  bookTitle: string;
  author: string;
  action: ExploreAction;
  selectedText: string;
  surroundingText: string;
  pageNumber: number;
  chapterTitle: string;
  bookMemorySummary: string;
}

export async function generateSelectionExploration(input: ExploreSelectionInput) {
  const ai = getClient();

  const actionGuide =
    input.action === 'explain'
      ? 'Explain this selected word, phrase, or passage in simple, clear, everyday English so any reader understands it immediately, grounded in what it means right here in this book.'
      : input.action === 'context'
        ? 'Provide rich historical, literary, political, or narrative context for this selection and how it connects to the book so far.'
        : 'Rewrite and unpack the core idea of this selection in clear, direct modern English without losing its nuance or intelligence.';

  const prompt = `Book: "${input.bookTitle}" by ${input.author || 'Unknown Author'}
Location: Page ${input.pageNumber}${input.chapterTitle ? ` (${input.chapterTitle})` : ''}
Reader Request: ${actionGuide}

Selected Text:
"${input.selectedText}"

Surrounding Passage on Page ${input.pageNumber}:
${input.surroundingText.slice(0, 2200)}

Book Memory So Far (do NOT reveal events beyond Page ${input.pageNumber}):
${input.bookMemorySummary || 'No prior memory recorded yet.'}`;

  const { result: response, modelUsed } = await withModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction:
          'You are READLY, a calm, erudite personal reading companion. Explain selections accurately in English using the exact context of the book. Never invent book events and never spoil pages beyond the current page.',
        thinkingConfig: { thinkingLevel: getFastThinkingLevel(model) },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING, description: 'Short clear label for the selected term or passage.' },
            explanation: { type: Type.STRING, description: 'Primary clear explanation tailored to the requested action.' },
            inBookContext: { type: Type.STRING, description: 'How this functions specifically in this book and passage.' },
            externalBackground: { type: Type.STRING, description: 'Verified historical, philosophical, or cultural background if relevant, else empty string.' },
          },
          required: ['headline', 'explanation', 'inBookContext', 'externalBackground'],
        },
      },
    })
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty explanation.');
  }
  const parsed = parseModelJson(rawText);
  return {
    headline: String(parsed.headline ?? input.selectedText.slice(0, 60)),
    explanation: String(parsed.explanation ?? ''),
    inBookContext: String(parsed.inBookContext ?? ''),
    externalBackground: String(parsed.externalBackground ?? ''),
    modelUsed,
  };
}

export interface CompanionChatInput {
  bookTitle: string;
  author: string;
  question: string;
  currentPage: number;
  totalPages: number;
  currentPageText: string;
  selectedPassage: string;
  retrievedChunks: Array<{ pageNumber: number; chapterTitle: string; excerpt: string }>;
  memorySummary: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  allowSpoilers: boolean;
}

export async function generateCompanionReply(input: CompanionChatInput) {
  const ai = getClient();
  const model = getActiveModel();

  const spoilerRule = input.allowSpoilers
    ? 'The reader has explicitly allowed discussion of later parts of the book if known.'
    : `STRICT SPOILER GUARD: The reader is currently on Page ${input.currentPage} of ${input.totalPages}. NEVER reveal, hint at, or discuss plot events, twists, or arguments that occur after Page ${input.currentPage}.`;

  const systemInstruction = `You are READLY's AI Book Companion for "${input.bookTitle}" by ${input.author || 'Unknown Author'}.
Your role is to be an intellectually engaging, calm, trustworthy literary companion.
${spoilerRule}

Epistemic Discipline (MANDATORY):
Always separate your reasoning into three distinct, honest fields:
1. fromBook: What is explicitly stated in the provided book passages and book memory (cite page/chapter references where available). Never fabricate events or attribute unstated claims to the author.
2. externalContext: Verified historical, biographical, political, or real-world facts outside the text that illuminate the question (empty string if not needed).
3. interpretation: Thoughtful AI literary/conceptual interpretation or synthesis clearly labeled as analysis.
4. summary: A concise, warm, direct conversational answer combining these clearly for the reader.`;

  const chunksBlock = input.retrievedChunks
    .map((c) => `[Page ${c.pageNumber}${c.chapterTitle ? ` · ${c.chapterTitle}` : ''}]\n${c.excerpt}`)
    .join('\n\n');

  const historyBlock = input.history
    .slice(-8)
    .map((h) => `${h.role === 'user' ? 'Reader' : 'Companion'}: ${h.content}`)
    .join('\n');

  const prompt = `Current Reading Position: Page ${input.currentPage} of ${input.totalPages}
${input.selectedPassage ? `Selected Passage from Reader:\n"${input.selectedPassage}"\n` : ''}
Current Page Text:
${input.currentPageText.slice(0, 2600)}

Relevant Retrieved Passages from Earlier in the Book:
${chunksBlock || 'No additional earlier chunks retrieved.'}

Structured Book Memory:
${input.memorySummary || 'No structured memory built yet.'}

Recent Conversation:
${historyBlock || 'New conversation.'}

Reader Question:
${input.question}`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: getFastThinkingLevel(model) },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING, description: 'Direct, readable conversational response to the reader.' },
            fromBook: { type: Type.STRING, description: 'What is explicitly supported by the book text, citing page numbers.' },
            externalContext: { type: Type.STRING, description: 'Verified real-world/historical context if relevant, else empty string.' },
            interpretation: { type: Type.STRING, description: 'Analytical interpretation clearly distinguished from literal text.' },
          },
          required: ['summary', 'fromBook', 'externalContext', 'interpretation'],
        },
      },
    })
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty companion reply.');
  }
  const parsed = parseModelJson(rawText);
  return {
    summary: String(parsed.summary ?? ''),
    fromBook: String(parsed.fromBook ?? ''),
    externalContext: String(parsed.externalContext ?? ''),
    interpretation: String(parsed.interpretation ?? ''),
    modelUsed: model,
  };
}

export interface OcrImageInput {
  imageBase64: string;
  mimeType: string;
  pageHint?: string;
}

export async function extractTextFromImage(input: OcrImageInput) {
  const ai = getClient();
  const model = getActiveModel();

  const cleanBase64 = input.imageBase64.includes(',')
    ? input.imageBase64.split(',')[1]
    : input.imageBase64;
  const mimeType = input.mimeType || 'image/jpeg';

  let extractedText = '';
  let detectedTitle = '';
  let detectedAuthor = '';
  let confidence = 'medium';

  try {
    const response = await withRetry(() =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: `Transcribe ALL visible book or document text from this image accurately into clean reading text.
Rules:
- Preserve exact author wording, punctuation, and paragraph breaks (separate paragraphs with double newlines \\n\\n).
- Rejoin words hyphenated solely because of a line wrap.
- Ignore phone status bars, time/battery icons, app chrome, and standalone page numbers in headers/footers unless they are chapter titles.
- Detect a chapter title or book title if clearly shown.
- If the image contains NO readable text at all (e.g., purely blank or purely illustration), return an empty extractedText string.
${input.pageHint ? `Context hint: ${input.pageHint}` : ''}`,
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: getFastThinkingLevel(model) },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              extractedText: { type: Type.STRING, description: 'Clean transcribed text preserving paragraph breaks.' },
              detectedTitle: { type: Type.STRING, description: 'Detected book or chapter heading if visible, else empty string.' },
              detectedAuthor: { type: Type.STRING, description: 'Detected author name if visible, else empty string.' },
              confidence: { type: Type.STRING, description: 'One of: high, medium, low.' },
            },
            required: ['extractedText', 'detectedTitle', 'detectedAuthor', 'confidence'],
          },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (rawText) {
      const parsed = parseModelJson(rawText);
      extractedText = String(parsed.extractedText ?? '').trim();
      detectedTitle = String(parsed.detectedTitle ?? '').trim();
      detectedAuthor = String(parsed.detectedAuthor ?? '').trim();
      confidence = String(parsed.confidence ?? 'medium');
    }
  } catch (err) {
    // Fall through to plain-text fallback below if structured OCR fails on tricky formatting
    console.warn('[extractTextFromImage] Structured OCR failed, attempting plain-text fallback:', err instanceof Error ? err.message : err);
  }

  // Fallback: direct plain-text transcription if structured JSON returned empty or failed parsing
  if (!extractedText) {
    const fallbackResponse = await withRetry(() =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: `Read and transcribe every line of readable text visible in this image.
Output ONLY the transcribed text preserving paragraph breaks (blank line between paragraphs).
Do not add commentary, markdown fences, or labels. If there is genuinely no readable text in the image, output the exact token NO_TEXT.`,
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: getFastThinkingLevel(model) },
        },
      })
    );

    const plain = (fallbackResponse.text ?? '').trim();
    if (plain && !/^NO_TEXT\.?$/i.test(plain)) {
      extractedText = plain;
      confidence = 'medium';
    }
  }

  return {
    extractedText,
    detectedTitle,
    detectedAuthor,
    confidence,
    modelUsed: model,
  };
}
