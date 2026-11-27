import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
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
  GroundingSource,
  MemoryCategory,
  MemoryItem,
  PendingConfirmation,
} from '../types/fiha';
import { confirmSensitiveAction } from '../lib/api';
import {
  computeRmsLevel,
  float32ToBase64Pcm16,
  LivePcmPlayer,
} from '../lib/voice';
import { FihaOrb } from './FihaOrb';

interface LiveVoiceOverlayProps {
  settings: AppSettings;
  memories: MemoryItem[];
  onClose: () => void;
  onTurnCommitted: (userText: string, assistantText: string, sources?: GroundingSource[]) => void;
  onMemoryMutation: (mutation: {
    action: 'saved' | 'updated' | 'deleted';
    id: string;
    content: string;
    category?: MemoryCategory;
  }) => void;
}

interface LiveTranscriptLine {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
}

export function LiveVoiceOverlay({
  settings,
  memories,
  onClose,
  onTurnCommitted,
  onMemoryMutation,
}: LiveVoiceOverlayProps) {
  const [status, setStatus] = useState<'connecting' | 'listening' | 'speaking' | 'working' | 'error'>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [audioMuted, setAudioMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [lines, setLines] = useState<LiveTranscriptLine[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);

  const micMutedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const playerRef = useRef<LivePcmPlayer | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const currentUserBufRef = useRef('');
  const currentAssistantBufRef = useRef('');
  const currentSourcesRef = useRef<GroundingSource[]>([]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    playerRef.current?.setVolume(audioMuted ? 0 : settings.voiceVolume);
  }, [audioMuted, settings.voiceVolume]);

  useEffect(() => {
    let disposed = false;

    const player = new LivePcmPlayer(settings.voiceVolume, (speaking) => {
      if (!disposed) {
        setStatus((prev) => {
          if (prev === 'error' || prev === 'connecting') return prev;
          return speaking ? 'speaking' : 'listening';
        });
      }
    });
    playerRef.current = player;

    const startLiveSession = async () => {
      try {
        // 1. Request microphone access first
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };
        if (settings.microphoneDeviceId && settings.microphoneDeviceId !== 'default') {
          audioConstraints.deviceId = { ideal: settings.microphoneDeviceId };
        }

        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        if (disposed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        // 2. Connect to server-side Gemini Live WebSocket proxy
        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const ws = new WebSocket(`${proto}://${window.location.host}/ws/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'init',
              voicePreset: settings.voicePreset === 'Achernar' ? 'Achernar' : 'Aoede',
              assistantName: settings.assistantName,
              languagePreference: settings.languagePreference,
              memories,
              browserAutomationEnabled: settings.browserAutomationEnabled,
              confirmSensitiveActions: settings.confirmSensitiveActions,
              webSearchEnabled: settings.webSearchEnabled,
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
            setStatus('listening');
            // Begin streaming 16kHz PCM microphone audio
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const inputCtx = new AudioCtx({ sampleRate: 16000 });
            inputCtxRef.current = inputCtx;

            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;

            processor.onaudioprocess = (e) => {
              if (disposed || micMutedRef.current || ws.readyState !== WebSocket.OPEN) return;
              const channel = e.inputBuffer.getChannelData(0);
              const rms = computeRmsLevel(channel);
              setAudioLevel(rms);
              const base64 = float32ToBase64Pcm16(channel);
              ws.send(JSON.stringify({ type: 'audio', data: base64 }));
            };

            source.connect(processor);
            processor.connect(inputCtx.destination);
            return;
          }

          if (msg.type === 'audio' && typeof msg.data === 'string') {
            const outLevel = player.enqueueBase64Pcm(msg.data);
            setAudioLevel(outLevel);
            return;
          }

          if (msg.type === 'interrupted') {
            player.interrupt();
            setStatus('listening');
            return;
          }

          if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
            currentUserBufRef.current += msg.text;
            const snap = currentUserBufRef.current.trim();
            if (snap) {
              setLines((prev) => {
                const last = prev[prev.length - 1];
                if (last && last.role === 'user' && last.id.startsWith('live_u_')) {
                  return [...prev.slice(0, -1), { ...last, text: snap }];
                }
                return [...prev, { id: `live_u_${Date.now()}`, role: 'user', text: snap }];
              });
            }
            return;
          }

          if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
            currentAssistantBufRef.current += msg.text;
            const snap = currentAssistantBufRef.current.trim();
            if (snap) {
              setLines((prev) => {
                const last = prev[prev.length - 1];
                if (last && last.role === 'assistant' && last.id.startsWith('live_a_')) {
                  return [...prev.slice(0, -1), { ...last, text: snap }];
                }
                return [...prev, { id: `live_a_${Date.now()}`, role: 'assistant', text: snap }];
              });
            }
            return;
          }

          if (msg.type === 'sources' && Array.isArray(msg.sources)) {
            currentSourcesRef.current = msg.sources as GroundingSource[];
            return;
          }

          if (msg.type === 'turn_complete') {
            const u = currentUserBufRef.current.trim();
            const a = currentAssistantBufRef.current.trim();
            const sources = [...currentSourcesRef.current];
            currentUserBufRef.current = '';
            currentAssistantBufRef.current = '';
            currentSourcesRef.current = [];
            if (u || a) {
              onTurnCommitted(u || '(Voice input)', a || '(Spoken response)', sources);
            }
            setLines((prev) =>
              prev.map((l) =>
                l.id.startsWith('live_') ? { ...l, id: `done_${l.id}` } : l
              )
            );
            return;
          }

          if (msg.type === 'tool_start') {
            setStatus('working');
            setLines((prev) => [
              ...prev,
              {
                id: `tool_${Date.now()}`,
                role: 'tool',
                text: `Running ${String(msg.name || 'tool')}...`,
              },
            ]);
            return;
          }

          if (msg.type === 'tool_result') {
            setStatus('listening');
            setLines((prev) => [
              ...prev,
              {
                id: `tool_res_${Date.now()}`,
                role: 'tool',
                text: `${String(msg.name || 'tool')}: ${String(msg.summary || (msg.ok ? 'Completed' : msg.error || 'Failed'))}`,
              },
            ]);
            return;
          }

          if (msg.type === 'confirmation_required' && msg.pending) {
            setPendingConfirm(msg.pending as PendingConfirmation);
            return;
          }

          if (msg.type === 'memory_mutation' && msg.mutation) {
            onMemoryMutation(
              msg.mutation as {
                action: 'saved' | 'updated' | 'deleted';
                id: string;
                content: string;
                category?: MemoryCategory;
              }
            );
            return;
          }

          if (msg.type === 'error') {
            setStatus('error');
            setErrorMessage(
              String(
                msg.message ||
                  'Gemini Live Voice session encountered an error. You can still use voice dictation and female TTS in text chat.'
              )
            );
            return;
          }

          if (msg.type === 'closed') {
            if (!disposed) {
              setStatus((prev) => (prev === 'error' ? prev : 'error'));
              setErrorMessage((prev) => prev || 'Voice session ended.');
            }
          }
        };

        ws.onerror = () => {
          if (!disposed) {
            setStatus('error');
            setErrorMessage('Could not connect to Fiha Live Voice server.');
          }
        };
      } catch (err) {
        if (!disposed) {
          setStatus('error');
          const raw = err instanceof Error ? err.message : String(err);
          if (raw.toLowerCase().includes('permission') || raw.toLowerCase().includes('notallowed')) {
            setErrorMessage(
              'Microphone permission was denied. Please allow microphone access in your browser and try again.'
            );
          } else {
            setErrorMessage(raw || 'Failed to initialize live voice mode.');
          }
        }
      }
    };

    startLiveSession();

    return () => {
      disposed = true;
      try {
        processorRef.current?.disconnect();
        inputCtxRef.current?.close().catch(() => {});
        streamRef.current?.getTracks().forEach((t) => t.stop());
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'close' }));
          wsRef.current.close();
        }
      } catch {
        // ignore cleanup errors
      }
      player.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConfirmDecision = async (approved: boolean) => {
    if (!pendingConfirm) return;
    const reqId = pendingConfirm.requestId;
    setPendingConfirm(null);
    await confirmSensitiveAction(reqId, approved);
  };

  const handleStopAudio = () => {
    playerRef.current?.interrupt();
    setStatus('listening');
  };

  const statusText =
    status === 'connecting'
      ? 'Connecting to Fiha Live Voice...'
      : status === 'speaking'
        ? `${settings.assistantName} is speaking (${settings.voicePreset}) — speak anytime to interrupt`
        : status === 'working'
          ? 'Executing browser or search tool...'
          : status === 'error'
            ? 'Voice session unavailable'
            : micMuted
              ? 'Microphone muted'
              : 'Listening in Bangla, Banglish & English...';

  return (
    <div className="fixed inset-0 z-50 bg-[#060912]/95 backdrop-blur-xl flex flex-col text-slate-100">
      {/* Header */}
      <div className="h-14 px-6 flex items-center justify-between border-b border-slate-800/80">
        <div className="flex items-center gap-3 text-sm">
          <span className="font-semibold text-white">{settings.assistantName} Live Voice</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-xs text-slate-400">Female Voice: {settings.voicePreset}</span>
        </div>
        <button
          onClick={onClose}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
          <span>Back to Chat</span>
        </button>
      </div>

      {/* Main Orb & Transcript Stage */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-8 overflow-y-auto">
        <FihaOrb
          mode={
            status === 'speaking'
              ? 'speaking'
              : status === 'working'
                ? 'thinking'
                : status === 'listening' && !micMuted
                  ? 'listening'
                  : 'idle'
          }
          level={audioLevel}
          size="lg"
          animated={settings.animationsEnabled}
        />

        <p className="mt-6 text-base font-medium text-white text-center">{statusText}</p>

        {/* Live wave indicator when listening or speaking */}
        {(status === 'listening' || status === 'speaking') && !micMuted && (
          <div className="mt-4 flex items-center justify-center gap-1 h-6" aria-hidden="true">
            {[0, 120, 240, 180, 90, 210, 60].map((delay, i) => (
              <span
                key={i}
                className={`w-1 rounded-full ${
                  status === 'speaking' ? 'bg-violet-400' : 'bg-sky-400'
                } animate-fiha-wave`}
                style={{
                  height: `${Math.max(8, Math.min(24, 10 + audioLevel * 18 + (i % 3) * 4))}px`,
                  animationDelay: `${delay}ms`,
                }}
              />
            ))}
          </div>
        )}

        {/* Error notice */}
        {errorMessage && (
          <div className="mt-6 max-w-md w-full rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 flex items-start gap-3 text-sm text-rose-200">
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-rose-100">Voice connection issue</p>
              <p className="mt-1 text-xs text-rose-200/80 leading-relaxed">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Sensitive Action Confirmation inside Voice Mode */}
        {pendingConfirm && (
          <div className="mt-6 max-w-md w-full rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-left">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-amber-100">Confirm Browser Action</p>
                <p className="mt-1 text-xs text-amber-200/90">{pendingConfirm.reason}</p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    onClick={() => handleConfirmDecision(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve
                  </button>
                  <button
                    onClick={() => handleConfirmDecision(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Live Transcript Feed */}
        {lines.length > 0 && (
          <div className="mt-8 w-full max-w-2xl max-h-48 overflow-y-auto space-y-2.5 border-t border-slate-800/80 pt-4">
            {lines.slice(-6).map((line) => (
              <div
                key={line.id}
                className={`text-sm leading-relaxed ${
                  line.role === 'user'
                    ? 'text-slate-300'
                    : line.role === 'tool'
                      ? 'text-xs font-mono text-indigo-300 flex items-center gap-1.5'
                      : 'text-white'
                }`}
              >
                {line.role === 'tool' && <Wrench className="w-3.5 h-3.5 shrink-0" />}
                {line.role !== 'tool' && (
                  <span className="text-xs font-medium text-slate-500 mr-2">
                    {line.role === 'user' ? 'You:' : `${settings.assistantName}:`}
                  </span>
                )}
                <span>{line.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom Voice Controls */}
      <div className="pb-8 pt-4 px-6 flex items-center justify-center gap-4 border-t border-slate-800/80">
        <button
          onClick={() => setMicMuted((m) => !m)}
          className={`inline-flex items-center gap-2 h-11 px-4 rounded-xl text-sm font-medium transition-colors ${
            micMuted
              ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
              : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
        >
          {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          <span>{micMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
        </button>

        <button
          onClick={() => {
            if (status === 'speaking') {
              handleStopAudio();
            } else {
              setAudioMuted((m) => !m);
            }
          }}
          className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-medium transition-colors"
        >
          {audioMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          <span>
            {status === 'speaking' ? 'Interrupt Audio' : audioMuted ? 'Unmute Audio' : 'Mute Audio'}
          </span>
        </button>

        <button
          onClick={onClose}
          className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors"
        >
          <PhoneOff className="w-4 h-4" />
          <span>End Session</span>
        </button>
      </div>
    </div>
  );
}
