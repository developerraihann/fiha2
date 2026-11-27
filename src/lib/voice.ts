import type { FemaleVoicePreset } from '../types/fiha';

// Verified female browser voice name heuristics (used only as offline fallback when Gemini TTS is unavailable)
const FEMALE_VOICE_HINTS = [
  'female',
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'veena',
  'zira',
  'aria',
  'jenny',
  'sara',
  'tanisha',
  'nabanita',
  'google us english',
  'google uk english female',
  'google বাংলা',
  'neerja',
  'swara',
  'allison',
  'ava',
  'susan',
  'kate',
  'fiona',
  'serena',
  'amelie',
  'aoede',
  'achernar',
];

const MALE_VOICE_BLOCKLIST = [
  'male',
  'david',
  'mark',
  'alex',
  'daniel',
  'fred',
  'george',
  'james',
  'richard',
  'rishi',
  'pradeep',
  'bashkar',
  'guy',
  'christopher',
  'eric',
  'roger',
  'steffan',
  'tom',
  'oliver',
  'arthur',
  'gordon',
  'aaron',
  'albert',
  'bruce',
  'ralph',
];

export function listVerifiedFemaleBrowserVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const all = window.speechSynthesis.getVoices();
  return all.filter((v) => {
    const name = v.name.toLowerCase();
    if (MALE_VOICE_BLOCKLIST.some((m) => name.includes(m) && !name.includes('female'))) {
      return false;
    }
    return FEMALE_VOICE_HINTS.some((f) => name.includes(f));
  });
}

// Downsample arbitrary hardware AudioContext sampleRate (e.g. 48kHz / 44.1kHz) cleanly to exact 16kHz
export function downsampleTo16kHz(samples: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === 16000) return samples;
  const ratio = inputSampleRate / 16000;
  const newLength = Math.max(1, Math.round(samples.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count++;
    }
    result[i] = count > 0 ? sum / count : samples[Math.min(start, samples.length - 1)];
  }
  return result;
}

// Convert Float32 microphone samples (-1..1) to 16-bit PCM little-endian base64
export function float32ToBase64Pcm16(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

// Decode base64 16-bit PCM little-endian into Float32Array for 24kHz AudioContext playback
export function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const length = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export function computeRmsLevel(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / Math.max(1, samples.length)) * 3.5);
}

// Gapless 24kHz PCM audio scheduler for Gemini Live API
export class LivePcmPlayer {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private volume = 0.92;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(volume = 0.92, onSpeakingChange?: (speaking: boolean) => void) {
    this.volume = volume;
    this.onSpeakingChange = onSpeakingChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ sampleRate: 24000 });
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.volume;
      this.gainNode.connect(this.ctx.destination);
      this.nextStartTime = this.ctx.currentTime;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gainNode) {
      this.gainNode.gain.value = this.volume;
    }
  }

  public enqueueBase64Pcm(base64: string): number {
    const ctx = this.ensureContext();
    const float32 = base64Pcm16ToFloat32(base64);
    if (float32.length === 0) return 0;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gainNode!);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.035, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    if (this.activeSources.size === 1) {
      this.onSpeakingChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.onSpeakingChange?.(false);
      }
    };

    source.start(startAt);
    return computeRmsLevel(float32);
  }

  public interrupt(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
    this.onSpeakingChange?.(false);
  }

  public dispose(): void {
    this.interrupt();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.gainNode = null;
    }
  }
}

// Single-shot female voice player (Gemini TTS primary, verified female Web Speech fallback)
let currentAudioEl: HTMLAudioElement | null = null;

export function stopFihaSpeech(): void {
  if (currentAudioEl) {
    currentAudioEl.pause();
    currentAudioEl.src = '';
    currentAudioEl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function speakWithFihaFemaleVoice(options: {
  text: string;
  voicePreset: FemaleVoicePreset;
  volume: number;
  speed: number;
  browserFemaleVoiceURI?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (msg: string) => void;
}): Promise<void> {
  stopFihaSpeech();

  const text = options.text.trim();
  if (!text) return;

  try {
    const allowedVoices = ['Aoede', 'Achernar', 'Leda', 'Kore'];
    const safeVoice = allowedVoices.includes(options.voicePreset) ? options.voicePreset : 'Aoede';

    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        voicePreset: safeVoice,
      }),
    });

    if (res.ok) {
      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      if (data.audioBase64) {
        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        audio.volume = Math.max(0, Math.min(1, options.volume));
        audio.playbackRate = Math.max(0.7, Math.min(1.5, options.speed));
        currentAudioEl = audio;
        audio.onplay = () => options.onStart?.();
        audio.onended = () => {
          if (currentAudioEl === audio) currentAudioEl = null;
          options.onEnd?.();
        };
        audio.onerror = () => {
          if (currentAudioEl === audio) currentAudioEl = null;
          options.onEnd?.();
          options.onError?.('Audio playback failed.');
        };
        await audio.play();
        return;
      }
    }
  } catch {
    // Fall through to verified female browser voice fallback
  }

  // Fallback: verified female browser speechSynthesis voice ONLY (never silently pick male)
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const femaleVoices = listVerifiedFemaleBrowserVoices();
    const chosen =
      (options.browserFemaleVoiceURI
        ? femaleVoices.find((v) => v.voiceURI === options.browserFemaleVoiceURI)
        : undefined) || femaleVoices[0];

    if (!chosen) {
      options.onEnd?.();
      options.onError?.('Gemini TTS was unavailable and no verified female browser voice was found.');
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text.slice(0, 1200));
    utterance.voice = chosen;
    utterance.volume = Math.max(0, Math.min(1, options.volume));
    utterance.rate = Math.max(0.7, Math.min(1.5, options.speed));
    utterance.onstart = () => options.onStart?.();
    utterance.onend = () => options.onEnd?.();
    utterance.onerror = () => {
      options.onEnd?.();
      options.onError?.('Browser speech playback failed.');
    };
    window.speechSynthesis.speak(utterance);
  } else {
    options.onEnd?.();
    options.onError?.('Voice playback is not supported in this browser.');
  }
}
