import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  Brain,
  Check,
  Download,
  ExternalLink,
  Mic,
  MicOff,
  PhoneOff,
  ShieldAlert,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  ExtensionConnectionState,
  FemaleVoicePreset,
  GroundingSource,
  MemoryCategory,
  MemoryItem,
  PendingConfirmation,
} from '../types/fiha';
import { confirmSensitiveAction } from '../lib/api';
import { downloadFihaExtensionZip } from '../lib/extensionDownload';
import {
  computeRmsLevel,
  downsampleTo16kHz,
  float32ToBase64Pcm16,
  LivePcmPlayer,
} from '../lib/voice';
import { FihaOrb } from './FihaOrb';

interface VoiceHomeProps {
  settings: AppSettings;
  memories: MemoryItem[];
  extensionState: ExtensionConnectionState;
  gmailAccessToken: string | null;
  onVoicePresetChange: (preset: FemaleVoicePreset) => void;
  onOpenExtensionPanel: () => void;
  onOpenGmailPanel: () => void;
  onTurnCommitted: (userText: string, assistantText: string, sources?: GroundingSource[]) => void;
  onMemoryMutation: (mutation: {
    action: 'saved' | 'updated' | 'deleted';
    id: string;
    content: string;
    category?: MemoryCategory;
  }) => void;
}

const VOICE_OPTIONS: Array<{ id: FemaleVoicePreset; label: string }> = [
  { id: 'Aoede', label: 'Aoede' },
  { id: 'Leda', label: 'Leda' },
  { id: 'Achernar', label: 'Achernar' },
  { id: 'Kore', label: 'Kore' },
];

function safeHref(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
  } catch {
    return undefined;
  }
  return undefined;
}

export function VoiceHome({
  settings,
  memories,
  extensionState,
  gmailAccessToken,
  onVoicePresetChange,
  onOpenExtensionPanel,
  onOpenGmailPanel,
  onTurnCommitted,
  onMemoryMutation,
}: VoiceHomeProps) {
  const [sessionState, setSessionState] = useState<
    'idle' | 'connecting' | 'listening' | 'speaking' | 'working' | 'error'
  >('idle');
  const [micMuted, setMicMuted] = useState(false);
  const [audioMuted, setAudioMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [lastUserSpeech, setLastUserSpeech] = useState('');
  const [lastFihaSpeech, setLastFihaSpeech] = useState('');
  const [activeToolNote, setActiveToolNote] = useState<string | null>(null);
  const [recentMemoryNote, setRecentMemoryNote] = useState<string | null>(null);
  const [sources, setSources] = useState<GroundingSource[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [downloadingExt, setDownloadingExt] = useState(false);

  const micMutedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const playerRef = useRef<LivePcmPlayer | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const userBufRef = useRef('');
  const assistantBufRef = useRef('');
  const sourcesRef = useRef<GroundingSource[]>([]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    playerRef.current?.setVolume(audioMuted ? 0 : settings.voiceVolume);
  }, [audioMuted, settings.voiceVolume]);

  // Keep an active Live Voice session synced if the user signs into/out of Gmail mid-conversation
  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'gmail_token_update',
          token: gmailAccessToken,
        })
      );
    }
  }, [gmailAccessToken]);

  const stopSession = useCallback(() => {
    try {
      processorRef.current?.disconnect();
      processorRef.current = null;
      inputCtxRef.current?.close().catch(() => {});
      inputCtxRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (wsRef.current) {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'close' }));
        }
        wsRef.current.close();
        wsRef.current = null;
      }
      playerRef.current?.dispose();
      playerRef.current = null;
    } catch {
      // ignore cleanup issues
    }
    setAudioLevel(0);
    setMicMuted(false);
    setActiveToolNote(null);
    setPendingConfirm(null);
    setSessionState('idle');
  }, []);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  const startSession = useCallback(async () => {
    stopSession();
    setErrorMessage(null);
    setLastUserSpeech('');
    setLastFihaSpeech('');
    setSources([]);
    setActiveToolNote(null);
    setSessionState('connecting');

    const player = new LivePcmPlayer(audioMuted ? 0 : settings.voiceVolume, (speaking) => {
      setSessionState((prev) => {
        if (prev === 'idle' || prev === 'error' || prev === 'connecting') return prev;
        return speaking ? 'speaking' : 'listening';
      });
    });
    playerRef.current = player;

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      };
      if (settings.microphoneDeviceId && settings.microphoneDeviceId !== 'default') {
        audioConstraints.deviceId = { ideal: settings.microphoneDeviceId };
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      streamRef.current = stream;

      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${window.location.host}/ws/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'init',
            voicePreset: settings.voicePreset,
            assistantName: settings.assistantName,
            languagePreference: settings.languagePreference,
            memories,
            browserAutomationEnabled: settings.browserAutomationEnabled,
            confirmSensitiveActions: settings.confirmSensitiveActions,
            webSearchEnabled: settings.webSearchEnabled,
            gmailAccessToken,
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          setSessionState('listening');
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const inputCtx = new AudioCtx({ sampleRate: 16000 });
          inputCtxRef.current = inputCtx;

          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          processor.onaudioprocess = (e) => {
            if (micMutedRef.current || ws.readyState !== WebSocket.OPEN) return;
            const rawChannel = e.inputBuffer.getChannelData(0);
            const pcm16k = downsampleTo16kHz(rawChannel, inputCtx.sampleRate);
            const rms = computeRmsLevel(pcm16k);
            setAudioLevel((prev) => prev * 0.4 + rms * 0.6);
            const base64 = float32ToBase64Pcm16(pcm16k);
            ws.send(JSON.stringify({ type: 'audio', data: base64 }));
          };

          source.connect(processor);
          processor.connect(inputCtx.destination);
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          const outLevel = player.enqueueBase64Pcm(msg.data);
          setAudioLevel((prev) => prev * 0.35 + outLevel * 0.65);
          return;
        }

        if (msg.type === 'interrupted') {
          player.interrupt();
          setSessionState('listening');
          return;
        }

        if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          userBufRef.current += msg.text;
          setLastUserSpeech(userBufRef.current.trim());
          return;
        }

        if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          assistantBufRef.current += msg.text;
          setLastFihaSpeech(assistantBufRef.current.trim());
          return;
        }

        if (msg.type === 'sources' && Array.isArray(msg.sources)) {
          const next = msg.sources as GroundingSource[];
          sourcesRef.current = next;
          setSources(next);
          return;
        }

        if (msg.type === 'turn_complete') {
          const u = userBufRef.current.trim();
          const a = assistantBufRef.current.trim();
          const src = [...sourcesRef.current];
          userBufRef.current = '';
          assistantBufRef.current = '';
          sourcesRef.current = [];
          if (u || a) {
            onTurnCommitted(u, a, src);
          }
          return;
        }

        if (msg.type === 'tool_start') {
          setSessionState('working');
          setActiveToolNote(`Running ${String(msg.name || 'action')}...`);
          return;
        }

        if (msg.type === 'tool_result') {
          setSessionState('listening');
          const summary = String(msg.summary || (msg.ok ? 'Done' : msg.error || 'Failed'));
          setActiveToolNote(`${String(msg.name || 'action')} · ${summary}`);
          return;
        }

        if (msg.type === 'confirmation_required' && msg.pending) {
          setPendingConfirm(msg.pending as PendingConfirmation);
          return;
        }

        if (msg.type === 'memory_mutation' && msg.mutation) {
          const mut = msg.mutation as {
            action: 'saved' | 'updated' | 'deleted';
            id: string;
            content: string;
            category?: MemoryCategory;
          };
          onMemoryMutation(mut);
          setRecentMemoryNote(
            mut.action === 'deleted' ? `Removed memory: ${mut.content}` : `Remembered: ${mut.content}`
          );
          setTimeout(() => setRecentMemoryNote(null), 5000);
          return;
        }

        if (msg.type === 'error') {
          setErrorMessage(String(msg.message || 'Voice connection failed.'));
          setSessionState('error');
          return;
        }

        if (msg.type === 'closed') {
          setSessionState((prev) => (prev === 'error' ? prev : 'idle'));
        }
      };

      ws.onerror = () => {
        setErrorMessage('Could not connect to Fiha Live Voice server.');
        setSessionState('error');
      };
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.toLowerCase().includes('permission') || raw.toLowerCase().includes('notallowed')) {
        setErrorMessage('মাইক্রোফোনের পারমিশন দিন যাতে ফিহা আপনার কথা শুনতে পারে। (Microphone permission denied.)');
      } else {
        setErrorMessage(raw || 'Failed to start voice session.');
      }
      setSessionState('error');
    }
  }, [
    audioMuted,
    gmailAccessToken,
    memories,
    onMemoryMutation,
    onTurnCommitted,
    settings.assistantName,
    settings.browserAutomationEnabled,
    settings.confirmSensitiveActions,
    settings.languagePreference,
    settings.microphoneDeviceId,
    settings.voicePreset,
    settings.voiceVolume,
    settings.webSearchEnabled,
    stopSession,
  ]);

  const handleConfirmDecision = async (approved: boolean) => {
    if (!pendingConfirm) return;
    const reqId = pendingConfirm.requestId;
    setPendingConfirm(null);
    await confirmSensitiveAction(reqId, approved);
  };

  const isActive =
    sessionState === 'connecting' ||
    sessionState === 'listening' ||
    sessionState === 'speaking' ||
    sessionState === 'working';

  const statusHeadline =
    sessionState === 'idle'
      ? `হ্যালো, আমি ${settings.assistantName}`
      : sessionState === 'connecting'
        ? 'ভয়েস কানেক্ট হচ্ছে...'
        : sessionState === 'speaking'
          ? `${settings.assistantName} কথা বলছে...`
          : sessionState === 'working'
            ? 'কাজটি করছি, একটু অপেক্ষা করো...'
            : sessionState === 'error'
              ? 'ভয়েস সংযোগে সমস্যা হয়েছে'
              : micMuted
                ? 'মাইক্রোফোন মিউট করা আছে'
                : 'বলো, আমি শুনছি...';

  const statusSubline =
    sessionState === 'idle'
      ? 'ভয়েস অন করে আমার সাথে স্বাভাবিকভাবে কথা বলো — বাংলা, বাংলিশ বা ইংরেজিতে।'
      : sessionState === 'speaking'
        ? 'যেকোনো সময় কথা বললে আমি থেমে তোমার কথা শুনবো।'
        : sessionState === 'listening' && !micMuted
          ? `Female voice: ${settings.voicePreset} · Live conversation`
          : '';

  return (
    <main className="flex-1 flex flex-col items-center justify-between px-4 sm:px-6 py-6 overflow-y-auto bg-[#F8FAFC] dark:bg-[#060913] relative">
      {/* Subtle atmospheric top backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-radial from-indigo-500/10 via-violet-500/5 to-transparent"
      />

      {/* Top Spacer / Voice Selector Strip */}
      <div className="relative z-10 flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800/90">
        {VOICE_OPTIONS.map((v) => (
          <button
            key={v.id}
            type="button"
            disabled={isActive}
            onClick={() => onVoicePresetChange(v.id)}
            title={isActive ? 'Stop voice first to change voice preset' : `Use ${v.label} female voice`}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
              settings.voicePreset === v.id
                ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {/* Center Focal Anchor: Orb + Headline + Single Primary Voice Toggle */}
      <div className="relative z-10 flex flex-col items-center justify-center my-auto py-6 w-full max-w-2xl">
        <button
          type="button"
          onClick={isActive ? stopSession : startSession}
          aria-label={isActive ? 'Stop voice conversation' : 'Start voice conversation'}
          className="group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-full transition-transform active:scale-97 cursor-pointer"
        >
          <FihaOrb
            mode={
              sessionState === 'speaking'
                ? 'speaking'
                : sessionState === 'working' || sessionState === 'connecting'
                  ? 'thinking'
                  : sessionState === 'listening' && !micMuted
                    ? 'listening'
                    : 'idle'
            }
            level={audioLevel}
            size="lg"
            animated={settings.animationsEnabled}
          />
        </button>

        <h1 className="mt-7 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-center text-balance">
          {statusHeadline}
        </h1>

        {statusSubline && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 text-center max-w-md leading-relaxed">
            {statusSubline}
          </p>
        )}

        {/* Live Acoustic Waveform when actively listening/speaking */}
        {(sessionState === 'listening' || sessionState === 'speaking') && !micMuted && (
          <div className="mt-4 flex items-center justify-center gap-1.5 h-7" aria-hidden="true">
            {[0, 120, 240, 160, 80, 210, 50, 170, 110].map((delay, i) => (
              <span
                key={i}
                className={`w-1 rounded-full ${
                  sessionState === 'speaking' ? 'bg-violet-400' : 'bg-sky-400'
                } animate-fiha-wave`}
                style={{
                  height: `${Math.max(8, Math.min(26, 9 + audioLevel * 20 + (i % 3) * 4))}px`,
                  animationDelay: `${delay}ms`,
                }}
              />
            ))}
          </div>
        )}

        {/* Primary Voice Control Bar */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {!isActive ? (
            <button
              type="button"
              onClick={startSession}
              className="inline-flex items-center gap-2.5 h-12 px-7 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-950/30 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <AudioLines className="w-4 h-4" />
              <span>{sessionState === 'error' ? 'Try Voice Again' : 'Start Voice'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setMicMuted((m) => !m)}
                className={`inline-flex items-center gap-2 h-11 px-4 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  micMuted
                    ? 'bg-amber-500/20 text-amber-700 dark:text-amber-200 border border-amber-500/40'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                <span>{micMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (sessionState === 'speaking') {
                    playerRef.current?.interrupt();
                    setSessionState('listening');
                  } else {
                    setAudioMuted((m) => !m);
                  }
                }}
                className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium transition-colors whitespace-nowrap"
              >
                {audioMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                <span>
                  {sessionState === 'speaking'
                    ? 'Interrupt'
                    : audioMuted
                      ? 'Unmute Audio'
                      : 'Mute Audio'}
                </span>
              </button>

              <button
                type="button"
                onClick={stopSession}
                className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors whitespace-nowrap"
              >
                <PhoneOff className="w-4 h-4" />
                <span>Stop Voice</span>
              </button>
            </>
          )}
        </div>

        {/* Error Box */}
        {errorMessage && (
          <div className="mt-6 w-full max-w-lg rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
            <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="font-medium">Voice connection issue</p>
              <p className="mt-1 text-xs opacity-90 leading-relaxed">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Explicit Confirmation Card (used for sending Gmail emails or optional browser prompts) */}
        {pendingConfirm && (
          <div className="mt-6 w-full max-w-lg rounded-xl border border-amber-400/50 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                  {pendingConfirm.toolName === 'gmail_send_email'
                    ? 'Confirm Sending Email'
                    : 'Approve Browser Action'}
                </div>
                <p className="mt-1 text-xs text-amber-900/90 dark:text-amber-200/90 whitespace-pre-line leading-relaxed">
                  {pendingConfirm.reason}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleConfirmDecision(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                  >
                    <Check className="w-3.5 h-3.5" />{' '}
                    {pendingConfirm.toolName === 'gmail_send_email' ? 'Confirm & Send' : 'Allow'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmDecision(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-amber-400/40 text-amber-900 dark:text-amber-200 text-xs font-medium"
                  >
                    <X className="w-3.5 h-3.5" /> Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Subtle Live Spoken Captions + Tool Status (No Chat Clutter) */}
        {(lastUserSpeech || lastFihaSpeech || activeToolNote || recentMemoryNote || sources.length > 0) && (
          <div className="mt-7 w-full max-w-xl border-t border-slate-200/80 dark:border-slate-800/80 pt-4 space-y-2.5 text-center">
            {activeToolNote && (
              <div className="inline-flex items-center justify-center gap-1.5 text-xs font-mono text-indigo-600 dark:text-indigo-400">
                <Wrench className="w-3.5 h-3.5 shrink-0" />
                <span>{activeToolNote}</span>
              </div>
            )}

            {recentMemoryNote && (
              <div className="flex items-center justify-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <Brain className="w-3.5 h-3.5 shrink-0" />
                <span>{recentMemoryNote}</span>
              </div>
            )}

            {lastUserSpeech && (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                <span className="font-medium text-slate-700 dark:text-slate-300">You: </span>
                {lastUserSpeech}
              </p>
            )}

            {lastFihaSpeech && (
              <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                {lastFihaSpeech}
              </p>
            )}

            {sources.length > 0 && (
              <div className="pt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
                {sources.slice(0, 4).map((src, i) => {
                  const valid = safeHref(src.uri);
                  if (!valid) return null;
                  return (
                    <a
                      key={`${src.uri}_${i}`}
                      href={valid}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline max-w-[220px]"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Subtle Bottom Bar: Chrome Extension & Gmail Status */}
      <div className="relative z-10 w-full max-w-2xl flex flex-col sm:flex-row items-center justify-between gap-2 pt-3 border-t border-slate-200/70 dark:border-slate-800/70 text-xs text-slate-500 dark:text-slate-400">
        <span>
          {extensionState === 'connected' || extensionState === 'working'
            ? gmailAccessToken
              ? 'Hands-free Chrome + Gmail ready — বলো "আজকের খবর বলো", "নতুন ইমেইল দেখো" বা "YouTube open koro"'
              : 'Hands-free Chrome connected — ইমেইল চেক/পাঠাতে উপরের Gmail বাটনে Sign in করুন।'
            : 'ব্রাউজার ট্যাব কন্ট্রোল করতে Fiha Chrome Extension ডাউনলোড করে Chrome-এ লোড করুন।'}
        </span>

        <div className="flex items-center gap-3 shrink-0">
          {!gmailAccessToken && (
            <button
              type="button"
              onClick={onOpenGmailPanel}
              className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
            >
              Connect Gmail
            </button>
          )}
          {extensionState !== 'connected' && extensionState !== 'working' && (
            <>
              <button
                type="button"
                disabled={downloadingExt}
                onClick={async () => {
                  if (downloadingExt) return;
                  setDownloadingExt(true);
                  try {
                    await downloadFihaExtensionZip();
                  } catch (err) {
                    setErrorMessage(err instanceof Error ? err.message : 'Extension download failed.');
                  } finally {
                    setDownloadingExt(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingExt ? 'Preparing ZIP...' : 'Download Extension (.zip)'}
              </button>
              <button
                type="button"
                onClick={onOpenExtensionPanel}
                className="text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
              >
                Setup Guide
              </button>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
