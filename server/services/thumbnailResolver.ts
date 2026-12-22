import dns from 'node:dns/promises';
import net from 'node:net';

const FACEBOOK_PAGE_DOMAINS = [
  'facebook.com',
  'fb.com',
  'fb.watch',
] as const;

const FACEBOOK_IMAGE_DOMAINS = [
  'fbcdn.net',
  'fbsbx.com',
  'facebook.com',
  'fb.com',
] as const;

const BLOGGER_PAGE_DOMAINS = [
  'blogspot.com',
  'blogger.com',
] as const;

const BLOGGER_IMAGE_DOMAINS = [
  'blogger.googleusercontent.com',
  'bp.blogspot.com',
  'googleusercontent.com',
  'blogspot.com',
  'blogger.com',
] as const;

const MAX_HTML_BYTES = 1_500_000;
const MAX_IMAGE_BYTES = 1_080_000;
const MAX_REDIRECT_HOPS = 4;
const FETCH_TIMEOUT_MS = 7_500;

export class ThumbnailResolveError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isHostInAllowlist(hostname: string, allowlist: readonly string[]): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  return allowlist.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function isFacebookThumbnailCandidateUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return isHostInAllowlist(parsed.hostname, FACEBOOK_IMAGE_DOMAINS) ||
      isHostInAllowlist(parsed.hostname, FACEBOOK_PAGE_DOMAINS);
  } catch {
    return false;
  }
}

export function isBloggerPageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return isHostInAllowlist(parsed.hostname, BLOGGER_PAGE_DOMAINS);
  } catch {
    return false;
  }
}

export function tryNormalizeGoogleDriveThumbnailUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com') return null;

    let fileId: string | null = null;
    const fileMatch = /^\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(parsed.pathname);
    if (fileMatch) {
      fileId = fileMatch[1];
    } else if (
      parsed.pathname === '/open' ||
      parsed.pathname === '/uc' ||
      parsed.pathname === '/thumbnail'
    ) {
      const qId = parsed.searchParams.get('id');
      if (qId && /^[A-Za-z0-9_-]{10,}$/.test(qId)) {
        fileId = qId;
      }
    }

    if (!fileId) return null;
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1000`;
  } catch {
    return null;
  }
}

function isPublicIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0) return false; // "This network"
  if (a === 10) return false; // Private RFC1918
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT RFC6598
  if (a === 127) return false; // Loopback
  if (a === 169 && b === 254) return false; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // Private RFC1918
  if (a === 192 && b === 0) return false; // IETF protocol assignments
  if (a === 192 && b === 168) return false; // Private RFC1918
  if (a === 198 && (b === 18 || b === 19)) return false; // Benchmarking
  if (a >= 224) return false; // Multicast & reserved
  return true;
}

export function isPublicIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    return isPublicIpv4(ip);
  }
  if (family === 6) {
    // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (ip.startsWith('::ffff:')) {
      const tail = ip.slice(7);
      if (net.isIP(tail) === 4) {
        return isPublicIpv4(tail);
      }
      const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPublicIpv4(v4);
      }
      return false;
    }
    if (ip === '::' || ip === '::1') return false;
    if (ip.startsWith('fe80:') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return false; // Link-local fe80::/10
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) {
      return false; // Unique local fc00::/7
    }
    if (ip.startsWith('ff')) {
      return false; // Multicast ff00::/8
    }
    return true;
  }
  return false;
}

async function assertAllowedPublicUrl(
  rawUrl: string,
  allowedDomains: readonly string[]
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ThumbnailResolveError(400, 'লিংকটির ফরম্যাট সঠিক নয়।');
  }

  if (parsed.protocol === 'http:') {
    parsed.protocol = 'https:';
  }
  if (parsed.protocol !== 'https:') {
    throw new ThumbnailResolveError(400, 'শুধুমাত্র বৈধ https:// লিংক অনুমোদিত।');
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new ThumbnailResolveError(400, 'এই ধরনের ইউআরএল নিরাপত্তার কারণে অনুমোদিত নয়।');
  }

  const host = parsed.hostname.toLowerCase();
  if (net.isIP(host) !== 0) {
    throw new ThumbnailResolveError(400, 'সরাসরি IP ঠিকানা নিরাপত্তার কারণে অনুমোদিত নয়।');
  }
  if (!isHostInAllowlist(host, allowedDomains)) {
    throw new ThumbnailResolveError(
      400,
      'শুধুমাত্র ফেসবুক পোস্ট/ছবির লিংক (facebook.com, fb.watch, fbcdn.net) বা Google Drive লিংক এখান থেকে আনা যাবে।'
    );
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new ThumbnailResolveError(422, 'লিংকটির ডোমেইন খুঁজে পাওয়া যায়নি। লিংকটি সঠিক কিনা যাচাই করুন।');
  }

  if (!records || records.length === 0 || records.some((r) => !isPublicIpAddress(r.address))) {
    throw new ThumbnailResolveError(400, 'অবৈধ বা প্রাইভেট নেটওয়ার্ক ঠিকানা ব্লক করা হয়েছে।');
  }

  return parsed;
}

async function readResponseWithLimit(response: globalThis.Response, maxBytes: number): Promise<Buffer> {
  const declaredLength = Number(response.headers.get('content-length') || '0');
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new ThumbnailResolveError(422, 'লিংকের ছবি বা পেজটি নির্ধারিত সাইজের চেয়ে অনেক বড়।');
  }
  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel errors
        }
        throw new ThumbnailResolveError(422, 'লিংকের ছবি বা পেজটি নির্ধারিত সাইজের চেয়ে বড়।');
      }
      chunks.push(Buffer.from(value));
    }
  }

  return Buffer.concat(chunks, total);
}

async function safeAllowlistedFetch(
  initialUrl: string,
  allowedDomains: readonly string[],
  headers: Record<string, string>,
  maxBytes: number
): Promise<{ finalUrl: string; contentType: string; buffer: Buffer }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const validatedUrl = await assertAllowedPublicUrl(currentUrl, allowedDomains);

    let response: globalThis.Response;
    try {
      response = await fetch(validatedUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new ThumbnailResolveError(
        422,
        'ফেসবুক সার্ভার থেকে লিংকটি লোড করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন অথবা সরাসরি ছবি আপলোড করুন।'
      );
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      try {
        await response.body?.cancel();
      } catch {
        // Ignore body cancel errors on redirect
      }
      if (!location) {
        throw new ThumbnailResolveError(422, 'ফেসবুক লিংক রিডাইরেক্ট সম্পূর্ণ হয়নি।');
      }
      const nextUrl = new URL(location, validatedUrl).toString();
      // Unwrap Facebook external link shim only if target stays inside allowlist
      const nextParsed = new URL(nextUrl);
      if (
        nextParsed.hostname.toLowerCase().endsWith('facebook.com') &&
        (nextParsed.pathname === '/login' || nextParsed.pathname.startsWith('/login/'))
      ) {
        throw new ThumbnailResolveError(
          422,
          'ফেসবুকের পোস্ট পেজ লিংকে ফেসবুক লগইন চাইছে, তাই পেজ থেকে সরাসরি ছবি আনা যায়নি। সমাধান: ফেসবুকে ছবিটি ক্লিক করে বড় করুন → ছবির ওপর রাইট-ক্লিক করে "Copy image address" (ছবির লিংক কপি) করে এখানে পেস্ট করুন, অথবা "থাম্বনেইল আপলোড করুন" বাটন ব্যবহার করুন।'
        );
      }
      if (
        nextParsed.hostname.toLowerCase() === 'l.facebook.com' &&
        nextParsed.pathname === '/l.php' &&
        nextParsed.searchParams.get('u')
      ) {
        currentUrl = nextParsed.searchParams.get('u')!;
      } else {
        currentUrl = nextUrl;
      }
      continue;
    }

    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore
      }
      throw new ThumbnailResolveError(
        422,
        'ফেসবুক এই লিংকটি অ্যাক্সেস করতে দেয়নি (HTTP ' + response.status + ')।'
      );
    }

    const buffer = await readResponseWithLimit(response, maxBytes);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    return {
      finalUrl: validatedUrl.toString(),
      contentType,
      buffer,
    };
  }

  throw new ThumbnailResolveError(422, 'ফেসবুক লিংকটি অতিরিক্ত বার রিডাইরেক্ট হয়েছে।');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function isPlaceholderFacebookImageUrl(urlStr: string): boolean {
  const lower = urlStr.toLowerCase();
  return (
    lower.includes('rsrc.php') ||
    lower.includes('fb_icon') ||
    lower.includes('/images/fb_') ||
    lower.includes('facebook_logo') ||
    lower.includes('static.xx.fbcdn.net/images/')
  );
}

function extractMetaImageCandidates(html: string): string[] {
  const candidates: string[] = [];
  const metaRegex = /<meta\s+[^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = metaRegex.exec(html)) !== null) {
    const tag = match[0];
    const propMatch =
      /\b(?:property|name)\s*=\s*["'](og:image:secure_url|og:image|twitter:image|twitter:image:src)["']/i.exec(
        tag
      );
    if (!propMatch) continue;
    const contentMatch = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!contentMatch) continue;
    const decoded = decodeHtmlEntities(contentMatch[1]).trim();
    if (decoded && !isPlaceholderFacebookImageUrl(decoded) && !candidates.includes(decoded)) {
      candidates.push(decoded);
    }
  }

  // Fallback: look for direct scontent.*.fbcdn.net image URLs embedded in Facebook photo/post HTML or JSON payloads
  const fbcdnRegex =
    /https:(?:\\\/\\\/|\/\/)scontent[^"'\\s<>]+\.(?:jpg|jpeg|png|webp)[^"'\\s<>]*/gi;
  let cdnMatch: RegExpExecArray | null;
  while ((cdnMatch = fbcdnRegex.exec(html)) !== null) {
    const cleaned = decodeHtmlEntities(cdnMatch[0].replace(/\\\//g, '/').replace(/\\u0026/gi, '&'));
    if (cleaned && !isPlaceholderFacebookImageUrl(cleaned) && !candidates.includes(cleaned)) {
      candidates.push(cleaned);
    }
  }

  return candidates;
}

function detectSafeRasterMime(buffer: Buffer, contentTypeHeader: string): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buffer.length < 12) return null;
  // JPEG magic: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG magic: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP magic: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // Reject HTML, SVG, or unknown binary streams even if Content-Type claims otherwise
  void contentTypeHeader;
  return null;
}

async function fetchAndEncodeSafeImage(imageUrl: string): Promise<string> {
  const fetched = await safeAllowlistedFetch(
    imageUrl,
    FACEBOOK_IMAGE_DOMAINS,
    {
      'User-Agent': 'WhatsApp/2.23.20.0 A',
      Accept: 'image/webp,image/png,image/jpeg,*/*;q=0.8',
    },
    MAX_IMAGE_BYTES
  );

  const mime = detectSafeRasterMime(fetched.buffer, fetched.contentType);
  if (!mime) {
    throw new ThumbnailResolveError(
      422,
      'লিংকটিতে বৈধ PNG, JPEG বা WebP ছবি পাওয়া যায়নি।'
    );
  }

  return `data:${mime};base64,${fetched.buffer.toString('base64')}`;
}

export async function resolveFacebookOrDriveThumbnail(rawUrl: string): Promise<{
  thumbnailUrl: string;
  source: 'google_drive' | 'facebook_direct_cdn' | 'facebook_og_image';
}> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) {
    throw new ThumbnailResolveError(400, 'থাম্বনেইল লিংকটি খালি বা অতিরিক্ত বড়।');
  }

  const gdriveNormalized = tryNormalizeGoogleDriveThumbnailUrl(trimmed);
  if (gdriveNormalized) {
    return {
      thumbnailUrl: gdriveNormalized,
      source: 'google_drive',
    };
  }

  const parsedInitial = await assertAllowedPublicUrl(trimmed, [
    ...FACEBOOK_PAGE_DOMAINS,
    ...FACEBOOK_IMAGE_DOMAINS,
  ]);

  // If admin already pasted a direct Facebook CDN image URL (scontent.*.fbcdn.net), cache it as base64 so signed URL never expires
  if (
    isHostInAllowlist(parsedInitial.hostname, ['fbcdn.net', 'fbsbx.com']) &&
    !isPlaceholderFacebookImageUrl(parsedInitial.toString())
  ) {
    const dataUrl = await fetchAndEncodeSafeImage(parsedInitial.toString());
    return {
      thumbnailUrl: dataUrl,
      source: 'facebook_direct_cdn',
    };
  }

  // WhatsApp UA receives clean OpenGraph og:image tags from Facebook /share/p/, /photo/, /posts/, and fb.watch URLs
  const userAgents = [
    'WhatsApp/2.23.20.0 A',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  ];

  let lastError: unknown = null;
  for (const ua of userAgents) {
    try {
      const pageResponse = await safeAllowlistedFetch(
        parsedInitial.toString(),
        [...FACEBOOK_PAGE_DOMAINS, ...FACEBOOK_IMAGE_DOMAINS],
        {
          'User-Agent': ua,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        MAX_HTML_BYTES
      );

      const directMime = detectSafeRasterMime(pageResponse.buffer, pageResponse.contentType);
      if (directMime) {
        if (pageResponse.buffer.length > MAX_IMAGE_BYTES) {
          throw new ThumbnailResolveError(422, 'লিংকের ছবিটি নির্ধারিত সাইজের চেয়ে বড়।');
        }
        return {
          thumbnailUrl: `data:${directMime};base64,${pageResponse.buffer.toString('base64')}`,
          source: 'facebook_direct_cdn',
        };
      }

      const html = pageResponse.buffer.toString('utf8');
      const candidates = extractMetaImageCandidates(html);

      for (const candidateUrl of candidates) {
        try {
          const dataUrl = await fetchAndEncodeSafeImage(candidateUrl);
          return {
            thumbnailUrl: dataUrl,
            source: 'facebook_og_image',
          };
        } catch {
          // Try next candidate if present
        }
      }
    } catch (err) {
      if (err instanceof ThumbnailResolveError && err.status === 400) {
        throw err;
      }
      lastError = err;
    }
  }

  if (lastError instanceof ThumbnailResolveError) {
    throw lastError;
  }

  throw new ThumbnailResolveError(
    422,
    'ফেসবুকের এই পোস্ট লিংকটি প্রাইভেট অথবা ফেসবুক সরাসরি পোস্ট থেকে ছবি দিচ্ছে না। অনুগ্রহ করে পোস্টটি Public করুন, অথবা ফেসবুকের ছবিটির ওপর রাইট-ক্লিক (মোবাইলে চেপে ধরে) করে "Copy image address" দিয়ে এখানে বসান, অথবা সরাসরি "থাম্বনেইল আপলোড করুন" বাটন ব্যবহার করুন।'
  );
}

function extractBloggerLogoCandidates(html: string, baseUrl: string): string[] {
  const candidates: string[] = [];
  const pushUrl = (raw: string) => {
    const decoded = decodeHtmlEntities(raw).trim();
    if (!decoded) return;
    try {
      const abs = new URL(decoded.startsWith('//') ? `https:${decoded}` : decoded, baseUrl).toString();
      const lower = abs.toLowerCase();
      if (lower.includes('favicon') || lower.includes('icon18') || lower.includes('blank.gif')) {
        return;
      }
      if (!candidates.includes(abs)) {
        candidates.push(abs);
      }
    } catch {
      // Ignore malformed candidate URLs
    }
  };

  for (const metaCandidate of extractMetaImageCandidates(html)) {
    pushUrl(metaCandidate);
  }

  const linkSrcRegex = /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["'][^>]*>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkSrcRegex.exec(html)) !== null) {
    pushUrl(linkMatch[1]);
  }

  const bloggerImgRegex =
    /https?:(?:\\\/\\\/|\/\/)(?:blogger\.googleusercontent\.com|(?:\d+\.)?bp\.blogspot\.com|lh\d+\.googleusercontent\.com)[^"'\s<>\\)]+/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = bloggerImgRegex.exec(html)) !== null) {
    pushUrl(imgMatch[0].replace(/\\\//g, '/'));
  }

  return candidates;
}

export async function resolveBloggerLogoUrl(rawUrl: string): Promise<string> {
  const trimmed = rawUrl.trim();
  const parsed = await assertAllowedPublicUrl(trimmed, [
    ...BLOGGER_PAGE_DOMAINS,
    ...BLOGGER_IMAGE_DOMAINS,
  ]);

  const pageResponse = await safeAllowlistedFetch(
    parsed.toString(),
    [...BLOGGER_PAGE_DOMAINS, ...BLOGGER_IMAGE_DOMAINS],
    {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8',
    },
    MAX_HTML_BYTES
  );

  if (pageResponse.contentType.startsWith('image/') || detectSafeRasterMime(pageResponse.buffer, pageResponse.contentType)) {
    return pageResponse.finalUrl;
  }

  const html = pageResponse.buffer.toString('utf8');
  const candidates = extractBloggerLogoCandidates(html, pageResponse.finalUrl);
  for (const candidate of candidates) {
    try {
      const candidateUrl = await assertAllowedPublicUrl(candidate, BLOGGER_IMAGE_DOMAINS);
      return candidateUrl.toString();
    } catch {
      // Skip non-Blogger / unsafe candidates
    }
  }

  throw new ThumbnailResolveError(
    422,
    'ব্লগার পেজ থেকে লোগোর ছবির সরাসরি লিংক পাওয়া যায়নি। ব্লগারে ছবির ওপর Right Click করে "Copy image address" (blogger.googleusercontent.com/...) কপি করে এখানে পেস্ট করুন।'
  );
}
