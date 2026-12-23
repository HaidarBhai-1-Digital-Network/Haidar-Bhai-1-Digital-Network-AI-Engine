import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { storage } from './db.ts';
import { rateLimitService } from './services/rateLimit.ts';
import type { OwnerType, PublicUser } from './types.ts';

function resolveSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const secretPath = path.join(storage.getDataDir(), '.session_secret');
  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

const SESSION_SECRET = resolveSessionSecret();

export const USER_COOKIE_NAME = 'hb_session';
export const GUEST_COOKIE_NAME = 'hb_guest';
export const DEVICE_COOKIE_NAME = 'hb_device';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(token).digest('hex');
}

export function generateInvitationSecret(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashInvitationSecret(rawToken: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(`invite:${rawToken.trim()}`).digest('hex');
}

export function hashPasswordResetCode(userId: string, code: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`pwreset:${userId}:${code.trim()}`)
    .digest('hex');
}

export function hashDeviceId(rawDeviceId: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`device:${rawDeviceId.trim()}`)
    .digest('hex');
}

export function deriveDeviceCode(deviceHash: string | null | undefined): string | null {
  if (!deviceHash || typeof deviceHash !== 'string') return null;
  const trimmed = deviceHash.trim();
  if (trimmed.length < 8) return null;
  return `DEV-${trimmed.slice(0, 8).toUpperCase()}`;
}

export function parseDeviceLabel(req: Request): string {
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  let os = 'Unknown OS';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Browser';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`.slice(0, 80);
}

const VALID_DEVICE_ID_RE = /^[a-zA-Z0-9_-]{16,120}$/;

export function resolveDeviceIdentity(
  req: Request,
  res: Response,
  options: { issueCookieIfMissing?: boolean } = {}
): { deviceHash: string; deviceCode: string; deviceLabel: string; rawDeviceId: string } {
  const cookies = parseCookies(req);
  const cookieRaw = (cookies[DEVICE_COOKIE_NAME] || '').trim();
  const headerRaw =
    typeof req.headers['x-device-id'] === 'string' ? req.headers['x-device-id'].trim() : '';

  let rawDeviceId = '';
  let shouldSetCookie = false;

  if (VALID_DEVICE_ID_RE.test(cookieRaw)) {
    rawDeviceId = cookieRaw;
  } else if (VALID_DEVICE_ID_RE.test(headerRaw)) {
    rawDeviceId = headerRaw;
    shouldSetCookie = true;
  } else {
    rawDeviceId = `d_${crypto.randomUUID()}`;
    shouldSetCookie = true;
  }

  if (shouldSetCookie && options.issueCookieIfMissing !== false) {
    setCookie(req, res, DEVICE_COOKIE_NAME, rawDeviceId, {
      maxAgeSeconds: 60 * 60 * 24 * 365,
    });
  }

  const deviceHash = hashDeviceId(rawDeviceId);
  return {
    deviceHash,
    deviceCode: deriveDeviceCode(deviceHash) || 'DEV-UNKNOWN',
    deviceLabel: parseDeviceLabel(req),
    rawDeviceId,
  };
}

export interface SoftwareDownloadTicketPayload {
  softwareId: string;
  orderId: string | null;
  deviceHash: string;
  driveFileId?: string;
  exp: number;
}

const VALID_DRIVE_FILE_ID_RE = /^[a-zA-Z0-9_-]{10,120}$/;

export function signSoftwareDownloadTicket(params: {
  softwareId: string;
  orderId: string | null;
  deviceHash: string;
  driveFileId?: string;
  ttlSeconds?: number;
}): string {
  const payload: SoftwareDownloadTicketPayload = {
    softwareId: params.softwareId,
    orderId: params.orderId,
    deviceHash: params.deviceHash,
    ...(params.driveFileId && VALID_DRIVE_FILE_ID_RE.test(params.driveFileId)
      ? { driveFileId: params.driveFileId }
      : {}),
    exp: Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 900),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`swdl:${body}`)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifySoftwareDownloadTicket(token: string): SoftwareDownloadTicketPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`swdl:${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SoftwareDownloadTicketPayload;
    if (
      !parsed ||
      typeof parsed.softwareId !== 'string' ||
      typeof parsed.deviceHash !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (
      parsed.driveFileId !== undefined &&
      (typeof parsed.driveFileId !== 'string' || !VALID_DRIVE_FILE_ID_RE.test(parsed.driveFileId))
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function generateMasterRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const groups: string[] = [];
  for (let g = 0; g < 4; g += 1) {
    let chunk = '';
    for (let i = 0; i < 4; i += 1) {
      chunk += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    groups.push(chunk);
  }
  return `HB1-${groups.join('-')}`;
}

export function signGuestId(guestId: string): string {
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(guestId).digest('hex');
  return `${guestId}.${sig}`;
}

export function verifySignedGuestId(tokenValue: string): string | null {
  const idx = tokenValue.lastIndexOf('.');
  if (idx <= 0) return null;
  const guestId = tokenValue.slice(0, idx);
  const sig = tokenValue.slice(idx + 1);
  if (!/^[a-f0-9-]{36}$/.test(guestId)) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(guestId).digest('hex');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  return guestId;
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwarded = req.headers['x-forwarded-proto'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function setCookie(
  req: Request,
  res: Response,
  name: string,
  value: string,
  options: { maxAgeSeconds?: number } = {}
) {
  const https = isHttpsRequest(req) || process.env.NODE_ENV === 'production';
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (options.maxAgeSeconds !== undefined) {
    attrs.push(`Max-Age=${options.maxAgeSeconds}`);
  }
  if (https) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

export function clearCookie(req: Request, res: Response, name: string) {
  const https = isHttpsRequest(req) || process.env.NODE_ENV === 'production';
  const attrs = [
    `${name}=`,
    'Path=/',
    'HttpOnly',
    https ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=0',
  ];
  if (https) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }
  return null;
}

export interface RequestIdentity {
  user: PublicUser | null;
  guestId: string;
  guestToken: string;
  ownerId: string;
  ownerType: OwnerType;
}

declare global {
  namespace Express {
    interface Request {
      identity?: RequestIdentity;
    }
  }
}

const lastActiveTouchMap = new Map<string, number>();
const lastOwnerActivityMap = new Map<string, number>();

function touchOwnerActivityThrottled(ownerKey: string, nowMs: number): void {
  const lastSeen = lastOwnerActivityMap.get(ownerKey) || 0;
  if (nowMs - lastSeen <= 60_000) return;
  if (lastOwnerActivityMap.size > 5000) {
    lastOwnerActivityMap.clear();
  }
  lastOwnerActivityMap.set(ownerKey, nowMs);
  try {
    storage.touchOwnerActivity(ownerKey);
  } catch {
    // Non-critical activity touch
  }
}

export function attachIdentity(req: Request, res: Response, next: NextFunction) {
  const cookies = parseCookies(req);
  const now = Date.now();

  let user: PublicUser | null = null;
  const sessionToken = extractBearerToken(req) || cookies[USER_COOKIE_NAME];
  if (sessionToken) {
    user = storage.findSessionUser(hashSessionToken(sessionToken));
    if (user) {
      const lastTouched = lastActiveTouchMap.get(user.id) || 0;
      if (now - lastTouched > 60_000) {
        if (lastActiveTouchMap.size > 5000) {
          lastActiveTouchMap.clear();
        }
        lastActiveTouchMap.set(user.id, now);
        try {
          storage.touchUserLastActive(user.id);
        } catch {
          // Non-critical activity touch
        }
      }
    }
  }

  const headerGuestToken =
    typeof req.headers['x-guest-token'] === 'string' ? req.headers['x-guest-token'].trim() : '';
  const cookieGuestToken = cookies[GUEST_COOKIE_NAME] || '';

  let guestId =
    (headerGuestToken ? verifySignedGuestId(headerGuestToken) : null) ||
    (cookieGuestToken ? verifySignedGuestId(cookieGuestToken) : null);

  let guestToken = guestId ? signGuestId(guestId) : '';

  if (!guestId) {
    guestId = crypto.randomUUID();
    guestToken = signGuestId(guestId);
    setCookie(req, res, GUEST_COOKIE_NAME, guestToken, {
      maxAgeSeconds: 60 * 60 * 24 * 30,
    });
  }

  const ownerType = user ? 'user' : 'guest';
  const ownerId = user ? user.id : guestId;
  touchOwnerActivityThrottled(`${ownerType}:${ownerId}`, now);

  req.identity = {
    user,
    guestId,
    guestToken,
    ownerId,
    ownerType,
  };
  next();
}

export function isSuperAdminUser(u: PublicUser | null | undefined): boolean {
  return Boolean(u && u.isActive && (u.role === 'admin' || u.supportRole === 'super_admin'));
}

export function isPendingOrRejectedPaidStudent(u: PublicUser | null | undefined): boolean {
  if (!u) return false;
  if (u.role === 'admin' || (u.supportRole && u.supportRole !== 'none')) {
    return false;
  }
  return u.studentTier === 'paid' && u.verificationStatus !== 'verified';
}

export function canUserUseSharedAdminKeyPool(u: PublicUser | null | undefined): boolean {
  if (!u || !u.isActive) return false;
  if (u.role === 'admin' || (u.supportRole && u.supportRole !== 'none')) {
    return true;
  }
  return u.studentTier === 'paid' && u.verificationStatus === 'verified';
}

export function requireActiveVerifiedAccount(req: Request, res: Response, next: NextFunction) {
  const u = req.identity?.user;
  if (isPendingOrRejectedPaidStudent(u)) {
    res.status(403).json({
      error:
        u?.verificationStatus === 'rejected'
          ? 'আপনার Paid Student ট্রানজেকশন আইডি অনুমোদিত হয়নি। অনুগ্রহ করে সঠিক ট্রানজেকশন আইডি পুনরায় জমা দিন অথবা Free Student হিসেবে নিজস্ব API Key দিয়ে ব্যবহার করুন।'
          : 'আপনার Paid Student অ্যাকাউন্ট এখনো অ্যাডমিন অনুমোদনের অপেক্ষায় রয়েছে। অ্যাডমিন আপনার ট্রানজেকশন আইডি যাচাই করে অনুমোদন না দেওয়া পর্যন্ত সাপোর্ট, চ্যাট ও প্রিমিয়াম সুবিধা বন্ধ থাকবে।',
      verificationStatus: u?.verificationStatus || 'pending',
    });
    return;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.identity?.user || !req.identity.user.isActive) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const u = req.identity?.user;
  if (!u || !u.isActive) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  if (!isSuperAdminUser(u)) {
    res.status(403).json({ error: 'Super Admin privileges required.' });
    return;
  }
  next();
}

export function requireTeamManager(req: Request, res: Response, next: NextFunction) {
  const u = req.identity?.user;
  if (!u || !u.isActive) {
    res.status(401).json({ error: 'Team management authentication required.' });
    return;
  }
  const allowed =
    isSuperAdminUser(u) || (u.supportRole === 'admin' && Boolean(u.canManageInvitations));
  if (!allowed) {
    res.status(403).json({ error: 'Invitation and team management permission required.' });
    return;
  }
  next();
}

export function requireSupportViewer(req: Request, res: Response, next: NextFunction) {
  const u = req.identity?.user;
  if (!u || !u.isActive) {
    res.status(401).json({ error: 'Support desk authentication required.' });
    return;
  }
  const allowed =
    u.role === 'admin' ||
    u.supportRole === 'super_admin' ||
    u.supportRole === 'admin' ||
    u.supportRole === 'support_officer' ||
    u.supportRole === 'viewer';
  if (!allowed) {
    res.status(403).json({ error: 'Support desk access denied.' });
    return;
  }
  next();
}

export function requireSupportResponder(req: Request, res: Response, next: NextFunction) {
  const u = req.identity?.user;
  if (!u || !u.isActive) {
    res.status(401).json({ error: 'Support officer authentication required.' });
    return;
  }
  const allowed =
    u.role === 'admin' ||
    u.supportRole === 'super_admin' ||
    u.supportRole === 'admin' ||
    u.supportRole === 'support_officer';
  if (!allowed) {
    res.status(403).json({
      error: 'Support responder privileges required. Viewers have read-only access.',
    });
    return;
  }
  next();
}

// Persistent sliding-window rate limiter (SQLite transactional + optional Upstash Redis)
export function createRateLimiter(bucketName: string, getLimitPerMinute: () => number) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const keyPart = req.identity
        ? `${req.identity.ownerType}:${req.identity.ownerId}`
        : `ip:${req.ip || 'anonymous'}`;
      const limit = getLimitPerMinute();
      const outcome = await rateLimitService.consume(bucketName, keyPart, limit);

      res.setHeader('X-RateLimit-Limit', String(outcome.limit));
      res.setHeader('X-RateLimit-Remaining', String(outcome.remaining));
      res.setHeader('X-RateLimit-Reset', String(outcome.resetEpochSeconds));

      if (!outcome.allowed) {
        res.setHeader('Retry-After', String(outcome.retryAfterSeconds));
        res.status(429).json({
          error: 'Rate limit exceeded. Please wait a moment before sending more requests.',
        });
        return;
      }

      next();
    } catch {
      // Never lock out legitimate traffic on unexpected store hiccup
      next();
    }
  };
}

export function safeCompareSecrets(provided: string, expected: string): boolean {
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isSafePublicEndpointUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      return false;
    }
    // Block RFC1918 & link-local IPv4 ranges
    const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4Match) {
      const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
      if (
        a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}
