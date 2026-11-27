import { Modality, type LiveServerMessage, type Session } from '@google/genai';
import type { WebSocket } from 'ws';
import type { MemoryItem } from '../src/types/fiha.ts';
import { extensionBridge } from './extensionBridge.ts';
import { buildFihaSystemInstruction } from './fihaPrompt.ts';
import {
  formatGeminiError,
  GEMINI_LIVE_MODEL,
  getGeminiClient,
  resolveFemaleVoice,
} from './gemini.ts';
import { executeFihaTool, FIHA_FUNCTION_DECLARATIONS } from './tools.ts';

interface LiveSessionInitPayload {
  type: 'init';
  voicePreset?: string;
  assistantName?: string;
  languagePreference?: 'auto' | 'bn' | 'en';
  memories?: MemoryItem[];
  browserAutomationEnabled?: boolean;
  confirmSensitiveActions?: boolean;
  webSearchEnabled?: boolean;
  gmailAccessToken?: string | null;
}

export function attachLiveVoiceSocket(clientWs: WebSocket): void {
  let liveSession: Session | null = null;
  let isClosed = false;
  let sessionMemories: MemoryItem[] = [];
  let browserAutomationEnabled = true;
  let confirmSensitiveActions = false;
  let webSearchEnabled = true;
  let gmailAccessToken: string | null = null;

  const safeSend = (payload: unknown) => {
    if (!isClosed && clientWs.readyState === 1) {
      try {
        clientWs.send(JSON.stringify(payload));
      } catch {
        // ignore send errors on closing socket
      }
    }
  };

  const cleanup = () => {
    isClosed = true;
    gmailAccessToken = null;
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // ignore
      }
      liveSession = null;
    }
  };

  clientWs.on('close', cleanup);
  clientWs.on('error', cleanup);

  clientWs.on('message', async (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'gmail_token_update') {
      gmailAccessToken =
        typeof msg.token === 'string' && msg.token.trim().length > 15 ? msg.token.trim() : null;
      return;
    }

    if (msg.type === 'init') {
      const init = msg as unknown as LiveSessionInitPayload;
      // Enforce female-only voice preset
      const voiceName = resolveFemaleVoice(init.voicePreset);
      sessionMemories = Array.isArray(init.memories) ? [...init.memories] : [];
      browserAutomationEnabled = init.browserAutomationEnabled !== false;
      confirmSensitiveActions = Boolean(init.confirmSensitiveActions);
      webSearchEnabled = init.webSearchEnabled !== false;
      gmailAccessToken =
        typeof init.gmailAccessToken === 'string' && init.gmailAccessToken.trim().length > 15
          ? init.gmailAccessToken.trim()
          : null;

      const snapshot = extensionBridge.getSnapshot();
      const systemInstruction = buildFihaSystemInstruction({
        assistantName: init.assistantName || 'Fiha',
        languagePreference: init.languagePreference || 'auto',
        memories: sessionMemories,
        extensionState: snapshot.state,
        openTabs: snapshot.openTabs,
        browserAutomationEnabled,
        gmailConnected: Boolean(gmailAccessToken),
        isVoiceMode: true,
      });

      try {
        const ai = getGeminiClient();
        liveSession = await ai.live.connect({
          model: GEMINI_LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: FIHA_FUNCTION_DECLARATIONS }],
            systemInstruction,
          },
          callbacks: {
            onopen: () => {
              // Wait until ai.live.connect resolves (setupComplete) before notifying client ready
            },
            onmessage: async (message: LiveServerMessage) => {
              const serverContent = message.serverContent;

              if (serverContent?.inputTranscription?.text) {
                safeSend({
                  type: 'input_transcript',
                  text: serverContent.inputTranscription.text,
                });
              }

              if (serverContent?.outputTranscription?.text) {
                safeSend({
                  type: 'output_transcript',
                  text: serverContent.outputTranscription.text,
                });
              }

              if (serverContent?.interrupted) {
                safeSend({ type: 'interrupted' });
              }

              if (serverContent?.turnComplete) {
                safeSend({ type: 'turn_complete' });
              }

              for (const part of serverContent?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSend({
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }

              // Handle real tool calling during live voice conversation
              const functionCalls = message.toolCall?.functionCalls ?? [];
              if (functionCalls.length > 0 && liveSession) {
                const functionResponses = [];
                for (const call of functionCalls) {
                  const toolName = call.name || '';
                  const toolArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<
                    string,
                    unknown
                  >;

                  safeSend({
                    type: 'tool_start',
                    id: call.id,
                    name: toolName,
                    args: toolArgs,
                  });

                  const outcome = await executeFihaTool(toolName, toolArgs, {
                    memories: sessionMemories,
                    browserAutomationEnabled,
                    confirmSensitiveActions,
                    webSearchEnabled,
                    gmailAccessToken,
                    onConfirmationRequired: (pending) => {
                      safeSend({ type: 'confirmation_required', pending });
                    },
                    onMemoryMutation: (mutation) => {
                      safeSend({ type: 'memory_mutation', mutation });
                    },
                    onSourcesDiscovered: (sources) => {
                      safeSend({ type: 'sources', sources });
                    },
                  });

                  safeSend({
                    type: 'tool_result',
                    id: call.id,
                    name: toolName,
                    ok: outcome.ok,
                    rejected: outcome.rejected,
                    summary: outcome.summary,
                    error: outcome.error,
                  });

                  functionResponses.push({
                    id: call.id,
                    name: toolName,
                    response: outcome.ok
                      ? { ok: true, result: outcome.data }
                      : { ok: false, error: outcome.error || 'Tool failed' },
                  });
                }

                if (liveSession && !isClosed) {
                  try {
                    liveSession.sendToolResponse({ functionResponses });
                  } catch {
                    // ignore if session closed mid-tool
                  }
                }
              }
            },
            onerror: (errEvent) => {
              const formatted = formatGeminiError(errEvent, 'live');
              safeSend({ type: 'error', message: formatted.message, code: formatted.code });
            },
            onclose: (closeEvent) => {
              const code = (closeEvent as { code?: number } | undefined)?.code;
              const reason = (closeEvent as { reason?: string } | undefined)?.reason;
              if (reason && code && code !== 1000) {
                const formatted = formatGeminiError(new Error(reason), 'live');
                safeSend({ type: 'error', message: formatted.message, code: formatted.code });
              } else {
                safeSend({ type: 'closed' });
              }
            },
          },
        });

        if (!isClosed) {
          safeSend({
            type: 'ready',
            model: GEMINI_LIVE_MODEL,
            voiceName,
          });
        }
      } catch (err) {
        const formatted = formatGeminiError(err, 'live');
        safeSend({
          type: 'error',
          message: formatted.message,
          code: formatted.code,
          fallbackSuggested: true,
        });
      }
      return;
    }

    if (msg.type === 'audio' && typeof msg.data === 'string' && liveSession) {
      try {
        liveSession.sendRealtimeInput({
          audio: {
            data: msg.data,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } catch {
        // ignore transient send errors
      }
      return;
    }

    if (msg.type === 'text' && typeof msg.text === 'string' && liveSession) {
      try {
        liveSession.sendRealtimeInput({
          text: msg.text,
        });
      } catch {
        // ignore
      }
      return;
    }

    if (msg.type === 'close') {
      cleanup();
    }
  });
}
