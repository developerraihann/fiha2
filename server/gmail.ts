const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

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

function assertValidToken(accessToken: string | null | undefined): string {
  const token = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!token || token.length < 20) {
    throw new Error(
      'GMAIL_NOT_CONNECTED: Gmail is not signed in yet. Please open the Gmail button at the top and sign in with Google.'
    );
  }
  return token;
}

function decodeBase64Url(input: string): string {
  if (!input) return '';
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface GmailPayloadPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
}

function extractBodyText(payload?: GmailPayloadPart): string {
  if (!payload) return '';

  // Prefer text/plain recursively
  const findByMime = (part: GmailPayloadPart, mime: string): string | null => {
    if (part.mimeType === mime && part.body?.data) {
      return decodeBase64Url(part.body.data);
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        const found = findByMime(child, mime);
        if (found) return found;
      }
    }
    return null;
  };

  const plain = findByMime(payload, 'text/plain');
  if (plain && plain.trim()) {
    return plain.trim().slice(0, 6000);
  }

  const html = findByMime(payload, 'text/html');
  if (html && html.trim()) {
    return stripHtmlTags(html).slice(0, 6000);
  }

  if (payload.body?.data) {
    return stripHtmlTags(decodeBase64Url(payload.body.data)).slice(0, 6000);
  }

  return '';
}

function getHeader(
  headers: Array<{ name?: string; value?: string }> | undefined,
  name: string
): string {
  if (!Array.isArray(headers)) return '';
  const target = name.toLowerCase();
  const match = headers.find((h) => (h.name || '').toLowerCase() === target);
  return (match?.value || '').trim();
}

async function gmailFetchJson(
  accessToken: string,
  pathAndQuery: string,
  init?: RequestInit
): Promise<Record<string, unknown>> {
  const token = assertValidToken(accessToken);
  const res = await fetch(`${GMAIL_API_BASE}${pathAndQuery}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error(
      'GMAIL_AUTH_EXPIRED: Gmail access token expired or missing permission. Please click Gmail at the top and sign in with Google again.'
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gmail API error (HTTP ${res.status}): ${errText.slice(0, 240)}`);
  }

  return (await res.json()) as Record<string, unknown>;
}

export async function listGmailMessages(
  accessToken: string | null | undefined,
  options: {
    label?: 'INBOX' | 'SENT';
    query?: string;
    unreadOnly?: boolean;
    maxResults?: number;
  } = {}
): Promise<{ messages: GmailMessageSummary[]; totalEstimate: number }> {
  const token = assertValidToken(accessToken);
  const maxResults = Math.min(Math.max(Number(options.maxResults) || 8, 1), 20);
  const params = new URLSearchParams({ maxResults: String(maxResults) });

  const qParts: string[] = [];
  if (options.label === 'INBOX') params.append('labelIds', 'INBOX');
  if (options.label === 'SENT') params.append('labelIds', 'SENT');
  if (options.unreadOnly) qParts.push('is:unread');
  if (options.query && options.query.trim()) qParts.push(options.query.trim());
  if (qParts.length > 0) {
    params.set('q', qParts.join(' '));
  }

  const listData = await gmailFetchJson(token, `/messages?${params.toString()}`);
  const rawList = Array.isArray(listData.messages)
    ? (listData.messages as Array<{ id?: string; threadId?: string }>)
    : [];
  const totalEstimate = Number(listData.resultSizeEstimate) || rawList.length;

  if (rawList.length === 0) {
    return { messages: [], totalEstimate: 0 };
  }

  const details = await Promise.all(
    rawList.slice(0, maxResults).map(async (item) => {
      if (!item.id) return null;
      const msg = await gmailFetchJson(
        token,
        `/messages/${encodeURIComponent(item.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`
      );
      const payload = msg.payload as { headers?: Array<{ name?: string; value?: string }> } | undefined;
      const headers = payload?.headers;
      const labelIds = Array.isArray(msg.labelIds)
        ? msg.labelIds.filter((l): l is string => typeof l === 'string')
        : [];
      return {
        id: String(msg.id || item.id),
        threadId: String(msg.threadId || item.threadId || ''),
        from: getHeader(headers, 'From') || '(Unknown sender)',
        to: getHeader(headers, 'To') || '',
        subject: getHeader(headers, 'Subject') || '(No subject)',
        date: getHeader(headers, 'Date') || '',
        snippet: String(msg.snippet || '').trim(),
        unread: labelIds.includes('UNREAD'),
        labelIds,
      } satisfies GmailMessageSummary;
    })
  );

  return {
    messages: details.filter((m): m is GmailMessageSummary => Boolean(m)),
    totalEstimate,
  };
}

export async function getGmailMessageDetail(
  accessToken: string | null | undefined,
  messageId: string
): Promise<GmailMessageDetail> {
  const token = assertValidToken(accessToken);
  const cleanId = String(messageId || '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{6,80}$/.test(cleanId)) {
    throw new Error('Invalid Gmail message ID.');
  }

  const msg = await gmailFetchJson(token, `/messages/${encodeURIComponent(cleanId)}?format=full`);
  const payload = msg.payload as
    | (GmailPayloadPart & { headers?: Array<{ name?: string; value?: string }> })
    | undefined;
  const headers = payload?.headers;
  const labelIds = Array.isArray(msg.labelIds)
    ? msg.labelIds.filter((l): l is string => typeof l === 'string')
    : [];

  return {
    id: String(msg.id || cleanId),
    threadId: String(msg.threadId || ''),
    from: getHeader(headers, 'From') || '(Unknown sender)',
    to: getHeader(headers, 'To') || '',
    subject: getHeader(headers, 'Subject') || '(No subject)',
    date: getHeader(headers, 'Date') || '',
    snippet: String(msg.snippet || '').trim(),
    unread: labelIds.includes('UNREAD'),
    labelIds,
    bodyText: extractBodyText(payload) || String(msg.snippet || '').trim(),
  };
}

export function validateEmailAddress(email: string): boolean {
  const trimmed = email.trim();
  return /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']{2,}$/.test(trimmed);
}

export async function sendGmailMessage(
  accessToken: string | null | undefined,
  params: { to: string; subject: string; body: string }
): Promise<{ id: string; threadId: string; to: string; subject: string }> {
  const token = assertValidToken(accessToken);

  // Strip CR/LF to prevent MIME header injection
  const cleanTo = String(params.to || '').replace(/[\r\n]+/g, ' ').trim();
  const cleanSubject = String(params.subject || '').replace(/[\r\n]+/g, ' ').trim();
  const cleanBody = String(params.body || '').trim();

  if (!validateEmailAddress(cleanTo)) {
    throw new Error(`Invalid recipient email address: "${cleanTo}"`);
  }
  if (!cleanSubject) {
    throw new Error('Email subject cannot be empty.');
  }
  if (!cleanBody) {
    throw new Error('Email message body cannot be empty.');
  }

  // RFC 2047 UTF-8 encoding for Bengali/Unicode subjects
  const encodedSubject = `=?UTF-8?B?${Buffer.from(cleanSubject, 'utf8').toString('base64')}?=`;

  const rawMime = [
    `To: ${cleanTo}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(cleanBody, 'utf8').toString('base64'),
  ].join('\r\n');

  const sent = await gmailFetchJson(token, '/messages/send', {
    method: 'POST',
    body: JSON.stringify({ raw: encodeBase64Url(rawMime) }),
  });

  return {
    id: String(sent.id || ''),
    threadId: String(sent.threadId || ''),
    to: cleanTo,
    subject: cleanSubject,
  };
}
