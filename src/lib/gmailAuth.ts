import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

const firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

const provider = new GoogleAuthProvider();
for (const scope of GMAIL_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Strict in-memory token cache (never stored in localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
  labelIds: string[];
}

export interface GmailMessageDetail extends GmailMessageSummary {
  bodyText: string;
}

export function initGmailAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function signInWithGmail(): Promise<{ user: User; accessToken: string }> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Gmail access permission. Please try signing in again.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGmailAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGmail(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export async function fetchGmailMessages(options: {
  folder: 'inbox' | 'sent';
  unreadOnly?: boolean;
  query?: string;
  limit?: number;
}): Promise<{ messages: GmailMessageSummary[]; totalEstimate: number }> {
  const token = cachedAccessToken;
  if (!token) {
    throw new Error('GMAIL_NOT_CONNECTED');
  }
  const params = new URLSearchParams({
    folder: options.folder,
    limit: String(options.limit || 12),
  });
  if (options.unreadOnly) params.set('unreadOnly', 'true');
  if (options.query?.trim()) params.set('q', options.query.trim());

  const res = await fetch(`/api/gmail/messages?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('GMAIL_AUTH_EXPIRED');
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to load Gmail (${res.status})`);
  }
  return (await res.json()) as { messages: GmailMessageSummary[]; totalEstimate: number };
}

export async function fetchGmailMessageDetail(messageId: string): Promise<GmailMessageDetail> {
  const token = cachedAccessToken;
  if (!token) {
    throw new Error('GMAIL_NOT_CONNECTED');
  }
  const res = await fetch(`/api/gmail/messages/${encodeURIComponent(messageId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('GMAIL_AUTH_EXPIRED');
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to read email');
  }
  return (await res.json()) as GmailMessageDetail;
}

export async function sendGmailViaApi(params: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ ok: boolean; id: string; to: string; subject: string }> {
  const token = cachedAccessToken;
  if (!token) {
    throw new Error('GMAIL_NOT_CONNECTED');
  }
  const res = await fetch('/api/gmail/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('GMAIL_AUTH_EXPIRED');
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to send email');
  }
  return (await res.json()) as { ok: boolean; id: string; to: string; subject: string };
}
