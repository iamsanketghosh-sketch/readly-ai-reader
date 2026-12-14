import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  generatePageAnnotation,
  generateSelectionExploration,
  generateCompanionReply,
  extractTextFromImage,
  formatGeminiServerError,
  getActiveModel,
} from './server/geminiService.ts';
import {
  sanitizeCompanionHistory,
  sanitizeRetrievedChunks,
  validateOcrPayload,
} from './server/requestValidation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '25mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      model: getActiveModel(),
      configured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/ai/annotate', async (req, res) => {
    try {
      const {
        bookTitle,
        author,
        pageNumber,
        totalPages,
        chapterTitle,
        pageText,
        previousPageText,
        intensity,
        bookMemorySummary,
      } = req.body ?? {};

      if (!pageText || typeof pageText !== 'string' || !pageText.trim()) {
        res.status(400).json({ error: 'Page text is required for annotation.' });
        return;
      }

      const validIntensity =
        intensity === 'light' || intensity === 'standard' || intensity === 'comprehensive'
          ? intensity
          : 'comprehensive';

      const result = await generatePageAnnotation({
        bookTitle: String(bookTitle || 'Untitled Book'),
        author: String(author || 'Unknown Author'),
        pageNumber: Number(pageNumber) || 1,
        totalPages: Number(totalPages) || 1,
        chapterTitle: String(chapterTitle || ''),
        pageText: pageText.slice(0, 24000),
        previousPageText: typeof previousPageText === 'string' ? previousPageText : '',
        intensity: validIntensity,
        bookMemorySummary: typeof bookMemorySummary === 'string' ? bookMemorySummary.slice(0, 6000) : '',
      });

      res.json(result);
    } catch (error) {
      const formatted = formatGeminiServerError(error);
      console.error('[POST /api/ai/annotate]', formatted.status, formatted.message);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/explore', async (req, res) => {
    try {
      const {
        bookTitle,
        author,
        action,
        selectedText,
        surroundingText,
        pageNumber,
        chapterTitle,
        bookMemorySummary,
      } = req.body ?? {};

      if (!selectedText || typeof selectedText !== 'string' || !selectedText.trim()) {
        res.status(400).json({ error: 'Selected text is required.' });
        return;
      }

      const validAction = action === 'context' || action === 'simplify' ? action : 'explain';
      const result = await generateSelectionExploration({
        bookTitle: String(bookTitle || 'Untitled Book'),
        author: String(author || 'Unknown Author'),
        action: validAction,
        selectedText: selectedText.slice(0, 2500),
        surroundingText: typeof surroundingText === 'string' ? surroundingText.slice(0, 4000) : '',
        pageNumber: Number(pageNumber) || 1,
        chapterTitle: String(chapterTitle || ''),
        bookMemorySummary: typeof bookMemorySummary === 'string' ? bookMemorySummary.slice(0, 4000) : '',
      });

      res.json(result);
    } catch (error) {
      const formatted = formatGeminiServerError(error);
      console.error('[POST /api/ai/explore]', formatted.status, formatted.message);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/companion', async (req, res) => {
    try {
      const {
        bookTitle,
        author,
        question,
        currentPage,
        totalPages,
        currentPageText,
        selectedPassage,
        retrievedChunks,
        memorySummary,
        history,
        allowSpoilers,
      } = req.body ?? {};

      if (!question || typeof question !== 'string' || !question.trim()) {
        res.status(400).json({ error: 'A question is required.' });
        return;
      }

      const result = await generateCompanionReply({
        bookTitle: String(bookTitle || 'Untitled Book'),
        author: String(author || 'Unknown Author'),
        question: question.slice(0, 3000),
        currentPage: Number(currentPage) || 1,
        totalPages: Number(totalPages) || 1,
        currentPageText: typeof currentPageText === 'string' ? currentPageText.slice(0, 4000) : '',
        selectedPassage: typeof selectedPassage === 'string' ? selectedPassage.slice(0, 2000) : '',
        retrievedChunks: sanitizeRetrievedChunks(retrievedChunks),
        memorySummary: typeof memorySummary === 'string' ? memorySummary.slice(0, 6000) : '',
        history: sanitizeCompanionHistory(history),
        allowSpoilers: Boolean(allowSpoilers),
      });

      res.json(result);
    } catch (error) {
      const formatted = formatGeminiServerError(error);
      console.error('[POST /api/ai/companion]', formatted.status, formatted.message);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/ocr', async (req, res) => {
    try {
      const { imageBase64, mimeType, pageHint } = req.body ?? {};
      const validated = validateOcrPayload(imageBase64, mimeType);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const result = await extractTextFromImage({
        imageBase64: validated.imageBase64,
        mimeType: validated.mimeType,
        pageHint: typeof pageHint === 'string' ? pageHint.slice(0, 300) : undefined,
      });

      res.json(result);
    } catch (error) {
      const formatted = formatGeminiServerError(error);
      console.error('[POST /api/ai/ocr]', formatted.status, formatted.message);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`READLY server running on http://0.0.0.0:${PORT} (model: ${getActiveModel()})`);
  });
}

startServer();
