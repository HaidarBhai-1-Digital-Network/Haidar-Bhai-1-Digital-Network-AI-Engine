/**
 * Official Public Website Knowledge Integration (Read-Only, Auto-Synced).
 *
 * SECURITY BOUNDARY:
 * - Never stores or uses personal passwords, admin passwords, student passwords,
 *   OTPs, API secrets, login tokens, payment credentials, private messages,
 *   private student records, unpublished course data, or internal admin notes.
 * - Reads ONLY public, owner-approved website pages, JSON-LD metadata, or
 *   public JSON feeds from the locked official origin (SSRF-safe, credentials: 'omit').
 */

export const DEFAULT_OFFICIAL_WEBSITE_URL = 'https://haidarbhai1digitalnetwork.netlify.app';

export const ALLOWED_PUBLIC_WEBSITE_DATA_TYPES = [
  'public_page',
  'public_course',
  'course_count',
  'course_status',
  'admission_info',
  'public_schedule_fee',
  'notice_announcement',
  'faq',
  'public_contact_org',
  'public_json_feed',
] as const;

export type PublicWebsiteDataType = (typeof ALLOWED_PUBLIC_WEBSITE_DATA_TYPES)[number];

export const PREFERRED_PUBLIC_FEED_ENDPOINTS = [
  '/api/ai/public-knowledge',
  '/api/ai/courses',
  '/api/ai/announcements',
] as const;

const PUBLIC_HTML_FALLBACK_PATHS = ['/', '/courses', '/classes', '/software'] as const;

export interface PublicWebsiteRecord {
  id: string;
  dataType: PublicWebsiteDataType;
  title: string;
  content: string;
  sourceUrl: string;
  lastUpdatedAt: string;
  visibility: 'public';
}

export interface ExternalWebsiteIntegrationConfig {
  enabled: boolean;
  ownerApproved: boolean;
  sourceBaseUrl: string;
  feedEndpoints: string[];
  sitemapPath: string;
  allowedOrigins: string[];
  respectRobotsTxt: boolean;
  maxRequestsPerMinute: number;
  staleAfterMinutes: number;
}

export interface ExternalWebsiteContextResult {
  configured: boolean;
  active: boolean;
  isStale: boolean;
  lastSyncedAt: string | null;
  records: PublicWebsiteRecord[];
  promptSection: string;
  errorReason?: string;
}

const FORBIDDEN_PRIVATE_FIELD_RE =
  /\b(password|passwd|otp|pin_code|payment_credential|card_number|cvv|login_token|access_token|refresh_token|api_secret|private_key|private_student|unpublished|internal_admin_note)\b/i;

function resolveConfiguredSourceBaseUrl(): string {
  const raw = (process.env.OFFICIAL_WEBSITE_PUBLIC_URL || DEFAULT_OFFICIAL_WEBSITE_URL).trim();
  return raw.replace(/\/+$/, '');
}

const DEFAULT_CONFIG: ExternalWebsiteIntegrationConfig = {
  enabled: true,
  ownerApproved: true,
  sourceBaseUrl: resolveConfiguredSourceBaseUrl(),
  feedEndpoints: [...PREFERRED_PUBLIC_FEED_ENDPOINTS],
  sitemapPath: '/sitemap.xml',
  allowedOrigins: [],
  respectRobotsTxt: true,
  maxRequestsPerMinute: 16,
  staleAfterMinutes: 15,
};

let cachedPublicRecords: PublicWebsiteRecord[] = [];
let lastSuccessfulSyncIso: string | null = null;
let lastAttemptedSyncMs = 0;
let lastSyncFailureReason: string | null = null;
let lastRequestTimestamps: number[] = [];
let inFlightSyncPromise: Promise<{ syncedCount: number; error?: string }> | null = null;

function isDisallowedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function isSafePublicHttpUrl(rawUrl: string, allowedOrigins: string[]): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (isDisallowedPrivateHost(parsed.hostname)) {
      return false;
    }
    if (allowedOrigins.length > 0 && !allowedOrigins.includes(parsed.origin)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function canIssueExternalRequest(maxPerMinute: number): boolean {
  const now = Date.now();
  lastRequestTimestamps = lastRequestTimestamps.filter((ts) => now - ts < 60_000);
  if (lastRequestTimestamps.length >= Math.max(1, maxPerMinute)) {
    return false;
  }
  lastRequestTimestamps.push(now);
  return true;
}

export function sanitizePublicWebsiteRecord(
  candidate: unknown,
  allowedOrigins: string[]
): PublicWebsiteRecord | null {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }
  const obj = candidate as Record<string, unknown>;

  if (obj.visibility !== undefined && obj.visibility !== 'public') {
    return null;
  }

  const dataType = String(obj.dataType || '') as PublicWebsiteDataType;
  if (!ALLOWED_PUBLIC_WEBSITE_DATA_TYPES.includes(dataType)) {
    return null;
  }

  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  const content = typeof obj.content === 'string' ? obj.content.trim() : '';
  const sourceUrl = typeof obj.sourceUrl === 'string' ? obj.sourceUrl.trim() : '';
  const lastUpdatedAt =
    typeof obj.lastUpdatedAt === 'string' && !Number.isNaN(Date.parse(obj.lastUpdatedAt))
      ? new Date(obj.lastUpdatedAt).toISOString()
      : new Date().toISOString();

  if (!title || !content || !isSafePublicHttpUrl(sourceUrl, allowedOrigins)) {
    return null;
  }

  const serializedCheck = JSON.stringify(obj);
  if (FORBIDDEN_PRIVATE_FIELD_RE.test(serializedCheck)) {
    return null;
  }

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim().slice(0, 120)
        : `${dataType}-${title.slice(0, 32)}`,
    dataType,
    title: title.slice(0, 180),
    content: content.slice(0, 4000),
    sourceUrl,
    lastUpdatedAt,
    visibility: 'public',
  };
}

async function isPathAllowedByRobots(baseUrl: string, targetPath: string): Promise<boolean> {
  try {
    const robotsUrl = new URL('/robots.txt', baseUrl).toString();
    const res = await fetch(robotsUrl, {
      credentials: 'omit',
      signal: AbortSignal.timeout(3000),
      headers: { Accept: 'text/plain' },
    });
    if (!res.ok) return true;
    const text = await res.text();
    let inWildcard = false;
    for (const rawLine of text.split('\n')) {
      const line = rawLine.split('#')[0].trim();
      if (!line) continue;
      if (/^User-agent:\s*\*/i.test(line)) {
        inWildcard = true;
      } else if (/^User-agent:/i.test(line)) {
        inWildcard = false;
      } else if (inWildcard && /^Disallow:/i.test(line)) {
        const disallowed = line.slice(9).trim();
        if (disallowed && targetPath.startsWith(disallowed)) {
          return false;
        }
      }
    }
    return true;
  } catch {
    return true;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function extractPublicRecordsFromHtml(
  html: string,
  pageUrl: string,
  allowedOrigins: string[]
): PublicWebsiteRecord[] {
  const results: PublicWebsiteRecord[] = [];
  const nowIso = new Date().toISOString();

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';
  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
    html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i);
  const metaDesc = metaDescMatch
    ? decodeHtmlEntities(metaDescMatch[1].replace(/\s+/g, ' ').trim())
    : '';

  // Extract structured JSON-LD entries if present
  const jsonLdRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldIdx = 0;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = jsonLdRe.exec(html)) !== null && ldIdx < 8) {
    ldIdx += 1;
    const rawJson = ldMatch[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown> | Array<Record<string, unknown>>;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const schemaType = String(item['@type'] || '');
        const name = typeof item.name === 'string' ? item.name.trim() : '';
        const desc = typeof item.description === 'string' ? item.description.trim() : '';
        if (name && desc) {
          const rec = sanitizePublicWebsiteRecord(
            {
              id: `jsonld-${pageUrl}-${ldIdx}-${name.slice(0, 24)}`,
              dataType: /course/i.test(schemaType) ? 'public_course' : 'public_page',
              title: `${name} (${schemaType || 'Website Info'})`,
              content: desc,
              sourceUrl: pageUrl,
              lastUpdatedAt: nowIso,
              visibility: 'public',
            },
            allowedOrigins
          );
          if (rec) results.push(rec);
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  // Extract visible plain text snippet
  const bodyWithoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const cleanVisibleText = decodeHtmlEntities(bodyWithoutNoise.replace(/\s+/g, ' ').trim());

  const combinedContent = [metaDesc, cleanVisibleText.slice(0, 1800)]
    .filter(Boolean)
    .join(' — ')
    .trim();

  if (pageTitle && combinedContent.length >= 20) {
    const rec = sanitizePublicWebsiteRecord(
      {
        id: `html-${new URL(pageUrl).pathname || '/'}`,
        dataType: 'public_page',
        title: pageTitle,
        content: combinedContent,
        sourceUrl: pageUrl,
        lastUpdatedAt: nowIso,
        visibility: 'public',
      },
      allowedOrigins
    );
    if (rec) results.push(rec);
  }

  return results;
}

async function discoverSitemapPaths(
  baseUrl: string,
  sitemapPath: string,
  allowedOrigins: string[]
): Promise<string[]> {
  try {
    const sitemapUrl = new URL(sitemapPath, baseUrl).toString();
    if (!isSafePublicHttpUrl(sitemapUrl, allowedOrigins)) return [];
    const res = await fetch(sitemapUrl, {
      method: 'GET',
      credentials: 'omit',
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/xml,text/xml' },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const out: string[] = [];
    const locRe = /<loc>([\s\S]*?)<\/loc>/gi;
    let m: RegExpExecArray | null;
    while ((m = locRe.exec(xml)) !== null && out.length < 6) {
      const candidate = m[1].trim();
      if (isSafePublicHttpUrl(candidate, allowedOrigins)) {
        out.push(new URL(candidate).pathname);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function syncExternalWebsitePublicFeeds(
  configOverride?: Partial<ExternalWebsiteIntegrationConfig>
): Promise<{ syncedCount: number; error?: string }> {
  const cfg: ExternalWebsiteIntegrationConfig = {
    ...DEFAULT_CONFIG,
    sourceBaseUrl: resolveConfiguredSourceBaseUrl(),
    ...configOverride,
  };

  if (!cfg.enabled || !cfg.ownerApproved || !cfg.sourceBaseUrl) {
    return { syncedCount: 0, error: 'External website integration is not yet enabled or approved.' };
  }

  let parsedOrigin: string;
  try {
    parsedOrigin = new URL(cfg.sourceBaseUrl).origin;
  } catch {
    lastSyncFailureReason = 'Invalid public website origin configuration.';
    return { syncedCount: 0, error: lastSyncFailureReason };
  }

  const allowedOrigins = cfg.allowedOrigins.length > 0 ? cfg.allowedOrigins : [parsedOrigin];

  if (!isSafePublicHttpUrl(cfg.sourceBaseUrl, allowedOrigins)) {
    lastSyncFailureReason = 'Invalid public website origin configuration.';
    return { syncedCount: 0, error: lastSyncFailureReason };
  }

  lastAttemptedSyncMs = Date.now();
  const collected: PublicWebsiteRecord[] = [];
  const seenIds = new Set<string>();
  const addRecord = (rec: PublicWebsiteRecord | null) => {
    if (!rec || seenIds.has(rec.id)) return;
    seenIds.add(rec.id);
    collected.push(rec);
  };

  // 1) Structured JSON public endpoints (highest fidelity when provided)
  for (const endpoint of cfg.feedEndpoints) {
    if (!canIssueExternalRequest(cfg.maxRequestsPerMinute)) {
      lastSyncFailureReason = 'External website sync rate limit reached.';
      break;
    }
    if (cfg.respectRobotsTxt) {
      const allowed = await isPathAllowedByRobots(cfg.sourceBaseUrl, endpoint);
      if (!allowed) continue;
    }

    try {
      const feedUrl = new URL(endpoint, cfg.sourceBaseUrl).toString();
      if (!isSafePublicHttpUrl(feedUrl, allowedOrigins)) continue;

      const res = await fetch(feedUrl, {
        method: 'GET',
        credentials: 'omit',
        signal: AbortSignal.timeout(4500),
        headers: {
          Accept: 'application/json',
          'User-Agent': 'HB1-PublicKnowledgeSync/1.0',
        },
      });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('json')) continue;

      const json = (await res.json()) as { records?: unknown[]; items?: unknown[] } | unknown[];
      const rawItems = Array.isArray(json)
        ? json
        : Array.isArray(json.records)
          ? json.records
          : Array.isArray(json.items)
            ? json.items
            : [];

      for (const item of rawItems) {
        addRecord(sanitizePublicWebsiteRecord(item, allowedOrigins));
      }
    } catch (err) {
      lastSyncFailureReason = err instanceof Error ? err.message : 'Feed sync failed';
    }
  }

  // 2) Public HTML & JSON-LD fallback from sitemap + key pages on the same approved origin
  const sitemapPaths = await discoverSitemapPaths(cfg.sourceBaseUrl, cfg.sitemapPath, allowedOrigins);
  const htmlPaths = Array.from(new Set([...PUBLIC_HTML_FALLBACK_PATHS, ...sitemapPaths])).slice(0, 6);

  for (const pagePath of htmlPaths) {
    if (!canIssueExternalRequest(cfg.maxRequestsPerMinute)) break;
    if (cfg.respectRobotsTxt) {
      const allowed = await isPathAllowedByRobots(cfg.sourceBaseUrl, pagePath);
      if (!allowed) continue;
    }
    try {
      const pageUrl = new URL(pagePath, cfg.sourceBaseUrl).toString();
      if (!isSafePublicHttpUrl(pageUrl, allowedOrigins)) continue;
      const res = await fetch(pageUrl, {
        method: 'GET',
        credentials: 'omit',
        signal: AbortSignal.timeout(4500),
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': 'HB1-PublicKnowledgeSync/1.0',
        },
      });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/html') && !contentType.includes('xhtml')) continue;
      const html = await res.text();
      if (html) {
        for (const rec of extractPublicRecordsFromHtml(html, pageUrl, allowedOrigins)) {
          addRecord(rec);
        }
      }
    } catch {
      // Ignore individual HTML page failures cleanly
    }
  }

  if (collected.length > 0) {
    cachedPublicRecords = collected;
    lastSuccessfulSyncIso = new Date().toISOString();
    lastSyncFailureReason = null;
    return { syncedCount: collected.length };
  }

  return { syncedCount: 0, error: lastSyncFailureReason || 'No public records returned.' };
}

export async function ensureFreshExternalWebsiteSync(options?: {
  featureEnabled?: boolean;
  waitMs?: number;
  force?: boolean;
}): Promise<{ syncedCount: number; error?: string }> {
  if (options?.featureEnabled === false) {
    return { syncedCount: 0 };
  }

  const nowMs = Date.now();
  const syncedMs = lastSuccessfulSyncIso ? Date.parse(lastSuccessfulSyncIso) : 0;
  const maxAgeMs = Math.max(5, DEFAULT_CONFIG.staleAfterMinutes) * 60_000;
  const isStale = !syncedMs || nowMs - syncedMs > maxAgeMs;

  if (!options?.force && !isStale && cachedPublicRecords.length > 0) {
    return { syncedCount: cachedPublicRecords.length };
  }

  // Throttle repeated failed attempts (at least 60s between automatic retries)
  if (!options?.force && lastAttemptedSyncMs > 0 && nowMs - lastAttemptedSyncMs < 60_000) {
    return { syncedCount: cachedPublicRecords.length };
  }

  if (!inFlightSyncPromise) {
    inFlightSyncPromise = syncExternalWebsitePublicFeeds().finally(() => {
      inFlightSyncPromise = null;
    });
  }

  if (options?.waitMs && options.waitMs > 0) {
    await Promise.race([
      inFlightSyncPromise,
      new Promise<void>((resolve) => setTimeout(resolve, options.waitMs)),
    ]);
  }

  return { syncedCount: cachedPublicRecords.length };
}

export function scheduleInitialWebsiteSync(): void {
  setTimeout(() => {
    void ensureFreshExternalWebsiteSync({ force: true });
  }, 2000).unref();
}

export function resolveExternalWebsiteContext(params: {
  featureEnabled: boolean;
  staticKnowledgeUpdatedAt?: string;
  configOverride?: Partial<ExternalWebsiteIntegrationConfig>;
}): ExternalWebsiteContextResult {
  const cfg: ExternalWebsiteIntegrationConfig = {
    ...DEFAULT_CONFIG,
    sourceBaseUrl: resolveConfiguredSourceBaseUrl(),
    ...params.configOverride,
  };

  if (!params.featureEnabled || !cfg.enabled || !cfg.ownerApproved || !cfg.sourceBaseUrl) {
    return {
      configured: false,
      active: false,
      isStale: false,
      lastSyncedAt: null,
      records: [],
      promptSection: '',
    };
  }

  const nowMs = Date.now();
  const syncedMs = lastSuccessfulSyncIso ? Date.parse(lastSuccessfulSyncIso) : 0;
  const maxAgeMs = Math.max(5, cfg.staleAfterMinutes) * 60_000;
  const isStale = !syncedMs || nowMs - syncedMs > maxAgeMs;

  if (isStale) {
    void ensureFreshExternalWebsiteSync({ featureEnabled: params.featureEnabled });
  }

  if (cachedPublicRecords.length === 0) {
    return {
      configured: true,
      active: true,
      isStale,
      lastSyncedAt: lastSuccessfulSyncIso,
      records: [],
      errorReason: lastSyncFailureReason || undefined,
      promptSection: '',
    };
  }

  const staticMs = params.staticKnowledgeUpdatedAt ? Date.parse(params.staticKnowledgeUpdatedAt) : 0;
  const prioritizedRecords = [...cachedPublicRecords]
    .sort((a, b) => Date.parse(b.lastUpdatedAt) - Date.parse(a.lastUpdatedAt))
    .slice(0, 14)
    .map((rec) => {
      const recMs = Date.parse(rec.lastUpdatedAt);
      const fresherThanStatic = recMs > staticMs;
      return { ...rec, fresherThanStatic };
    });

  const lines = prioritizedRecords.map(
    (r, idx) =>
      `${idx + 1}. [${r.dataType}] ${r.title} (${r.fresherThanStatic ? 'Latest Website Update' : 'Synced Website Data'} | Updated: ${r.lastUpdatedAt} | Source: ${r.sourceUrl})\n   - ${r.content}`
  );

  return {
    configured: true,
    active: true,
    isStale,
    lastSyncedAt: lastSuccessfulSyncIso,
    records: cachedPublicRecords,
    promptSection: [
      `=== OFFICIAL WEBSITE PUBLIC KNOWLEDGE (${cfg.sourceBaseUrl} — AUTO-SYNCED) ===`,
      `- Synced At: ${lastSuccessfulSyncIso || 'Live'}. Use these verified public website updates together with the live database records above.`,
      ...lines,
    ].join('\n'),
  };
}

export function getExternalWebsiteSyncStatus() {
  return {
    sourceBaseUrl: resolveConfiguredSourceBaseUrl(),
    lastSyncedAt: lastSuccessfulSyncIso,
    recordCount: cachedPublicRecords.length,
    lastError: lastSyncFailureReason,
  };
}

export function getExternalWebsiteIntegrationArchitectureSummary() {
  const sourceBaseUrl = resolveConfiguredSourceBaseUrl();
  return {
    status: DEFAULT_CONFIG.enabled && DEFAULT_CONFIG.ownerApproved && sourceBaseUrl ? 'active' : 'pending_configuration',
    sourceBaseUrl,
    lastSyncedAt: lastSuccessfulSyncIso,
    syncedRecordCount: cachedPublicRecords.length,
    publicOnlyBoundary: true,
    credentialsAllowed: false,
    preferredJsonFeeds: [...PREFERRED_PUBLIC_FEED_ENDPOINTS],
    allowedPublicDataTypes: [...ALLOWED_PUBLIC_WEBSITE_DATA_TYPES],
    sitemapFallbackPath: DEFAULT_CONFIG.sitemapPath,
    respectRobotsTxt: DEFAULT_CONFIG.respectRobotsTxt,
    rateLimitPerMinute: DEFAULT_CONFIG.maxRequestsPerMinute,
  };
}
