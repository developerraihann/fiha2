import { useEffect, useState } from 'react';
import {
  Brain,
  Cpu,
  Globe,
  Mic,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AppSettings,
  ExtensionConnectionState,
  FemaleVoicePreset,
  GeminiTextModel,
} from '../types/fiha';
import {
  listVerifiedFemaleBrowserVoices,
  speakWithFihaFemaleVoice,
  stopFihaSpeech,
} from '../lib/voice';

export type SettingsTab = 'general' | 'voice' | 'ai' | 'memory' | 'browser';

interface SettingsViewProps {
  initialTab?: SettingsTab;
  settings: AppSettings;
  memoryCount: number;
  extensionState: ExtensionConnectionState;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenMemory: () => void;
  onOpenBrowser: () => void;
}

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Sliders }> = [
  { id: 'general', label: 'General', icon: Sliders },
  { id: 'voice', label: 'Voice (Female)', icon: Mic },
  { id: 'ai', label: 'AI & Search', icon: Cpu },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'browser', label: 'Browser', icon: Globe },
];

export function SettingsView({
  initialTab = 'general',
  settings,
  memoryCount,
  extensionState,
  onUpdateSettings,
  onOpenMemory,
  onOpenBrowser,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [femaleBrowserVoices, setFemaleBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const loadVoices = () => setFemaleBrowserVoices(listVerifiedFemaleBrowserVoices());
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    if (navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          setMicrophones(devices.filter((d) => d.kind === 'audioinput'));
        })
        .catch(() => {});
    }
  }, []);

  const handleTestVoice = async () => {
    if (testingVoice) {
      stopFihaSpeech();
      setTestingVoice(false);
      return;
    }
    setVoiceError(null);
    setTestingVoice(true);
    await speakWithFihaFemaleVoice({
      text:
        settings.languagePreference === 'en'
          ? `Hello! I'm ${settings.assistantName}, your personal AI assistant speaking with my ${settings.voicePreset} female voice.`
          : `হ্যালো! আমি ${settings.assistantName}, তোমার ব্যক্তিগত AI অ্যাসিস্ট্যান্ট। আমি কীভাবে সাহায্য করতে পারি?`,
      voicePreset: settings.voicePreset,
      volume: settings.voiceVolume,
      speed: settings.speakingSpeed,
      browserFemaleVoiceURI: settings.browserFemaleVoiceURI,
      onEnd: () => setTestingVoice(false),
      onError: (err) => {
        setTestingVoice(false);
        setVoiceError(err);
      },
    });
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8FAFC] dark:bg-[#070A13] px-4 lg:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="pb-5 border-b border-slate-200 dark:border-slate-800">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Settings & Personalization
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Configure Fiha&apos;s personality, female voice preferences, Gemini model, memory, and browser automation safety.
          </p>
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === t.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* General Settings */}
        {activeTab === 'general' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] divide-y divide-slate-200 dark:divide-slate-800/80">
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">Assistant Name</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Displayed in chat and used in Fiha&apos;s identity prompt.
                </div>
              </div>
              <input
                type="text"
                value={settings.assistantName}
                onChange={(e) => onUpdateSettings({ assistantName: e.target.value || 'Fiha' })}
                maxLength={32}
                className="h-9 w-full sm:w-56 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">Language Preference</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Auto-detect understands Bangla, Banglish, and English naturally.
                </div>
              </div>
              <select
                value={settings.languagePreference}
                onChange={(e) =>
                  onUpdateSettings({
                    languagePreference: e.target.value as AppSettings['languagePreference'],
                  })
                }
                className="h-9 w-full sm:w-56 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="auto">Auto-detect (Bangla / Banglish / English)</option>
                <option value="bn">Primary: Bengali (বাংলা)</option>
                <option value="en">Primary: English</option>
              </select>
            </div>

            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">Appearance Theme</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Deep dark theme by default, or switch to clean light mode.
                </div>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <button
                  onClick={() => onUpdateSettings({ theme: 'dark' })}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    settings.theme === 'dark'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Dark
                </button>
                <button
                  onClick={() => onUpdateSettings({ theme: 'light' })}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    settings.theme === 'light'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Light
                </button>
              </div>
            </div>

            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">Orb & Motion Animations</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Enable smooth ambient breathing and voice-reactive animations.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.animationsEnabled}
                onClick={() => onUpdateSettings({ animationsEnabled: !settings.animationsEnabled })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  settings.animationsEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.animationsEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        )}

        {/* Voice Settings (Female Only) */}
        {activeTab === 'voice' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] divide-y divide-slate-200 dark:divide-slate-800/80">
            <div className="p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-white">
                    Fiha Female Voice Preset
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Used for Gemini Live real-time voice conversations and Gemini TTS. Male voices are disabled.
                  </div>
                </div>
                <button
                  onClick={handleTestVoice}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
                >
                  {testingVoice ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span>{testingVoice ? 'Stop Preview' : 'Preview Voice'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {(
                  [
                    {
                      id: 'Aoede' as FemaleVoicePreset,
                      title: 'Aoede (Warm & Natural)',
                      desc: 'Expressive, warm, conversational female voice — recommended for Bengali & English.',
                    },
                    {
                      id: 'Leda' as FemaleVoicePreset,
                      title: 'Leda (Youthful & Lively)',
                      desc: 'Light, friendly, human-like conversational female voice.',
                    },
                    {
                      id: 'Achernar' as FemaleVoicePreset,
                      title: 'Achernar (Soft & Calm)',
                      desc: 'Gentle, soothing, soft-spoken female voice.',
                    },
                    {
                      id: 'Kore' as FemaleVoicePreset,
                      title: 'Kore (Clear & Crisp)',
                      desc: 'Clear, poised, articulate female voice.',
                    },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onUpdateSettings({ voicePreset: preset.id })}
                    className={`text-left p-3.5 rounded-xl border transition-colors ${
                      settings.voicePreset === preset.id
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/10'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {preset.title}
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{preset.desc}</p>
                  </button>
                ))}
              </div>

              {voiceError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{voiceError}</p>
              )}
            </div>

            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Speaking Speed ({settings.speakingSpeed.toFixed(2)}x)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Adjust playback rate for spoken chat responses.
                </div>
              </div>
              <input
                type="range"
                min="0.75"
                max="1.35"
                step="0.05"
                value={settings.speakingSpeed}
                onChange={(e) => onUpdateSettings({ speakingSpeed: Number(e.target.value) })}
                className="w-full sm:w-56 accent-indigo-600"
              />
            </div>

            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Voice Volume ({Math.round(settings.voiceVolume * 100)}%)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Controls output volume for both Live Voice and TTS playback.
                </div>
              </div>
              <input
                type="range"
                min="0.1"
                max="1"
                step="0.05"
                value={settings.voiceVolume}
                onChange={(e) => onUpdateSettings({ voiceVolume: Number(e.target.value) })}
                className="w-full sm:w-56 accent-indigo-600"
              />
            </div>

            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">Auto-Speak Responses</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Automatically read Fiha&apos;s text replies aloud in her female voice.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoSpeakResponses}
                onClick={() => onUpdateSettings({ autoSpeakResponses: !settings.autoSpeakResponses })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  settings.autoSpeakResponses ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.autoSpeakResponses ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Fallback Female Browser Voice
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Used only if Gemini TTS is offline. Filtered to verified female voices.
                </div>
              </div>
              <select
                value={settings.browserFemaleVoiceURI}
                onChange={(e) => onUpdateSettings({ browserFemaleVoiceURI: e.target.value })}
                className="h-9 w-full sm:w-64 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">Automatic verified female voice</option>
                {femaleBrowserVoices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>

            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">Microphone Input</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Select which microphone to use for dictation and Live Voice.
                </div>
              </div>
              <select
                value={settings.microphoneDeviceId}
                onChange={(e) => onUpdateSettings({ microphoneDeviceId: e.target.value })}
                className="h-9 w-full sm:w-64 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="default">System Default Microphone</option>
                {microphones
                  .filter((d) => d.deviceId && d.deviceId !== 'default')
                  .map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                    </option>
                  ))}
              </select>
            </div>
          </div>
        )}

        {/* AI & Search Settings */}
        {activeTab === 'ai' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] divide-y divide-slate-200 dark:divide-slate-800/80">
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">Gemini Model</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Runs exclusively on the server using the official Google Gen AI SDK.
                </div>
              </div>
              <select
                value={settings.model}
                onChange={(e) => onUpdateSettings({ model: e.target.value as GeminiTextModel })}
                className="h-9 w-full sm:w-64 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Recommended)</option>
                <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Fast & Light)</option>
              </select>
            </div>

            {settings.model === 'gemini-4-hydrogen' ? (
              <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-white">Reasoning Depth</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Balances response speed and analytical depth for Gemini 4.
                  </div>
                </div>
                <select
                  value={settings.thinkingLevel}
                  onChange={(e) =>
                    onUpdateSettings({
                      thinkingLevel: e.target.value as AppSettings['thinkingLevel'],
                    })
                  }
                  className="h-9 w-full sm:w-64 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="LOW">Low (Fastest)</option>
                  <option value="MEDIUM">Medium (Balanced)</option>
                  <option value="HIGH">High (Deep Reasoning)</option>
                </select>
              </div>
            ) : (
              <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-white">
                    Temperature ({settings.temperature.toFixed(1)})
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Controls creativity when using Gemini 3.1 Flash Lite.
                  </div>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1.2"
                  step="0.1"
                  value={settings.temperature}
                  onChange={(e) => onUpdateSettings({ temperature: Number(e.target.value) })}
                  className="w-full sm:w-56 accent-indigo-600"
                />
              </div>
            )}

            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Live Google Search Grounding
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Allows Fiha to retrieve real-time news, dates, and verified source URLs.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.webSearchEnabled}
                onClick={() => onUpdateSettings({ webSearchEnabled: !settings.webSearchEnabled })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  settings.webSearchEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.webSearchEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        )}

        {/* Memory Settings */}
        {activeTab === 'memory' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] divide-y divide-slate-200 dark:divide-slate-800/80">
            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Automatic Memory Extraction
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Automatically detects durable facts about your projects, goals, and preferences.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoMemoryEnabled}
                onClick={() => onUpdateSettings({ autoMemoryEnabled: !settings.autoMemoryEnabled })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  settings.autoMemoryEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.autoMemoryEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Saved Long-Term Memories
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {memoryCount} memor{memoryCount === 1 ? 'y' : 'ies'} persisted locally in IndexedDB.
                </div>
              </div>
              <button
                onClick={onOpenMemory}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Manage Memories
              </button>
            </div>
          </div>
        )}

        {/* Browser Settings */}
        {activeTab === 'browser' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] divide-y divide-slate-200 dark:divide-slate-800/80">
            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Chrome Extension Status
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Real-time bridge status:{' '}
                  <span
                    className={
                      extensionState === 'connected' || extensionState === 'working'
                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                        : 'text-rose-600 dark:text-rose-400 font-medium'
                    }
                  >
                    {extensionState}
                  </span>
                </div>
              </div>
              <button
                onClick={onOpenBrowser}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Open Extension Setup
              </button>
            </div>

            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Enable Browser Automation Tools
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Allow Fiha to open tabs, read webpages, and navigate Chrome when connected.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.browserAutomationEnabled}
                onClick={() =>
                  onUpdateSettings({
                    browserAutomationEnabled: !settings.browserAutomationEnabled,
                  })
                }
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  settings.browserAutomationEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.browserAutomationEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Confirm Sensitive Browser Actions
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Ask for explicit approval before clicking webpage controls, filling inputs, or closing tabs.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.confirmSensitiveActions}
                onClick={() =>
                  onUpdateSettings({
                    confirmSensitiveActions: !settings.confirmSensitiveActions,
                  })
                }
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  settings.confirmSensitiveActions ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.confirmSensitiveActions ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
