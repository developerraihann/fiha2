import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  PenSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  fetchGmailMessageDetail,
  fetchGmailMessages,
  sendGmailViaApi,
  type GmailMessageDetail,
  type GmailMessageSummary,
} from '../lib/gmailAuth';

interface GmailPanelProps {
  userEmail: string | null;
  connected: boolean;
  signingIn: boolean;
  authError: string | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSessionExpired: () => void;
}

export function GmailPanel({
  userEmail,
  connected,
  signingIn,
  authError,
  onSignIn,
  onSignOut,
  onSessionExpired,
}: GmailPanelProps) {
  const [activeTab, setActiveTab] = useState<'inbox' | 'sent' | 'compose'>('inbox');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<GmailMessageDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Compose state
  const [toEmail, setToEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentNotice, setSentNotice] = useState<string | null>(null);

  const loadFolder = useCallback(async () => {
    if (!connected || activeTab === 'compose') return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchGmailMessages({
        folder: activeTab,
        unreadOnly: activeTab === 'inbox' ? unreadOnly : false,
        limit: 12,
      });
      setMessages(data.messages);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load emails.';
      if (msg.includes('GMAIL_AUTH_EXPIRED') || msg.includes('GMAIL_NOT_CONNECTED')) {
        onSessionExpired();
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [activeTab, connected, onSessionExpired, unreadOnly]);

  useEffect(() => {
    if (connected && activeTab !== 'compose') {
      loadFolder();
    }
  }, [connected, activeTab, unreadOnly, loadFolder]);

  const handleOpenMessage = async (msgId: string) => {
    setLoadingDetail(true);
    setError(null);
    try {
      const detail = await fetchGmailMessageDetail(msgId);
      setSelectedDetail(detail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to open email.';
      if (msg.includes('GMAIL_AUTH_EXPIRED') || msg.includes('GMAIL_NOT_CONNECTED')) {
        onSessionExpired();
      } else {
        setError(msg);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleRequestSend = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSentNotice(null);
    if (!toEmail.trim() || !subject.trim() || !body.trim()) {
      setError('Please fill in recipient email, subject, and message.');
      return;
    }
    setConfirmSendOpen(true);
  };

  const handleConfirmSend = async () => {
    setSending(true);
    setError(null);
    try {
      const res = await sendGmailViaApi({
        to: toEmail.trim(),
        subject: subject.trim(),
        body: body.trim(),
      });
      setConfirmSendOpen(false);
      setToEmail('');
      setSubject('');
      setBody('');
      setSentNotice(`Email sent to ${res.to}`);
      setTimeout(() => setSentNotice(null), 5000);
    } catch (err) {
      setConfirmSendOpen(false);
      const msg = err instanceof Error ? err.message : 'Could not send email.';
      if (msg.includes('GMAIL_AUTH_EXPIRED') || msg.includes('GMAIL_NOT_CONNECTED')) {
        onSessionExpired();
      } else {
        setError(msg);
      }
    } finally {
      setSending(false);
    }
  };

  if (!connected) {
    return (
      <div className="flex-1 overflow-y-auto px-5 py-10 flex flex-col items-center justify-center text-center">
        <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center text-indigo-500 mb-4">
          <Mail className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          Connect Gmail to Fiha
        </h2>
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 max-w-sm leading-relaxed">
          একবার Google দিয়ে সাইন ইন করলে ফিহা আপনার নতুন ইমেইল চেক করতে, Sent ইমেইল দেখতে, ইমেইল পড়ে শোনাতে এবং আপনার কনফার্মেশন নিয়ে ইমেইল পাঠাতে পারবে।
        </p>

        {/* Official Sign in with Google button style */}
        <button
          type="button"
          disabled={signingIn}
          onClick={onSignIn}
          className="mt-6 inline-flex items-center gap-3 h-11 px-5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 shadow-xs text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
        >
          {signingIn ? (
            <Loader2 className="w-4 h-4 animate-spin text-slate-600" />
          ) : (
            <svg viewBox="0 0 48 48" className="w-5 h-5 shrink-0" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
              />
              <path fill="none" d="M0 0h48v48H0z" />
            </svg>
          )}
          <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
        </button>

        {authError && (
          <div className="mt-5 max-w-md rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2 text-left">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
      {/* Connected Account Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Gmail Connected
          </div>
          <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
            {userEmail || 'Google Account'}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {activeTab !== 'compose' && (
            <button
              type="button"
              onClick={loadFolder}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {/* Folder Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedDetail(null);
              setActiveTab('inbox');
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              activeTab === 'inbox'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Inbox</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedDetail(null);
              setActiveTab('sent');
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              activeTab === 'sent'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Sent</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedDetail(null);
              setActiveTab('compose');
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              activeTab === 'compose'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <PenSquare className="w-3.5 h-3.5" />
            <span>Compose</span>
          </button>
        </div>

        {activeTab === 'inbox' && !selectedDetail && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="rounded accent-indigo-600"
            />
            <span>Unread only</span>
          </label>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      {sentNotice && (
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{sentNotice}</span>
        </div>
      )}

      {/* Compose Form */}
      {activeTab === 'compose' ? (
        <form onSubmit={handleRequestSend} className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] p-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              To
            </label>
            <input
              type="email"
              required
              value={toEmail}
              onChange={(e) => setToEmail(e.target.value)}
              placeholder="recipient@example.com"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Subject
            </label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Email subject"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Message
            </label>
            <textarea
              required
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write your email message..."
              className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 resize-y"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Review & Send Email</span>
            </button>
          </div>
        </form>
      ) : selectedDetail ? (
        /* Message Detail Reader */
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] p-5 space-y-4">
          <button
            type="button"
            onClick={() => setSelectedDetail(null)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to list</span>
          </button>

          <div className="border-b border-slate-200 dark:border-slate-800 pb-3 space-y-1">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {selectedDetail.subject}
            </h3>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">From:</span> {selectedDetail.from}
            </div>
            {selectedDetail.to && (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium text-slate-700 dark:text-slate-300">To:</span> {selectedDetail.to}
              </div>
            )}
            <div className="text-xs text-slate-400">{selectedDetail.date}</div>
          </div>

          <div className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed break-words">
            {selectedDetail.bodyText}
          </div>
        </div>
      ) : (
        /* Message List */
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] divide-y divide-slate-200 dark:divide-slate-800/80">
          {loading || loadingDetail ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading Gmail messages...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {activeTab === 'inbox' && unreadOnly
                ? 'No unread emails right now.'
                : `No emails found in ${activeTab === 'sent' ? 'Sent' : 'Inbox'}.`}
            </div>
          ) : (
            messages.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleOpenMessage(m.id)}
                className="w-full text-left px-4 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors block"
              >
                <div className="flex items-center justify-between gap-3">
                  <span
                    className={`text-xs truncate ${
                      m.unread
                        ? 'font-semibold text-slate-950 dark:text-white'
                        : 'font-medium text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {activeTab === 'sent' ? `To: ${m.to || '(Unknown)'}` : m.from}
                  </span>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {m.unread ? 'New · ' : ''}
                    {m.date ? m.date.slice(0, 16) : ''}
                  </span>
                </div>
                <div
                  className={`mt-1 text-sm truncate ${
                    m.unread
                      ? 'font-semibold text-indigo-700 dark:text-indigo-300'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {m.subject}
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                  {m.snippet}
                </p>
              </button>
            ))
          )}
        </div>
      )}

      {/* Mandatory Explicit Confirmation Modal before sending email */}
      {confirmSendOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D1221] p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Confirm Sending Email
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Please review the recipient and message before sending from your Gmail account.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5">
              <div>
                <span className="font-medium text-slate-500 dark:text-slate-400">To: </span>
                <span className="text-slate-900 dark:text-slate-100">{toEmail}</span>
              </div>
              <div>
                <span className="font-medium text-slate-500 dark:text-slate-400">Subject: </span>
                <span className="text-slate-900 dark:text-slate-100">{subject}</span>
              </div>
              <div className="pt-1 border-t border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
                {body}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => setConfirmSendOpen(false)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={handleConfirmSend}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-medium"
              >
                {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{sending ? 'Sending...' : 'Confirm & Send'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
