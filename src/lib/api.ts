import type {
  AppSettings,
  ExtensionStatusSnapshot,
  GroundingSource,
  MemoryCategory,
  MemoryItem,
  PendingConfirmation,
} from '../types/fiha';

export interface StreamChatCallbacks {
  onStatus?: (state: string) => void;
  onDelta?: (text: string) => void;
  onToolStart?: (tool: { id: string; name: string; args: Record<string, unknown>; timestamp: string }) => void;
  onToolResult?: (result: {
    id: string;
    name: string;
    ok: boolean;
    rejected?: boolean;
    summary: string;
    result?: unknown;
    error?: string;
    timestamp: string;
  }) => void;
  onConfirmationRequired?: (pending: PendingConfirmation, toolExecId: string) => void;
  onMemoryMutation?: (mutation: {
    action: 'saved' | 'updated' | 'deleted';
    id: string;
    content: string;
    category?: MemoryCategory;
  }) => void;
  onSources?: (sources: GroundingSource[]) => void;
  onDone?: (payload: { model: string; sources: GroundingSource[] }) => void;
  onError?: (message: string, code?: string) => void;
}

export async function streamFihaChat(
  params: {
    messages: Array<{
      role: 'user' | 'assistant';
      content: string;
      attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>;
    }>;
    memories: MemoryItem[];
    settings: AppSettings;
    signal?: AbortSignal;
  },
  callbacks: StreamChatCallbacks
): Promise<void> {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      messages: params.messages,
      memories: params.memories,
      model: params.settings.model,
      assistantName: params.settings.assistantName,
      languagePreference: params.settings.languagePreference,
      thinkingLevel: params.settings.thinkingLevel,
      temperature: params.settings.temperature,
      browserAutomationEnabled: params.settings.browserAutomationEnabled,
      confirmSensitiveActions: params.settings.confirmSensitiveActions,
      webSearchEnabled: params.settings.webSearchEnabled,
    }),
  });

  if (!response.ok || !response.body) {
    let errText = `Server returned HTTP ${response.status}`;
    try {
      const json = (await response.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // ignore
    }
    callbacks.onError?.(errText);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchEvent = (eventType: string, rawData: string) => {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    switch (eventType) {
      case 'status':
        callbacks.onStatus?.(String(parsed.state || 'thinking'));
        break;
      case 'delta':
        if (typeof parsed.text === 'string') callbacks.onDelta?.(parsed.text);
        break;
      case 'tool_start':
        callbacks.onToolStart?.(
          parsed as { id: string; name: string; args: Record<string, unknown>; timestamp: string }
        );
        break;
      case 'tool_result':
        callbacks.onToolResult?.(
          parsed as {
            id: string;
            name: string;
            ok: boolean;
            rejected?: boolean;
            summary: string;
            result?: unknown;
            error?: string;
            timestamp: string;
          }
        );
        break;
      case 'confirmation_required':
        callbacks.onConfirmationRequired?.(
          parsed.pending as PendingConfirmation,
          String(parsed.toolExecId || '')
        );
        break;
      case 'memory_mutation':
        callbacks.onMemoryMutation?.(
          parsed as {
            action: 'saved' | 'updated' | 'deleted';
            id: string;
            content: string;
            category?: MemoryCategory;
          }
        );
        break;
      case 'sources':
        if (Array.isArray(parsed.sources)) {
          callbacks.onSources?.(parsed.sources as GroundingSource[]);
        }
        break;
      case 'done':
        callbacks.onDone?.({
          model: String(parsed.model || params.settings.model),
          sources: Array.isArray(parsed.sources) ? (parsed.sources as GroundingSource[]) : [],
        });
        break;
      case 'error':
        callbacks.onError?.(String(parsed.message || 'Unknown error'), String(parsed.code || ''));
        break;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';

    for (const block of blocks) {
      if (!block.trim() || block.startsWith(':')) continue;
      let eventType = 'message';
      let dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        dispatchEvent(eventType, dataLines.join('\n'));
      }
    }
  }
}

export async function confirmSensitiveAction(requestId: string, approved: boolean): Promise<boolean> {
  const res = await fetch(`/api/chat/confirm/${encodeURIComponent(requestId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approved }),
  });
  return res.ok;
}

export async function extractMemoriesFromTurn(
  userMessage: string,
  assistantMessage: string,
  existingMemories: MemoryItem[]
): Promise<
  Array<{
    action: 'add' | 'update';
    memoryId?: string;
    content: string;
    category: MemoryCategory;
  }>
> {
  try {
    const res = await fetch('/api/memory/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userMessage, assistantMessage, existingMemories }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      actions?: Array<{
        action: 'add' | 'update';
        memoryId?: string;
        content: string;
        category: MemoryCategory;
      }>;
    };
    return Array.isArray(data.actions) ? data.actions : [];
  } catch {
    return [];
  }
}

export async function generateConversationTitle(
  userMessage: string,
  assistantMessage: string
): Promise<string> {
  try {
    const res = await fetch('/api/chat/title', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userMessage, assistantMessage }),
    });
    if (!res.ok) return userMessage.slice(0, 48);
    const data = (await res.json()) as { title?: string };
    return data.title || userMessage.slice(0, 48);
  } catch {
    return userMessage.slice(0, 48);
  }
}

export async function transcribeAudioBlob(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const audioBase64 = btoa(binary);
  const res = await fetch('/api/voice/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64,
      mimeType: blob.type || 'audio/webm',
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Transcription failed');
  }
  const data = (await res.json()) as { text?: string };
  return data.text || '';
}

export async function fetchExtensionStatus(): Promise<ExtensionStatusSnapshot> {
  const res = await fetch('/api/extension/status');
  if (!res.ok) {
    throw new Error('Could not fetch extension bridge status');
  }
  return (await res.json()) as ExtensionStatusSnapshot;
}

export async function rotateExtensionToken(): Promise<ExtensionStatusSnapshot> {
  const res = await fetch('/api/extension/rotate-token', { method: 'POST' });
  if (!res.ok) {
    throw new Error('Could not rotate pairing token');
  }
  return (await res.json()) as ExtensionStatusSnapshot;
}
