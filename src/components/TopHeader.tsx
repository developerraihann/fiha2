import { AudioLines, Menu, Settings, Volume2 } from 'lucide-react';
import type {
  AppSettings,
  ExtensionConnectionState,
  GeminiTextModel,
} from '../types/fiha';
import { FihaAvatar } from './FihaOrb';

interface TopHeaderProps {
  settings: AppSettings;
  isOnline: boolean;
  geminiConfigured: boolean | null;
  extensionState: ExtensionConnectionState;
  liveVoiceActive: boolean;
  isSpeaking: boolean;
  onOpenMobileMenu: () => void;
  onChangeModel: (model: GeminiTextModel) => void;
  onToggleLiveVoice: () => void;
  onOpenSettings: () => void;
}

export function TopHeader({
  settings,
  isOnline,
  geminiConfigured,
  extensionState,
  liveVoiceActive,
  isSpeaking,
  onOpenMobileMenu,
  onChangeModel,
  onToggleLiveVoice,
  onOpenSettings,
}: TopHeaderProps) {
  const statusLabel = !isOnline
    ? 'Offline'
    : geminiConfigured === false
      ? 'API Key Needed'
      : 'Online';

  const extLabel =
    extensionState === 'connected'
      ? 'Chrome connected'
      : extensionState === 'working'
        ? 'Chrome active'
        : extensionState === 'waiting_permission'
          ? 'Permission needed'
          : 'Chrome not linked';

  return (
    <header className="h-14 px-4 lg:px-6 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-[#090D18]/90 backdrop-blur-md shrink-0">
      {/* Zone 1: Profile & live status */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onOpenMobileMenu}
          title="Open sidebar"
          className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        <FihaAvatar size="md" className="hidden sm:block" />

        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white leading-tight truncate">
            <span>{settings.assistantName}</span>
            <span className="text-slate-300 dark:text-slate-600 font-normal" aria-hidden="true">·</span>
            <span
              className={`text-xs font-medium ${
                isOnline && geminiConfigured !== false
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {statusLabel}
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            <span>Voice: {settings.voicePreset} (Female)</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                extensionState === 'connected' || extensionState === 'working'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : ''
              }
            >
              {extLabel}
            </span>
            {isSpeaking && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                  <Volume2 className="w-3 h-3" /> Speaking
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Zone 2: Model selector + Live Voice + Settings */}
      <div className="flex items-center gap-2.5 shrink-0">
        <select
          aria-label="Select Gemini Model"
          value={settings.model}
          onChange={(e) => onChangeModel(e.target.value as GeminiTextModel)}
          className="hidden md:block h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-indigo-500 transition-colors cursor-pointer"
        >
          <option value="gemini-4-hydrogen">Gemini 4 Hydrogen</option>
          <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite</option>
        </select>

        <button
          onClick={onToggleLiveVoice}
          className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
            liveVoiceActive
              ? 'bg-rose-600 hover:bg-rose-500 text-white'
              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
          }`}
        >
          <AudioLines className="w-4 h-4 shrink-0" />
          <span>{liveVoiceActive ? 'End Live Voice' : 'Live Voice'}</span>
        </button>

        <button
          onClick={onOpenSettings}
          title="Settings"
          className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
