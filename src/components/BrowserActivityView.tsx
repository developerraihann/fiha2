import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { ExtensionStatusSnapshot } from '../types/fiha';
import { downloadFihaExtensionZip } from '../lib/extensionDownload';

interface BrowserActivityViewProps {
  extension: ExtensionStatusSnapshot | null;
  onRotateToken: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onAskFihaAboutTab: (prompt: string) => void;
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function BrowserActivityView({
  extension,
  onRotateToken,
  onRefreshStatus,
  onAskFihaAboutTab,
}: BrowserActivityViewProps) {
  const [showToken, setShowToken] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadDone, setDownloadDone] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const state = extension?.state || 'disconnected';
  const isConnected = state === 'connected' || state === 'working';

  const copyText = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField((c) => (c === field ? null : c)), 1600);
    } catch {
      // ignore
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    try {
      await onRotateToken();
    } finally {
      setRotating(false);
    }
  };

  const handleDownloadZip = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    setDownloadDone(false);
    try {
      await downloadFihaExtensionZip();
      setDownloadDone(true);
      setTimeout(() => setDownloadDone(false), 3500);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8FAFC] dark:bg-[#070A13] px-4 lg:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
              Chrome Browser Control & Activity
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Real Chrome Manifest V3 extension bridge for tab management, webpage reading, and authorized actions.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onRefreshStatus}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>

            <button
              type="button"
              disabled={downloading}
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-medium transition-colors whitespace-nowrap"
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : downloadDone ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {downloading
                  ? 'Preparing ZIP...'
                  : downloadDone
                    ? 'Downloaded ZIP!'
                    : 'Download Chrome Extension (.zip)'}
              </span>
            </button>
          </div>
        </div>

        {downloadError && (
          <div className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
            {downloadError}
          </div>
        )}

        {/* Real Connection Status & Bridge Credentials */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Extension Bridge Status
              </h2>
              <span
                className={`text-xs font-semibold ${
                  isConnected
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : state === 'waiting_permission'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {state === 'connected'
                  ? 'Connected'
                  : state === 'working'
                    ? 'Working'
                    : state === 'waiting_permission'
                      ? 'Waiting for Permission'
                      : 'Disconnected'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs pt-1">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Extension Version</div>
                <div className="mt-0.5 font-mono text-slate-900 dark:text-slate-200">
                  {extension?.extensionVersion || 'Not connected'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Open Chrome Tabs</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-200">
                  {extension?.openTabs.length ?? 0}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Connected At</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-200">
                  {formatTime(extension?.connectedAt ?? null)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Last Heartbeat</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-200">
                  {formatTime(extension?.lastHeartbeat ?? null)}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Bridge WebSocket URL
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200">
                    {extension?.bridgeWsUrl || 'Loading...'}
                  </code>
                  <button
                    onClick={() => copyText('url', extension?.bridgeWsUrl || '')}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Copy URL"
                  >
                    {copiedField === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
                  <span>Authenticated Pairing Token</span>
                  <button
                    onClick={handleRotate}
                    disabled={rotating}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
                  >
                    {rotating ? 'Rotating...' : 'Rotate Token'}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200">
                    {showToken
                      ? extension?.pairingToken || ''
                      : '••••••••••••••••••••••••••••••••'}
                  </code>
                  <button
                    onClick={() => setShowToken((s) => !s)}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title={showToken ? 'Hide token' : 'Reveal token'}
                  >
                    {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={() => copyText('token', extension?.pairingToken || '')}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Copy token"
                  >
                    {copiedField === 'token' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Setup Guide */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Chrome Extension ইনস্টল ও কানেক্ট করার ৩টি সহজ ধাপ
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              ক্রোম ব্রাউজারের সিকিউরিটির কারণে কোনো ওয়েবসাইট সরাসরি আপনার অন্য ট্যাব (YouTube, Gmail, Facebook) কন্ট্রোল বা পড়তে পারে না। তাই এই অফিসিয়াল Fiha Chrome Extension লোড করলে ফিহা আপনার ভয়েস কমান্ডেই পুরো ব্রাউজার চালাতে পারবে।
            </p>
            <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed list-decimal pl-4">
              <li>
                উপরের <strong className="text-slate-800 dark:text-slate-200">Download Chrome Extension (.zip)</strong> বাটনে ক্লিক করে ফাইলটি ডাউনলোড ও Unzip করুন। আপনার ব্রিজ URL ও টোকেন অটোমেটিক সেট করা আছে।
              </li>
              <li>
                Google Chrome-এ নতুন ট্যাবে <code className="text-indigo-600 dark:text-indigo-400">chrome://extensions</code> ওপেন করে ডানদিকের <strong className="text-slate-800 dark:text-slate-200">Developer mode</strong> অন করুন।
              </li>
              <li>
                <strong className="text-slate-800 dark:text-slate-200">Load unpacked</strong> বাটনে ক্লিক করে Unzip করা <code className="text-indigo-600 dark:text-indigo-400">fiha-chrome-extension</code> ফোল্ডারটি সিলেক্ট করুন — সাথে সাথে সবুজ <strong className="text-emerald-600 dark:text-emerald-400">ON</strong> ব্যাজ দেখাবে ও অটো-কানেক্ট হয়ে যাবে!
              </li>
            </ol>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <span>
                Fiha only executes validated browser tools, never injects arbitrary AI scripts, blocks password/payment fields, and asks your approval before sensitive clicks, form inputs, or closing tabs.
              </span>
            </div>
          </div>
        </div>

        {/* Live Open Chrome Tabs */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221]">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Live Chrome Tabs
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {extension?.openTabs.length ?? 0} open
            </span>
          </div>

          {!isConnected || !extension?.openTabs.length ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              <Globe className="w-6 h-6 mx-auto mb-2 opacity-50" />
              {isConnected
                ? 'No open tabs reported yet.'
                : 'Connect the Fiha Chrome Extension to view and control your live browser tabs.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {extension.openTabs.map((tab) => (
                <div
                  key={tab.id}
                  className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-xs text-slate-400 tabular-nums">#{tab.id}</span>
                      <span className="truncate font-medium">{tab.title}</span>
                      {tab.active && (
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                          · Active
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 font-mono">
                      {tab.url}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() =>
                        onAskFihaAboutTab(
                          `Read Chrome tab #${tab.id} ("${tab.title}") and summarize its main points for me.`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                      Summarize
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Real Browser Activity Log */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221]">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Browser Activity
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {extension?.recentActivity.length ?? 0} actions
            </span>
          </div>

          {!extension?.recentActivity.length ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No browser actions executed yet. Try asking Fiha: &ldquo;Fiha, YouTube open koro&rdquo; or &ldquo;আমার বর্তমানে খোলা ট্যাবগুলো দেখাও&rdquo;.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Time</th>
                    <th className="py-2.5 px-4 font-medium">Tool</th>
                    <th className="py-2.5 px-4 font-medium">Result</th>
                    <th className="py-2.5 px-5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                  {extension.recentActivity.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/20">
                      <td className="py-2.5 px-5 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatTime(log.timestamp)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {log.tool}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-md truncate">
                        {log.summary}
                      </td>
                      <td className="py-2.5 px-5 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            log.status === 'success'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : log.status === 'rejected'
                                ? 'text-amber-600 dark:text-amber-400'
                                : log.status === 'running'
                                  ? 'text-indigo-600 dark:text-indigo-400'
                                  : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {log.status === 'success' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : log.status === 'error' ? (
                            <XCircle className="w-3.5 h-3.5" />
                          ) : null}
                          <span className="capitalize">{log.status}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
