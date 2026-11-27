import crypto from 'node:crypto';
import { Type, type FunctionDeclaration } from '@google/genai';
import type {
  GroundingSource,
  MemoryCategory,
  MemoryItem,
  PendingConfirmation,
} from '../src/types/fiha.ts';
import { extensionBridge } from './extensionBridge.ts';
import {
  getGmailMessageDetail,
  listGmailMessages,
  sendGmailMessage,
  validateEmailAddress,
} from './gmail.ts';
import {
  fetchGoogleNewsRss,
  getLiveTime,
  performLiveWebSearch,
} from './webResearch.ts';

export const BROWSER_TOOLS = new Set([
  'open_new_tab',
  'close_tab',
  'switch_tab',
  'get_open_tabs',
  'navigate_tab',
  'reload_tab',
  'duplicate_tab',
  'go_back',
  'go_forward',
  'read_current_page',
  'extract_page_content',
  'find_text_on_page',
  'click_element',
  'fill_input',
  'scroll_page',
]);

export const SENSITIVE_BROWSER_TOOLS = new Set([
  'click_element',
  'fill_input',
  'close_tab',
]);

const ALLOWED_MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'identity',
  'projects',
  'preferences',
  'goals',
  'tools',
  'instructions',
  'decisions',
  'other',
];

const SENSITIVE_SECRET_PATTERNS = [
  /\b(sk-[a-zA-Z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[a-zA-Z0-9]{20,})\b/,
  /\b(?:password|passwd|passcode|pin|cvv|secret\s*key|api\s*key|access\s*token|credit\s*card)\s*(?:is|:|=)\s*\S+/i,
  /\b(?:\d[ -]*?){13,16}\b/,
];

export function containsSensitiveSecret(text: string): boolean {
  return SENSITIVE_SECRET_PATTERNS.some((re) => re.test(text));
}

export function validateWebUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'URL cannot be empty.' };
  }
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { ok: false, error: `Invalid URL format: "${raw}".` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `Blocked protocol "${parsed.protocol}". Only http:// and https:// URLs are permitted.`,
    };
  }
  return { ok: true, url: parsed.toString() };
}

export const FIHA_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_current_time',
    description:
      'Get the exact current live time, date, and day of week in Bangladesh (Asia/Dhaka by default) or any requested city/country/timezone.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        timezone: {
          type: Type.STRING,
          description:
            'Optional city, country, or IANA timezone (e.g., "Bangladesh", "Asia/Dhaka", "London", "New York"). Defaults to "Asia/Dhaka".',
        },
      },
    },
  },
  {
    name: 'get_latest_news',
    description:
      'Fetch today\'s live top news headlines from Google News — defaults to Bangladesh news in Bengali, or can search any topic (technology, cricket, world, politics, business).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description:
            'Optional topic or keyword to search news for (e.g., "technology", "Bangladesh", "cricket", "AI"). Leave empty for today\'s top headlines.',
        },
        region: {
          type: Type.STRING,
          description: 'Optional region: "BD" (Bangladesh, default), "US", or "WORLD".',
        },
        language: {
          type: Type.STRING,
          description: 'Optional language: "bn" (Bengali) or "en" (English).',
        },
      },
    },
  },
  {
    name: 'web_search',
    description:
      'Perform a live internet search for current facts, news, weather, tutorials, prices, or research topics and return summarized findings with verified source URLs.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'The search query to research on the live web.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'gmail_check_inbox',
    description:
      'Check the user\'s Gmail inbox for incoming or unread/new emails. Returns sender, subject, date, unread status, message ID, and preview snippet.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        unreadOnly: {
          type: Type.BOOLEAN,
          description: 'Set true to return only unread/new emails, or false for all recent inbox emails (default false).',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Number of recent emails to fetch (1 to 15, default 6).',
        },
      },
    },
  },
  {
    name: 'gmail_check_sent',
    description:
      'Check the user\'s Gmail Sent folder to see recently sent emails (who received them, subject, date, and preview).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: {
          type: Type.INTEGER,
          description: 'Number of sent emails to fetch (1 to 15, default 6).',
        },
      },
    },
  },
  {
    name: 'gmail_search_emails',
    description:
      'Search the user\'s Gmail messages by sender name, email address, subject, or keyword.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Gmail search query (e.g., "from:google", "invoice", "subject:meeting").',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Number of matching emails to return (1 to 15, default 6).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'gmail_read_email',
    description: 'Read the full text content of a specific Gmail message by its messageId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        messageId: {
          type: Type.STRING,
          description: 'The Gmail message ID returned from gmail_check_inbox, gmail_check_sent, or gmail_search_emails.',
        },
      },
      required: ['messageId'],
    },
  },
  {
    name: 'gmail_send_email',
    description:
      'Send an email from the user\'s Gmail account to a recipient. Always shows a quick send-confirmation card to the user before sending.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: {
          type: Type.STRING,
          description: 'Recipient email address (e.g., "friend@example.com").',
        },
        subject: {
          type: Type.STRING,
          description: 'Email subject line.',
        },
        body: {
          type: Type.STRING,
          description: 'Plain text email body.',
        },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'open_new_tab',
    description:
      'Open a new tab in Google Chrome. Optionally navigate directly to an http/https URL (e.g., https://youtube.com, https://chatgpt.com, https://google.com, https://mail.google.com).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'Optional http/https URL to open in the new tab. Omit to open a blank new tab.',
        },
        active: {
          type: Type.BOOLEAN,
          description: 'Whether to immediately switch focus to the new tab (default true).',
        },
      },
    },
  },
  {
    name: 'close_tab',
    description: 'Close a specific Chrome browser tab by tabId, or the currently active tab if tabId is omitted.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Numeric Chrome tab ID to close. Omit to target the currently active tab.',
        },
      },
    },
  },
  {
    name: 'switch_tab',
    description: 'Switch focus to an already open Chrome tab by its numeric tabId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Numeric Chrome tab ID from get_open_tabs.',
        },
      },
      required: ['tabId'],
    },
  },
  {
    name: 'get_open_tabs',
    description: 'List all currently open tabs in Google Chrome, including their numeric tabId, title, URL, and active state.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'navigate_tab',
    description: 'Navigate a Chrome tab (active tab if tabId omitted) to a specific http/https URL.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
        url: {
          type: Type.STRING,
          description: 'Target http/https URL to navigate to.',
        },
      },
      required: ['url'],
    },
  },
  {
    name: 'reload_tab',
    description: 'Reload/refresh a Chrome tab (active tab if tabId is omitted).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
      },
    },
  },
  {
    name: 'duplicate_tab',
    description: 'Duplicate an existing Chrome tab (active tab if tabId is omitted).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
      },
    },
  },
  {
    name: 'go_back',
    description: 'Navigate backward in browser history on a Chrome tab.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
      },
    },
  },
  {
    name: 'go_forward',
    description: 'Navigate forward in browser history on a Chrome tab.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
      },
    },
  },
  {
    name: 'read_current_page',
    description: 'Read the visible text content, title, and URL of the active Chrome webpage (or specified tabId) so you can answer questions or summarize it.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
      },
    },
  },
  {
    name: 'extract_page_content',
    description: 'Extract structured headings, links, interactive buttons/inputs, and main text from a webpage.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
      },
    },
  },
  {
    name: 'find_text_on_page',
    description: 'Search for specific text on the current webpage and return matching snippets and scroll to the first match.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
        query: {
          type: Type.STRING,
          description: 'Text string to search for on the page.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'click_element',
    description:
      'Click a visible, identifiable button, link, or interactive control on the webpage by its visible label text or safe CSS selector.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
        target: {
          type: Type.STRING,
          description: 'Visible button/link text (e.g., "Contact Us", "Search", "Send") or safe CSS selector.',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'fill_input',
    description:
      'Fill a visible non-password text input, search box, ChatGPT prompt box, or textarea on the webpage. Never use for passwords or payment fields.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
        target: {
          type: Type.STRING,
          description: 'Input label, placeholder text (e.g., "Ask anything", "Search"), name attribute, or safe CSS selector.',
        },
        value: {
          type: Type.STRING,
          description: 'The text value to enter into the input field.',
        },
        submit: {
          type: Type.BOOLEAN,
          description: 'Optional: press Enter/submit after filling (default false).',
        },
      },
      required: ['target', 'value'],
    },
  },
  {
    name: 'scroll_page',
    description: 'Scroll the current webpage up, down, to top, or to bottom.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tabId: {
          type: Type.INTEGER,
          description: 'Optional Chrome tab ID. Defaults to active tab.',
        },
        direction: {
          type: Type.STRING,
          description: 'One of "down", "up", "top", or "bottom".',
        },
        amount: {
          type: Type.INTEGER,
          description: 'Optional pixel scroll distance for up/down (default 600).',
        },
      },
      required: ['direction'],
    },
  },
  {
    name: 'save_memory',
    description:
      'Save an important long-term fact about the user to persistent memory (e.g., name, websites, projects, preferences, goals, tools, instructions). Never save secrets, passwords, API keys, or payment credentials.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: {
          type: Type.STRING,
          description: 'Clear, concise factual statement to remember about the user.',
        },
        category: {
          type: Type.STRING,
          description:
            'One of: identity, projects, preferences, goals, tools, instructions, decisions, other.',
        },
      },
      required: ['content', 'category'],
    },
  },
  {
    name: 'search_memory',
    description: 'Search the user saved long-term memories by keyword or topic.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Keyword or topic to search within saved memories.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'update_memory',
    description: 'Update an existing long-term memory entry by its memoryId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        memoryId: {
          type: Type.STRING,
          description: 'ID of the existing memory to update.',
        },
        content: {
          type: Type.STRING,
          description: 'Updated factual content.',
        },
      },
      required: ['memoryId', 'content'],
    },
  },
  {
    name: 'delete_memory',
    description: 'Delete a saved long-term memory entry by its memoryId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        memoryId: {
          type: Type.STRING,
          description: 'ID of the memory to delete.',
        },
      },
      required: ['memoryId'],
    },
  },
];

export interface ToolExecutionContext {
  memories: MemoryItem[];
  browserAutomationEnabled: boolean;
  confirmSensitiveActions: boolean;
  webSearchEnabled: boolean;
  gmailAccessToken?: string | null;
  onConfirmationRequired?: (pending: PendingConfirmation) => void;
  onMemoryMutation?: (mutation: {
    action: 'saved' | 'updated' | 'deleted';
    id: string;
    content: string;
    category?: MemoryCategory;
  }) => void;
  onSourcesDiscovered?: (sources: GroundingSource[]) => void;
}

export interface ToolExecutionOutcome {
  ok: boolean;
  data?: unknown;
  error?: string;
  rejected?: boolean;
  summary: string;
}

function normalizeCategory(raw: unknown): MemoryCategory {
  const s = String(raw || 'other').toLowerCase().trim();
  if ((ALLOWED_MEMORY_CATEGORIES as readonly string[]).includes(s)) {
    return s as MemoryCategory;
  }
  return 'other';
}

function describeConfirmationReason(toolName: string, args: Record<string, unknown>): string {
  if (toolName === 'gmail_send_email') {
    const to = String(args.to || '');
    const subject = String(args.subject || '');
    const bodyPreview = String(args.body || '').slice(0, 240);
    return `Send email to ${to}\nSubject: ${subject}\nMessage: ${bodyPreview}`;
  }
  if (toolName === 'click_element') {
    return `Fiha wants to click "${String(args.target || 'element')}" on your active Chrome webpage.`;
  }
  if (toolName === 'fill_input') {
    return `Fiha wants to type into "${String(args.target || 'input field')}" on your active Chrome webpage.`;
  }
  if (toolName === 'close_tab') {
    return args.tabId
      ? `Fiha wants to close Chrome tab #${args.tabId}.`
      : 'Fiha wants to close your currently active Chrome tab.';
  }
  return `Fiha wants to run action "${toolName}".`;
}

export async function executeFihaTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecutionContext
): Promise<ToolExecutionOutcome> {
  const args = rawArgs && typeof rawArgs === 'object' ? { ...rawArgs } : {};

  // 0. Live Clock tool (instant, 0ms, zero rate limit)
  if (toolName === 'get_current_time') {
    const timeInfo = getLiveTime(typeof args.timezone === 'string' ? args.timezone : 'Asia/Dhaka');
    return {
      ok: true,
      data: timeInfo,
      summary: `${timeInfo.timezone}: ${timeInfo.time12h} (${timeInfo.dateEn})`,
    };
  }

  // 0b. Live News tool (Google News RSS — Bangladesh & global, zero rate limit)
  if (toolName === 'get_latest_news') {
    try {
      const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
      const regionRaw = String(args.region || 'BD').toUpperCase();
      const region: 'BD' | 'US' | 'WORLD' =
        regionRaw === 'US' ? 'US' : regionRaw === 'WORLD' ? 'WORLD' : 'BD';
      const langRaw = String(args.language || '').toLowerCase();
      const language: 'bn' | 'en' | undefined =
        langRaw === 'bn' ? 'bn' : langRaw === 'en' ? 'en' : undefined;

      const { headlines, sources } = await fetchGoogleNewsRss({
        query: topic || undefined,
        region,
        language,
        limit: 8,
      });

      if (sources.length > 0) {
        ctx.onSourcesDiscovered?.(sources);
      }

      return {
        ok: true,
        data: {
          topic: topic || 'Top Headlines',
          region,
          count: headlines.length,
          headlines,
        },
        summary: `Fetched ${headlines.length} live news headlines`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not fetch live news right now.',
        summary: 'News fetch failed',
      };
    }
  }

  // 1. Gmail Tools (real Google Workspace Gmail API via user's in-memory OAuth token)
  if (toolName === 'gmail_check_inbox') {
    try {
      const unreadOnly = Boolean(args.unreadOnly);
      const limit = Number(args.limit) || 6;
      const result = await listGmailMessages(ctx.gmailAccessToken, {
        label: 'INBOX',
        unreadOnly,
        maxResults: limit,
      });
      return {
        ok: true,
        data: result,
        summary: `Checked inbox (${result.messages.length} email${result.messages.length === 1 ? '' : 's'})`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not check Gmail inbox.',
        summary: 'Gmail not signed in or error',
      };
    }
  }

  if (toolName === 'gmail_check_sent') {
    try {
      const limit = Number(args.limit) || 6;
      const result = await listGmailMessages(ctx.gmailAccessToken, {
        label: 'SENT',
        maxResults: limit,
      });
      return {
        ok: true,
        data: result,
        summary: `Checked sent mail (${result.messages.length} email${result.messages.length === 1 ? '' : 's'})`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not check Gmail Sent folder.',
        summary: 'Gmail not signed in or error',
      };
    }
  }

  if (toolName === 'gmail_search_emails') {
    const query = String(args.query || '').trim();
    if (!query) {
      return { ok: false, error: 'Search query is required for Gmail search.', summary: 'Empty query' };
    }
    try {
      const limit = Number(args.limit) || 6;
      const result = await listGmailMessages(ctx.gmailAccessToken, {
        query,
        maxResults: limit,
      });
      return {
        ok: true,
        data: result,
        summary: `Found ${result.messages.length} email(s) matching "${query}"`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not search Gmail.',
        summary: 'Gmail search failed',
      };
    }
  }

  if (toolName === 'gmail_read_email') {
    const messageId = String(args.messageId || '').trim();
    if (!messageId) {
      return { ok: false, error: 'messageId is required to read an email.', summary: 'Missing messageId' };
    }
    try {
      const detail = await getGmailMessageDetail(ctx.gmailAccessToken, messageId);
      return {
        ok: true,
        data: detail,
        summary: `Read email "${detail.subject}"`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not read email.',
        summary: 'Failed to read email',
      };
    }
  }

  if (toolName === 'gmail_send_email') {
    const to = String(args.to || '').trim();
    const subject = String(args.subject || '').trim();
    const body = String(args.body || '').trim();

    if (!ctx.gmailAccessToken) {
      return {
        ok: false,
        error:
          'GMAIL_NOT_CONNECTED: Gmail is not signed in yet. Ask the user to click "Gmail" at the top and sign in with Google first.',
        summary: 'Gmail not signed in',
      };
    }
    if (!validateEmailAddress(to)) {
      return { ok: false, error: `Invalid email address: "${to}"`, summary: 'Invalid recipient email' };
    }
    if (!subject || !body) {
      return {
        ok: false,
        error: 'Both email subject and message body are required before sending.',
        summary: 'Missing subject or body',
      };
    }

    // MANDATORY explicit user confirmation before sending any email via Gmail API
    if (!ctx.onConfirmationRequired) {
      return {
        ok: false,
        error: 'Cannot send email without user confirmation dialog.',
        summary: 'Confirmation required',
      };
    }
    const reason = describeConfirmationReason('gmail_send_email', { to, subject, body });
    const { confirmation, decision } = extensionBridge.requestConfirmation(
      'gmail_send_email',
      { to, subject, body },
      reason
    );
    ctx.onConfirmationRequired(confirmation);
    const approved = await decision;
    if (!approved) {
      return {
        ok: false,
        rejected: true,
        error: 'User cancelled sending this email.',
        summary: 'Email cancelled by user',
      };
    }

    try {
      const sent = await sendGmailMessage(ctx.gmailAccessToken, { to, subject, body });
      return {
        ok: true,
        data: sent,
        summary: `Sent email to ${sent.to}`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to send email via Gmail.',
        summary: 'Gmail send failed',
      };
    }
  }

  // 2. Memory tools (execute against the synced memory context & emit mutation back to client IndexedDB)
  if (toolName === 'save_memory') {
    const content = String(args.content || '').trim();
    if (!content) {
      return { ok: false, error: 'Memory content cannot be empty.', summary: 'Empty memory rejected' };
    }
    if (containsSensitiveSecret(content)) {
      return {
        ok: false,
        error: 'Blocked: Fiha does not store passwords, API keys, tokens, or payment credentials in memory.',
        summary: 'Blocked sensitive secret',
      };
    }
    const category = normalizeCategory(args.category);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    ctx.memories.push({ id, content, category, createdAt: now, updatedAt: now });
    ctx.onMemoryMutation?.({ action: 'saved', id, content, category });
    return {
      ok: true,
      data: { id, content, category, saved: true },
      summary: `Saved to memory (${category})`,
    };
  }

  if (toolName === 'search_memory') {
    const query = String(args.query || '').trim().toLowerCase();
    const terms = query.split(/\s+/).filter(Boolean);
    const matches = ctx.memories.filter((m) => {
      const hay = `${m.content} ${m.category}`.toLowerCase();
      return terms.length === 0 || terms.some((t) => hay.includes(t));
    });
    return {
      ok: true,
      data: { count: matches.length, memories: matches.slice(0, 15) },
      summary: `Found ${matches.length} matching memor${matches.length === 1 ? 'y' : 'ies'}`,
    };
  }

  if (toolName === 'update_memory') {
    const memoryId = String(args.memoryId || '').trim();
    const content = String(args.content || '').trim();
    if (!memoryId || !content) {
      return { ok: false, error: 'memoryId and content are required.', summary: 'Invalid update arguments' };
    }
    if (containsSensitiveSecret(content)) {
      return {
        ok: false,
        error: 'Blocked: Cannot store sensitive credentials in memory.',
        summary: 'Blocked sensitive secret',
      };
    }
    const target = ctx.memories.find((m) => m.id === memoryId);
    if (!target) {
      return { ok: false, error: `Memory with id "${memoryId}" was not found.`, summary: 'Memory not found' };
    }
    target.content = content;
    target.updatedAt = new Date().toISOString();
    ctx.onMemoryMutation?.({ action: 'updated', id: memoryId, content, category: target.category });
    return {
      ok: true,
      data: { id: memoryId, content, updated: true },
      summary: 'Updated saved memory',
    };
  }

  if (toolName === 'delete_memory') {
    const memoryId = String(args.memoryId || '').trim();
    const idx = ctx.memories.findIndex((m) => m.id === memoryId);
    if (idx === -1) {
      return { ok: false, error: `Memory with id "${memoryId}" was not found.`, summary: 'Memory not found' };
    }
    const [removed] = ctx.memories.splice(idx, 1);
    ctx.onMemoryMutation?.({ action: 'deleted', id: memoryId, content: removed.content, category: removed.category });
    return {
      ok: true,
      data: { id: memoryId, deleted: true },
      summary: 'Deleted memory entry',
    };
  }

  // 3. Multi-Tier Live Web Search tool (Gemini Search Grounding + Live News/Web fallback — never rate-limit blocked)
  if (toolName === 'web_search') {
    if (!ctx.webSearchEnabled) {
      return {
        ok: false,
        error: 'Web search is currently disabled in Settings.',
        summary: 'Web search disabled',
      };
    }
    const query = String(args.query || '').trim();
    if (!query) {
      return { ok: false, error: 'Search query cannot be empty.', summary: 'Empty query' };
    }
    try {
      const result = await performLiveWebSearch(query);
      if (result.sources.length > 0) {
        ctx.onSourcesDiscovered?.(result.sources);
      }
      return {
        ok: true,
        data: {
          query,
          summary: result.summary,
          sources: result.sources,
        },
        summary: `Searched "${query}" (${result.sources.length} source${result.sources.length === 1 ? '' : 's'})`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Live internet search failed.';
      return {
        ok: false,
        error: `Live internet search failed: ${message}`,
        summary: 'Web search failed',
      };
    }
  }

  // 4. Browser Automation Tools (validated & dispatched to real Chrome Manifest V3 Extension)
  if (BROWSER_TOOLS.has(toolName)) {
    if (!ctx.browserAutomationEnabled) {
      return {
        ok: false,
        error: 'Browser automation is currently turned off in Fiha Settings.',
        summary: 'Browser automation disabled',
      };
    }

    // Strict argument validation before dispatching
    if (toolName === 'open_new_tab' && args.url !== undefined && String(args.url).trim() !== '') {
      const validated = validateWebUrl(String(args.url));
      if (!validated.ok) {
        return { ok: false, error: validated.error, summary: 'Blocked invalid URL' };
      }
      args.url = validated.url;
    }

    if (toolName === 'navigate_tab') {
      const validated = validateWebUrl(String(args.url || ''));
      if (!validated.ok) {
        return { ok: false, error: validated.error, summary: 'Blocked invalid URL' };
      }
      args.url = validated.url;
    }

    if (toolName === 'switch_tab') {
      const tabId = Number(args.tabId);
      if (!Number.isInteger(tabId) || tabId <= 0) {
        return { ok: false, error: 'A valid numeric tabId is required for switch_tab.', summary: 'Invalid tabId' };
      }
      args.tabId = tabId;
    }

    if (args.tabId !== undefined) {
      const tabId = Number(args.tabId);
      if (!Number.isInteger(tabId) || tabId <= 0) {
        delete args.tabId;
      } else {
        args.tabId = tabId;
      }
    }

    if (toolName === 'fill_input') {
      const targetStr = String(args.target || '').toLowerCase();
      const valStr = String(args.value || '');
      if (
        /password|passwd|cvv|card\s*number|credit|otp|pin\b|ssn/i.test(targetStr) ||
        containsSensitiveSecret(valStr)
      ) {
        return {
          ok: false,
          error: 'Safety block: Fiha never fills passwords, OTPs, or payment card fields.',
          summary: 'Blocked sensitive form field',
        };
      }
    }

    if (toolName === 'scroll_page') {
      const dir = String(args.direction || 'down').toLowerCase();
      if (!['up', 'down', 'top', 'bottom'].includes(dir)) {
        return { ok: false, error: 'direction must be up, down, top, or bottom.', summary: 'Invalid scroll direction' };
      }
      args.direction = dir;
      if (args.amount !== undefined) {
        const amt = Math.min(Math.max(Number(args.amount) || 600, 50), 5000);
        args.amount = amt;
      }
    }

    // Check extension connection before running action
    if (!extensionBridge.isConnected()) {
      const disconnectedRes = await extensionBridge.dispatchBrowserTool(toolName, args);
      return {
        ok: false,
        error: disconnectedRes.error,
        summary: 'Chrome extension not connected',
      };
    }

    // Optional browser confirmation gate (OFF by default for hands-free voice control)
    if (ctx.confirmSensitiveActions && SENSITIVE_BROWSER_TOOLS.has(toolName) && ctx.onConfirmationRequired) {
      const reason = describeConfirmationReason(toolName, args);
      const { confirmation, decision } = extensionBridge.requestConfirmation(toolName, args, reason);
      ctx.onConfirmationRequired(confirmation);
      const approved = await decision;
      if (!approved) {
        return {
          ok: false,
          rejected: true,
          error: `User declined or timed out confirming action "${toolName}".`,
          summary: 'Cancelled by user',
        };
      }
    }

    const res = await extensionBridge.dispatchBrowserTool(toolName, args);
    if (!res.ok) {
      return {
        ok: false,
        error: res.error || `Browser tool ${toolName} failed.`,
        summary: res.error || `Failed ${toolName}`,
      };
    }

    const msg =
      typeof (res.data as { message?: string })?.message === 'string'
        ? (res.data as { message: string }).message
        : `Completed ${toolName}`;

    return {
      ok: true,
      data: res.data,
      summary: msg,
    };
  }

  return {
    ok: false,
    error: `Unknown tool: ${toolName}`,
    summary: `Unknown tool ${toolName}`,
  };
}
