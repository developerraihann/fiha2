import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import JSZip from 'jszip';
import { WebSocketServer } from 'ws';
import { ThinkingLevel, Type, type Content, type Part } from '@google/genai';
import type {
  GroundingSource,
  MemoryCategory,
  MemoryItem,
} from './src/types/fiha.ts';
import { extensionBridge } from './server/extensionBridge.ts';
import { buildFihaSystemInstruction } from './server/fihaPrompt.ts';
import {
  formatGeminiError,
  GEMINI_TRANSCRIBE_MODEL,
  GEMINI_TTS_MODEL,
  getGeminiClient,
  hasGeminiApiKey,
  resolveFemaleVoice,
  resolveTextModel,
  withRetry,
} from './server/gemini.ts';
import {
  getGmailMessageDetail,
  listGmailMessages,
  sendGmailMessage,
} from './server/gmail.ts';
import { attachLiveVoiceSocket } from './server/liveVoice.ts';
import {
  containsSensitiveSecret,
  executeFihaTool,
  FIHA_FUNCTION_DECLARATIONS,
} from './server/tools.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  const server = http.createServer(app);

  // Separate noServer WebSocket servers routed cleanly by URL path
  const liveWss = new WebSocketServer({ noServer: true });
  const extensionWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const rawUrl = req.url || '/';
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, `http://${req.headers.host || 'localhost:3000'}`);
    } catch {
      socket.destroy();
      return;
    }

    if (parsedUrl.pathname === '/ws/live') {
      liveWss.handleUpgrade(req, socket, head, (ws) => {
        attachLiveVoiceSocket(ws);
      });
      return;
    }

    if (parsedUrl.pathname === '/ws/extension') {
      const headerAuth = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
      const queryToken = parsedUrl.searchParams.get('token');
      const token = headerAuth || queryToken;

      if (!extensionBridge.verifyToken(token)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain\r\n\r\nInvalid Fiha pairing token');
        socket.destroy();
        return;
      }

      extensionWss.handleUpgrade(req, socket, head, (ws) => {
        const version = parsedUrl.searchParams.get('version') || '1.0.0';
        extensionBridge.attachExtensionSocket(ws, { version });
      });
      return;
    }

    socket.destroy();
  });

  // Helper to compute external WebSocket URL from current request
  function computeBridgeWsUrl(req: express.Request): { host: string; isSecure: boolean } {
    const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
    const host =
      (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() ||
      req.headers.host ||
      `localhost:${PORT}`;
    const isLocal =
      host.startsWith('localhost') ||
      host.startsWith('127.0.0.1') ||
      host.startsWith('[::1]') ||
      host.startsWith('0.0.0.0');
    const isSecure = isLocal ? forwardedProto === 'https' || req.secure : true;
    extensionBridge.setBridgeWsUrl(`${isSecure ? 'wss' : 'ws'}://${host}/ws/extension`);
    return { host, isSecure };
  }

  // Health endpoint
  app.get('/api/health', (req, res) => {
    const { host, isSecure } = computeBridgeWsUrl(req);
    const snap = extensionBridge.getSnapshot(host, isSecure);
    res.json({
      ok: true,
      geminiConfigured: hasGeminiApiKey(),
      extensionState: snap.state,
      timestamp: new Date().toISOString(),
    });
  });

  // Chrome extension bridge status & SSE event stream
  app.get('/api/extension/status', (req, res) => {
    const { host, isSecure } = computeBridgeWsUrl(req);
    res.json(extensionBridge.getSnapshot(host, isSecure));
  });

  app.get('/api/extension/events', (req, res) => {
    const { host, isSecure } = computeBridgeWsUrl(req);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (data: unknown) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent(extensionBridge.getSnapshot(host, isSecure));

    const unsubscribe = extensionBridge.subscribe((snapshot) => {
      sendEvent({
        ...snapshot,
        bridgeWsUrl: `${isSecure ? 'wss' : 'ws'}://${host}/ws/extension`,
      });
    });

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  app.post('/api/extension/rotate-token', (req, res) => {
    const { host, isSecure } = computeBridgeWsUrl(req);
    extensionBridge.rotatePairingToken();
    res.json(extensionBridge.getSnapshot(host, isSecure));
  });

  function collectExtensionFiles(snapshot: ReturnType<typeof extensionBridge.getSnapshot>) {
    const extDir = path.resolve(__dirname, 'chrome-extension');
    if (!fs.existsSync(extDir)) return null;

    const files: Array<{ relPath: string; buffer: Buffer; isBinary: boolean }> = [];
    const walk = (dirPath: string, prefix: string) => {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.resolve(dirPath, entry.name);
        if (!fullPath.startsWith(extDir + path.sep)) continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(fullPath, rel);
        } else {
          files.push({
            relPath: rel,
            buffer: fs.readFileSync(fullPath),
            isBinary: /\.(png|jpg|jpeg|ico|webp)$/i.test(entry.name),
          });
        }
      }
    };
    walk(extDir, '');

    let appHost = '';
    try {
      appHost = new URL(snapshot.bridgeWsUrl).host;
    } catch {
      appHost = '';
    }

    const defaultsJson = JSON.stringify(
      {
        bridgeWsUrl: snapshot.bridgeWsUrl,
        pairingToken: snapshot.pairingToken,
        appHost,
      },
      null,
      2
    );
    files.push({
      relPath: 'bridge-defaults.json',
      buffer: Buffer.from(defaultsJson, 'utf8'),
      isBinary: false,
    });
    return files;
  }

  // JSON bundle endpoint (guarantees reliable client-side ZIP assembly inside any iframe/proxy)
  app.get('/api/extension/bundle', (req, res) => {
    const { host, isSecure } = computeBridgeWsUrl(req);
    const snapshot = extensionBridge.getSnapshot(host, isSecure);
    const files = collectExtensionFiles(snapshot);
    if (!files) {
      res.status(404).json({ error: 'Chrome extension source directory not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      folderName: 'fiha-chrome-extension',
      files: files.map((f) => ({
        path: f.relPath,
        base64: f.buffer.toString('base64'),
        isBinary: f.isBinary,
      })),
    });
  });

  // Download ready-to-load Chrome Manifest V3 Extension as a Windows-compatible .zip archive
  app.get('/api/extension/download', async (req, res) => {
    const { host, isSecure } = computeBridgeWsUrl(req);
    const snapshot = extensionBridge.getSnapshot(host, isSecure);
    const files = collectExtensionFiles(snapshot);

    if (!files) {
      res.status(404).json({ error: 'Chrome extension source directory not found.' });
      return;
    }

    try {
      const zip = new JSZip();
      for (const file of files) {
        zip.file(`fiha-chrome-extension/${file.relPath}`, file.buffer, {
          binary: true,
          createFolders: false,
          compression: file.isBinary ? 'STORE' : 'DEFLATE',
        });
      }

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        platform: 'DOS',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="fiha-chrome-extension.zip"');
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'no-store');
      res.end(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to bundle Chrome extension.',
      });
    }
  });

  // Confirm or reject a pending sensitive action (e.g. sending email or optional browser confirmation)
  app.post('/api/chat/confirm/:requestId', (req, res) => {
    const requestId = String(req.params.requestId || '').trim();
    const approved = Boolean(req.body?.approved);
    const resolved = extensionBridge.resolveConfirmation(requestId, approved);
    if (!resolved) {
      res.status(404).json({ ok: false, error: 'Confirmation request not found or expired.' });
      return;
    }
    res.json({ ok: true, approved });
  });

  // Gmail Workspace API proxy routes (authenticated via client-side Firebase Google OAuth Bearer token)
  function extractBearerToken(req: express.Request): string | null {
    const authHeader = req.headers.authorization;
    if (!authHeader || !/^Bearer\s+/i.test(authHeader)) return null;
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    return token.length >= 20 ? token : null;
  }

  app.get('/api/gmail/messages', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Gmail sign-in required.' });
      return;
    }
    try {
      const folder = String(req.query.folder || 'inbox').toLowerCase();
      const unreadOnly = String(req.query.unreadOnly || '') === 'true';
      const query = typeof req.query.q === 'string' ? req.query.q.trim() : undefined;
      const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 20);
      const label = folder === 'sent' ? 'SENT' : folder === 'all' ? undefined : 'INBOX';
      const data = await listGmailMessages(token, { label, unreadOnly, query, maxResults: limit });
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load Gmail messages.';
      const status = msg.includes('GMAIL_AUTH_EXPIRED') ? 401 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/gmail/messages/:id', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Gmail sign-in required.' });
      return;
    }
    try {
      const detail = await getGmailMessageDetail(token, String(req.params.id || ''));
      res.json(detail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to read Gmail message.';
      const status = msg.includes('GMAIL_AUTH_EXPIRED') ? 401 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/gmail/send', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Gmail sign-in required.' });
      return;
    }
    try {
      const to = String(req.body?.to || '').trim();
      const subject = String(req.body?.subject || '').trim();
      const bodyText = String(req.body?.body || '').trim();
      const sent = await sendGmailMessage(token, { to, subject, body: bodyText });
      res.json({ ok: true, ...sent });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send Gmail message.';
      const status = msg.includes('GMAIL_AUTH_EXPIRED') ? 401 : 400;
      res.status(status).json({ error: msg });
    }
  });

  // Streaming Chat API with Multi-Step Agentic Tool Calling + Hybrid Google Search Grounding
  app.post('/api/chat', async (req, res) => {
    computeBridgeWsUrl(req);
    const gmailAccessToken = extractBearerToken(req);
    const body = req.body || {};
    const messagesInput: Array<{
      role: 'user' | 'assistant';
      content: string;
      attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>;
    }> = Array.isArray(body.messages) ? body.messages : [];

    if (messagesInput.length === 0) {
      res.status(400).json({ error: 'Messages array is required.' });
      return;
    }

    const model = resolveTextModel(body.model);
    const assistantName = typeof body.assistantName === 'string' && body.assistantName.trim()
      ? body.assistantName.trim().slice(0, 40)
      : 'Fiha';
    const languagePreference: 'auto' | 'bn' | 'en' =
      body.languagePreference === 'bn' || body.languagePreference === 'en'
        ? body.languagePreference
        : 'auto';
    const memories: MemoryItem[] = Array.isArray(body.memories) ? [...body.memories] : [];
    const browserAutomationEnabled = body.browserAutomationEnabled !== false;
    const confirmSensitiveActions = Boolean(body.confirmSensitiveActions);
    const webSearchEnabled = body.webSearchEnabled !== false;
    const thinkingLevelRaw = String(body.thinkingLevel || 'MEDIUM').toUpperCase();
    const temperature = typeof body.temperature === 'number' ? Math.min(Math.max(body.temperature, 0), 1.5) : 0.7;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let clientDisconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    });

    const emit = (event: string, data: unknown) => {
      if (clientDisconnected) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const ai = getGeminiClient();
      const extSnapshot = extensionBridge.getSnapshot();

      const systemInstruction = buildFihaSystemInstruction({
        assistantName,
        languagePreference,
        memories,
        extensionState: extSnapshot.state,
        openTabs: extSnapshot.openTabs,
        browserAutomationEnabled,
        gmailConnected: Boolean(gmailAccessToken),
      });

      // Controlled history window (last 18 messages max)
      const windowed = messagesInput.slice(-18);
      const contents: Content[] = windowed.map((m) => {
        const parts: Part[] = [];
        if (Array.isArray(m.attachments)) {
          for (const att of m.attachments) {
            if (att.dataBase64 && att.mimeType) {
              parts.push({
                inlineData: {
                  mimeType: att.mimeType,
                  data: att.dataBase64,
                },
              });
            }
          }
        }
        if (m.content && m.content.trim()) {
          parts.push({ text: m.content });
        } else if (parts.length === 0) {
          parts.push({ text: ' ' });
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts,
        };
      });

      // Provide structured tools (include web_search tool only when webSearchEnabled is true)
      const activeDeclarations = webSearchEnabled
        ? FIHA_FUNCTION_DECLARATIONS
        : FIHA_FUNCTION_DECLARATIONS.filter((fn) => fn.name !== 'web_search');

      const tools: Array<Record<string, unknown>> = [
        { functionDeclarations: activeDeclarations },
      ];

      const buildConfig = () => {
        const config: Record<string, unknown> = {
          systemInstruction,
          tools,
        };
        if (model === 'gemini-4-hydrogen') {
          const levelMap: Record<string, ThinkingLevel> = {
            LOW: ThinkingLevel.LOW,
            MEDIUM: ThinkingLevel.MEDIUM,
            HIGH: ThinkingLevel.HIGH,
          };
          config.thinkingConfig = {
            thinkingLevel: levelMap[thinkingLevelRaw] || ThinkingLevel.MEDIUM,
          };
        } else {
          // Non-Gemini-4 model supports temperature
          config.temperature = temperature;
        }
        return config;
      };

      const discoveredSources: GroundingSource[] = [];
      const seenSourceUris = new Set<string>();
      const pushSources = (list: GroundingSource[]) => {
        let added = false;
        for (const s of list) {
          if (s.uri && /^https?:\/\//i.test(s.uri) && !seenSourceUris.has(s.uri)) {
            seenSourceUris.add(s.uri);
            discoveredSources.push(s);
            added = true;
          }
        }
        if (added) {
          emit('sources', { sources: discoveredSources });
        }
      };

      const MAX_AGENT_STEPS = 6;
      for (let step = 0; step < MAX_AGENT_STEPS; step++) {
        if (clientDisconnected) break;

        emit('status', { state: step === 0 ? 'thinking' : 'processing_results' });

        const stream = await withRetry(() =>
          ai.models.generateContentStream({
            model,
            contents,
            config: buildConfig(),
          })
        );

        let accumulatedParts: Part[] = [];
        const functionCallsToExecute: Array<{ id?: string; name: string; args: Record<string, unknown> }> = [];

        for await (const chunk of stream) {
          if (clientDisconnected) break;

          const textDelta = chunk.text;
          if (textDelta) {
            emit('delta', { text: textDelta });
          }

          const candidate = chunk.candidates?.[0];
          const parts = candidate?.content?.parts ?? [];
          for (const part of parts) {
            accumulatedParts.push(part);
            if (part.functionCall && part.functionCall.name) {
              functionCallsToExecute.push({
                id: part.functionCall.id,
                name: part.functionCall.name,
                args: (part.functionCall.args && typeof part.functionCall.args === 'object'
                  ? part.functionCall.args
                  : {}) as Record<string, unknown>,
              });
            }
          }

          const groundingChunks = candidate?.groundingMetadata?.groundingChunks;
          if (Array.isArray(groundingChunks) && groundingChunks.length > 0) {
            const extracted: GroundingSource[] = [];
            for (const gc of groundingChunks) {
              if (gc?.web?.uri) {
                extracted.push({ title: gc.web.title || gc.web.uri, uri: gc.web.uri });
              }
            }
            pushSources(extracted);
          }
        }

        if (clientDisconnected) break;

        // If no function calls were requested, we're finished!
        if (functionCallsToExecute.length === 0) {
          break;
        }

        // Preserve exact model turn parts (including thoughtSignature / server-side tool invocations)
        if (accumulatedParts.length > 0) {
          contents.push({
            role: 'model',
            parts: accumulatedParts,
          });
        }

        // Execute each requested function call sequentially and collect responses
        const responseParts: Part[] = [];
        for (const call of functionCallsToExecute) {
          if (clientDisconnected) break;

          const execId = call.id || `${call.name}_${Date.now()}`;
          emit('tool_start', {
            id: execId,
            name: call.name,
            args: call.args,
            timestamp: new Date().toISOString(),
          });

          const outcome = await executeFihaTool(call.name, call.args, {
            memories,
            browserAutomationEnabled,
            confirmSensitiveActions,
            webSearchEnabled,
            gmailAccessToken,
            onConfirmationRequired: (pending) => {
              emit('confirmation_required', { pending, toolExecId: execId });
            },
            onMemoryMutation: (mutation) => {
              emit('memory_mutation', mutation);
            },
            onSourcesDiscovered: (sources) => {
              pushSources(sources);
            },
          });

          emit('tool_result', {
            id: execId,
            name: call.name,
            ok: outcome.ok,
            rejected: outcome.rejected,
            summary: outcome.summary,
            result: outcome.data,
            error: outcome.error,
            timestamp: new Date().toISOString(),
          });

          responseParts.push({
            functionResponse: {
              id: call.id,
              name: call.name,
              response: outcome.ok
                ? { ok: true, result: outcome.data }
                : { ok: false, error: outcome.error || 'Action failed', rejected: Boolean(outcome.rejected) },
            },
          });
        }

        if (responseParts.length > 0) {
          contents.push({
            role: 'user',
            parts: responseParts,
          });
        }
      }

      emit('done', { model, sources: discoveredSources });
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      emit('error', { message: formatted.message, code: formatted.code });
      res.end();
    }
  });

  // Generate clean conversation title
  app.post('/api/chat/title', async (req, res) => {
    const userMessage = String(req.body?.userMessage || '').trim();
    const assistantMessage = String(req.body?.assistantMessage || '').trim();
    if (!userMessage) {
      res.json({ title: 'New Conversation' });
      return;
    }
    try {
      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Generate a concise 3-to-6 word conversation title in the same language (Bengali or English) as the user message. Return ONLY the plain title with no quotes, markdown, or punctuation.\n\nUser: ${userMessage.slice(0, 300)}\nAssistant: ${assistantMessage.slice(0, 300)}`,
      });
      const title = (response.text || userMessage).replace(/^["'`#\s]+|["'`\s]+$/g, '').slice(0, 60);
      res.json({ title: title || 'New Conversation' });
    } catch {
      res.json({ title: userMessage.slice(0, 48) });
    }
  });

  // Intelligent Automatic Long-Term Memory Extraction
  app.post('/api/memory/extract', async (req, res) => {
    const userMessage = String(req.body?.userMessage || '').trim();
    const assistantMessage = String(req.body?.assistantMessage || '').trim();
    const existingMemories: MemoryItem[] = Array.isArray(req.body?.existingMemories)
      ? req.body.existingMemories
      : [];

    if (!userMessage || userMessage.length < 8) {
      res.json({ actions: [] });
      return;
    }

    try {
      const ai = getGeminiClient();
      const existingSummary =
        existingMemories.length > 0
          ? existingMemories
              .slice(0, 50)
              .map((m) => `id="${m.id}" [${m.category}]: ${m.content}`)
              .join('\n')
          : '(none)';

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: `Analyze this conversation turn and decide whether it contains genuinely useful LONG-TERM factual information about the user that should be remembered in future conversations.

EXISTING SAVED MEMORIES:
${existingSummary}

NEW CONVERSATION TURN:
User: ${userMessage}
Fiha: ${assistantMessage}

STRICT RULES:
1. Only extract durable facts worth remembering long-term: user's name/preferred name, websites, businesses, ongoing projects, preferred design/coding styles, goals, frequently used tools, long-term preferences/instructions, or important decisions.
2. DO NOT save casual greetings, one-off browser commands ("open YouTube", "reload tab"), temporary questions, hypotheticals ("suppose I had a site..."), or general knowledge questions.
3. NEVER save passwords, API keys, tokens, OTPs, bank/card numbers, or highly sensitive private credentials.
4. Check EXISTING SAVED MEMORIES: if already captured with the same meaning, return NO action. If new info refines/corrects an existing memory, emit action="update" with that exact existing memoryId. Otherwise emit action="add".
5. Keep each memory concise, clear, and written in clean English or Bengali matching the fact.`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                actions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      action: {
                        type: Type.STRING,
                        description: '"add" or "update"',
                      },
                      memoryId: {
                        type: Type.STRING,
                        description: 'Existing memory id when action is "update", empty string when "add".',
                      },
                      content: {
                        type: Type.STRING,
                        description: 'Concise factual memory statement.',
                      },
                      category: {
                        type: Type.STRING,
                        description:
                          'One of: identity, projects, preferences, goals, tools, instructions, decisions, other',
                      },
                    },
                    required: ['action', 'content', 'category'],
                  },
                },
              },
              required: ['actions'],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text || '{"actions":[]}').trim()) as {
        actions?: Array<{
          action: 'add' | 'update';
          memoryId?: string;
          content: string;
          category: MemoryCategory;
        }>;
      };

      const safeActions = (parsed.actions || []).filter((item) => {
        if (!item?.content || item.content.trim().length < 4) return false;
        if (containsSensitiveSecret(item.content)) return false;
        if (item.action !== 'add' && item.action !== 'update') return false;
        return true;
      });

      res.json({ actions: safeActions });
    } catch {
      res.json({ actions: [] });
    }
  });

  // Female-Only Gemini Text-to-Speech (Aoede / Achernar)
  app.post('/api/voice/tts', async (req, res) => {
    const rawText = String(req.body?.text || '').trim();
    if (!rawText) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    const voiceName = resolveFemaleVoice(req.body?.voicePreset);
    // Clean markdown symbols for natural speech
    const cleanText = rawText
      .replace(/```[\s\S]*?```/g, ' code block omitted. ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
      .replace(/[#*_~>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1800);

    try {
      const ai = getGeminiClient();
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_TTS_MODEL,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: 'Warm, soft, natural, friendly female personal assistant voice',
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        })
      );

      const base64Wav = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Wav) {
        res.status(502).json({ error: 'No audio returned from Gemini TTS.' });
        return;
      }

      res.json({
        audioBase64: base64Wav,
        mimeType: 'audio/wav',
        voiceName,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Multilingual Audio Transcription (Bangla / Banglish / English)
  app.post('/api/voice/transcribe', async (req, res) => {
    const audioBase64 = String(req.body?.audioBase64 || '').trim();
    const mimeType = String(req.body?.mimeType || 'audio/webm').trim();
    if (!audioBase64) {
      res.status(400).json({ error: 'Audio data is required.' });
      return;
    }

    try {
      const ai = getGeminiClient();
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_TRANSCRIBE_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: audioBase64,
                },
              },
              {
                text: 'Transcribe this spoken audio accurately. The speaker may speak Bengali (Bangla), Banglish (Bengali mixed with English), or English. Output only the exact clean transcript.',
              },
            ],
          },
        })
      );

      res.json({ text: (response.text || '').trim() });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Mount Vite middleware in dev or serve static dist in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Fiha AI Personal Assistant server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Fiha server:', err);
  process.exit(1);
});
