import { useCallback, useEffect, useRef, useState } from 'react';
import { Brain, Globe, Mail, Settings, X } from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type ExtensionStatusSnapshot,
  type FemaleVoicePreset,
  type GroundingSource,
  type MemoryCategory,
  type MemoryItem,
} from './types/fiha';
import {
  extractMemoriesFromTurn,
  fetchExtensionStatus,
  rotateExtensionToken,
} from './lib/api';
import {
  clearAllMemories,
  deleteMemoryById,
  getAllMemories,
  loadSettings,
  persistSettings,
  saveMemoryItem,
} from './lib/db';
import { startFihaExtensionRelay, type ExtensionRelayHandle } from './lib/extensionRelay';
import { initGmailAuth, signInWithGmail, signOutGmail } from './lib/gmailAuth';
import { BrowserActivityView } from './components/BrowserActivityView';
import { FihaAvatar } from './components/FihaOrb';
import { GmailPanel } from './components/GmailPanel';
import { MemoryDashboard } from './components/MemoryDashboard';
import { SettingsView } from './components/SettingsView';
import { VoiceHome } from './components/VoiceHome';

type UtilityPanel = null | 'extension' | 'gmail' | 'memory' | 'settings';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [extension, setExtension] = useState<ExtensionStatusSnapshot | null>(null);
  const [openPanel, setOpenPanel] = useState<UtilityPanel>(null);
  const [gmailToken, setGmailToken] = useState<string | null>(null);
  const [gmailEmail, setGmailEmail] = useState<string | null>(null);
  const [gmailSigningIn, setGmailSigningIn] = useState(false);
  const [gmailAuthError, setGmailAuthError] = useState<string | null>(null);

  const memoriesRef = useRef<MemoryItem[]>([]);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const relayRef = useRef<ExtensionRelayHandle | null>(null);

  useEffect(() => {
    memoriesRef.current = memories;
  }, [memories]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Load persisted settings & memories from IndexedDB + live Chrome Extension SSE
  useEffect(() => {
    let active = true;
    (async () => {
      const [loadedSettings, loadedMemories] = await Promise.all([
        loadSettings(),
        getAllMemories(),
      ]);
      if (!active) return;
      setSettings(loadedSettings);
      setMemories(loadedMemories);
    })();

    const eventSource = new EventSource('/api/extension/events');
    eventSource.onmessage = (ev) => {
      try {
        const snap = JSON.parse(ev.data) as ExtensionStatusSnapshot;
        if (active) setExtension(snap);
      } catch {
        // ignore
      }
    };

    return () => {
      active = false;
      eventSource.close();
    };
  }, []);

  // Automatically bridge the installed Fiha Chrome Extension through this authenticated tab/iframe
  useEffect(() => {
    const wsUrl = extension?.bridgeWsUrl;
    const token = extension?.pairingToken;
    if (!wsUrl || !token) return;

    if (!relayRef.current) {
      relayRef.current = startFihaExtensionRelay(wsUrl, token);
    } else {
      relayRef.current.updateCredentials(wsUrl, token);
    }
  }, [extension?.bridgeWsUrl, extension?.pairingToken]);

  useEffect(() => {
    return () => {
      relayRef.current?.stop();
      relayRef.current = null;
    };
  }, []);

  // Initialize Firebase Google Auth listener for Gmail (in-memory token only)
  useEffect(() => {
    const unsub = initGmailAuth(
      (user, token) => {
        setGmailEmail(user.email || null);
        setGmailToken(token);
        setGmailAuthError(null);
      },
      () => {
        setGmailToken(null);
        setGmailEmail(null);
      }
    );
    return () => unsub();
  }, []);

  const handleGmailSignIn = useCallback(async () => {
    setGmailSigningIn(true);
    setGmailAuthError(null);
    try {
      const { user, accessToken } = await signInWithGmail();
      setGmailEmail(user.email || null);
      setGmailToken(accessToken);
    } catch (err) {
      setGmailAuthError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.'
      );
    } finally {
      setGmailSigningIn(false);
    }
  }, []);

  const handleGmailSignOut = useCallback(async () => {
    await signOutGmail();
    setGmailToken(null);
    setGmailEmail(null);
  }, []);

  const handleGmailSessionExpired = useCallback(() => {
    setGmailToken(null);
    setGmailAuthError('Gmail session expired. Please sign in with Google again.');
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    const allowed: FemaleVoicePreset[] = ['Aoede', 'Achernar', 'Leda', 'Kore'];
    setSettings((prev) => {
      const candidateVoice = patch.voicePreset ?? prev.voicePreset;
      const next: AppSettings = {
        ...prev,
        ...patch,
        voicePreset: allowed.includes(candidateVoice) ? candidateVoice : 'Aoede',
      };
      persistSettings(next).catch(() => {});
      return next;
    });
  }, []);

  const handleApplyMemoryMutation = useCallback(
    (mutation: {
      action: 'saved' | 'updated' | 'deleted';
      id: string;
      content: string;
      category?: MemoryCategory;
    }) => {
      const now = new Date().toISOString();
      if (mutation.action === 'saved') {
        const item: MemoryItem = {
          id: mutation.id || crypto.randomUUID(),
          content: mutation.content,
          category: mutation.category || 'other',
          createdAt: now,
          updatedAt: now,
        };
        setMemories((prev) => [item, ...prev.filter((m) => m.id !== item.id)]);
        saveMemoryItem(item).catch(() => {});
      } else if (mutation.action === 'updated') {
        setMemories((prev) =>
          prev.map((m) => {
            if (m.id !== mutation.id) return m;
            const updated: MemoryItem = {
              ...m,
              content: mutation.content,
              category: mutation.category || m.category,
              updatedAt: now,
            };
            saveMemoryItem(updated).catch(() => {});
            return updated;
          })
        );
      } else if (mutation.action === 'deleted') {
        setMemories((prev) => prev.filter((m) => m.id !== mutation.id));
        deleteMemoryById(mutation.id).catch(() => {});
      }
    },
    []
  );

  const handleAddMemory = useCallback((content: string, category: MemoryCategory) => {
    const now = new Date().toISOString();
    const item: MemoryItem = {
      id: crypto.randomUUID(),
      content,
      category,
      createdAt: now,
      updatedAt: now,
    };
    setMemories((prev) => [item, ...prev]);
    saveMemoryItem(item).catch(() => {});
  }, []);

  const handleUpdateMemory = useCallback(
    (id: string, content: string, category: MemoryCategory) => {
      const now = new Date().toISOString();
      setMemories((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m;
          const next = { ...m, content, category, updatedAt: now };
          saveMemoryItem(next).catch(() => {});
          return next;
        })
      );
    },
    []
  );

  const handleDeleteMemory = useCallback((id: string) => {
    setMemories((prev) => prev.filter((m) => m.id !== id));
    deleteMemoryById(id).catch(() => {});
  }, []);

  const handleClearAllMemories = useCallback(() => {
    setMemories([]);
    clearAllMemories().catch(() => {});
  }, []);

  const handleVoiceTurnCommitted = useCallback(
    (userText: string, assistantText: string, _sources?: GroundingSource[]) => {
      if (settingsRef.current.autoMemoryEnabled && userText.length >= 8) {
        extractMemoriesFromTurn(userText, assistantText, memoriesRef.current).then((actions) => {
          for (const act of actions) {
            handleApplyMemoryMutation({
              action: act.action === 'update' && act.memoryId ? 'updated' : 'saved',
              id: act.memoryId || crypto.randomUUID(),
              content: act.content,
              category: act.category,
            });
          }
        });
      }
    },
    [handleApplyMemoryMutation]
  );

  const handleRotateExtensionToken = useCallback(async () => {
    const snap = await rotateExtensionToken();
    setExtension(snap);
  }, []);

  const handleRefreshExtensionStatus = useCallback(async () => {
    const snap = await fetchExtensionStatus();
    setExtension(snap);
  }, []);

  const extState = extension?.state || 'disconnected';
  const extConnected = extState === 'connected' || extState === 'working';

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#F8FAFC] dark:bg-[#060913] text-slate-900 dark:text-slate-100">
      {/* Minimal Clean Top Bar */}
      <header className="h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-[#080C17]/90 backdrop-blur-md shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <FihaAvatar size="md" />
          <span className="text-base font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            {settings.assistantName}
          </span>
        </div>

        <nav className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === 'gmail' ? null : 'gmail'))}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              openPanel === 'gmail'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>Gmail</span>
            <span
              className={`hidden sm:inline text-[11px] ${
                openPanel === 'gmail'
                  ? 'text-indigo-100'
                  : gmailToken
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              · {gmailToken ? 'Connected' : 'Sign in'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === 'extension' ? null : 'extension'))}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              openPanel === 'extension'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span>Extension</span>
            <span
              className={`hidden sm:inline text-[11px] ${
                openPanel === 'extension'
                  ? 'text-indigo-100'
                  : extConnected
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              · {extConnected ? 'Connected' : 'Setup'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === 'memory' ? null : 'memory'))}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              openPanel === 'memory'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Brain className="w-3.5 h-3.5 shrink-0" />
            <span>Memory</span>
            <span className="tabular-nums opacity-70">{memories.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === 'settings' ? null : 'settings'))}
            title="Voice & Settings"
            className={`inline-flex items-center justify-center w-9 h-9 rounded-lg transition-colors shrink-0 ${
              openPanel === 'settings'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>
        </nav>
      </header>

      {/* Direct Voice-First Companion Stage (always primary) */}
      <VoiceHome
        settings={settings}
        memories={memories}
        extensionState={extState}
        gmailAccessToken={gmailToken}
        onVoicePresetChange={(voicePreset) => updateSettings({ voicePreset })}
        onOpenExtensionPanel={() => setOpenPanel('extension')}
        onOpenGmailPanel={() => setOpenPanel('gmail')}
        onTurnCommitted={handleVoiceTurnCommitted}
        onMemoryMutation={handleApplyMemoryMutation}
      />

      {/* Compact Utility Overlay for Gmail, Extension Download, Memory, or Voice Settings */}
      {openPanel && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={() => setOpenPanel(null)}
          />
          <div className="relative z-10 w-full max-w-3xl h-full bg-[#F8FAFC] dark:bg-[#070A13] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                {openPanel === 'gmail'
                  ? 'Gmail Integration'
                  : openPanel === 'extension'
                    ? 'Fiha Chrome Extension'
                    : openPanel === 'memory'
                      ? 'Long-Term Memory'
                      : 'Voice & Assistant Settings'}
              </span>
              <button
                type="button"
                onClick={() => setOpenPanel(null)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>

            {openPanel === 'gmail' && (
              <GmailPanel
                userEmail={gmailEmail}
                connected={Boolean(gmailToken)}
                signingIn={gmailSigningIn}
                authError={gmailAuthError}
                onSignIn={handleGmailSignIn}
                onSignOut={handleGmailSignOut}
                onSessionExpired={handleGmailSessionExpired}
              />
            )}

            {openPanel === 'extension' && (
              <BrowserActivityView
                extension={extension}
                onRotateToken={handleRotateExtensionToken}
                onRefreshStatus={handleRefreshExtensionStatus}
                onAskFihaAboutTab={() => setOpenPanel(null)}
              />
            )}

            {openPanel === 'memory' && (
              <MemoryDashboard
                memories={memories}
                autoMemoryEnabled={settings.autoMemoryEnabled}
                onToggleAutoMemory={(enabled) => updateSettings({ autoMemoryEnabled: enabled })}
                onAddMemory={handleAddMemory}
                onUpdateMemory={handleUpdateMemory}
                onDeleteMemory={handleDeleteMemory}
                onClearAllMemories={handleClearAllMemories}
              />
            )}

            {openPanel === 'settings' && (
              <SettingsView
                initialTab="voice"
                settings={settings}
                memoryCount={memories.length}
                extensionState={extState}
                onUpdateSettings={updateSettings}
                onOpenMemory={() => setOpenPanel('memory')}
                onOpenBrowser={() => setOpenPanel('extension')}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
