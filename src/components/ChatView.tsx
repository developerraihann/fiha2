import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  ArrowUp,
  AudioLines,
  Brain,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Mic,
  Newspaper,
  Paperclip,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Volume2,
  VolumeX,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  AttachmentItem,
  ChatMessage,
  PendingConfirmation,
  ToolExecutionRecord,
} from '../types/fiha';
import { confirmSensitiveAction, transcribeAudioBlob } from '../lib/api';
import { FihaAvatar, FihaOrb } from './FihaOrb';

interface ChatViewProps {
  messages: ChatMessage[];
  settings: AppSettings;
  isGenerating: boolean;
  generationPhase: string;
  pendingConfirmation: PendingConfirmation | null;
  speakingMessageId: string | null;
  onSendMessage: (text: string, attachments: AttachmentItem[]) => void;
  onStopGeneration: () => void;
  onRegenerateLast: () => void;
  onSpeakMessage: (message: ChatMessage) => void;
  onStopSpeaking: () => void;
  onOpenLiveVoice: () => void;
  onConfirmationHandled: () => void;
}

const SUGGESTIONS = [
  {
    title: 'Open a new browser tab',
    subtitle: 'Open YouTube, Gmail, or any website in Chrome',
    prompt: 'Fiha, amar jonno ekta new tab open koro এবং YouTube ওপেন করো।',
    icon: Globe,
  },
  {
    title: "Find today's latest news",
    subtitle: 'Live web search with verified sources and dates',
    prompt: 'আজকের গুরুত্বপূর্ণ টেকনোলজি ও AI নিউজগুলো খুঁজে সংক্ষেপে বলো।',
    icon: Newspaper,
  },
  {
    title: 'Research something on the internet',
    subtitle: 'Compare tools, tutorials, or current documentation',
    prompt: 'Research the best lightweight productivity workflows for web developers in 2026 and include verified links.',
    icon: Search,
  },
  {
    title: 'Remember something important',
    subtitle: 'Save your projects, preferences, or goals to memory',
    prompt: 'মনে রেখো, আমি আমার ওয়েবসাইট ও টেকনোলজি প্রজেক্টের জন্য পরিষ্কার, আধুনিক বাংলা ও ইংরেজি কনটেন্ট তৈরি করতে পছন্দ করি।',
    icon: Brain,
  },
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function safeHref(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function ToolRow({ tool }: { tool: ToolExecutionRecord }) {
  const [expanded, setExpanded] = useState(false);

  const statusIcon =
    tool.status === 'running' ? (
      <Loader2 className="w-3.5 h-3.5 text-indigo-400 animate-spin shrink-0" />
    ) : tool.status === 'success' ? (
      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
    ) : tool.status === 'pending_confirmation' ? (
      <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
    ) : (
      <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
    );

  const labelText =
    tool.status === 'running'
      ? `Running ${tool.name}...`
      : tool.status === 'pending_confirmation'
        ? `Awaiting approval for ${tool.name}`
        : tool.summary || (tool.status === 'success' ? `Completed ${tool.name}` : tool.error || `Failed ${tool.name}`);

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 px-3 py-2 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center justify-between gap-3 text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {statusIcon}
          <span className="font-mono text-slate-700 dark:text-slate-300 shrink-0">{tool.name}</span>
          <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-600 dark:text-slate-400 truncate">{labelText}</span>
        </div>
        <span className="text-[11px] text-slate-400 shrink-0">
          {expanded ? 'Hide' : 'Details'}
        </span>
      </button>

      {expanded && (
        <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 overflow-x-auto">
          <div>
            <span className="text-slate-400">Args: </span>
            {JSON.stringify(tool.args)}
          </div>
          {tool.error && <div className="text-rose-500 dark:text-rose-400">Error: {tool.error}</div>}
          {tool.result !== undefined && (
            <pre className="whitespace-pre-wrap break-words text-[11px] max-h-40 overflow-y-auto text-slate-700 dark:text-slate-300">
              {typeof tool.result === 'string'
                ? tool.result
                : JSON.stringify(tool.result, null, 2).slice(0, 1500)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatView({
  messages,
  settings,
  isGenerating,
  generationPhase,
  pendingConfirmation,
  speakingMessageId,
  onSendMessage,
  onStopGeneration,
  onRegenerateLast,
  onSpeakMessage,
  onStopSpeaking,
  onOpenLiveVoice,
  onConfirmationHandled,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isGenerating, pendingConfirmation?.requestId]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const handleSubmit = () => {
    const trimmed = input.trim();
    if ((!trimmed && attachments.length === 0) || isGenerating) return;
    onSendMessage(trimmed, attachments);
    setInput('');
    setAttachments([]);
    setMicError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const allowedMax = 8 * 1024 * 1024; // 8 MB per file
    const next: AttachmentItem[] = [];

    for (const file of Array.from(files).slice(0, 4)) {
      if (file.size > allowedMax) {
        setMicError(`File "${file.name}" exceeds the 8 MB limit.`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!base64) continue;
      next.push({
        id: crypto.randomUUID(),
        name: file.name,
        mimeType: file.type || 'text/plain',
        size: file.size,
        dataBase64: base64,
        previewUrl: file.type.startsWith('image/') ? dataUrl : undefined,
      });
    }
    setAttachments((prev) => [...prev, ...next].slice(0, 4));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const toggleDictation = async () => {
    setMicError(null);

    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const audioConstraints: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true };
      if (settings.microphoneDeviceId && settings.microphoneDeviceId !== 'default') {
        audioConstraints.deviceId = { ideal: settings.microphoneDeviceId };
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordedChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        setIsTranscribing(true);
        try {
          const transcript = await transcribeAudioBlob(blob);
          if (transcript) {
            setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
            textareaRef.current?.focus();
          }
        } catch (err) {
          setMicError(err instanceof Error ? err.message : 'Could not transcribe voice recording.');
        } finally {
          setIsTranscribing(false);
        }
      };

      recorder.start();
      setIsRecording(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMicError(
        msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')
          ? 'Microphone permission denied. Please enable microphone access in your browser.'
          : 'Unable to access microphone.'
      );
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleConfirmationDecision = async (approved: boolean) => {
    if (!pendingConfirmation || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmSensitiveAction(pendingConfirmation.requestId, approved);
      onConfirmationHandled();
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#F8FAFC] dark:bg-[#070A13]">
      {/* Scrollable Main Thread or Welcome Screen */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-8">
        {messages.length === 0 ? (
          <div className="max-w-3xl mx-auto min-h-full flex flex-col items-center justify-center py-10">
            <FihaOrb mode="idle" size="md" animated={settings.animationsEnabled} />

            <h1 className="mt-6 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-center text-balance">
              Hello! I&apos;m {settings.assistantName}.
            </h1>
            <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 text-center max-w-lg leading-relaxed">
              Your personal AI assistant. Ready to help you with anything.
            </p>

            {/* 4 Interactive Suggestion Cards */}
            <div className="mt-9 w-full grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {SUGGESTIONS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.title}
                    onClick={() => onSendMessage(item.prompt, [])}
                    className="group text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0D1221] hover:border-indigo-400/60 dark:hover:border-indigo-500/50 hover:bg-slate-50 dark:hover:bg-[#12192E] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 mt-0.5">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-300 transition-colors">
                          {item.title}
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          {item.subtitle}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto py-6 space-y-6">
            {messages.map((msg, index) => {
              const isUser = msg.role === 'user';
              const isLastAssistant =
                !isUser && index === messages.length - 1;
              const isThisSpeaking = speakingMessageId === msg.id;

              return (
                <div
                  key={msg.id}
                  className={`flex gap-3.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && <FihaAvatar size="sm" className="mt-1" />}

                  <div className={`min-w-0 ${isUser ? 'max-w-[82%]' : 'flex-1 max-w-full'}`}>
                    {/* Metadata row: unboxed text with middot separator */}
                    <div
                      className={`flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1.5 ${
                        isUser ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {isUser ? 'You' : settings.assistantName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatTime(msg.timestamp)}</span>
                      {!isUser && msg.model && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px]">{msg.model}</span>
                        </>
                      )}
                    </div>

                    {/* Tool Executions */}
                    {!isUser && msg.toolExecutions && msg.toolExecutions.length > 0 && (
                      <div className="mb-2.5 space-y-1.5">
                        {msg.toolExecutions.map((tool) => (
                          <ToolRow key={tool.id} tool={tool} />
                        ))}
                      </div>
                    )}

                    {/* Message Body */}
                    <div
                      className={
                        isUser
                          ? 'rounded-2xl rounded-tr-sm bg-indigo-600 text-white px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap break-words'
                          : msg.isError
                            ? 'rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200'
                            : 'text-[15px] leading-7 text-slate-800 dark:text-slate-100'
                      }
                    >
                      {isUser ? (
                        <>
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mb-2 flex flex-wrap gap-2">
                              {msg.attachments.map((att) => (
                                <span
                                  key={att.id}
                                  className="inline-flex items-center gap-1.5 text-xs bg-white/15 px-2.5 py-1 rounded-md"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  <span className="truncate max-w-[180px]">{att.name}</span>
                                </span>
                              ))}
                            </div>
                          )}
                          <div>{msg.content}</div>
                        </>
                      ) : msg.content ? (
                        <div className="prose prose-sm sm:prose-base dark:prose-invert max-w-none prose-p:my-2 prose-pre:bg-slate-900 prose-pre:border prose-pre:border-slate-800 prose-code:text-indigo-600 dark:prose-code:text-indigo-300 prose-a:text-indigo-600 dark:prose-a:text-indigo-400">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={{
                              a: ({ href, children }) => {
                                const valid = safeHref(href);
                                if (!valid) return <span>{children}</span>;
                                return (
                                  <a
                                    href={valid}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="underline decoration-indigo-400/50 hover:decoration-indigo-400"
                                  >
                                    {children}
                                  </a>
                                );
                              },
                            }}
                          >
                            {msg.content}
                          </ReactMarkdown>
                        </div>
                      ) : (
                        isGenerating &&
                        isLastAssistant && (
                          <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 py-1">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                            <span>
                              {generationPhase === 'processing_results'
                                ? 'Reviewing tool results...'
                                : `${settings.assistantName} is thinking...`}
                            </span>
                          </div>
                        )
                      )}
                    </div>

                    {/* Grounded Web Search Sources */}
                    {!isUser && msg.sources && msg.sources.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                          Sources
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                          {msg.sources.map((src, i) => {
                            const valid = safeHref(src.uri);
                            if (!valid) return null;
                            return (
                              <a
                                key={`${src.uri}_${i}`}
                                href={valid}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline max-w-[260px]"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span className="truncate">{src.title}</span>
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Memory activity indicator */}
                    {!isUser && msg.memoryEvents && msg.memoryEvents.length > 0 && (
                      <div className="mt-2.5 flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400">
                        <Brain className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {msg.memoryEvents
                            .map((ev) =>
                              ev.action === 'saved'
                                ? `Saved to memory: ${ev.content}`
                                : ev.action === 'updated'
                                  ? `Updated memory: ${ev.content}`
                                  : `Removed memory: ${ev.content}`
                            )
                            .join(' · ')}
                        </span>
                      </div>
                    )}

                    {/* Assistant message actions */}
                    {!isUser && msg.content && !(isGenerating && isLastAssistant) && (
                      <div className="mt-2 flex items-center gap-1 text-slate-400">
                        <button
                          onClick={() => handleCopy(msg.id, msg.content)}
                          title="Copy response"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                              <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        <button
                          onClick={() =>
                            isThisSpeaking ? onStopSpeaking() : onSpeakMessage(msg)
                          }
                          title={isThisSpeaking ? 'Stop speaking' : `Speak with ${settings.voicePreset}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors"
                        >
                          {isThisSpeaking ? (
                            <>
                              <VolumeX className="w-3.5 h-3.5 text-indigo-500" />
                              <span className="text-indigo-600 dark:text-indigo-400">Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>Listen</span>
                            </>
                          )}
                        </button>

                        {isLastAssistant && (
                          <button
                            onClick={onRegenerateLast}
                            title="Regenerate response"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Sensitive Browser Action Confirmation Card */}
            {pendingConfirmation && (
              <div className="rounded-xl border border-amber-400/50 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-4">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                      Browser Action Approval Required
                    </div>
                    <p className="mt-1 text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                      {pendingConfirmation.reason}
                    </p>
                    <div className="mt-2 font-mono text-[11px] text-amber-800 dark:text-amber-300/90 break-all">
                      {pendingConfirmation.toolName}({JSON.stringify(pendingConfirmation.args)})
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <button
                        disabled={confirmBusy}
                        onClick={() => handleConfirmationDecision(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-60 transition-colors"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Allow Action
                      </button>
                      <button
                        disabled={confirmBusy}
                        onClick={() => handleConfirmationDecision(false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/20 text-xs font-medium disabled:opacity-60 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        Deny
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Bottom Input Composer */}
      <div className="px-4 lg:px-8 pb-4 pt-2 shrink-0">
        <div className="max-w-3xl mx-auto">
          {micError && (
            <div className="mb-2 rounded-lg border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-200">
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {micError}
              </span>
              <button onClick={() => setMicError(null)} className="p-0.5 hover:opacity-80">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Attachments preview */}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-300"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="w-5 h-5 rounded object-cover"
                    />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-indigo-500" />
                  )}
                  <span className="truncate max-w-[160px]">{att.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    className="text-slate-400 hover:text-rose-500"
                    title="Remove attachment"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] shadow-sm focus-within:border-indigo-500/70 transition-colors">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={`Message ${settings.assistantName} in Bangla, Banglish, or English...`}
              className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none max-h-44"
            />

            <div className="px-3 pb-2.5 pt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,application/pdf,.txt,.md,.json,.csv,.js,.ts,.html,.css"
                  className="hidden"
                  onChange={(e) => handleFilesSelected(e.target.files)}
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach file or image"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={toggleDictation}
                  disabled={isTranscribing}
                  title={isRecording ? 'Stop dictation' : 'Voice dictation (Bangla / English)'}
                  className={`inline-flex items-center justify-center h-9 px-2.5 gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                    isRecording
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {isTranscribing ? (
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                  {isRecording && <span>Listening...</span>}
                  {isTranscribing && <span>Transcribing...</span>}
                </button>

                <button
                  type="button"
                  onClick={onOpenLiveVoice}
                  title="Start real-time Live Voice conversation"
                  className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 transition-colors whitespace-nowrap"
                >
                  <AudioLines className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Voice Chat</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {isGenerating ? (
                  <button
                    type="button"
                    onClick={onStopGeneration}
                    title="Stop generation"
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 transition-opacity"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={!input.trim() && attachments.length === 0}
                    title="Send message (Enter)"
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:hover:bg-indigo-600 text-white transition-colors"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 px-1">
            <span>Enter to send · Shift + Enter for new line</span>
            <span className="hidden sm:inline">
              {settings.autoMemoryEnabled ? 'Auto-memory active' : 'Auto-memory paused'} · {settings.voicePreset} voice
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
