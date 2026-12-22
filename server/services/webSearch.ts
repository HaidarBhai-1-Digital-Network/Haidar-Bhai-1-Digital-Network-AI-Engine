import type { GoogleGenAI } from '@google/genai';
import { ThinkingLevel } from '@google/genai';
import type { GroundingSource } from '../types.ts';

export interface LiveSearchResult {
  title: string;
  uri: string;
  snippet: string;
  publishedAt?: string;
  publisher?: string;
  region?: 'Bangladesh' | 'Global';
}

export interface LiveWebSearchOutput {
  results: LiveSearchResult[];
  sources: GroundingSource[];
  promptBlock: string;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = re.exec(block);
  return m ? decodeXmlEntities(m[1]) : '';
}

function parseRssItems(
  xml: string,
  region: 'Bangladesh' | 'Global',
  limit: number
): LiveSearchResult[] {
  const items: LiveSearchResult[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const title = extractTag(block, 'title');
    const uri = extractTag(block, 'link');
    const description = extractTag(block, 'description');
    const pubDate = extractTag(block, 'pubDate');
    const sourceTag = extractTag(block, 'source');

    if (!title || !uri || !uri.startsWith('http')) continue;
    items.push({
      title,
      uri,
      snippet: description && description !== title ? description : title,
      publishedAt: pubDate || undefined,
      publisher: sourceTag || undefined,
      region,
    });
  }
  return items;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 4500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/rss+xml, application/xml, text/xml, application/json;q=0.9',
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeSearchQuery(rawQuery: string): string {
  // Keep Unicode letters (\p{L}), combining marks like Bengali vowel signs/virama (\p{M}), numbers (\p{N})
  return rawQuery
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^\p{L}\p{M}\p{N}\s.+\-_/&]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function isTrendOrNewsQuery(query: string): boolean {
  return /\b(trend|trending|viral|popular|news|latest|today|2025|2026|youtube|tiktok|reels|shorts|facebook|instagram|social\s*media|marketing|update|release|new\s+ai)\b|(ট্রেন্ডিং|ট্রেন্ড|ভাইরাল|জনপ্রিয়|খবর|নিউজ|বর্তমানে|সাম্প্রতিক|আজকের|ইউটিউব|টিকটক|ফেসবুক|ইনস্টাগ্রাম|রিলস|শর্টস|আপডেট)/i.test(
    query
  );
}

function extractCompactKeywords(query: string): string {
  const stopWords = new Set([
    'কী',
    'কি',
    'কীভাবে',
    'কেমন',
    'কেন',
    'কোন',
    'বলো',
    'বলুন',
    'দাও',
    'দিন',
    'জানাও',
    'আলাদা',
    'করে',
    'এবং',
    'ও',
    'বা',
    'সোর্স',
    'লিংক',
    'ধরনের',
    'চলছে',
    'হচ্ছে',
    'সম্পর্কে',
    'what',
    'is',
    'are',
    'the',
    'a',
    'an',
    'in',
    'of',
    'for',
    'and',
    'or',
    'to',
    'its',
    'please',
    'tell',
    'me',
    'explain',
    'cite',
    'sources',
    'links',
    'key',
    'highlights',
  ]);
  const tokens = query
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !stopWords.has(t.toLowerCase()));
  return (tokens.length > 0 ? tokens : query.split(/\s+/)).slice(0, 7).join(' ');
}

async function buildSearchQueries(
  cleanQuery: string,
  ai?: GoogleGenAI
): Promise<{ globalQuery: string; bdQuery: string; wikiQuery: string }> {
  const compact = extractCompactKeywords(cleanQuery);
  let globalQuery = compact;
  let bdQuery = compact;
  let wikiQuery = compact;

  if (!ai) {
    return { globalQuery, bdQuery, wikiQuery };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    const resp = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                `Extract 3 short web search queries (3 to 6 words each) for this user question.\n` +
                `Return ONLY raw JSON with keys "globalQuery" (English), "bdQuery" (Bengali/Bangladesh context if relevant, else English), and "wikiQuery" (short topic name for Wikipedia, English).\n` +
                `Question: "${cleanQuery}"`,
            },
          ],
        },
      ],
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: 'application/json',
        abortSignal: controller.signal,
      },
    });
    clearTimeout(timer);
    const rawJson = (resp.text || '').trim();
    const parsed = JSON.parse(rawJson) as {
      globalQuery?: string;
      bdQuery?: string;
      wikiQuery?: string;
    };
    if (typeof parsed.globalQuery === 'string' && parsed.globalQuery.trim()) {
      globalQuery = sanitizeSearchQuery(parsed.globalQuery);
    }
    if (typeof parsed.bdQuery === 'string' && parsed.bdQuery.trim()) {
      bdQuery = sanitizeSearchQuery(parsed.bdQuery);
    }
    if (typeof parsed.wikiQuery === 'string' && parsed.wikiQuery.trim()) {
      wikiQuery = sanitizeSearchQuery(parsed.wikiQuery);
    }
  } catch {
    // Fall back cleanly to compact heuristic query
  }

  return { globalQuery, bdQuery, wikiQuery };
}

async function fetchWikipediaResults(query: string): Promise<LiveSearchResult[]> {
  if (!query) return [];
  const url =
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}` +
    `&srlimit=3&format=json&origin=*`;
  const raw = await fetchTextWithTimeout(url, 3500);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as {
      query?: { search?: Array<{ title?: string; snippet?: string; timestamp?: string }> };
    };
    const items = parsed.query?.search ?? [];
    return items
      .filter((item) => typeof item.title === 'string' && item.title.trim())
      .map((item) => {
        const title = item.title!.trim();
        const slug = encodeURIComponent(title.replace(/\s+/g, '_'));
        return {
          title: `${title} - Wikipedia`,
          uri: `https://en.wikipedia.org/wiki/${slug}`,
          snippet: decodeXmlEntities(item.snippet || title),
          publishedAt: item.timestamp || undefined,
          publisher: 'Wikipedia',
          region: 'Global' as const,
        };
      });
  } catch {
    return [];
  }
}

export async function performLiveWebSearch(
  rawQuery: string,
  ai?: GoogleGenAI
): Promise<LiveWebSearchOutput> {
  const cleanQuery = sanitizeSearchQuery(rawQuery);
  if (!cleanQuery) {
    return { results: [], sources: [], promptBlock: '' };
  }

  const trendMode = isTrendOrNewsQuery(cleanQuery);
  const { globalQuery, bdQuery, wikiQuery } = await buildSearchQueries(cleanQuery, ai);

  const requests: Array<Promise<{ region: 'Bangladesh' | 'Global'; items: LiveSearchResult[] }>> = [
    fetchTextWithTimeout(
      `https://news.google.com/rss/search?q=${encodeURIComponent(globalQuery)}&hl=en-US&gl=US&ceid=US:en`
    ).then((xml) => ({
      region: 'Global' as const,
      items: xml ? parseRssItems(xml, 'Global', 5) : [],
    })),
    fetchWikipediaResults(wikiQuery).then((items) => ({
      region: 'Global' as const,
      items,
    })),
  ];

  if (trendMode || /[^\x00-\x7F]/.test(cleanQuery)) {
    requests.push(
      fetchTextWithTimeout(
        `https://news.google.com/rss/search?q=${encodeURIComponent(bdQuery)}&hl=bn&gl=BD&ceid=BD:bn`
      ).then((xml) => ({
        region: 'Bangladesh' as const,
        items: xml ? parseRssItems(xml, 'Bangladesh', 5) : [],
      }))
    );
  }

  const responses = await Promise.all(requests);
  const seenUris = new Set<string>();
  const combined: LiveSearchResult[] = [];

  // Interleave results across Bangladesh and Global providers so both perspectives appear
  const maxRound = Math.max(...responses.map((r) => r.items.length), 0);
  for (let i = 0; i < maxRound && combined.length < 10; i++) {
    for (const resp of responses) {
      const item = resp.items[i];
      if (!item || seenUris.has(item.uri)) continue;
      seenUris.add(item.uri);
      combined.push(item);
      if (combined.length >= 10) break;
    }
  }

  const sources: GroundingSource[] = combined.slice(0, 8).map((r) => ({
    title: r.publisher ? `${r.title} (${r.publisher})` : r.title,
    uri: r.uri,
  }));

  if (combined.length === 0) {
    return { results: [], sources: [], promptBlock: '' };
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const lines = combined.map((r, idx) => {
    const metaParts = [
      r.region ? `Context: ${r.region}` : null,
      r.publishedAt ? `Published: ${r.publishedAt}` : null,
      r.publisher ? `Publisher: ${r.publisher}` : null,
    ]
      .filter(Boolean)
      .join(' | ');
    return [
      `${idx + 1}. ${r.title}`,
      ...(metaParts ? [`   - ${metaParts}`] : []),
      `   - Snippet: ${r.snippet}`,
      `   - URL: ${r.uri}`,
    ].join('\n');
  });

  const promptBlock = [
    `Search Query Executed (${todayIso}): global="${globalQuery}" | bangladesh="${bdQuery}"`,
    ...lines,
  ].join('\n');

  return {
    results: combined,
    sources,
    promptBlock,
  };
}
