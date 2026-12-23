import dns from 'node:dns/promises';
import net from 'node:net';
import { Readable } from 'node:stream';
import type { Response } from 'express';

const MAX_REDIRECTS = 6;
const FETCH_TIMEOUT_MS = 40_000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isPrivateOrBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      const v4 = lower.slice(7);
      if (net.isIP(v4) === 4) return isPrivateOrBlockedIp(v4);
    }
    return false;
  }
  return true;
}

export async function assertSafeDownloadUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('অবৈধ ডাউনলোড লিঙ্ক।');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('কেবল http/https ডাউনলোড লিঙ্ক সমর্থিত।');
  }
  if (parsed.username || parsed.password) {
    throw new Error('অনিরাপদ ডাউনলোড লিঙ্ক গ্রহণযোগ্য নয়।');
  }
  const hostname = parsed.hostname.toLowerCase().trim();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('অভ্যন্তরীণ ঠিকানা থেকে ডাউনলোড অনুমোদিত নয়।');
  }
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('অনিরাপদ আইপি ঠিকানা থেকে ডাউনলোড অনুমোদিত নয়।');
    }
    return parsed;
  }
  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('সার্ভার ডাউনলোড হোস্ট খুঁজে পায়নি।');
  }
  if (!records.length || records.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error('অনিরাপদ হোস্ট থেকে ডাউনলোড অনুমোদিত নয়।');
  }
  return parsed;
}

export function extractGoogleDriveFolderId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'docs.google.com') {
      return null;
    }
    const match = u.pathname.match(/\/(?:drive\/(?:u\/\d+\/)?)?folders\/([a-zA-Z0-9_-]{10,})/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function isGoogleDriveFolderUrl(rawUrl: string): boolean {
  return Boolean(extractGoogleDriveFolderId(rawUrl));
}

export function isMegaUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'mega.nz' || host.endsWith('.mega.nz') || host === 'mega.co.nz';
  } catch {
    return false;
  }
}

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (
      host !== 'drive.google.com' &&
      host !== 'docs.google.com' &&
      host !== 'drive.usercontent.google.com'
    ) {
      return null;
    }
    if (/\/(?:drive\/(?:u\/\d+\/)?)?folders\//i.test(u.pathname)) {
      return null;
    }
    const pathMatch = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
    if (pathMatch) return pathMatch[1];
    const qId = u.searchParams.get('id');
    if (qId && /^[a-zA-Z0-9_-]{10,}$/.test(qId)) return qId;
    return null;
  } catch {
    return null;
  }
}

export function normalizeDirectDownloadUrl(rawUrl: string): {
  url: string;
  provider: 'gdrive' | 'dropbox' | 'onedrive' | 'mediafire' | 'direct';
  gdriveId?: string;
} {
  const trimmed = rawUrl.trim();
  if (isMegaUrl(trimmed)) {
    throw new Error(
      'MEGA লিংক ব্রাউজারে এনক্রিপ্টেড (#key) থাকে বলে ওয়েবসাইটের নিরাপদ ডাউনলোড প্রক্সি দিয়ে সরাসরি স্ট্রিম করা যায় না। অনুগ্রহ করে ফাইল বা ফোল্ডারটি Google Drive (ফোল্ডারও সমর্থিত!), Dropbox, OneDrive, MediaFire বা GitHub Releases-এ রেখে লিংক যুক্ত করুন।'
    );
  }
  if (isGoogleDriveFolderUrl(trimmed)) {
    throw new Error(
      'Google Drive ফোল্ডারটি সরাসরি একটি সিঙ্গেল স্ট্রিম হিসেবে খোলা যায় না—ফোল্ডারের ফাইল তালিকা স্বয়ংক্রিয়ভাবে যাচাই করুন।'
    );
  }
  const gdriveId = extractGoogleDriveFileId(trimmed);
  if (gdriveId) {
    return {
      url: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(gdriveId)}&export=download&confirm=t`,
      provider: 'gdrive',
      gdriveId,
    };
  }

  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();

    if (host === 'www.dropbox.com' || host === 'dropbox.com') {
      u.hostname = 'www.dropbox.com';
      u.searchParams.set('dl', '1');
      return { url: u.toString(), provider: 'dropbox' };
    }

    if (host.includes('onedrive.live.com') || host === '1drv.ms') {
      if (!u.searchParams.has('download')) {
        u.searchParams.set('download', '1');
      }
      return { url: u.toString(), provider: 'onedrive' };
    }

    if (host === 'www.mediafire.com' || host === 'mediafire.com') {
      return { url: u.toString(), provider: 'mediafire' };
    }
  } catch {
    // Fall through
  }

  return { url: trimmed, provider: 'direct' };
}

async function fetchWithSafeRedirects(
  startUrl: string,
  extraHeaders: Record<string, string> = {},
  initialCookieJar = ''
): Promise<{ response: globalThis.Response; finalUrl: string; cookieJar: string }> {
  let currentUrl = startUrl;
  let cookieJar = initialCookieJar;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertSafeDownloadUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    let response: globalThis.Response;
    try {
      const headers: Record<string, string> = {
        'User-Agent': USER_AGENT,
        Accept: '*/*',
        ...extraHeaders,
      };
      if (cookieJar) {
        headers['Cookie'] = cookieJar;
      }
      response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('ডাউনলোড সার্ভার থেকে সাড়া পেতে অতিরিক্ত সময় লেগেছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    const setCookies =
      typeof (response.headers as any).getSetCookie === 'function'
        ? ((response.headers as any).getSetCookie() as string[])
        : [];
    if (setCookies.length > 0) {
      const pairs = setCookies.map((c) => c.split(';')[0]).filter(Boolean);
      cookieJar = [cookieJar, ...pairs].filter(Boolean).join('; ');
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const loc = response.headers.get('location');
      if (!loc) {
        throw new Error('বাহ্যিক ডাউনলোড সার্ভার সঠিক ফাইল ঠিকানা দেয়নি।');
      }
      currentUrl = new URL(loc, currentUrl).toString();
      await response.body?.cancel().catch(() => undefined);
      continue;
    }

    return { response, finalUrl: currentUrl, cookieJar };
  }

  throw new Error('ডাউনলোড লিঙ্কে অতিরিক্ত রিডাইরেক্ট পাওয়া গেছে।');
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseHtmlAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(tag))) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

export function extractGdriveConfirmUrl(html: string, fallbackId: string): string | null {
  const formRegex = /<form\b[^>]*action\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/form>/gi;
  let formMatch: RegExpExecArray | null;
  while ((formMatch = formRegex.exec(html))) {
    const rawAction = decodeHtmlEntities(formMatch[1] ?? formMatch[2] ?? '');
    if (!/^https:\/\/(?:drive\.usercontent\.google\.com\/download|drive\.google\.com\/uc)/i.test(rawAction)) {
      continue;
    }
    const base = new URL(rawAction);
    const formBody = formMatch[3] || '';
    const inputRegex = /<input\b[^>]*>/gi;
    let inputMatch: RegExpExecArray | null;
    while ((inputMatch = inputRegex.exec(formBody))) {
      const attrs = parseHtmlAttributes(inputMatch[0]);
      if (attrs.name && (attrs.type === undefined || attrs.type.toLowerCase() === 'hidden')) {
        base.searchParams.set(attrs.name, attrs.value ?? '');
      }
    }
    if (!base.searchParams.has('id')) {
      base.searchParams.set('id', fallbackId);
    }
    return base.toString();
  }

  // Direct standalone confirm action fallback (without matching closing </form>)
  const looseAction = html.match(
    /action\s*=\s*(?:"(https:\/\/(?:drive\.usercontent\.google\.com\/download|drive\.google\.com\/uc)[^"]*)"|'(https:\/\/(?:drive\.usercontent\.google\.com\/download|drive\.google\.com\/uc)[^']*)')/i
  );
  if (looseAction) {
    const rawAction = decodeHtmlEntities(looseAction[1] ?? looseAction[2] ?? '');
    const base = new URL(rawAction);
    const inputRegex = /<input\b[^>]*>/gi;
    let inputMatch: RegExpExecArray | null;
    while ((inputMatch = inputRegex.exec(html))) {
      const attrs = parseHtmlAttributes(inputMatch[0]);
      if (attrs.name && (attrs.type || '').toLowerCase() === 'hidden') {
        base.searchParams.set(attrs.name, attrs.value ?? '');
      }
    }
    if (!base.searchParams.has('id')) {
      base.searchParams.set('id', fallbackId);
    }
    return base.toString();
  }

  const hrefMatch = html.match(
    /href\s*=\s*(?:"(\/uc\?[^"]*confirm=[^"]*|https:\/\/(?:drive\.usercontent\.google\.com\/download|drive\.google\.com\/uc)\?[^"]*confirm=[^"]*)"|'(\/uc\?[^']*confirm=[^']*|https:\/\/(?:drive\.usercontent\.google\.com\/download|drive\.google\.com\/uc)\?[^']*confirm=[^']*)')/i
  );
  if (hrefMatch) {
    const rawHref = decodeHtmlEntities(hrefMatch[1] ?? hrefMatch[2] ?? '');
    return new URL(rawHref, 'https://drive.google.com').toString();
  }

  const confirmMatch = html.match(/confirm=([0-9A-Za-z_-]+)/i);
  const uuidMatch = html.match(/uuid=([0-9A-Za-z_-]+)/i);
  if (confirmMatch) {
    const u = new URL('https://drive.usercontent.google.com/download');
    u.searchParams.set('id', fallbackId);
    u.searchParams.set('export', 'download');
    u.searchParams.set('confirm', confirmMatch[1]);
    if (uuidMatch) u.searchParams.set('uuid', uuidMatch[1]);
    return u.toString();
  }
  return null;
}

function isGoogleDriveRestrictedHtml(html: string, finalUrl: string): boolean {
  if (/accounts\.google\.com|ServiceLogin/i.test(finalUrl)) {
    return true;
  }
  return (
    /You need access|Request access|Sign in - Google Accounts|Sign in to continue to Google Drive|drive-access-denied/i.test(
      html
    ) || /accounts\.google\.com\/ServiceLogin/i.test(html)
  );
}

function isGoogleDriveNotFoundHtml(html: string): boolean {
  return /Sorry,\s*the file you have requested does not exist|File is in owner(?:'|&#39;)s trash|Page Not Found/i.test(
    html
  );
}

function extractMediaFireDirectUrl(html: string): string | null {
  const match =
    html.match(/id="downloadButton"[^>]*href="(https?:\/\/[^"]+)"/i) ||
    html.match(/aria-label="Download file"[^>]*href="(https?:\/\/[^"]+)"/i) ||
    html.match(/href="(https?:\/\/download\d*\.mediafire\.com\/[^"]+)"/i);
  return match ? decodeHtmlEntities(match[1]) : null;
}

function sanitizeFileName(raw: string, fallbackTitle: string): string {
  const cleaned = raw
    .replace(/[\r\n\t\0"]/g, '')
    .replace(/[\\/:*?<>|]/g, '_')
    .trim();
  if (cleaned) return cleaned.slice(0, 140);
  const safeFallback = fallbackTitle
    .replace(/[\r\n\t\0"\\/:*?<>|]/g, '_')
    .trim()
    .slice(0, 80);
  return safeFallback ? `${safeFallback}.zip` : 'software-download.zip';
}

function extractFileNameFromResponse(
  response: globalThis.Response,
  finalUrl: string,
  fallbackTitle: string
): string {
  const disp = response.headers.get('content-disposition') || '';
  const utf8Match = disp.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match) {
    try {
      return sanitizeFileName(decodeURIComponent(utf8Match[1].trim()), fallbackTitle);
    } catch {
      // Ignore decode error
    }
  }
  const plainMatch = disp.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (plainMatch) {
    return sanitizeFileName(plainMatch[1].trim(), fallbackTitle);
  }
  try {
    const pathname = new URL(finalUrl).pathname;
    const base = pathname.split('/').pop() || '';
    if (base && /\.[a-zA-Z0-9]{2,6}$/.test(base) && !/^(download|uc|file)$/i.test(base)) {
      return sanitizeFileName(decodeURIComponent(base), fallbackTitle);
    }
  } catch {
    // Ignore URL parse error
  }
  return sanitizeFileName('', fallbackTitle);
}

export async function resolveUpstreamFileStream(
  rawSourceUrl: string,
  fallbackTitle: string
): Promise<{
  ok: true;
  provider: 'gdrive' | 'dropbox' | 'onedrive' | 'mediafire' | 'direct';
  response: globalThis.Response;
  fileName: string;
  contentType: string;
  contentLength: string | null;
}> {
  const normalized = normalizeDirectDownloadUrl(rawSourceUrl);
  let { response, finalUrl, cookieJar } = await fetchWithSafeRedirects(normalized.url);

  // Fallback to drive.google.com/uc if drive.usercontent.google.com fails on non-OK status
  if (!response.ok && normalized.provider === 'gdrive' && normalized.gdriveId) {
    const statusBeforeFallback = response.status;
    await response.body?.cancel().catch(() => undefined);
    const ucUrl = `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(normalized.gdriveId)}`;
    const fallbackRes = await fetchWithSafeRedirects(ucUrl, {}, cookieJar);
    response = fallbackRes.response;
    finalUrl = fallbackRes.finalUrl;
    cookieJar = fallbackRes.cookieJar;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (statusBeforeFallback === 404 || response.status === 404) {
        throw new Error(
          'Google Drive-এ এই ফাইলটি পাওয়া যায়নি অথবা মুছে ফেলা হয়েছে। অনুগ্রহ করে সঠিক ও সক্রিয় ফাইল লিংক ব্যবহার করুন।'
        );
      }
      if (statusBeforeFallback === 401 || statusBeforeFallback === 403 || response.status === 401 || response.status === 403) {
        throw new Error(
          'Google Drive ফাইলটি প্রাইভেট বা সীমাবদ্ধ রয়েছে। Share সেটিংসে "Anyone with the link" → "Viewer" চালু করুন।'
        );
      }
      throw new Error(
        `Google Drive থেকে ফাইলটি ডাউনলোড করা যায়নি (Status: ${response.status})। কিছুক্ষণ পর আবার চেষ্টা করুন।`
      );
    }
  } else if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(
      `ফাইল সার্ভার থেকে ফাইলটি পাওয়া যায়নি (Status: ${response.status})। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন বা সাপোর্টে যোগাযোগ করুন।`
    );
  }

  let contentType = (response.headers.get('content-type') || '').toLowerCase();

  // Handle Google Drive HTML responses: restricted/login, not-found, large-file confirm form, or uc fallback
  if (contentType.includes('text/html') && normalized.provider === 'gdrive' && normalized.gdriveId) {
    let html = await response.text();
    if (isGoogleDriveNotFoundHtml(html)) {
      throw new Error(
        'Google Drive-এ এই ফাইলটি পাওয়া যায়নি অথবা মুছে ফেলা হয়েছে। অনুগ্রহ করে সঠিক ও সক্রিয় ফাইল লিংক ব্যবহার করুন।'
      );
    }
    if (isGoogleDriveRestrictedHtml(html, finalUrl)) {
      throw new Error(
        'Google Drive ফাইলটি বর্তমানে প্রাইভেট/রেস্ট্রিক্টেড রয়েছে। ডাউনলোড চালু করতে ফাইলটির Share সেটিংসে "Anyone with the link" → "Viewer" করে দিন।'
      );
    }

    const confirmUrl = extractGdriveConfirmUrl(html, normalized.gdriveId);
    if (confirmUrl) {
      const retry = await fetchWithSafeRedirects(confirmUrl, {}, cookieJar);
      response = retry.response;
      finalUrl = retry.finalUrl;
      cookieJar = retry.cookieJar;
      contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(
          'Google Drive থেকে ফাইলটি ডাউনলোড করা যায়নি। অনুগ্রহ করে নিশ্চিত করুন ফাইলটি "Anyone with the link" → "Viewer" হিসেবে শেয়ার করা আছে।'
        );
      }
      if (contentType.includes('text/html')) {
        html = await response.text();
        if (isGoogleDriveRestrictedHtml(html, finalUrl)) {
          throw new Error(
            'Google Drive ফাইলটি বর্তমানে প্রাইভেট/রেস্ট্রিক্টেড রয়েছে। Share সেটিংসে "Anyone with the link" → "Viewer" চালু করুন।'
          );
        }
      }
    } else {
      // One more attempt via classic uc endpoint if primary usercontent page returned HTML without a confirm form
      const ucFallback = `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(normalized.gdriveId)}`;
      const retryUc = await fetchWithSafeRedirects(ucFallback, {}, cookieJar);
      response = retryUc.response;
      finalUrl = retryUc.finalUrl;
      cookieJar = retryUc.cookieJar;
      contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (response.ok && contentType.includes('text/html')) {
        html = await response.text();
        if (isGoogleDriveNotFoundHtml(html)) {
          throw new Error(
            'Google Drive-এ এই ফাইলটি পাওয়া যায়নি অথবা মুছে ফেলা হয়েছে। অনুগ্রহ করে সঠিক ফাইল লিংক ব্যবহার করুন।'
          );
        }
        if (isGoogleDriveRestrictedHtml(html, finalUrl)) {
          throw new Error(
            'Google Drive ফাইলটি বর্তমানে প্রাইভেট/রেস্ট্রিক্টেড রয়েছে। Share সেটিংসে "Anyone with the link" → "Viewer" চালু করুন।'
          );
        }
        const confirmFromUc = extractGdriveConfirmUrl(html, normalized.gdriveId);
        if (confirmFromUc) {
          const retry2 = await fetchWithSafeRedirects(confirmFromUc, {}, cookieJar);
          response = retry2.response;
          finalUrl = retry2.finalUrl;
          contentType = (response.headers.get('content-type') || '').toLowerCase();
        }
      } else if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
      }
    }
  }

  // If MediaFire returns a download landing page, resolve its direct CDN URL automatically
  if (contentType.includes('text/html') && normalized.provider === 'mediafire') {
    const html = await response.text();
    const directUrl = extractMediaFireDirectUrl(html);
    if (directUrl) {
      const retry = await fetchWithSafeRedirects(directUrl, {}, cookieJar);
      response = retry.response;
      finalUrl = retry.finalUrl;
      contentType = (response.headers.get('content-type') || '').toLowerCase();
    }
  }

  // Never serve an HTML login/CAPTCHA page as a fake downloaded software file!
  if (contentType.includes('text/html')) {
    await response.body?.cancel().catch(() => undefined);
    if (normalized.provider === 'gdrive') {
      throw new Error(
        'Google Drive সরাসরি ফাইল ডাউনলোড করতে দেয়নি (হয়তো ডাউনলোড কোটা সাময়িকভাবে পূর্ণ, ফাইলটি প্রাইভেট, অথবা এটি একটি ফোল্ডার)। দয়া করে ফাইলটি "Anyone with the link" → "Viewer" করুন অথবা ZIP হিসেবে শেয়ার করুন।'
      );
    }
    throw new Error(
      'এই ফাইল লিংকটি সরাসরি ডাউনলোড অনুমতি দেয় না (লগইন বা ক্যাপচা পেজ দেখিয়েছে)। অনুগ্রহ করে সরাসরি ফাইল লিংক, Google Drive (Anyone with the link), Dropbox বা GitHub Release লিংক ব্যবহার করুন।'
    );
  }

  const fileName = extractFileNameFromResponse(response, finalUrl, fallbackTitle);
  const safeContentType =
    response.headers.get('content-type') && !contentType.includes('text/html')
      ? response.headers.get('content-type')!
      : 'application/octet-stream';

  return {
    ok: true,
    provider: normalized.provider,
    response,
    fileName,
    contentType: safeContentType,
    contentLength: response.headers.get('content-length'),
  };
}

export interface DriveFolderFileEntry {
  id: string;
  name: string;
}

const FOLDER_CACHE_TTL_MS = 5 * 60 * 1000;
const FOLDER_CACHE_MAX_SIZE = 100;
const gdriveFolderCache = new Map<string, { expiresAt: number; files: DriveFolderFileEntry[] }>();

export function parseGoogleDriveFolderHtml(
  html: string
): Array<{ id: string; name: string; isFolder: boolean }> {
  const results: Array<{ id: string; name: string; isFolder: boolean }> = [];
  const seen = new Set<string>();

  // Primary parser: embeddedfolderview flip-entry blocks
  const entryRegex =
    /<div\b[^>]*class="[^"]*flip-entry[^"]*"[^>]*id="entry-([a-zA-Z0-9_-]{10,})"[^>]*>([\s\S]*?)(?=<div\b[^>]*class="[^"]*flip-entry[^"]*"[^>]*id="entry-|<\/body>|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(html))) {
    const id = match[1];
    const block = match[2] || '';
    if (seen.has(id)) continue;
    seen.add(id);

    const hrefMatch = block.match(/href\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const href = decodeHtmlEntities(hrefMatch?.[1] ?? hrefMatch?.[2] ?? '');
    const isFolder = /\/folders\//i.test(href);

    const titleMatch = block.match(/class="[^"]*flip-entry-title[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const rawTitle = (titleMatch?.[1] || '').replace(/<[^>]+>/g, '').trim();
    const name = decodeHtmlEntities(rawTitle) || (isFolder ? 'Folder' : `file-${id.slice(0, 6)}.zip`);
    results.push({ id, name, isFolder });
  }

  // Fallback parser: direct file/folder anchor links if Google alters wrapper classes
  if (results.length === 0) {
    const linkRegex =
      /href\s*=\s*(?:"(https:\/\/drive\.google\.com\/(?:file\/d|drive\/(?:u\/\d+\/)?folders)\/([a-zA-Z0-9_-]{10,})[^"]*)"|'(https:\/\/drive\.google\.com\/(?:file\/d|drive\/(?:u\/\d+\/)?folders)\/([a-zA-Z0-9_-]{10,})[^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
    while ((match = linkRegex.exec(html))) {
      const href = match[1] ?? match[3] ?? '';
      const id = match[2] ?? match[4] ?? '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const isFolder = /\/folders\//i.test(href);
      const innerText = (match[5] || '').replace(/<[^>]+>/g, '').trim();
      const name =
        decodeHtmlEntities(innerText) || (isFolder ? 'Folder' : `file-${id.slice(0, 6)}.zip`);
      results.push({ id, name, isFolder });
    }
  }

  return results;
}

export async function listGoogleDriveFolderFiles(
  rawFolderUrl: string,
  options: { bypassCache?: boolean } = {}
): Promise<DriveFolderFileEntry[]> {
  const rootFolderId = extractGoogleDriveFolderId(rawFolderUrl);
  if (!rootFolderId) {
    throw new Error('অবৈধ Google Drive ফোল্ডার লিংক।');
  }

  const now = Date.now();
  if (!options.bypassCache) {
    const cached = gdriveFolderCache.get(rootFolderId);
    if (cached && cached.expiresAt > now) {
      return cached.files;
    }
  }

  const collected: DriveFolderFileEntry[] = [];
  const visitedFolders = new Set<string>();
  const MAX_FILES = 25;
  const MAX_DEPTH = 2;

  const crawlFolder = async (folderId: string, prefix: string, depth: number): Promise<void> => {
    if (visitedFolders.has(folderId) || depth > MAX_DEPTH || collected.length >= MAX_FILES) {
      return;
    }
    visitedFolders.add(folderId);

    const viewUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
    const { response, finalUrl } = await fetchWithSafeRedirects(viewUrl);
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 404) {
        throw new Error(
          'Google Drive ফোল্ডারটি পাওয়া যায়নি অথবা মুছে ফেলা হয়েছে। অনুগ্রহ করে সঠিক ফোল্ডার লিংক দিন।'
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          'Google Drive ফোল্ডারটি প্রাইভেট/সীমাবদ্ধ রয়েছে। Share সেটিংসে "Anyone with the link" → "Viewer" চালু করুন।'
        );
      }
      throw new Error(
        `Google Drive ফোল্ডারের ফাইল তালিকা পড়া যায়নি (Status: ${response.status})। কিছুক্ষণ পর আবার চেষ্টা করুন।`
      );
    }

    const html = await response.text();
    if (isGoogleDriveNotFoundHtml(html)) {
      throw new Error(
        'Google Drive ফোল্ডারটি পাওয়া যায়নি অথবা মুছে ফেলা হয়েছে। অনুগ্রহ করে সঠিক ফোল্ডার লিংক দিন।'
      );
    }
    if (isGoogleDriveRestrictedHtml(html, finalUrl)) {
      throw new Error(
        'Google Drive ফোল্ডারটি প্রাইভেট/রেস্ট্রিক্টেড রয়েছে। Share সেটিংসে "Anyone with the link" → "Viewer" চালু করুন।'
      );
    }

    const entries = parseGoogleDriveFolderHtml(html);
    for (const entry of entries) {
      if (collected.length >= MAX_FILES) break;
      if (entry.isFolder) {
        if (depth < MAX_DEPTH) {
          const nextPrefix = prefix ? `${prefix} - ${entry.name}` : entry.name;
          await crawlFolder(entry.id, nextPrefix, depth + 1);
        }
      } else {
        const displayName = prefix ? `${prefix} - ${entry.name}` : entry.name;
        collected.push({
          id: entry.id,
          name: sanitizeFileName(displayName, 'software-part.zip'),
        });
      }
    }
  };

  await crawlFolder(rootFolderId, '', 0);

  if (collected.length === 0) {
    throw new Error(
      'এই Google Drive ফোল্ডারটি খালি অথবা ফোল্ডারের ফাইলগুলো উন্মুক্ত নেই। অনুগ্রহ করে ফোল্ডারে ফাইল আপলোড করে Share → "Anyone with the link" → "Viewer" নিশ্চিত করুন।'
    );
  }

  // Sort naturally so Part 1 comes before Part 2, Part 10 after Part 9
  collected.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );

  if (gdriveFolderCache.size >= FOLDER_CACHE_MAX_SIZE) {
    const oldestKey = gdriveFolderCache.keys().next().value;
    if (oldestKey) gdriveFolderCache.delete(oldestKey);
  }
  gdriveFolderCache.set(rootFolderId, {
    expiresAt: now + FOLDER_CACHE_TTL_MS,
    files: collected,
  });

  return collected;
}

export async function probeUpstreamDownload(
  rawSourceUrl: string,
  fallbackTitle: string,
  options: { bypassCache?: boolean } = {}
): Promise<
  | {
      ok: true;
      isFolder: true;
      provider: 'gdrive';
      fileName: string;
      contentType: string;
      contentLength: null;
      files: DriveFolderFileEntry[];
    }
  | {
      ok: true;
      isFolder: false;
      provider: 'gdrive' | 'dropbox' | 'onedrive' | 'mediafire' | 'direct';
      fileName: string;
      contentType: string;
      contentLength: string | null;
    }
> {
  if (isGoogleDriveFolderUrl(rawSourceUrl)) {
    const files = await listGoogleDriveFolderFiles(rawSourceUrl, {
      bypassCache: options.bypassCache,
    });
    return {
      ok: true,
      isFolder: true,
      provider: 'gdrive',
      fileName: sanitizeFileName(fallbackTitle, 'software-pack'),
      contentType: 'application/x-folder',
      contentLength: null,
      files,
    };
  }
  const resolved = await resolveUpstreamFileStream(rawSourceUrl, fallbackTitle);
  await resolved.response.body?.cancel().catch(() => undefined);
  return {
    ok: true,
    isFolder: false,
    provider: resolved.provider,
    fileName: resolved.fileName,
    contentType: resolved.contentType,
    contentLength: resolved.contentLength,
  };
}

export async function pipeUpstreamDownloadToResponse(
  res: Response,
  rawSourceUrl: string,
  fallbackTitle: string
): Promise<void> {
  const resolved = await resolveUpstreamFileStream(rawSourceUrl, fallbackTitle);
  const asciiName = resolved.fileName.replace(/[^\x20-\x7E]/g, '_') || 'software-download.zip';
  const encodedName = encodeURIComponent(resolved.fileName);

  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`
  );
  res.setHeader('Content-Type', resolved.contentType);
  if (resolved.contentLength) {
    res.setHeader('Content-Length', resolved.contentLength);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const body = resolved.response.body;
  if (!body) {
    res.end();
    return;
  }

  const nodeStream = Readable.fromWeb(body as any);
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      nodeStream.destroy();
    };
    res.on('close', cleanup);
    nodeStream.on('error', (err) => {
      res.off('close', cleanup);
      reject(err);
    });
    nodeStream.on('end', () => {
      res.off('close', cleanup);
      resolve();
    });
    nodeStream.pipe(res);
  });
}

const PRIVATE_FILE_HOST_URL_RE =
  /https?:\/\/(?:[\w-]+\.)*(?:drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|dropbox\.com|onedrive\.live\.com|1drv\.ms|mediafire\.com|mega\.nz|github\.com\/[^\s"'<>]+\/releases\/download)[^\s"'<>)]*/gi;

export function redactHostingDetailsForStudent(text: string): string {
  if (!text) return '';
  return text
    .replace(PRIVATE_FILE_HOST_URL_RE, '[নিরাপদ ডাউনলোড লিংক]')
    .replace(/\b(?:Google Drive|Dropbox|OneDrive|MediaFire|Mega\.nz)\b/gi, 'আমাদের নিরাপদ সার্ভার');
}

export function formatStudentDownloadError(err: unknown): string {
  const raw = err instanceof Error ? err.message : '';
  if (/অতিরিক্ত সময়|timeout|abort/i.test(raw)) {
    return 'ডাউনলোড সার্ভারে সংযোগ পেতে একটু বেশি সময় লাগছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।';
  }
  return 'ফাইলটি বর্তমানে প্রস্তুত করা হচ্ছে অথবা সাময়িকভাবে ডাউনলোড করা যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন অথবা প্রয়োজনে আমাদের সাপোর্টে যোগাযোগ করুন।';
}

export function renderFolderFilesHtml(
  title: string,
  files: Array<{ fileName: string; downloadUrl: string }>
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const safeUrlsJson = JSON.stringify(files.map((f) => f.downloadUrl)).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="bn" translate="no">
<head>
  <meta charset="utf-8" />
  <meta name="google" content="notranslate" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b0f17; color: #f1f5f9; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
    .card { width: 100%; max-width: 480px; background: #111827; border: 1px solid #334155; border-radius: 16px; padding: 24px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
    h1 { font-size: 18px; margin: 0 0 8px; color: #5eead4; }
    p { font-size: 13px; line-height: 1.6; color: #94a3b8; margin: 0 0 18px; }
    .status { font-size: 12px; color: #a7f3d0; margin: 0 0 14px; min-height: 18px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; background: linear-gradient(90deg,#059669,#0d9488); color: #fff; font-size: 13px; font-weight: 700; padding: 11px 22px; border: 0; border-radius: 10px; cursor: pointer; }
    .btn:disabled { opacity: .65; cursor: wait; }
    .tip { font-size: 11.5px; color: #cbd5e1; margin: 14px 0 0; line-height: 1.5; }
    .back { display: inline-block; margin-top: 18px; color: #94a3b8; font-size: 12px; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${esc(title)}</h1>
    <p>ডাউনলোড শুরু হচ্ছে — এই প্যাকেজের সবগুলো (${files.length}টি) ফাইল একে একে নিজে থেকেই ডাউনলোড হয়ে যাবে।</p>
    <div id="status" class="status">প্রস্তুত হচ্ছে…</div>
    <button id="dlBtn" class="btn" type="button">ডাউনলোড করুন</button>
    <div class="tip">সবগুলো ফাইল না এলে ব্রাউজারে Multiple Downloads &lsquo;Allow&rsquo; করে আবার ক্লিক করুন।</div>
    <a class="back" href="/">← ড্যাশবোর্ডে ফিরে যান</a>
  </div>
  <script>
    (function () {
      var urls = ${safeUrlsJson};
      var btn = document.getElementById('dlBtn');
      var status = document.getElementById('status');
      function triggerAll() {
        btn.disabled = true;
        var i = 0;
        function next() {
          if (i >= urls.length) {
            status.textContent = urls.length + 'টি ফাইল ডাউনলোড শুরু হয়েছে।';
            btn.textContent = 'আবার ডাউনলোড করুন';
            btn.disabled = false;
            return;
          }
          status.textContent = 'ডাউনলোড শুরু হচ্ছে… (' + (i + 1) + '/' + urls.length + ')';
          var a = document.createElement('a');
          a.href = urls[i];
          a.rel = 'noopener noreferrer';
          document.body.appendChild(a);
          a.click();
          a.remove();
          i += 1;
          if (i < urls.length) {
            setTimeout(next, 700);
          } else {
            setTimeout(next, 250);
          }
        }
        next();
      }
      btn.addEventListener('click', triggerAll);
      setTimeout(triggerAll, 250);
    })();
  </script>
</body>
</html>`;
}

export function renderDownloadErrorHtml(title: string, message: string): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  return `<!doctype html>
<html lang="bn" translate="no">
<head>
  <meta charset="utf-8" />
  <meta name="google" content="notranslate" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b0f17; color: #f1f5f9; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
    .card { max-width: 460px; background: #111827; border: 1px solid #334155; border-radius: 16px; padding: 24px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
    h1 { font-size: 18px; margin: 0 0 10px; color: #fca5a5; }
    p { font-size: 14px; line-height: 1.65; color: #cbd5e1; margin: 0 0 18px; }
    a { display: inline-block; background: #0f766e; color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; padding: 10px 18px; border-radius: 10px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${esc(title)}</h1>
    <p>${esc(message)}</p>
    <a href="/">ড্যাশবোর্ডে ফিরে যান</a>
  </div>
</body>
</html>`;
}
