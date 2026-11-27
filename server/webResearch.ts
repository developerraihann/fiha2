import type { GroundingSource } from '../src/types/fiha.ts';
import { getGeminiClient } from './gemini.ts';

export interface LiveTimeResult {
  timezone: string;
  time12h: string;
  time24h: string;
  dateEn: string;
  dateBn: string;
  dayBn: string;
  isoUtc: string;
}

const CITY_TIMEZONE_MAP: Record<string, string> = {
  bangladesh: 'Asia/Dhaka',
  dhaka: 'Asia/Dhaka',
  bd: 'Asia/Dhaka',
  chittagong: 'Asia/Dhaka',
  sylhet: 'Asia/Dhaka',
  india: 'Asia/Kolkata',
  kolkata: 'Asia/Kolkata',
  delhi: 'Asia/Kolkata',
  mumbai: 'Asia/Kolkata',
  pakistan: 'Asia/Karachi',
  karachi: 'Asia/Karachi',
  london: 'Europe/London',
  uk: 'Europe/London',
  dubai: 'Asia/Dubai',
  uae: 'Asia/Dubai',
  saudi: 'Asia/Riyadh',
  riyadh: 'Asia/Riyadh',
  singapore: 'Asia/Singapore',
  malaysia: 'Asia/Kuala_Lumpur',
  tokyo: 'Asia/Tokyo',
  japan: 'Asia/Tokyo',
  usa: 'America/New_York',
  'new york': 'America/New_York',
  california: 'America/Los_Angeles',
  'los angeles': 'America/Los_Angeles',
  canada: 'America/Toronto',
  toronto: 'America/Toronto',
  australia: 'Australia/Sydney',
  sydney: 'Australia/Sydney',
  utc: 'UTC',
  gmt: 'UTC',
};

export function resolveTimezone(raw?: string): string {
  const input = String(raw || '').trim();
  if (!input) return 'Asia/Dhaka';

  const mapped = CITY_TIMEZONE_MAP[input.toLowerCase()];
  if (mapped) return mapped;

  try {
    Intl.DateTimeFormat('en-US', { timeZone: input });
    return input;
  } catch {
    return 'Asia/Dhaka';
  }
}

export function getLiveTime(rawTimezone?: string): LiveTimeResult {
  const timezone = resolveTimezone(rawTimezone);
  const now = new Date();

  const time12h = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now);

  const time24h = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  const dateEn = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);

  const dateBn = new Intl.DateTimeFormat('bn-BD', {
    timeZone: timezone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);

  const dayBn = new Intl.DateTimeFormat('bn-BD', {
    timeZone: timezone,
    weekday: 'long',
  }).format(now);

  return {
    timezone,
    time12h,
    time24h,
    dateEn,
    dateBn,
    dayBn,
    isoUtc: now.toISOString(),
  };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

export interface LiveNewsHeadline {
  title: string;
  source: string;
  pubDate: string;
  link: string;
}

export async function fetchGoogleNewsRss(options: {
  query?: string;
  region?: 'BD' | 'US' | 'WORLD';
  language?: 'bn' | 'en';
  limit?: number;
} = {}): Promise<{ headlines: LiveNewsHeadline[]; sources: GroundingSource[] }> {
  const limit = Math.min(Math.max(Number(options.limit) || 8, 1), 15);
  const query = (options.query || '').trim();
  const isBangla =
    options.language === 'bn' ||
    (!options.language && (options.region === 'BD' || /[\u0980-\u09FF]|bangladesh|dhaka/i.test(query)));

  const hl = isBangla ? 'bn' : 'en-US';
  const gl = options.region === 'US' ? 'US' : isBangla || options.region === 'BD' ? 'BD' : 'US';
  const ceid = isBangla ? 'BD:bn' : gl === 'BD' ? 'BD:en' : 'US:en';

  const rssUrl = query
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&ceid=${ceid}`
    : `https://news.google.com/rss?hl=${hl}&gl=${gl}&ceid=${ceid}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(rssUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FihaAssistant/1.0)',
      },
    });
    if (!res.ok) {
      throw new Error(`News feed returned HTTP ${res.status}`);
    }
    const xml = await res.text();

    const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
    const headlines: LiveNewsHeadline[] = [];
    const sources: GroundingSource[] = [];
    const seen = new Set<string>();

    for (const block of itemMatches) {
      if (headlines.length >= limit) break;
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
      const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);

      const rawTitle = decodeXmlEntities(titleMatch?.[1] || '');
      const link = decodeXmlEntities(linkMatch?.[1] || '');
      const pubDate = decodeXmlEntities(pubDateMatch?.[1] || '');
      const source = decodeXmlEntities(sourceMatch?.[1] || '');

      if (!rawTitle) continue;
      headlines.push({
        title: rawTitle,
        source: source || 'Google News',
        pubDate,
        link,
      });

      if (link && /^https?:\/\//i.test(link) && !seen.has(link)) {
        seen.add(link);
        sources.push({
          title: source ? `${source}: ${rawTitle.slice(0, 60)}` : rawTitle.slice(0, 70),
          uri: link,
        });
      }
    }

    return { headlines, sources };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDuckDuckGoSummary(query: string): Promise<{ text: string; sources: GroundingSource[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
      { signal: controller.signal }
    );
    if (!res.ok) return { text: '', sources: [] };
    const data = (await res.json()) as {
      AbstractText?: string;
      AbstractURL?: string;
      Heading?: string;
      Answer?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };

    const parts: string[] = [];
    const sources: GroundingSource[] = [];
    if (data.Answer) parts.push(data.Answer);
    if (data.AbstractText) {
      parts.push(data.AbstractText);
      if (data.AbstractURL && /^https?:\/\//i.test(data.AbstractURL)) {
        sources.push({ title: data.Heading || query, uri: data.AbstractURL });
      }
    }
    if (Array.isArray(data.RelatedTopics)) {
      for (const topic of data.RelatedTopics.slice(0, 4)) {
        if (topic?.Text) parts.push(`- ${topic.Text}`);
        if (topic?.FirstURL && /^https?:\/\//i.test(topic.FirstURL)) {
          sources.push({ title: topic.Text?.slice(0, 60) || query, uri: topic.FirstURL });
        }
      }
    }
    return { text: parts.join('\n').trim(), sources };
  } catch {
    return { text: '', sources: [] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Multi-tier resilient live web search:
 * 1. Gemini Google Search grounding via gemini-3.1-flash-lite (fast, high quota)
 * 2. Gemini Google Search grounding via gemini-4-hydrogen (fallback)
 * 3. Live Google News RSS + DuckDuckGo Instant Answer (zero-quota live fallback so it NEVER fails!)
 */
export async function performLiveWebSearch(
  query: string
): Promise<{ summary: string; sources: GroundingSource[]; provider: string }> {
  const cleanQuery = query.trim();

  // Tier 1 & 2: Gemini Google Search grounding (flash-lite first to avoid 429 rate limits)
  for (const model of ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'] as const) {
    try {
      const ai = getGeminiClient();
      const searchResponse = await ai.models.generateContent({
        model,
        contents: `Search the live web and provide concise, accurate, up-to-date factual findings with dates for this query: "${cleanQuery}". Answer clearly so it can be read aloud naturally. Never invent facts or dates.`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const rawChunks = searchResponse.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources: GroundingSource[] = [];
      const seen = new Set<string>();
      for (const chunk of rawChunks) {
        const uri = chunk?.web?.uri;
        const title = chunk?.web?.title;
        if (uri && /^https?:\/\//i.test(uri) && !seen.has(uri)) {
          seen.add(uri);
          sources.push({ title: title || uri, uri });
        }
      }

      if (searchResponse.text && searchResponse.text.trim()) {
        return {
          summary: searchResponse.text.trim(),
          sources,
          provider: model,
        };
      }
    } catch {
      // Try next tier cleanly
    }
  }

  // Tier 3: Direct live Google News RSS + DuckDuckGo Instant Answer (0 Gemini quota!)
  const [newsRes, ddgRes] = await Promise.all([
    fetchGoogleNewsRss({ query: cleanQuery, limit: 7 }).catch(() => ({
      headlines: [] as LiveNewsHeadline[],
      sources: [] as GroundingSource[],
    })),
    fetchDuckDuckGoSummary(cleanQuery),
  ]);

  const sections: string[] = [];
  if (ddgRes.text) {
    sections.push(`Summary:\n${ddgRes.text}`);
  }
  if (newsRes.headlines.length > 0) {
    sections.push(
      'Latest live headlines:\n' +
        newsRes.headlines
          .map((h, i) => `${i + 1}. ${h.title} (${h.source}${h.pubDate ? `, ${h.pubDate}` : ''})`)
          .join('\n')
    );
  }

  const combinedSources: GroundingSource[] = [];
  const seenUrls = new Set<string>();
  for (const s of [...ddgRes.sources, ...newsRes.sources]) {
    if (!seenUrls.has(s.uri)) {
      seenUrls.add(s.uri);
      combinedSources.push(s);
    }
  }

  if (sections.length === 0) {
    throw new Error(`No live results were returned for "${cleanQuery}".`);
  }

  return {
    summary: sections.join('\n\n'),
    sources: combinedSources.slice(0, 6),
    provider: 'live-news-web-fallback',
  };
}
