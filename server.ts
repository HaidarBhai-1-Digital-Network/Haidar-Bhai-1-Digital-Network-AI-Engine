import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import {
  aiProviderRegistry,
  generateGeminiImage,
  isSupportedModel,
  transcribeVoiceAudio,
  type SupportedImageAspectRatio,
} from './server/ai/provider.ts';
import { checkpointDatabase, storage, toPublicUser } from './server/db.ts';
import {
  exportFullBackupJson,
  flushCloudSyncNow,
  getCloudPersistenceStatus,
  importFullBackupJson,
  scheduleCloudSync,
  syncDatabaseToCloudNow,
} from './server/services/cloudPersistence.ts';
import {
  attachLiveSupportWebSocketServer,
  broadcastCatalogUpdated,
  broadcastPendingRequestsUpdated,
  broadcastToStaffLobby,
  emitAdminStudentActivity,
  emitStudentAdminSignal,
  hasActiveStaffLobbyConnection,
} from './server/live/liveSupportHub.ts';
import { liveSupportStore } from './server/live/liveSupportStore.ts';
import { attachVoiceWebSocketServer } from './server/live/voiceBridge.ts';
import { registerLiveSupportRoutes } from './server/routes/liveSupport.ts';
import {
  attachIdentity,
  canUserUseSharedAdminKeyPool,
  clearCookie,
  createRateLimiter,
  DEVICE_COOKIE_NAME,
  extractBearerToken,
  generateInvitationSecret,
  generateMasterRecoveryCode,
  GUEST_COOKIE_NAME,
  hashInvitationSecret,
  hashPassword,
  hashPasswordResetCode,
  hashSessionToken,
  isSafePublicEndpointUrl,
  isSuperAdminUser,
  isValidEmail,
  parseCookies,
  requireActiveVerifiedAccount,
  requireAdmin,
  requireAuth,
  requireSupportResponder,
  requireSupportViewer,
  requireTeamManager,
  resolveDeviceIdentity,
  safeCompareSecrets,
  setCookie,
  signSoftwareDownloadTicket,
  USER_COOKIE_NAME,
  verifyPassword,
  verifySoftwareDownloadTicket,
} from './server/security.ts';
import { getCapabilityCatalog } from './server/services/capabilities.ts';
import {
  formatStudentDownloadError,
  isGoogleDriveFolderUrl,
  listGoogleDriveFolderFiles,
  pipeUpstreamDownloadToResponse,
  probeUpstreamDownload,
  redactHostingDetailsForStudent,
  renderDownloadErrorHtml,
  renderFolderFilesHtml,
} from './server/services/secureDownloadProxy.ts';
import { imageQuotaService } from './server/services/imageQuota.ts';
import {
  getEmailProviderStatus,
  sendPasswordResetEmail,
  sendStaffInvitationEmail,
  sendTestEmail,
} from './server/services/invitationEmail.ts';
import {
  askPrivateSupportHelper,
  buildStructuredEscalationEvent,
  detectAssistantPromisedOfficer,
  detectPreStreamEscalation,
  extractModelEscalationSignal,
  generateEscalationSummaryAndSuggestion,
  getStudentEscalationNotice,
  getSupportUnavailableNotice,
  isLikelyEnglishMessage,
  redactSensitiveText,
  simplifyReplyForAdmin,
} from './server/services/supportEscalation.ts';
import {
  getWelcomeVoiceEtag,
  getWelcomeVoiceWav,
  prewarmWelcomeVoiceWav,
} from './server/services/welcomeVoice.ts';
import {
  ensureFreshExternalWebsiteSync,
  getExternalWebsiteIntegrationArchitectureSummary,
  getExternalWebsiteSyncStatus,
  scheduleInitialWebsiteSync,
} from './server/services/websiteKnowledge.ts';
import { inspectUploadedResourceFile } from './server/services/zipInspect.ts';
import {
  isBloggerPageUrl,
  isFacebookThumbnailCandidateUrl,
  resolveBloggerLogoUrl,
  resolveFacebookOrDriveThumbnail,
  ThumbnailResolveError,
  tryNormalizeGoogleDriveThumbnailUrl,
} from './server/services/thumbnailResolver.ts';
import {
  SOFTWARE_RESOURCE_CATEGORIES,
  type ApiKeyProvider,
  type EmailDeliveryMode,
  type MessageAttachment,
  type PaidVerificationRequestStatus,
  type PurchaseVerificationType,
  type SoftwareResourceCategory,
  type SoftwareStoreOrderStatus,
  type StudentTier,
  type SupportingOfficerRef,
  type SupportPriority,
  type SupportQueueStatus,
  type SupportStaffRole,
} from './server/types.ts';

function isValidOrderIdFormat(raw: string): boolean {
  const clean = raw.trim();
  return /^[a-zA-Z0-9_.\-/#]{4,120}$/.test(clean);
}

function isValidStoreDownloadUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return true; // Empty string is allowed while admin configures link
  if (trimmed.length > 1000) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidStoreThumbnailUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('data:')) {
    if (trimmed.length > 1_500_000) return false;
    return /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed);
  }
  if (trimmed.length > 1000) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidCompanyLogoUrl(raw: unknown): raw is string {
  if (raw === undefined) return true;
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/assets/')) {
    return trimmed.length <= 500 && !trimmed.includes('..');
  }
  if (trimmed.startsWith('data:')) {
    if (trimmed.length > 1_500_000) return false;
    return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed);
  }
  if (trimmed.length > 1000) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeOptionalIsoTimestamp(raw: unknown): { ok: true; value: string | null } | { ok: false } {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') return { ok: false };
  const ms = Date.parse(raw.trim());
  if (!Number.isFinite(ms)) return { ok: false };
  return { ok: true, value: new Date(ms).toISOString() };
}

const PORT = Number(process.env.PORT) || 3000;

function deriveConversationTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New Conversation';
  if (cleaned.length <= 48) return cleaned;
  const sliced = cleaned.slice(0, 48);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced) + '…';
}

function issueUserSession(req: express.Request, res: express.Response, userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString();
  storage.createSession(userId, hashSessionToken(token), expiresAt);
  setCookie(req, res, USER_COOKIE_NAME, token, { maxAgeSeconds: 60 * 60 * 24 * 14 });
  return token;
}

function resolveAppOrigin(req: express.Request): string {
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(configured)) {
    return configured;
  }
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
      : '';
  const proto = forwardedProto === 'https' || req.secure ? 'https' : 'http';
  const rawHost = (req.get('host') || '').trim();
  if (rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost)) {
    return `${proto}://${rawHost}`;
  }
  return `http://localhost:${PORT}`;
}

function isAssignableResponder(u: ReturnType<typeof storage.findUserById>): boolean {
  return Boolean(
    u &&
      u.isActive &&
      (u.role === 'admin' ||
        u.supportRole === 'super_admin' ||
        u.supportRole === 'admin' ||
        u.supportRole === 'support_officer')
  );
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => {
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (req.method !== 'GET' || !acceptEnc.includes('gzip')) {
      next();
      return;
    }
    const urlPath = req.path || '';
    if (
      urlPath.startsWith('/api/software-store/download/') ||
      urlPath.startsWith('/api/voice/welcome-audio') ||
      urlPath.includes('/stream')
    ) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = (body: any) => {
      if (res.headersSent) return origJson(body);
      try {
        const raw = Buffer.from(JSON.stringify(body), 'utf8');
        if (raw.length < 1024) {
          return origJson(body);
        }
        const gz = zlib.gzipSync(raw, { level: 6 });
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        return res.send(gz);
      } catch {
        return origJson(body);
      }
    };
    next();
  });
  app.use(attachIdentity);

  // Schedule debounced cloud backup after any successful mutating API request (no-op if DATABASE_URL unset)
  app.use((req, res, next) => {
    const method = req.method;
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      const reqPath = req.path || '';
      const skipSync =
        reqPath.startsWith('/api/admin/cloud-storage/') ||
        reqPath === '/api/admin/software-store/test-download-link' ||
        reqPath === '/api/voice/transcribe' ||
        reqPath.startsWith('/api/software-store/download/');
      if (reqPath.startsWith('/api/') && !skipSync) {
        res.on('finish', () => {
          if (res.statusCode < 400) {
            scheduleCloudSync(`${method} ${reqPath}`);
          }
        });
      }
    }
    next();
  });

  const chatLimiter = createRateLimiter('chat', () => storage.getSystemSettings().maxRequestsPerMinute);
  const authLimiter = createRateLimiter('auth', () => 20);
  const passwordResetLimiter = createRateLimiter('pw_reset', () => 8);
  const adminRecoveryLimiter = createRateLimiter('admin_recovery', () => 5);

  // Health & Public Config
  app.get('/api/health', (req, res) => {
    const ownerKey = req.identity ? `${req.identity.ownerType}:${req.identity.ownerId}` : undefined;
    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity?.user ?? null);
    const keySummary = storage.getOperationalKeySummary(ownerKey, allowSharedFallback);
    res.json({
      ok: true,
      service: 'Haidar Bhai 1 Digital Network AI Engine',
      geminiConfigured:
        keySummary.activeGemini > 0 || (allowSharedFallback && keySummary.hasEnvGeminiFallback),
      groqConfigured:
        keySummary.activeGroq > 0 || (allowSharedFallback && Boolean(process.env.GROQ_API_KEY?.trim())),
      aiOperational: keySummary.totalOperationalKeys > 0,
      keyPoolSummary: keySummary,
    });
  });

  // Auth Endpoints
  app.get('/api/auth/me', (req, res) => {
    const adminCount = storage.countAdmins();
    const user = req.identity?.user ?? null;
    res.json({
      user,
      ownerType: req.identity?.ownerType ?? 'guest',
      guestToken: req.identity?.guestToken ?? '',
      needsAdminBootstrap: adminCount === 0,
      latestPaidRequest: user ? storage.getLatestPaidVerificationRequestForUser(user.id) : null,
    });
  });

  app.post('/api/auth/bootstrap-admin', authLimiter, (req, res) => {
    if (storage.countAdmins() > 0) {
      res.status(403).json({ error: 'An administrator account is already configured.' });
      return;
    }

    const { name, email, password } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
      res.status(400).json({ error: 'Please provide a valid name (2-80 characters).' });
      return;
    }
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
      res.status(400).json({ error: 'Administrator password must be at least 10 characters long.' });
      return;
    }

    if (storage.findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const adminUser = storage.createUser({
      email,
      name,
      passwordHash: hashPassword(password),
      role: 'admin',
    });

    const sessionToken = issueUserSession(req, res, adminUser.id);
    res.status(201).json({ user: adminUser, sessionToken });
  });

  app.post('/api/auth/register', authLimiter, async (req, res) => {
    const { name, email, password, orderId, phone, plan } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
      res.status(400).json({ error: 'Please provide your name (2-80 characters).' });
      return;
    }
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    if (storage.findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const cleanOrderId = typeof orderId === 'string' ? orderId.trim().slice(0, 120) : '';
    const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 40) : '';
    const requestedPlan: StudentTier = plan === 'paid' ? 'paid' : 'free';

    let verifiedPurchaseType: PurchaseVerificationType | null = null;
    let verifiedProductName: string | null = null;
    let verifiedOrderId: string | null = cleanOrderId || null;
    let verificationStatus: 'verified' | 'pending' = 'verified';
    let isPreVerifiedPaid = false;

    if (requestedPlan === 'paid') {
      if (!isValidOrderIdFormat(cleanOrderId)) {
        res.status(400).json({
          error:
            'পেইড স্টুডেন্ট হিসেবে আবেদন করতে সঠিক Order / Transaction ID (কমপক্ষে ৪ অক্ষর, কোনো স্পেস ছাড়া) দিন।',
        });
        return;
      }

      if (storage.isOrderIdClaimedByAnotherAccount({ orderId: cleanOrderId, email })) {
        res.status(409).json({
          error:
            'এই Order / Transaction ID-টি ইতিমধ্যে অন্য একটি অ্যাকাউন্টে ব্যবহৃত হয়েছে। আপনার নিজস্ব সঠিক Transaction ID দিন।',
        });
        return;
      }

      let localMatch = storage.verifyStudentPurchaseMatch({
        email,
        orderId: cleanOrderId,
        phone: cleanPhone,
      });

      // Fallback live lookup on official course/software store API if configured
      const externalVerifyUrl = process.env.STUDENT_VERIFICATION_API_URL?.trim();
      if (
        !localMatch.matched &&
        localMatch.reason === 'not_found' &&
        externalVerifyUrl &&
        isSafePublicEndpointUrl(externalVerifyUrl)
      ) {
        try {
          const payload = JSON.stringify({
            email: email.trim().toLowerCase(),
            orderId: cleanOrderId,
            phone: cleanPhone,
          });
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'User-Agent': 'hb1-student-verification/1.0',
          };
          const verifySecret = process.env.STUDENT_VERIFICATION_API_SECRET?.trim();
          if (verifySecret) {
            headers.Authorization = `Bearer ${verifySecret}`;
            headers['X-Verification-Signature'] = crypto
              .createHmac('sha256', verifySecret)
              .update(payload)
              .digest('hex');
          }

          const extRes = await fetch(externalVerifyUrl, {
            method: 'POST',
            headers,
            body: payload,
            signal: AbortSignal.timeout(8000),
          });
          if (extRes.ok) {
            const extData = (await extRes.json()) as {
              verified?: boolean;
              purchaseType?: string;
              productName?: string;
              orderId?: string;
              fullName?: string;
              phone?: string;
            };
            const extOrderId = (extData?.orderId || cleanOrderId).trim();
            if (
              extData &&
              extData.verified === true &&
              extOrderId.toLowerCase() === cleanOrderId.toLowerCase()
            ) {
              const pType: PurchaseVerificationType =
                extData.purchaseType === 'software' || extData.purchaseType === 'bundle'
                  ? extData.purchaseType
                  : 'course';
              const syncedRecord = storage.upsertVerifiedPurchase({
                email,
                fullName: extData.fullName || name,
                phone: extData.phone || cleanPhone,
                purchaseType: pType,
                productName: extData.productName || 'Verified Course/Software Purchase',
                orderId: extOrderId,
                source: 'website_api',
                isActive: true,
                verifiedBy: 'website_api',
              });
              localMatch = { matched: true, record: syncedRecord };
            }
          }
        } catch {
          // External API unavailable; fall through to pending admin review queue
        }
      }

      if (localMatch.reason === 'inactive') {
        res.status(403).json({
          error:
            'আপনার ক্রয়কৃত অ্যাকাউন্টের অ্যাক্সেস বর্তমানে স্থগিত (inactive) রয়েছে। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।',
        });
        return;
      }

      if (localMatch.reason === 'order_id_already_used') {
        res.status(409).json({
          error:
            'এই Order / Transaction ID-টি ইতিমধ্যে অন্য একটি অ্যাকাউন্টে ব্যবহৃত হয়েছে। আপনার নিজস্ব সঠিক Transaction ID দিন।',
        });
        return;
      }

      if (localMatch.matched && localMatch.record) {
        isPreVerifiedPaid = true;
        verificationStatus = 'verified';
        verifiedPurchaseType = localMatch.record.purchaseType;
        verifiedProductName = localMatch.record.productName || null;
        verifiedOrderId = localMatch.record.orderId || cleanOrderId;
      } else {
        // NEVER auto-grant Paid access when not pre-approved by Admin!
        isPreVerifiedPaid = false;
        verificationStatus = 'pending';
        verifiedOrderId = cleanOrderId;
      }
    }

    const createdUser = storage.createUser({
      email,
      name,
      phone: cleanPhone,
      passwordHash: hashPassword(password),
      role: 'user',
      studentTier: requestedPlan,
      verificationStatus,
      verifiedPurchaseType,
      verifiedProductName,
      verifiedOrderId,
    });

    let latestPaidRequest = null;
    if (requestedPlan === 'paid' && !isPreVerifiedPaid) {
      latestPaidRequest = storage.submitPaidVerificationRequest({
        userId: createdUser.id,
        email: createdUser.email,
        fullName: createdUser.name,
        phone: cleanPhone,
        orderId: cleanOrderId,
        requestType: 'register',
      });
      emitAdminStudentActivity({
        activityKind: 'paid_verification_request',
        isCall: false,
        targetTab: 'verified_students',
        studentLabel: createdUser.name || createdUser.email,
        previewText: `নতুন Paid রেজিস্ট্রেশন রিকোয়েস্ট · TrxID: ${cleanOrderId} (${createdUser.email})`,
      });
      broadcastPendingRequestsUpdated();
    }

    const device = resolveDeviceIdentity(req, res);
    storage.bindUserDevice(createdUser.id, device.deviceHash, device.deviceLabel);

    const refreshedUser = storage.findUserById(createdUser.id);
    const publicUser = refreshedUser ? toPublicUser(refreshedUser) : createdUser;
    const sessionToken = issueUserSession(req, res, publicUser.id);
    res.status(201).json({
      user: publicUser,
      sessionToken,
      pendingApproval: requestedPlan === 'paid' && !isPreVerifiedPaid,
      latestPaidRequest,
      message:
        requestedPlan === 'paid' && !isPreVerifiedPaid
          ? 'আপনার পেইড রেজিস্ট্রেশন ও Transaction ID অ্যাডমিন অনুমোদনের জন্য পাঠানো হয়েছে। অ্যাডমিন যাচাই করে অনুমোদন না দেওয়া পর্যন্ত ড্যাশবোর্ড ব্যবহার করা যাবে না।'
          : undefined,
    });
  });

  app.post('/api/auth/verify-paid', requireAuth, authLimiter, async (req, res) => {
    const actor = req.identity!.user!;
    const cleanOrderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim().slice(0, 120) : '';
    const cleanPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 40) : '';

    if (!isValidOrderIdFormat(cleanOrderId)) {
      res.status(400).json({
        error: 'অনুগ্রহ করে আপনার সঠিক Order / Transaction ID (কমপক্ষে ৪ অক্ষর, কোনো স্পেস ছাড়া) লিখুন।',
      });
      return;
    }

    if (
      storage.isOrderIdClaimedByAnotherAccount({
        orderId: cleanOrderId,
        email: actor.email,
        excludeUserId: actor.id,
      })
    ) {
      res.status(409).json({
        error: 'এই Order / Transaction ID-টি ইতিমধ্যে অন্য একটি অ্যাকাউন্টে ব্যবহৃত হয়েছে।',
      });
      return;
    }

    let localMatch = storage.verifyStudentPurchaseMatch({
      email: actor.email,
      orderId: cleanOrderId,
      phone: cleanPhone,
      excludeUserId: actor.id,
    });

    const externalVerifyUrl = process.env.STUDENT_VERIFICATION_API_URL?.trim();
    if (
      !localMatch.matched &&
      localMatch.reason === 'not_found' &&
      externalVerifyUrl &&
      isSafePublicEndpointUrl(externalVerifyUrl)
    ) {
      try {
        const payload = JSON.stringify({
          email: actor.email.trim().toLowerCase(),
          orderId: cleanOrderId,
          phone: cleanPhone,
        });
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'User-Agent': 'hb1-student-verification/1.0',
        };
        const verifySecret = process.env.STUDENT_VERIFICATION_API_SECRET?.trim();
        if (verifySecret) {
          headers.Authorization = `Bearer ${verifySecret}`;
          headers['X-Verification-Signature'] = crypto
            .createHmac('sha256', verifySecret)
            .update(payload)
            .digest('hex');
        }
        const extRes = await fetch(externalVerifyUrl, {
          method: 'POST',
          headers,
          body: payload,
          signal: AbortSignal.timeout(8000),
        });
        if (extRes.ok) {
          const extData = (await extRes.json()) as {
            verified?: boolean;
            purchaseType?: string;
            productName?: string;
            orderId?: string;
            fullName?: string;
            phone?: string;
          };
          const extOrderId = (extData?.orderId || cleanOrderId).trim();
          if (
            extData &&
            extData.verified === true &&
            extOrderId.toLowerCase() === cleanOrderId.toLowerCase()
          ) {
            const pType: PurchaseVerificationType =
              extData.purchaseType === 'software' || extData.purchaseType === 'bundle'
                ? extData.purchaseType
                : 'course';
            const syncedRecord = storage.upsertVerifiedPurchase({
              email: actor.email,
              fullName: extData.fullName || actor.name,
              phone: extData.phone || cleanPhone,
              purchaseType: pType,
              productName: extData.productName || 'Verified Course/Software Purchase',
              orderId: extOrderId,
              source: 'website_api',
              isActive: true,
              verifiedBy: 'website_api',
            });
            localMatch = { matched: true, record: syncedRecord };
          }
        }
      } catch {
        // Ignore upstream error
      }
    }

    if (localMatch.reason === 'inactive') {
      res.status(403).json({ error: 'আপনার ক্রয়কৃত অ্যাকাউন্টের অ্যাক্সেস বর্তমানে স্থগিত রয়েছে।' });
      return;
    }

    if (localMatch.reason === 'order_id_already_used') {
      res.status(409).json({
        error: 'এই Order / Transaction ID-টি ইতিমধ্যে অন্য একটি অ্যাকাউন্টে ব্যবহৃত হয়েছে।',
      });
      return;
    }

    if (localMatch.matched && localMatch.record) {
      const updated = storage.updateUser(actor.id, {
        studentTier: 'paid',
        verificationStatus: 'verified',
        verificationNote: '',
        phone: cleanPhone || actor.phone || '',
        verifiedPurchaseType: localMatch.record.purchaseType,
        verifiedProductName: localMatch.record.productName || null,
        verifiedOrderId: localMatch.record.orderId || cleanOrderId,
      });

      res.json({
        user: updated,
        pendingApproval: false,
        latestPaidRequest: storage.getLatestPaidVerificationRequestForUser(actor.id),
      });
      return;
    }

    // Queue for manual Admin approval instead of auto-upgrading!
    const requestType = actor.studentTier === 'paid' ? 'register' : 'upgrade';
    const latestPaidRequest = storage.submitPaidVerificationRequest({
      userId: actor.id,
      email: actor.email,
      fullName: actor.name,
      phone: cleanPhone || actor.phone || '',
      orderId: cleanOrderId,
      requestType,
    });
    emitAdminStudentActivity({
      activityKind: 'paid_verification_request',
      isCall: false,
      targetTab: 'verified_students',
      studentLabel: actor.name || actor.email,
      previewText: `${requestType === 'upgrade' ? 'Paid আপগ্রেড রিকোয়েস্ট' : 'Paid TrxID পুনরায় জমা'} · TrxID: ${cleanOrderId} (${actor.email})`,
    });
    broadcastPendingRequestsUpdated();
    const refreshed = storage.findUserById(actor.id);
    res.status(202).json({
      user: refreshed ? toPublicUser(refreshed) : actor,
      pendingApproval: true,
      latestPaidRequest,
      message:
        'আপনার Order / Transaction ID অ্যাডমিন অনুমোদনের জন্য পাঠানো হয়েছে। অ্যাডমিন যাচাই করে অনুমোদন না দেওয়া পর্যন্ত Paid সুবিধা চালু হবে না।',
    });
  });

  app.post('/api/auth/switch-to-free', requireAuth, authLimiter, (req, res) => {
    const actor = req.identity!.user!;
    if (actor.role === 'admin' || (actor.supportRole && actor.supportRole !== 'none')) {
      res.status(400).json({ error: 'Staff and admin accounts cannot switch to free student plan.' });
      return;
    }
    const updated = storage.updateUser(actor.id, {
      studentTier: 'free',
      verificationStatus: 'verified',
      verificationNote: '',
    });
    res.json({
      user: updated,
      latestPaidRequest: storage.getLatestPaidVerificationRequestForUser(actor.id),
    });
  });

  // Server-to-server webhook for automatic sync from course/software checkout website
  app.post('/api/webhooks/course-purchase', authLimiter, (req, res) => {
    const expectedSecret = process.env.COURSE_WEBHOOK_SECRET?.trim();
    if (!expectedSecret || expectedSecret.length < 16) {
      res.status(503).json({
        error: 'Course purchase webhook secret is not configured on the server.',
      });
      return;
    }

    const headerSecret =
      (typeof req.headers['x-webhook-secret'] === 'string'
        ? req.headers['x-webhook-secret']
        : '') ||
      extractBearerToken(req) ||
      '';

    if (!safeCompareSecrets(headerSecret, expectedSecret)) {
      res.status(401).json({ error: 'Invalid webhook secret.' });
      return;
    }

    const rawList = Array.isArray(req.body?.buyers) ? req.body.buyers : [req.body];
    let processed = 0;

    for (const item of rawList.slice(0, 200)) {
      if (!item || typeof item !== 'object') continue;
      const email = typeof item.email === 'string' ? item.email.trim() : '';
      const rawOrderId = typeof item.orderId === 'string' ? item.orderId.trim() : '';
      if (!isValidEmail(email) || !isValidOrderIdFormat(rawOrderId)) continue;

      const purchaseType: PurchaseVerificationType =
        item.purchaseType === 'software' || item.purchaseType === 'bundle'
          ? item.purchaseType
          : 'course';

      storage.upsertVerifiedPurchase({
        email,
        phone: typeof item.phone === 'string' ? item.phone : '',
        fullName: typeof item.fullName === 'string' ? item.fullName : '',
        purchaseType,
        productName: typeof item.productName === 'string' ? item.productName : '',
        orderId: rawOrderId,
        source: 'website_webhook',
        isActive: item.isActive !== false,
        verifiedBy: 'website_webhook',
        notes: typeof item.notes === 'string' ? item.notes : '',
        purchasedAt: typeof item.purchasedAt === 'string' ? item.purchasedAt : undefined,
      });
      processed += 1;
    }

    if (processed === 0) {
      res.status(400).json({ error: 'No valid buyer records with Order ID found in webhook payload.' });
      return;
    }

    res.json({ ok: true, processed });
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const userRecord = storage.findUserByEmail(email);
    if (!userRecord || !verifyPassword(password, userRecord.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!userRecord.isActive) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }

    const device = resolveDeviceIdentity(req, res);
    const isStaffAccount =
      userRecord.role === 'admin' || (userRecord.supportRole && userRecord.supportRole !== 'none');

    if (!isStaffAccount) {
      const lockState = storage.getUserDeviceLockState(userRecord.id);
      if (lockState?.deviceLockedByViolation) {
        storage.recordUserDeviceViolation(userRecord.id, device.deviceLabel);
        res.status(403).json({
          error:
            'অন্য ডিভাইস থেকে লগইন করার চেষ্টা ধরা পড়ায় আপনার অ্যাকাউন্টটি নিরাপত্তার স্বার্থে স্বয়ংক্রিয়ভাবে লক করা হয়েছে। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করে ডিভাইস রিসেট করে নিন।',
        });
        return;
      }
      if (!lockState?.boundDeviceHash) {
        storage.bindUserDevice(userRecord.id, device.deviceHash, device.deviceLabel);
      } else if (lockState.boundDeviceHash !== device.deviceHash) {
        const { attempts } = storage.recordUserDeviceViolation(userRecord.id, device.deviceLabel);
        storage.addSupportAuditLog({
          actorUserId: userRecord.id,
          actorName: userRecord.name,
          actorRole: 'system',
          action: 'device_lock_violation_login',
          summary: `Blocked cross-device login for ${userRecord.email} from ${device.deviceLabel} (${device.deviceCode}). Account auto-locked (attempt #${attempts}).`,
        });
        emitAdminStudentActivity({
          activityKind: 'device_lock_alert',
          isCall: false,
          targetTab: 'users',
          studentLabel: userRecord.name || userRecord.email,
          previewText: `সতর্কতা: অন্য ডিভাইস (${device.deviceLabel}) থেকে লগইনের চেষ্টা করায় অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে লক হয়েছে!`,
        });
        res.status(403).json({
          error:
            'এই অ্যাকাউন্টটি ইতিমধ্যে অন্য একটি ডিভাইসে নিবন্ধিত রয়েছে। নিরাপত্তার স্বার্থে অ্যাকাউন্টটি স্বয়ংক্রিয়ভাবে লক করে দেওয়া হয়েছে—ডিভাইস পরিবর্তন করতে চাইলে অ্যাডমিনের সাথে যোগাযোগ করুন।',
        });
        return;
      }
    }

    storage.touchUserLastActive(userRecord.id);
    const refreshedUser = storage.findUserById(userRecord.id) || userRecord;
    const sessionToken = issueUserSession(req, res, refreshedUser.id);
    res.json({
      user: toPublicUser(refreshedUser),
      sessionToken,
      latestPaidRequest: storage.getLatestPaidVerificationRequestForUser(refreshedUser.id),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const user = req.identity?.user ?? null;
    const cookies = parseCookies(req);
    const token = extractBearerToken(req) || cookies[USER_COOKIE_NAME];
    if (token) {
      storage.deleteSession(hashSessionToken(token));
    }
    if (user && isAssignableResponder(storage.findUserById(user.id)) && !hasActiveStaffLobbyConnection(user.id)) {
      const currentAvail = liveSupportStore.getOfficerAvailability(user.id);
      if (currentAvail && currentAvail.status !== 'OFFLINE') {
        liveSupportStore.setOfficerAvailability({
          userId: user.id,
          status: 'OFFLINE',
        });
        broadcastToStaffLobby({
          type: 'lobby:officers_updated',
          officers: liveSupportStore.listOfficerAvailabilities(),
        });
      }
    }
    clearCookie(req, res, USER_COOKIE_NAME);
    clearCookie(req, res, GUEST_COOKIE_NAME);
    res.json({ ok: true });
  });

  // Password Reset (Email OTP), Emergency Admin Master Recovery & Authenticated Change Password
  app.post('/api/auth/forgot-password', passwordResetLimiter, async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'অনুগ্রহ করে একটি সঠিক ইমেইল ঠিকানা লিখুন।' });
      return;
    }

    const emailStatus = getEmailProviderStatus();
    if (!emailStatus.configured) {
      res.status(503).json({
        error:
          'সার্ভারে এখনো Gmail / ইমেইল সার্ভিস যুক্ত করা হয়নি। অ্যাডমিন প্যানেলের "পাসওয়ার্ড ও নিরাপত্তা" ট্যাব থেকে Gmail App Password সেট করুন, অথবা সুপার অ্যাডমিন হলে "অ্যাডমিন রিকভারি কী" ট্যাব ব্যবহার করুন।',
        emailConfigured: false,
      });
      return;
    }

    const userRecord = storage.findUserByEmail(email);
    if (userRecord && userRecord.isActive) {
      const resetCode = String(crypto.randomInt(100000, 1000000));
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const codeHash = hashPasswordResetCode(userRecord.id, resetCode);

      storage.createPasswordResetToken({
        userId: userRecord.id,
        email: userRecord.email,
        codeHash,
        expiresAt,
      });

      const sendResult = await sendPasswordResetEmail({
        toEmail: userRecord.email,
        fullName: userRecord.name,
        code: resetCode,
        expiresInMinutes: 15,
        companyProfile: storage.getCompanyProfile(),
      });

      storage.addSupportAuditLog({
        actorUserId: userRecord.id,
        actorName: userRecord.name,
        actorRole: userRecord.supportRole || userRecord.role,
        action: 'password_reset_requested',
        summary: sendResult.sent
          ? `Password reset OTP dispatched via ${sendResult.provider} for ${userRecord.email}`
          : `Password reset OTP dispatch failed via ${sendResult.provider} for ${userRecord.email}: ${sendResult.sanitizedError || 'unknown'}`,
      });

      if (!sendResult.sent) {
        res.status(503).json({
          error:
            'জিমেইল/ইমেইলে OTP কোড পাঠাতে সমস্যা হয়েছে। অনুগ্রহ করে অ্যাডমিন প্যানেল থেকে Gmail App Password বা ইমেইল সেটিংস যাচাই করুন।',
        });
        return;
      }
    }

    res.json({
      ok: true,
      message:
        'এই ইমেইলে কোনো সক্রিয় অ্যাকাউন্ট থাকলে আপনার ইনবক্সে ৬-সংখ্যার একটি OTP কোড পাঠানো হয়েছে (মেয়াদ ১৫ মিনিট)।',
    });
  });

  app.post('/api/auth/verify-reset-otp', passwordResetLimiter, (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা দিন।' });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'আপনার জিমেইলে পাওয়া ৬-সংখ্যার সঠিক OTP কোড লিখুন।' });
      return;
    }

    const candidateUser = storage.findUserByEmail(email);
    if (!candidateUser || !candidateUser.isActive) {
      res.status(400).json({ error: 'OTP কোডটি সঠিক নয় বা মেয়াদ শেষ হয়ে গেছে।' });
      return;
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const outcome = storage.verifyPasswordResetOtpStep({
      email,
      codeHash: hashPasswordResetCode(candidateUser.id, code),
      verifiedTokenHash: hashSessionToken(resetToken),
      maxAttempts: 5,
      verifiedTtlMinutes: 10,
    });

    if (!outcome.ok) {
      if (outcome.reason === 'locked') {
        res.status(429).json({
          error: 'অনেকবার ভুল OTP দেওয়ায় নিরাপত্তা লক হয়েছে। অনুগ্রহ করে আবার নতুন OTP পাঠান।',
        });
        return;
      }
      if (outcome.reason === 'expired') {
        res.status(400).json({
          error: 'OTP কোডটির মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে নতুন OTP কোড পাঠান।',
        });
        return;
      }
      res.status(400).json({
        error:
          typeof outcome.remainingAttempts === 'number'
            ? `OTP কোডটি সঠিক নয়। (আর ${outcome.remainingAttempts} বার চেষ্টা করা যাবে)`
            : 'OTP কোডটি সঠিক নয় বা মেয়াদ শেষ হয়ে গেছে।',
      });
      return;
    }

    const minPasswordLength = isSuperAdminUser(toPublicUser(outcome.user)) ? 10 : 8;
    res.json({
      ok: true,
      resetToken,
      minPasswordLength,
      message: 'OTP সফলভাবে যাচাই হয়েছে! এখন আপনার নতুন পাসওয়ার্ড সেট করুন।',
    });
  });

  app.post('/api/auth/reset-password', passwordResetLimiter, (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const resetToken = typeof req.body?.resetToken === 'string' ? req.body.resetToken.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা দিন।' });
      return;
    }
    if (!resetToken && !/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'OTP যাচাইকরণ তথ্য পাওয়া যায়নি। আবার OTP যাচাই করুন।' });
      return;
    }

    const candidateUser = storage.findUserByEmail(email);
    if (!candidateUser || !candidateUser.isActive) {
      res.status(400).json({ error: 'রিসেট সেশন বা OTP কোডটি সঠিক নয় অথবা মেয়াদ শেষ হয়ে গেছে।' });
      return;
    }

    const minLength = isSuperAdminUser(toPublicUser(candidateUser)) ? 10 : 8;
    if (newPassword.length < minLength || newPassword.length > 128) {
      res.status(400).json({
        error: `নতুন পাসওয়ার্ড কমপক্ষে ${minLength} অক্ষরের (সর্বোচ্চ ১২৮) হতে হবে।`,
      });
      return;
    }

    const outcome = resetToken
      ? storage.consumeVerifiedResetToken({
          email,
          verifiedTokenHash: hashSessionToken(resetToken),
        })
      : storage.verifyAndConsumePasswordResetToken({
          email,
          codeHash: hashPasswordResetCode(candidateUser.id, code),
          maxAttempts: 5,
        });

    if (!outcome.ok) {
      if ('reason' in outcome && outcome.reason === 'locked') {
        res.status(429).json({
          error: 'অনেকবার ভুল কোড দেওয়ায় নিরাপত্তা লক হয়েছে। অনুগ্রহ করে আবার নতুন কোড পাঠান।',
        });
        return;
      }
      if (outcome.reason === 'expired') {
        res.status(400).json({
          error: 'পাসওয়ার্ড রিসেটের সময়সীমা শেষ হয়ে গেছে। অনুগ্রহ করে নতুন OTP কোড নিন।',
        });
        return;
      }
      res.status(400).json({ error: 'রিসেট কোড বা ভেরিফিকেশন টোকেনটি সঠিক নয়।' });
      return;
    }

    storage.updateUserPasswordHash(outcome.user.id, hashPassword(newPassword));
    storage.deleteAllUserSessions(outcome.user.id);
    storage.touchUserLastActive(outcome.user.id);

    storage.addSupportAuditLog({
      actorUserId: outcome.user.id,
      actorName: outcome.user.name,
      actorRole: outcome.user.supportRole || outcome.user.role,
      action: 'password_reset_email_otp',
      summary: `${outcome.user.name} (${outcome.user.email}) reset password via email OTP`,
    });

    const refreshed = storage.findUserById(outcome.user.id) || outcome.user;
    const sessionToken = issueUserSession(req, res, refreshed.id);
    res.json({
      ok: true,
      user: toPublicUser(refreshed),
      sessionToken,
    });
  });

  app.post('/api/auth/admin-recovery-reset', authLimiter, adminRecoveryLimiter, (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const recoveryKey = typeof req.body?.recoveryKey === 'string' ? req.body.recoveryKey.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'অ্যাডমিনের সঠিক ইমেইল ঠিকানা দিন।' });
      return;
    }
    if (recoveryKey.length < 10 || recoveryKey.length > 200) {
      res.status(400).json({ error: 'সঠিক অ্যাডমিন মাস্টার রিকভারি কী দিন (কমপক্ষে ১০ অক্ষর)।' });
      return;
    }
    if (newPassword.length < 10 || newPassword.length > 128) {
      res.status(400).json({ error: 'নতুন অ্যাডমিন পাসওয়ার্ড কমপক্ষে ১০ অক্ষরের হতে হবে।' });
      return;
    }

    const envKey = process.env.ADMIN_RECOVERY_KEY?.trim() || '';
    const localHash = storage.getAdminRecoveryHash();
    const hasEnvKey = envKey.length >= 10;

    if (!hasEnvKey && !localHash) {
      res.status(503).json({
        error:
          'সার্ভারে এখনো কোনো অ্যাডমিন মাস্টার রিকভারি কী সেট করা হয়নি। অ্যাডমিন প্যানেলের "পাসওয়ার্ড ও নিরাপত্তা" ট্যাব থেকে বা সার্ভার এনভায়রনমেন্টে ADMIN_RECOVERY_KEY সেট করুন।',
      });
      return;
    }

    const matchedEnv = hasEnvKey ? safeCompareSecrets(recoveryKey, envKey) : false;
    const matchedLocal = localHash ? verifyPassword(recoveryKey, localHash) : false;

    const userRecord = storage.findUserByEmail(email);
    const publicTarget = userRecord ? toPublicUser(userRecord) : null;
    const isEligibleAdmin = Boolean(userRecord && userRecord.isActive && isSuperAdminUser(publicTarget));

    if (!isEligibleAdmin || (!matchedEnv && !matchedLocal) || !userRecord) {
      res.status(403).json({ error: 'অ্যাডমিন ইমেইল বা মাস্টার রিকভারি কী সঠিক নয়।' });
      return;
    }

    storage.updateUserPasswordHash(userRecord.id, hashPassword(newPassword));
    storage.deleteAllUserSessions(userRecord.id);
    storage.touchUserLastActive(userRecord.id);

    storage.addSupportAuditLog({
      actorUserId: userRecord.id,
      actorName: userRecord.name,
      actorRole: 'super_admin',
      action: 'admin_password_master_recovery',
      summary: `Super Admin password recovered for ${userRecord.email} using ${
        matchedLocal ? 'admin backup recovery key' : 'server recovery key'
      }`,
    });

    const refreshed = storage.findUserById(userRecord.id) || userRecord;
    const sessionToken = issueUserSession(req, res, refreshed.id);
    res.json({
      ok: true,
      user: toPublicUser(refreshed),
      sessionToken,
    });
  });

  app.post('/api/auth/change-password', requireAuth, authLimiter, (req, res) => {
    const actor = req.identity!.user!;
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'বর্তমান পাসওয়ার্ড প্রদান করুন।' });
      return;
    }

    const minLength = isSuperAdminUser(actor) ? 10 : 8;
    if (newPassword.length < minLength || newPassword.length > 128) {
      res.status(400).json({
        error: `নতুন পাসওয়ার্ড কমপক্ষে ${minLength} অক্ষরের (সর্বোচ্চ ১২৮) হতে হবে।`,
      });
      return;
    }

    const userRecord = storage.findUserById(actor.id);
    if (!userRecord || !verifyPassword(currentPassword, userRecord.passwordHash)) {
      res.status(401).json({ error: 'বর্তমান পাসওয়ার্ডটি সঠিক নয়।' });
      return;
    }

    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'নতুন পাসওয়ার্ডটি বর্তমান পাসওয়ার্ডের চেয়ে আলাদা হতে হবে।' });
      return;
    }

    storage.updateUserPasswordHash(actor.id, hashPassword(newPassword));
    storage.deleteAllUserSessions(actor.id);
    storage.touchUserLastActive(actor.id);

    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.supportRole || actor.role,
      action: 'password_changed',
      summary: `${actor.name} (${actor.email}) changed account password`,
    });

    const refreshed = storage.findUserById(actor.id) || userRecord;
    const sessionToken = issueUserSession(req, res, refreshed.id);
    res.json({
      ok: true,
      user: toPublicUser(refreshed),
      sessionToken,
    });
  });

  // Public Staff Invitation Verification & Onboarding Endpoints
  app.get('/api/invitations/verify', authLimiter, (req, res) => {
    const rawToken = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
      res.status(400).json({ error: 'Invalid invitation link format.' });
      return;
    }

    const invitation = storage.findInvitationByTokenHash(hashInvitationSecret(rawToken));
    if (!invitation) {
      res.status(404).json({
        error: 'This invitation link is invalid, already used, or has been replaced by a newer link.',
      });
      return;
    }

    if (invitation.status === 'CANCELLED') {
      res.status(410).json({ error: 'This invitation has been cancelled by an administrator.' });
      return;
    }
    if (invitation.status === 'EXPIRED') {
      res.status(410).json({
        error: 'This invitation link has expired. Ask an administrator to resend a fresh invitation.',
      });
      return;
    }
    if (invitation.status === 'ACCEPTED' || invitation.status === 'DEACTIVATED') {
      res.status(410).json({ error: 'This invitation has already been accepted.' });
      return;
    }
    if (invitation.status === 'RESEND_REQUIRED') {
      res.status(409).json({
        error: 'This invitation is pending delivery re-issue by an administrator.',
      });
      return;
    }

    const company = storage.getCompanyProfile();
    res.json({
      invitation: {
        id: invitation.id,
        fullName: invitation.fullName,
        email: invitation.email,
        designation: invitation.designation,
        assignedRole: invitation.assignedRole,
        department: invitation.department,
        shortNote: invitation.shortNote,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        invitedByName: invitation.invitedByName,
      },
      organization: {
        companyName: company.companyName,
        productName: company.productName,
      },
    });
  });

  app.post('/api/invitations/accept', authLimiter, (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';
    const acceptedPolicy = req.body?.acceptedPolicy === true;

    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
      res.status(400).json({ error: 'Invalid invitation link token.' });
      return;
    }
    if (!acceptedPolicy) {
      res.status(400).json({
        error: 'Please acknowledge the confidentiality and security policy before continuing.',
      });
      return;
    }

    const preview = storage.findInvitationByTokenHash(hashInvitationSecret(rawToken));
    if (!preview) {
      res.status(404).json({
        error: 'This invitation link is invalid, already used, or has been replaced by a newer link.',
      });
      return;
    }

    const minLength = preview.assignedRole === 'super_admin' ? 10 : 8;
    if (password.length < minLength || password.length > 128) {
      res.status(400).json({
        error: `Password must be between ${minLength} and 128 characters for this role.`,
      });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password and confirm password do not match.' });
      return;
    }

    const outcome = storage.acceptStaffInvitation({
      tokenHash: hashInvitationSecret(rawToken),
      passwordHash: hashPassword(password),
    });

    if (!outcome.ok) {
      const statusCode =
        outcome.code === 'not_found'
          ? 404
          : outcome.code === 'expired' || outcome.code === 'cancelled' || outcome.code === 'already_used'
            ? 410
            : 409;
      res.status(statusCode).json({ error: outcome.error });
      return;
    }

    storage.addSupportAuditLog({
      actorUserId: outcome.user.id,
      actorName: outcome.user.name,
      actorRole: outcome.invitation.assignedRole,
      action: 'accepted_staff_invitation',
      summary: `${outcome.user.name} (${outcome.user.email}) completed staff onboarding as ${outcome.invitation.designation} [role=${outcome.invitation.assignedRole}]`,
    });

    const sessionToken = issueUserSession(req, res, outcome.user.id);
    res.json({
      user: outcome.user,
      sessionToken,
      invitation: outcome.invitation,
    });
  });

  // Public Knowledge, Company Profile, Courses, Software Resources & Capabilities
  app.get('/api/knowledge', (_req, res) => {
    const profile = storage.getCompanyProfile();
    const safeResources = storage.listSoftwareResources(true).map((r) => ({
      ...r,
      instructions: redactHostingDetailsForStudent(r.instructions),
      outputLocation: redactHostingDetailsForStudent(r.outputLocation),
      troubleshooting: redactHostingDetailsForStudent(r.troubleshooting),
      documentationRef: redactHostingDetailsForStudent(r.documentationRef),
    }));
    res.json({
      companyName: profile.companyName,
      productName: profile.productName,
      companyProfile: profile,
      courses: storage.listCourses(true),
      softwareResources: safeResources,
      entries: storage.listKnowledge(true),
    });
  });

  app.get('/api/capabilities', (req, res) => {
    const ownerKey = req.identity ? `${req.identity.ownerType}:${req.identity.ownerId}` : undefined;
    const subjectId = ownerKey || 'guest:anonymous';
    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity?.user ?? null);
    const settings = storage.getSystemSettings();
    const keySummary = storage.getOperationalKeySummary(ownerKey, allowSharedFallback);
    const hasGemini =
      keySummary.activeGemini > 0 || (allowSharedFallback && keySummary.hasEnvGeminiFallback);
    const hasAnyAiKey = keySummary.totalOperationalKeys > 0;
    const voiceEnabled =
      hasGemini &&
      settings.featureSettings.voiceInput &&
      settings.featureSettings.voiceResponses;
    res.json({
      models: aiProviderRegistry.listAvailableModels(),
      defaultModel: settings.defaultModel,
      defaultVoiceLanguage: settings.defaultVoiceLanguage,
      capabilities: getCapabilityCatalog(ownerKey, allowSharedFallback),
      imageQuota: imageQuotaService.getStatus(subjectId, ownerKey, allowSharedFallback),
      voiceEnabled,
      webSearchEnabled: hasAnyAiKey && settings.featureSettings.webSearch,
      imageUnderstandingEnabled: hasAnyAiKey && settings.featureSettings.imageUnderstanding,
      keyPoolSummary: keySummary,
    });
  });

  // Public Software Store & bKash Payment Submission (External URLs strictly hidden on server + Device ID Locked)
  app.get('/api/software-store/items', (req, res) => {
    const ownerKey = req.identity ? `${req.identity.ownerType}:${req.identity.ownerId}` : undefined;
    const device = resolveDeviceIdentity(req, res);
    const items = storage.listPublicSoftwareStoreItems(ownerKey, device.deviceHash).map((item) => {
      const safeDescription = redactHostingDetailsForStudent(item.description);
      if (item.accessStatus === 'approved' && item.unlockedDownloadUrl?.startsWith('proxy:')) {
        const orderId = item.unlockedDownloadUrl === 'proxy:free' ? null : item.unlockedDownloadUrl.slice(6);
        const ticket = signSoftwareDownloadTicket({
          softwareId: item.id,
          orderId,
          deviceHash: device.deviceHash,
          ttlSeconds: 900,
        });
        return {
          ...item,
          description: safeDescription,
          unlockedDownloadUrl: `/api/software-store/download/${encodeURIComponent(ticket)}`,
        };
      }
      return {
        ...item,
        description: safeDescription,
        unlockedDownloadUrl: null,
      };
    });
    const rawPaySettings = storage.getSoftwareStorePaymentSettings();
    res.json({
      items,
      paymentSettings: {
        ...rawPaySettings,
        paymentNote: redactHostingDetailsForStudent(rawPaySettings.paymentNote),
      },
    });
  });

  app.post('/api/software-store/orders', authLimiter, (req, res) => {
    const ownerKey = req.identity
      ? `${req.identity.ownerType}:${req.identity.ownerId}`
      : 'guest:anonymous';
    const device = resolveDeviceIdentity(req, res);
    const body = req.body ?? {};
    const softwareId = typeof body.softwareId === 'string' ? body.softwareId.trim() : '';
    const buyerName = typeof body.buyerName === 'string' ? body.buyerName.trim() : '';
    const buyerEmail = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim() : '';
    const bkashTrxId = typeof body.bkashTrxId === 'string' ? body.bkashTrxId.trim() : '';

    if (!softwareId) {
      res.status(400).json({ error: 'সফটওয়্যার নির্বাচন সঠিক নয়।' });
      return;
    }
    if (buyerName.length < 2 || buyerName.length > 120) {
      res.status(400).json({ error: 'অনুগ্রহ করে আপনার সঠিক নাম লিখুন (২-১২০ অক্ষর)।' });
      return;
    }
    if (!isValidEmail(buyerEmail)) {
      res.status(400).json({ error: 'অনুগ্রহ করে একটি সঠিক ইমেইল ঠিকানা লিখুন।' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{4,60}$/.test(bkashTrxId)) {
      res.status(400).json({
        error: 'সঠিক bKash Transaction ID দিন (৪-৬০ অক্ষরের ইংরেজি বর্ণ/সংখ্যা)।',
      });
      return;
    }

    const outcome = storage.createSoftwareStoreOrder({
      softwareId,
      ownerKey,
      buyerName,
      buyerEmail,
      bkashTrxId,
      deviceHash: device.deviceHash,
      deviceLabel: device.deviceLabel,
    });
    if (!outcome.ok) {
      if (outcome.code === 'device_mismatch') {
        storage.addSupportAuditLog({
          actorUserId: req.identity?.user?.id || 'guest',
          actorName: buyerName || buyerEmail,
          actorRole: 'system',
          action: 'device_lock_violation_order',
          summary: `Blocked duplicate order from another device for ${buyerEmail} (${device.deviceLabel}, ${device.deviceCode}). Existing order auto-locked.`,
        });
        emitAdminStudentActivity({
          activityKind: 'device_lock_alert',
          isCall: false,
          targetTab: 'software_store',
          studentLabel: buyerName || buyerEmail,
          previewText: `সতর্কতা: অন্য ডিভাইস (${device.deviceLabel}) থেকে একই ইমেইলে অর্ডারের চেষ্টা ধরা পড়েছে — অর্ডার লক হয়েছে!`,
        });
      }
      const status =
        outcome.code === 'not_found'
          ? 404
          : outcome.code === 'duplicate_trx' || outcome.code === 'device_mismatch'
            ? 409
            : 400;
      res.status(status).json({ error: outcome.message });
      return;
    }

    emitAdminStudentActivity({
      activityKind: 'software_store_order',
      isCall: false,
      targetTab: 'software_store',
      studentLabel: outcome.order.buyerName || outcome.order.buyerEmail,
      previewText: `${outcome.order.softwareTitle} · bKash TrxID: ${outcome.order.bkashTrxId} (৳${outcome.order.amountBdt}) · ${device.deviceLabel}`,
    });
    broadcastPendingRequestsUpdated();
    res.status(201).json({ order: outcome.order });
  });

  app.post('/api/software-store/verify-access', authLimiter, (req, res) => {
    const ownerKey = req.identity ? `${req.identity.ownerType}:${req.identity.ownerId}` : undefined;
    const device = resolveDeviceIdentity(req, res);
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const bkashTrxId = typeof req.body?.bkashTrxId === 'string' ? req.body.bkashTrxId.trim() : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা লিখুন।' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{4,60}$/.test(bkashTrxId)) {
      res.status(400).json({ error: 'সঠিক bKash Transaction ID লিখুন।' });
      return;
    }

    const result = storage.verifySoftwareStoreAccessByEmailAndTrx(email, bkashTrxId, ownerKey, {
      deviceHash: device.deviceHash,
      deviceLabel: device.deviceLabel,
    });
    if (result.status === 'device_locked') {
      storage.addSupportAuditLog({
        actorUserId: req.identity?.user?.id || 'guest',
        actorName: result.buyerName || email,
        actorRole: 'system',
        action: 'device_lock_violation_download',
        summary: `Blocked cross-device software download verification for ${email} (TrxID: ${bkashTrxId}) from ${device.deviceLabel} (${device.deviceCode}). Attempt #${result.blockedAttempts || 1}.`,
      });
      emitAdminStudentActivity({
        activityKind: 'device_lock_alert',
        isCall: false,
        targetTab: 'software_store',
        studentLabel: result.buyerName || email,
        previewText: `সতর্কতা: অন্য ডিভাইস (${device.deviceLabel}) থেকে "${result.softwareTitle || 'সফটওয়্যার'}" ডাউনলোডের চেষ্টা ব্লক ও লক করা হয়েছে!`,
      });
    }
    if (result.verified && result.downloadUrl?.startsWith('proxy:') && result.softwareId) {
      const orderId = result.downloadUrl.slice(6);
      const ticket = signSoftwareDownloadTicket({
        softwareId: result.softwareId,
        orderId,
        deviceHash: device.deviceHash,
        ttlSeconds: 900,
      });
      res.json({
        result: {
          ...result,
          downloadUrl: `/api/software-store/download/${encodeURIComponent(ticket)}`,
        },
      });
      return;
    }
    res.json({ result: { ...result, downloadUrl: null } });
  });

  // Direct Server-Side File Streaming Download Proxy (Hides source URL, keeps buyer on website, enforces Device Lock)
  app.get(
    ['/api/software-store/download/:token', '/api/software-store/download/:token/:filename'],
    async (req, res) => {
      const isCheck = String(req.query.check || '') === '1';
      const sendError = (status: number, title: string, message: string) => {
        if (isCheck) {
          res.status(status).json({ ok: false, error: message });
          return;
        }
        res.status(status).type('html').send(renderDownloadErrorHtml(title, message));
      };

      const ticket = verifySoftwareDownloadTicket(req.params.token);
      if (!ticket) {
        sendError(
          403,
          'ডাউনলোড লিঙ্কের মেয়াদ শেষ হয়েছে',
          'নিরাপত্তার স্বার্থে ডাউনলোড সেশনের মেয়াদ ১৫ মিনিট। অনুগ্রহ করে সফটওয়্যার স্টোরে ফিরে গিয়ে পেজটি রিফ্রেশ করে পুনরায় ডাউনলোড বাটনে ক্লিক করুন।'
        );
        return;
      }

      const device = resolveDeviceIdentity(req, res, { issueCookieIfMissing: false });
      const item = storage.getSoftwareStoreItemById(ticket.softwareId);
      if (!item || !item.isActive || !item.downloadUrl?.trim()) {
        sendError(
          404,
          'সফটওয়্যার ফাইল প্রস্তুত হচ্ছে',
          'এই সফটওয়্যারটির ফাইলটি এখনো প্রস্তুত হয়নি। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন অথবা আমাদের সাপোর্টে যোগাযোগ করুন।'
        );
        return;
      }

      // Check signed device hash matches the requesting browser/device
      if (ticket.deviceHash !== device.deviceHash) {
        if (ticket.orderId) {
          const order = storage.getSoftwareStoreOrderForDownload(ticket.orderId);
          const attempts = storage.recordSoftwareStoreOrderDeviceViolation(
            ticket.orderId,
            device.deviceLabel
          );
          storage.addSupportAuditLog({
            actorUserId: req.identity?.user?.id || 'guest',
            actorName: order?.buyerName || order?.buyerEmail || 'Unknown',
            actorRole: 'system',
            action: 'device_lock_violation_proxy_download',
            summary: `Blocked shared download ticket for "${item.title}" from ${device.deviceLabel} (${device.deviceCode}). Attempt #${attempts}.`,
          });
          emitAdminStudentActivity({
            activityKind: 'device_lock_alert',
            isCall: false,
            targetTab: 'software_store',
            studentLabel: order?.buyerName || order?.buyerEmail || 'Buyer',
            previewText: `সতর্কতা: অন্য ডিভাইস (${device.deviceLabel}) থেকে "${item.title}" ডাউনলোড লিংক খোলার চেষ্টা ব্লক ও লক করা হয়েছে!`,
          });
        }
        sendError(
          403,
          'অন্য ডিভাইস থেকে ডাউনলোড ব্লক করা হয়েছে',
          'এই ডাউনলোড সেশনটি কেবল ক্রেতার নিবন্ধিত ডিভাইসের জন্যই সীমাবদ্ধ। অন্য ডিভাইস থেকে ডাউনলোডের চেষ্টা করায় অর্ডারটি স্বয়ংক্রিয়ভাবে লক করে দেওয়া হয়েছে।'
        );
        return;
      }

      // Re-issue hb_device cookie during verified pre-flight check so immediate file navigation matches deviceHash
      if (isCheck) {
        const cookies = parseCookies(req);
        if (!cookies[DEVICE_COOKIE_NAME] && device.rawDeviceId) {
          setCookie(req, res, DEVICE_COOKIE_NAME, device.rawDeviceId, {
            maxAgeSeconds: 60 * 60 * 24 * 365,
          });
        }
      }

      // Re-verify live paid order approval & device binding in SQLite
      if (item.offerPriceBdt > 0) {
        if (!ticket.orderId) {
          sendError(
            403,
            'অনুমোদিত অর্ডার পাওয়া যায়নি',
            'এই সফটওয়্যারটি ডাউনলোড করতে আগে পেমেন্ট সম্পন্ন করে অনুমোদন নিন।'
          );
          return;
        }
        const order = storage.getSoftwareStoreOrderForDownload(ticket.orderId);
        if (!order || order.softwareId !== item.id || order.status !== 'approved') {
          sendError(
            403,
            'অর্ডারটি অনুমোদিত নয়',
            'আপনার পেমেন্টটি বর্তমানে অনুমোদিত অবস্থায় নেই। অনুগ্রহ করে আমাদের সাপোর্টে যোগাযোগ করুন।'
          );
          return;
        }
        if (order.deviceLockedByViolation || (order.deviceHash && order.deviceHash !== device.deviceHash)) {
          if (!order.deviceLockedByViolation) {
            storage.recordSoftwareStoreOrderDeviceViolation(order.id, device.deviceLabel);
          }
          sendError(
            403,
            'ডিভাইস লক সক্রিয় রয়েছে',
            'নিরাপত্তার স্বার্থে এই অর্ডারটি বর্তমানে লক করা রয়েছে। বৈধ ক্রেতা হলে অনুগ্রহ করে আমাদের সাপোর্টে যোগাযোগ করুন।'
          );
          return;
        }
      }

      // Case A: Signed child ticket pointing to a specific file inside a Google Drive folder
      if (ticket.driveFileId) {
        if (!isGoogleDriveFolderUrl(item.downloadUrl)) {
          sendError(
            404,
            'ফাইলটি পাওয়া যায়নি',
            'ফাইলটি বর্তমানে প্রস্তুত করা হচ্ছে অথবা সাময়িকভাবে ডাউনলোড করা যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
          );
          return;
        }
        try {
          const folderFiles = await listGoogleDriveFolderFiles(item.downloadUrl);
          const matchedFile = folderFiles.find((f) => f.id === ticket.driveFileId);
          if (!matchedFile) {
            sendError(
              404,
              'ফাইলটি পাওয়া যায়নি',
              'ফাইলটি বর্তমানে আপডেট করা হচ্ছে। অনুগ্রহ করে পেজটি রিফ্রেশ করে আবার চেষ্টা করুন।'
            );
            return;
          }
          const singleFileUrl = `https://drive.google.com/file/d/${encodeURIComponent(matchedFile.id)}/view`;
          if (isCheck) {
            const probe = await probeUpstreamDownload(singleFileUrl, matchedFile.name);
            res.json({
              ok: true,
              isFolder: false,
              fileName: probe.fileName || matchedFile.name,
              contentType: probe.contentType,
              contentLength: probe.contentLength,
            });
            return;
          }
          await pipeUpstreamDownloadToResponse(res, singleFileUrl, matchedFile.name);
        } catch (err) {
          console.error('[SoftwareStoreDownload] Folder part failed for item', item.id, err);
          const msg = formatStudentDownloadError(err);
          if (isCheck) {
            res.status(502).json({ ok: false, error: msg });
          } else if (!res.headersSent) {
            res.status(502).type('html').send(renderDownloadErrorHtml('ডাউনলোড শুরু করা যায়নি', msg));
          } else {
            res.end();
          }
        }
        return;
      }

      // Case B: Folder download URL (returns signed per-part proxy links for multi-ZIP packs)
      if (isGoogleDriveFolderUrl(item.downloadUrl)) {
        try {
          const folderFiles = await listGoogleDriveFolderFiles(item.downloadUrl);
          const partLinks = folderFiles.map((f) => {
            const partTicket = signSoftwareDownloadTicket({
              softwareId: item.id,
              orderId: ticket.orderId,
              deviceHash: device.deviceHash,
              driveFileId: f.id,
              ttlSeconds: 1800,
            });
            const safePartName = f.name.replace(/[\\/:*?"<>|\r\n\t\0]/g, '_').trim().slice(0, 120) || 'software-part.zip';
            return {
              fileName: f.name,
              downloadUrl: `/api/software-store/download/${encodeURIComponent(partTicket)}/${encodeURIComponent(safePartName)}`,
            };
          });

          if (isCheck) {
            res.json({
              ok: true,
              isFolder: true,
              fileName: item.title,
              files: partLinks,
            });
            return;
          }

          if (folderFiles.length === 1) {
            const onlyFile = folderFiles[0];
            const singleFileUrl = `https://drive.google.com/file/d/${encodeURIComponent(onlyFile.id)}/view`;
            await pipeUpstreamDownloadToResponse(res, singleFileUrl, onlyFile.name);
            return;
          }

          res.type('html').send(renderFolderFilesHtml(item.title, partLinks));
        } catch (err) {
          console.error('[SoftwareStoreDownload] Folder listing failed for item', item.id, err);
          const msg = formatStudentDownloadError(err);
          if (isCheck) {
            res.status(502).json({ ok: false, error: msg });
          } else if (!res.headersSent) {
            res.status(502).type('html').send(renderDownloadErrorHtml('ডাউনলোড শুরু করা যায়নি', msg));
          } else {
            res.end();
          }
        }
        return;
      }

      if (isCheck) {
        try {
          const probe = await probeUpstreamDownload(item.downloadUrl, item.title);
          res.json({
            ok: true,
            isFolder: false,
            fileName: probe.fileName,
            contentType: probe.contentType,
            contentLength: probe.contentLength,
          });
        } catch (err) {
          console.error('[SoftwareStoreDownload] Check failed for item', item.id, err);
          res.status(502).json({ ok: false, error: formatStudentDownloadError(err) });
        }
        return;
      }

      try {
        await pipeUpstreamDownloadToResponse(res, item.downloadUrl, item.title);
      } catch (err) {
        console.error('[SoftwareStoreDownload] Stream failed for item', item.id, err);
        const msg = formatStudentDownloadError(err);
        if (!res.headersSent) {
          res
            .status(502)
            .type('html')
            .send(renderDownloadErrorHtml('ডাউনলোড শুরু করা যায়নি', msg));
        } else {
          res.end();
        }
      }
    }
  );

  app.get('/api/integration/public-schema', (_req, res) => {
    res.json(getExternalWebsiteIntegrationArchitectureSummary());
  });

  app.get('/api/voice/welcome-audio', async (req, res) => {
    try {
      const wavBuffer = await getWelcomeVoiceWav();
      const etag = getWelcomeVoiceEtag();
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Content-Length', String(wavBuffer.length));
      if (etag) {
        res.setHeader('ETag', etag);
        if (req.headers['if-none-match'] === etag) {
          res.status(304).end();
          return;
        }
      }
      res.send(wavBuffer);
    } catch (err) {
      console.error('[VoiceWelcome] Failed to generate welcome audio:', err);
      res.status(503).json({
        error: 'Welcome audio could not be generated at this moment.',
      });
    }
  });

  app.post('/api/voice/transcribe', requireActiveVerifiedAccount, chatLimiter, async (req, res) => {
    const rawAudio = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
    const rawLang = req.body?.language;
    const language =
      rawLang === 'en' || rawLang === 'auto' || rawLang === 'bn' ? rawLang : 'bn';

    if (!rawAudio || rawAudio.length > 8_000_000) {
      res.status(400).json({ error: 'Audio recording is missing or exceeds size limit.' });
      return;
    }

    const mimeMatch = /^(audio\/(?:webm|mp4|mpeg|mp3|ogg|wav|x-m4a))(?:\s*;.*)?$/i.exec(rawMime);
    if (!mimeMatch) {
      res.status(400).json({ error: 'Unsupported audio format for voice typing.' });
      return;
    }

    const convId = typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
    if (convId && req.identity) {
      const conv = storage.getConversationForOwner(convId, req.identity.ownerId, req.identity.ownerType);
      if (conv && (conv.supportState === 'WAITING_FOR_HUMAN' || conv.supportState === 'HUMAN_ACTIVE')) {
        res.status(409).json({
          error:
            'আপনার অনুরোধটি সাপোর্ট অফিসারদের কাছে পাঠানো হয়েছে। অফিসাররা উত্তর না দেওয়া পর্যন্ত ভয়েস টাইপিং সাময়িকভাবে বন্ধ রাখা হয়েছে—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন।',
        });
        return;
      }
    }

    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity?.user ?? null);
    const ownerKey = req.identity ? `${req.identity.ownerType}:${req.identity.ownerId}` : undefined;
    if (!allowSharedFallback && storage.getOperationalKeySummary(ownerKey, false).totalOperationalKeys === 0) {
      res.status(403).json({
        error:
          'ফ্রি স্টুডেন্ট প্ল্যানে ভয়েস টাইপিং ব্যবহার করতে উপরের "API Keys (5 + 5)" বাটনে আপনার নিজস্ব কমপক্ষে ১টি Gemini বা Groq API Key যুক্ত করুন। বর্তমানে কোনো শেয়ার্ড ফ্রি পুল কী সক্রিয় নেই।',
      });
      return;
    }

    const cleanBase64 = rawAudio.replace(/^data:audio\/[a-zA-Z0-9.+_-]+(?:;[^,]*)?;base64,/, '');
    try {
      const text = await transcribeVoiceAudio({
        audioBase64: cleanBase64,
        mimeType: mimeMatch[1].toLowerCase(),
        language,
        ownerId: req.identity?.ownerId,
        ownerType: req.identity?.ownerType,
        allowSharedFallback,
      });
      res.json({ text });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to transcribe voice recording.';
      res.status(503).json({ error: msg });
    }
  });

  // Real AI Image Generation Endpoint (Gemini Image Models + Per-User Daily Quota)
  app.post('/api/images/generate', requireActiveVerifiedAccount, chatLimiter, async (req, res) => {
    const ownerKey = req.identity ? `${req.identity.ownerType}:${req.identity.ownerId}` : undefined;
    const subjectId = ownerKey || 'guest:anonymous';
    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity?.user ?? null);

    const convId = typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
    if (convId && req.identity) {
      const conv = storage.getConversationForOwner(convId, req.identity.ownerId, req.identity.ownerType);
      if (conv && (conv.supportState === 'WAITING_FOR_HUMAN' || conv.supportState === 'HUMAN_ACTIVE')) {
        res.status(409).json({
          error:
            'আপনার অনুরোধটি সাপোর্ট অফিসারদের কাছে পাঠানো হয়েছে। অফিসাররা উত্তর না দেওয়া পর্যন্ত ছবি তৈরি সুবিধাটি সাময়িকভাবে বন্ধ রাখা হয়েছে—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন।',
        });
        return;
      }
    }

    const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (rawPrompt.length < 3 || rawPrompt.length > 2000) {
      res.status(400).json({
        error: 'ছবি তৈরির বর্ণনা (prompt) কমপক্ষে ৩ থেকে ২০০০ অক্ষরের মধ্যে দিন।',
      });
      return;
    }

    const rawRatio = req.body?.aspectRatio;
    const validRatios: SupportedImageAspectRatio[] = ['1:1', '3:4', '4:3', '9:16', '16:9'];
    const aspectRatio: SupportedImageAspectRatio = validRatios.includes(rawRatio)
      ? rawRatio
      : '1:1';
    const quality = req.body?.quality === 'hd' ? 'hd' : 'standard';

    let sourceImage: { mimeType: string; base64Data: string } | null = null;
    if (typeof req.body?.sourceImageDataUrl === 'string' && req.body.sourceImageDataUrl.trim()) {
      const rawDataUrl = req.body.sourceImageDataUrl.trim();
      if (rawDataUrl.length > 5_000_000) {
        res.status(400).json({ error: 'Reference image size exceeds 4.5 MB limit.' });
        return;
      }
      const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
        rawDataUrl
      );
      if (!match) {
        res.status(400).json({ error: 'Reference image must be a valid PNG, JPEG, or WebP image.' });
        return;
      }
      sourceImage = {
        mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
        base64Data: match[2].replace(/\s+/g, ''),
      };
    }

    const check = imageQuotaService.attemptReserveQuota(
      subjectId,
      ownerKey,
      allowSharedFallback
    );
    if (!check.ok) {
      res.status(check.statusCode).json({
        error: check.error,
        quota: check.quota,
      });
      return;
    }

    try {
      const generated = await generateGeminiImage({
        prompt: rawPrompt,
        aspectRatio,
        quality,
        sourceImage,
        ownerId: req.identity?.ownerId,
        ownerType: req.identity?.ownerType,
        allowSharedFallback,
      });

      res.json({
        ...generated,
        quota: imageQuotaService.getStatus(subjectId, ownerKey, allowSharedFallback),
      });
    } catch (err) {
      imageQuotaService.refundQuota(subjectId);
      const msg =
        err instanceof Error
          ? err.message
          : 'ছবি তৈরি করা যায়নি। অনুগ্রহ করে Gemini API Key ও prompt যাচাই করুন।';
      const isQuotaErr = /429|RESOURCE_EXHAUSTED|quota|rate limit|Paid\/Billing|কোটা/i.test(msg);
      res.status(isQuotaErr ? 429 : 503).json({
        error: msg,
        quota: imageQuotaService.getStatus(subjectId, ownerKey, allowSharedFallback),
      });
    }
  });

  // Conversations (Strictly scoped to current owner)
  app.get('/api/conversations', (req, res) => {
    const { ownerId, ownerType } = req.identity!;
    const conversations = storage.listConversations(ownerId, ownerType);
    res.json({ conversations });
  });

  app.post('/api/conversations', requireActiveVerifiedAccount, (req, res) => {
    const { ownerId, ownerType } = req.identity!;
    const settings = storage.getSystemSettings();
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model : settings.defaultModel;
    const model = isSupportedModel(requestedModel) ? requestedModel : settings.defaultModel;
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 140)
        : 'New Chat';

    const conversation = storage.createConversation({
      ownerId,
      ownerType,
      title,
      model,
    });
    res.status(201).json({ conversation });
  });

  app.get('/api/conversations/:id', (req, res) => {
    const { ownerId, ownerType } = req.identity!;
    const conversation = storage.getConversationForOwner(req.params.id, ownerId, ownerType);
    if (!conversation) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const messages = storage.listMessages(conversation.id);
    res.json({ conversation, messages });
  });

  app.patch('/api/conversations/:id', (req, res) => {
    const { ownerId, ownerType } = req.identity!;
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const model =
      typeof req.body?.model === 'string' && isSupportedModel(req.body.model)
        ? req.body.model
        : undefined;

    const updated = storage.updateConversation(req.params.id, ownerId, ownerType, { title, model });
    if (!updated) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: updated });
  });

  app.delete('/api/conversations/:id', (req, res) => {
    const { ownerId, ownerType } = req.identity!;
    const deleted = storage.deleteConversation(req.params.id, ownerId, ownerType);
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/conversations/:id/messages', (req, res) => {
    const { ownerId, ownerType } = req.identity!;
    const cleared = storage.clearConversationMessages(req.params.id, ownerId, ownerType);
    if (!cleared) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // Streaming Chat Endpoint (SSE)
  app.post('/api/conversations/:id/chat', requireActiveVerifiedAccount, chatLimiter, async (req, res) => {
    const { ownerId, ownerType } = req.identity!;
    const conversation = storage.getConversationForOwner(req.params.id, ownerId, ownerType);
    if (!conversation) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const regenerate = Boolean(req.body?.regenerate);
    const requestedModel =
      typeof req.body?.model === 'string' && isSupportedModel(req.body.model)
        ? req.body.model
        : conversation.model;

    const isConversationPaused =
      conversation.supportState === 'WAITING_FOR_HUMAN' ||
      conversation.supportState === 'HUMAN_ACTIVE';

    if (regenerate && isConversationPaused) {
      res.status(409).json({
        error:
          'আপনার অনুরোধটি ইতিমধ্যে আমাদের সাপোর্ট অফিসারদের কাছে পাঠানো হয়েছে। অফিসাররা খুব দ্রুত আপনার সাথে যোগাযোগ করবেন—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন।',
      });
      return;
    }

    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity?.user ?? null);
    const chatOwnerKey = `${ownerType}:${ownerId}`;
    const preCheckKeySummary = storage.getOperationalKeySummary(chatOwnerKey, allowSharedFallback);
    if (!isConversationPaused && !allowSharedFallback && preCheckKeySummary.totalOperationalKeys === 0) {
      res.status(403).json({
        error:
          'ফ্রি স্টুডেন্ট প্ল্যানে AI চ্যাট ব্যবহার করতে অনুগ্রহ করে উপরের "API Keys (5 + 5)" বাটনে আপনার নিজস্ব কমপক্ষে ১টি সক্রিয় Gemini বা Groq API Key যুক্ত করুন—অথবা Paid Student হিসেবে আপনার Order / Transaction ID ভেরিফাই করুন। বর্তমানে কোনো শেয়ার্ড ফ্রি পুল কী সক্রিয় নেই।',
      });
      return;
    }

    let userMessageRecord = null;
    if (!regenerate) {
      const content = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const rawAttachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
      const validAttachments: MessageAttachment[] = [];
      let attemptedImageCount = 0;

      for (const item of rawAttachments.slice(0, 3)) {
        if (item && item.kind === 'image') {
          attemptedImageCount += 1;
          const cleanMime =
            typeof item.mimeType === 'string'
              ? item.mimeType.split(';')[0].trim().toLowerCase()
              : '';
          const normalizedMime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
          if (
            /^image\/(png|jpeg|webp|gif|heic|heif|avif)$/i.test(normalizedMime) &&
            typeof item.dataUrl === 'string' &&
            item.dataUrl.startsWith('data:image/') &&
            item.dataUrl.length <= 7_000_000
          ) {
            validAttachments.push({
              kind: 'image',
              mimeType: normalizedMime,
              dataUrl: item.dataUrl.replace(/^data:image\/jpg;/i, 'data:image/jpeg;'),
              name: typeof item.name === 'string' ? item.name.slice(0, 120) : undefined,
            });
          }
        } else if (
          item &&
          item.kind === 'audio' &&
          typeof item.mimeType === 'string' &&
          /^audio\/(webm|ogg|mp4|mpeg|mp3|wav|aac|x-m4a)(\s*;.*)?$/i.test(item.mimeType) &&
          typeof item.dataUrl === 'string' &&
          item.dataUrl.startsWith('data:audio/') &&
          item.dataUrl.length <= 6_000_000
        ) {
          validAttachments.push({
            kind: 'audio',
            mimeType: item.mimeType.split(';')[0].trim(),
            dataUrl: item.dataUrl,
            name: typeof item.name === 'string' ? item.name.slice(0, 120) : undefined,
            durationSec:
              typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) && item.durationSec >= 0
                ? Math.min(600, Math.round(item.durationSec))
                : undefined,
          });
        }
      }

      const hasImageAttachment = validAttachments.some((a) => a.kind === 'image');
      const hasAudioAttachment = validAttachments.some((a) => a.kind === 'audio');

      if (attemptedImageCount > 0 && !hasImageAttachment) {
        res.status(400).json({
          error:
            'স্ক্রিনশটটি সঠিক ফরম্যাটে বা সাইজের মধ্যে পাওয়া যায়নি (সর্বোচ্চ ৫ MB, PNG/JPG/WebP)। অনুগ্রহ করে স্ক্রিনশটটি পুনরায় নির্বাচন করে পাঠান।',
        });
        return;
      }

      if (!content && validAttachments.length === 0) {
        res.status(400).json({ error: 'Message, voice clip, or screenshot attachment cannot be empty.' });
        return;
      }
      if (content.length > 24000) {
        res.status(400).json({ error: 'Message exceeds maximum allowed length (24,000 characters).' });
        return;
      }

      const effectiveTitleSource =
        content || (hasImageAttachment ? 'Screenshot Inspection' : 'ভয়েস মেসেজ');
      const storedContent =
        content || (hasImageAttachment ? 'Please inspect the attached screenshot and guide me.' : '');

      userMessageRecord = storage.addMessage({
        conversationId: conversation.id,
        role: 'user',
        senderType: 'student',
        content: storedContent,
        model: null,
        status: 'complete',
        attachments: validAttachments.length > 0 ? validAttachments : undefined,
      });

      if (conversation.title === 'New Chat' || conversation.title === 'New Conversation') {
        storage.updateConversation(conversation.id, ownerId, ownerType, {
          title: deriveConversationTitle(effectiveTitleSource),
          model: requestedModel,
        });
      } else if (requestedModel !== conversation.model) {
        storage.updateConversation(conversation.id, ownerId, ownerType, {
          model: requestedModel,
        });
      }

      // If conversation was previously marked RESOLVED, allow normal AI again cleanly
      if (conversation.supportState === 'RESOLVED') {
        storage.setConversationSupportState(conversation.id, 'AI_ACTIVE', 'chat');
      }

      // STRICT CONVERSATION-SCOPED PAUSE GUARD:
      // Save student follow-up / screenshot to history & admin queue WITHOUT generating automatic AI reply.
      if (isConversationPaused) {
        const firstImageAtt = validAttachments.find((a) => a.kind === 'image');
        try {
          storage.recordPausedStudentMessage({
            conversationId: conversation.id,
            latestStudentMessage: redactSensitiveText(
              content || (hasAudioAttachment ? 'ছাত্র একটি ভয়েস মেসেজ পাঠিয়েছেন।' : 'ছাত্র একটি নতুন screenshot পাঠিয়েছেন।')
            ),
            hasScreenshot: hasImageAttachment,
            latestScreenshotDataUrl: firstImageAtt?.dataUrl ?? null,
          });
          const studentDisplay = req.identity?.user
            ? `${req.identity.user.name} (${req.identity.user.email})`
            : `Guest Student (${ownerId.slice(0, 8)})`;
          emitAdminStudentActivity({
            activityKind: hasAudioAttachment
              ? 'voice_message'
              : hasImageAttachment
                ? 'file_share'
                : 'text_message',
            isCall: false,
            conversationId: conversation.id,
            studentLabel: studentDisplay,
            previewText:
              redactSensitiveText(content) ||
              (hasAudioAttachment
                ? 'শিক্ষার্থী একটি ভয়েস মেসেজ পাঠিয়েছেন'
                : 'শিক্ষার্থী একটি স্ক্রিনশট/ছবি পাঠিয়েছেন'),
          });
          broadcastToStaffLobby({
            type: 'lobby:queue_updated',
            queue: liveSupportStore.listQueueSessions(),
            officers: liveSupportStore.listOfficerAvailabilities(),
          });
        } catch (queueErr) {
          console.error('[SupportQueue] Failed to update paused ticket:', queueErr);
        }

        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();

        const updatedPausedConv = storage.getConversationForOwner(
          conversation.id,
          ownerId,
          ownerType
        );
        res.write(
          `event: meta\ndata: ${JSON.stringify({
            conversation: updatedPausedConv,
            userMessage: userMessageRecord,
            model: requestedModel,
          })}\n\n`
        );
        res.write(
          `event: done\ndata: ${JSON.stringify({
            message: null,
            paused: true,
            supportState: updatedPausedConv?.supportState ?? conversation.supportState,
            conversation: updatedPausedConv,
          })}\n\n`
        );
        res.end();
        return;
      }
    } else {
      const existingMsgs = storage.listMessages(conversation.id);
      const lastMsg = existingMsgs[existingMsgs.length - 1];
      if (lastMsg && lastMsg.role === 'assistant' && lastMsg.senderType !== 'officer') {
        storage.deleteMessageById(lastMsg.id, conversation.id);
      }
      const remaining = storage.listMessages(conversation.id);
      if (!remaining.some((m) => m.role === 'user')) {
        res.status(400).json({ error: 'No user message found to regenerate from.' });
        return;
      }
    }

    const prepStart = performance.now();
    const historyStart = performance.now();
    const history = storage.listRecentMessages(conversation.id, 24);
    const historyLoadMs = Math.round(performance.now() - historyStart);
    const settings = storage.getSystemSettings();
    const companyProfile = storage.getCompanyProfile();
    const courses = storage.listCourses(true);
    const softwareResources = storage.listSoftwareResources(true);
    const softwareStoreItems = storage.listSoftwareStoreItems(true);
    const softwareStorePayment = storage.getSoftwareStorePaymentSettings();
    const knowledge = storage.listKnowledge(true);
    const backendPrepMs = Math.round(performance.now() - prepStart);
    const provider = aiProviderRegistry.getDefaultProvider();

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const abortController = new AbortController();
    let clientDisconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        abortController.abort();
      }
    });

    const updatedConv = storage.getConversationForOwner(conversation.id, ownerId, ownerType);
    sendEvent('meta', {
      conversation: updatedConv,
      userMessage: userMessageRecord,
      model: requestedModel,
    });

    const latestUserMsg = [...history].reverse().find((m) => m.role === 'user');
    const latestUserText = latestUserMsg?.content || '';
    const isEnglish = isLikelyEnglishMessage(latestUserText);

    // Pre-stream conservative escalation check (explicit officer request, repeated failure, sensitive payment/account)
    if (!regenerate) {
      const preDecision = detectPreStreamEscalation(history, 'chat');
      if (preDecision.shouldEscalate) {
        try {
          const payload = await generateEscalationSummaryAndSuggestion({
            history,
            companyProfile,
            courses,
            decision: preDecision,
          });
          const latestShotMsg = [...history]
            .reverse()
            .find((m) => m.role === 'user' && (m.attachments ?? []).some((a) => a.kind === 'image'));
          const latestShotAtt = latestShotMsg?.attachments?.find((a) => a.kind === 'image');
          const latestHasAudio = (latestUserMsg?.attachments ?? []).some((a) => a.kind === 'audio');
          const ticket = storage.upsertEscalationTicket({
            conversationId: conversation.id,
            channel: 'chat',
            priority: payload.priority,
            requestType: 'human_support_request',
            reasonCode: preDecision.reasonCode,
            lastStudentMessageId: latestUserMsg?.id ?? null,
            notificationStatus: 'published',
            escalationReasonBn: payload.escalationReasonBn,
            summaryProblemBn: payload.summaryProblemBn,
            summaryAiTriedBn: payload.summaryAiTriedBn,
            summaryNeededBn: payload.summaryNeededBn,
            summaryNextStepBn: payload.summaryNextStepBn,
            suggestedReply: payload.suggestedReply,
            needsScreenshot: payload.needsScreenshot,
            hasScreenshot: Boolean(latestShotAtt),
            latestScreenshotDataUrl: latestShotAtt?.dataUrl ?? null,
            latestStudentMessage: redactSensitiveText(
              latestUserText || (latestHasAudio ? 'ছাত্র একটি ভয়েস মেসেজ পাঠিয়েছেন।' : '')
            ),
          });
          const structuredEvent = buildStructuredEscalationEvent({
            conversationId: conversation.id,
            reasonCode: preDecision.reasonCode,
            priority: ticket.priority,
            createdAt: ticket.escalatedAt,
          });
          storage.addSupportAuditLog({
            conversationId: conversation.id,
            ticketId: ticket.id,
            actorUserId: ownerId,
            actorName: ticket.studentLabel,
            actorRole: 'system_escalation',
            action:
              preDecision.reasonCode === 'student_requested_officer'
                ? 'student_requested_officer'
                : 'escalated_to_human',
            summary: `Chat escalation [${structuredEvent.type}] (${ticket.priority}): ${ticket.escalationReasonBn}`,
          });
          emitAdminStudentActivity({
            activityKind: 'support_ticket',
            isCall: false,
            conversationId: conversation.id,
            studentLabel: ticket.studentLabel,
            previewText: ticket.summaryProblemBn || ticket.latestStudentMessage || 'নতুন সাপোর্ট অনুরোধ',
          });
          broadcastToStaffLobby({
            type: 'lobby:queue_updated',
            queue: liveSupportStore.listQueueSessions(),
          });

          const notice = getStudentEscalationNotice(isEnglish);
          const savedNotice = storage.addMessage({
            conversationId: conversation.id,
            role: 'assistant',
            senderType: 'system',
            content: notice,
            model: null,
            status: 'complete',
          });
          sendEvent('chunk', { text: notice });
          if (!clientDisconnected) {
            sendEvent('done', {
              message: savedNotice,
              escalated: true,
              supportRequestId: ticket.id,
              conversation: storage.getConversationForOwner(conversation.id, ownerId, ownerType),
            });
          }
        } catch (escErr) {
          console.error('[SupportEscalation] Pre-stream escalation error:', escErr);
          const fallbackNotice = getSupportUnavailableNotice(isEnglish);
          sendEvent('chunk', { text: fallbackNotice });
          const savedFallback = storage.addMessage({
            conversationId: conversation.id,
            role: 'assistant',
            senderType: 'system',
            content: fallbackNotice,
            model: null,
            status: 'complete',
          });
          if (!clientDisconnected) {
            sendEvent('done', {
              message: savedFallback,
              escalated: false,
              escalationError: true,
              conversation: storage.getConversationForOwner(conversation.id, ownerId, ownerType),
            });
          }
        } finally {
          if (!res.writableEnded) res.end();
        }
        return;
      }
    }

    try {
      let pendingTokenBuf = '';
      const chatKeySummary = storage.getOperationalKeySummary(chatOwnerKey, allowSharedFallback);
      const result = await provider.streamChat({
        model: requestedModel,
        systemInstruction: settings.systemInstructions,
        companyProfile,
        courses,
        softwareResources,
        softwareStoreItems,
        softwareStorePayment,
        knowledge,
        history,
        ownerId,
        ownerType,
        allowSharedFallback,
        webSearchEnabled: settings.featureSettings.webSearch,
        websiteIntegrationEnabled: settings.featureSettings.websiteIntegration,
        studentKeySummary: {
          geminiFilled: chatKeySummary.studentGeminiConfigured,
          groqFilled: chatKeySummary.studentGroqConfigured,
          emptyCount: chatKeySummary.studentEmptySlotsCount,
          allFilled: chatKeySummary.studentAllSlotsFilled,
        },
        signal: abortController.signal,
        onChunk: (delta) => {
          pendingTokenBuf += delta;
          const markerIdx = pendingTokenBuf.indexOf('[[HB1_ESCALATE');
          if (markerIdx !== -1) {
            const safeBefore = pendingTokenBuf.slice(0, markerIdx);
            if (safeBefore) {
              sendEvent('chunk', { text: safeBefore });
            }
            pendingTokenBuf = pendingTokenBuf.slice(markerIdx);
            return;
          }
          // Hold back short trailing `[[` prefix in case token spans chunks
          const openBracket = pendingTokenBuf.lastIndexOf('[[');
          if (openBracket !== -1 && pendingTokenBuf.length - openBracket < 24) {
            const safePrefix = pendingTokenBuf.slice(0, openBracket);
            if (safePrefix) {
              sendEvent('chunk', { text: safePrefix });
            }
            pendingTokenBuf = pendingTokenBuf.slice(openBracket);
            return;
          }
          sendEvent('chunk', { text: pendingTokenBuf });
          pendingTokenBuf = '';
        },
      });

      if (pendingTokenBuf && !pendingTokenBuf.includes('[[HB1_ESCALATE')) {
        sendEvent('chunk', { text: pendingTokenBuf });
        pendingTokenBuf = '';
      }

      const modelEsc = extractModelEscalationSignal(result.fullText);
      let finalText = modelEsc.cleanText;
      const assistantPromisedOfficer = !result.aborted && detectAssistantPromisedOfficer(finalText);
      const shouldPostStreamEscalate = !result.aborted && (modelEsc.triggered || assistantPromisedOfficer);

      if (finalText.trim().length > 0 || result.aborted) {
        let escalatedNow = false;
        let supportRequestId: string | undefined;

        if (shouldPostStreamEscalate) {
          try {
            const refreshedHistory = storage.listRecentMessages(conversation.id, 24);
            const fallbackReasonCode = assistantPromisedOfficer
              ? 'student_requested_officer'
              : 'ai_flagged';
            const payload = await generateEscalationSummaryAndSuggestion({
              history: refreshedHistory,
              companyProfile,
              courses,
              decision: {
                shouldEscalate: true,
                priority: assistantPromisedOfficer ? 'urgent' : modelEsc.priority,
                reasonType: assistantPromisedOfficer ? 'explicit_human_request' : 'ai_flagged',
                reasonCode: fallbackReasonCode,
                reasonHintBn:
                  modelEsc.reasonHint ||
                  'AI কথোপকথনটি সরাসরি সাপোর্ট অফিসারের সহায়তার জন্য পাঠিয়েছে।',
                needsScreenshot: modelEsc.needsScreenshot,
              },
            });
            const latestShotMsg = [...refreshedHistory]
              .reverse()
              .find((m) => m.role === 'user' && (m.attachments ?? []).some((a) => a.kind === 'image'));
            const latestShotAtt = latestShotMsg?.attachments?.find((a) => a.kind === 'image');
            const latestHasAudio = (latestUserMsg?.attachments ?? []).some((a) => a.kind === 'audio');
            const ticket = storage.upsertEscalationTicket({
              conversationId: conversation.id,
              channel: 'chat',
              priority: payload.priority,
              requestType: 'human_support_request',
              reasonCode: fallbackReasonCode,
              lastStudentMessageId: latestUserMsg?.id ?? null,
              notificationStatus: 'published',
              escalationReasonBn: payload.escalationReasonBn,
              summaryProblemBn: payload.summaryProblemBn,
              summaryAiTriedBn: payload.summaryAiTriedBn,
              summaryNeededBn: payload.summaryNeededBn,
              summaryNextStepBn: payload.summaryNextStepBn,
              suggestedReply: payload.suggestedReply,
              needsScreenshot: payload.needsScreenshot,
              hasScreenshot: Boolean(latestShotAtt),
              latestScreenshotDataUrl: latestShotAtt?.dataUrl ?? null,
              latestStudentMessage: redactSensitiveText(
                latestUserText || (latestHasAudio ? 'ছাত্র একটি ভয়েস মেসেজ পাঠিয়েছেন।' : '')
              ),
            });
            const structuredEvent = buildStructuredEscalationEvent({
              conversationId: conversation.id,
              reasonCode: fallbackReasonCode,
              priority: ticket.priority,
              createdAt: ticket.escalatedAt,
            });
            storage.addSupportAuditLog({
              conversationId: conversation.id,
              ticketId: ticket.id,
              actorUserId: ownerId,
              actorName: ticket.studentLabel,
              actorRole: 'system_escalation',
              action: 'escalated_to_human',
              summary: `Post-stream escalation [${structuredEvent.type}] (${ticket.priority}): ${ticket.escalationReasonBn}`,
            });
            emitAdminStudentActivity({
              activityKind: 'support_ticket',
              isCall: false,
              conversationId: conversation.id,
              studentLabel: ticket.studentLabel,
              previewText: ticket.summaryProblemBn || ticket.latestStudentMessage || 'নতুন সাপোর্ট অনুরোধ',
            });
            broadcastToStaffLobby({
              type: 'lobby:queue_updated',
              queue: liveSupportStore.listQueueSessions(),
            });
            supportRequestId = ticket.id;
            escalatedNow = true;
          } catch (escErr) {
            console.error('[SupportEscalation] Post-stream escalation failed:', escErr);
            const failNotice = getSupportUnavailableNotice(isEnglish);
            finalText = `${finalText}\n\n${failNotice}`.trim();
            sendEvent('chunk', { text: `\n\n${failNotice}` });
          }
        }

        const savedAssistant = storage.addMessage({
          conversationId: conversation.id,
          role: 'assistant',
          senderType: 'ai',
          content: finalText || '[Generation stopped before output began]',
          model: requestedModel,
          status: result.aborted ? 'stopped' : 'complete',
          sources: result.sources.length > 0 ? result.sources : undefined,
        });

        const metrics = {
          historyLoadMs,
          backendPrepMs,
          ttftMs: result.ttftMs,
          totalMs: result.totalMs,
          thinkingLevel: result.thinkingLevel,
          model: requestedModel,
        };
        console.log('[ChatLatency]', JSON.stringify(metrics));

        if (!clientDisconnected) {
          sendEvent('done', {
            message: savedAssistant,
            aborted: result.aborted,
            escalated: escalatedNow,
            supportRequestId,
            conversation: storage.getConversationForOwner(conversation.id, ownerId, ownerType),
            metrics,
          });
        }
      } else {
        throw new Error('The AI model returned an empty response. Please try again.');
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to generate AI response.';
      if (!clientDisconnected) {
        sendEvent('error', { error: errorMessage });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Administrator Endpoints (Strict RBAC)
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    res.json({
      settings: storage.getSystemSettings(),
      knowledge: storage.listKnowledge(false),
      companyProfile: storage.getCompanyProfile(),
      courses: storage.listCourses(false),
      softwareResources: storage.listSoftwareResources(false),
      users: storage.listUsers(),
      verifiedStudents: storage.listVerifiedPurchases(),
      pendingPaidRequestsCount: storage.countPendingPaidVerificationRequests(),
      pendingStoreOrdersCount: storage.countPendingSoftwareStoreOrders(),
      analytics: storage.getAnalyticsSummary(),
      models: aiProviderRegistry.listAvailableModels(),
      capabilities: getCapabilityCatalog(),
    });
  });

  app.put('/api/admin/company-profile', requireAdmin, async (req, res) => {
    const {
      companyName,
      productName,
      companyDescription,
      projectCreatorName,
      founderOrRepresentative,
      projectDevelopmentInfo,
      contactPerson,
      contactPhone,
      contactEmail,
      contactAddress,
      logoUrl,
    } = req.body ?? {};

    const checkStr = (v: unknown, max: number) =>
      v === undefined || (typeof v === 'string' && v.length <= max);

    if (
      !checkStr(companyName, 140) ||
      !checkStr(productName, 160) ||
      !checkStr(companyDescription, 2000) ||
      !checkStr(projectCreatorName, 160) ||
      !checkStr(founderOrRepresentative, 160) ||
      !checkStr(projectDevelopmentInfo, 2000) ||
      !checkStr(contactPerson, 160) ||
      !checkStr(contactPhone, 80) ||
      !checkStr(contactEmail, 160) ||
      !checkStr(contactAddress, 240)
    ) {
      res.status(400).json({ error: 'One or more company profile fields exceed allowed length.' });
      return;
    }

    if (!isValidCompanyLogoUrl(logoUrl)) {
      res.status(400).json({
        error: 'Invalid company logo URL. Please provide a valid direct image link starting with https:// or http://.',
      });
      return;
    }

    let normalizedLogoUrl = typeof logoUrl === 'string' ? logoUrl.trim() : undefined;
    if (normalizedLogoUrl) {
      const driveNormalized = tryNormalizeGoogleDriveThumbnailUrl(normalizedLogoUrl);
      if (driveNormalized) {
        normalizedLogoUrl = driveNormalized;
      } else if (isBloggerPageUrl(normalizedLogoUrl)) {
        try {
          normalizedLogoUrl = await resolveBloggerLogoUrl(normalizedLogoUrl);
        } catch (err) {
          const message =
            err instanceof ThumbnailResolveError
              ? err.message
              : 'ব্লগার লিংক থেকে লোগোর ছবি আনা যায়নি। ছবির ওপর Right Click করে "Copy image address" লিংকটি পেস্ট করুন।';
          res.status(err instanceof ThumbnailResolveError ? err.status : 422).json({ error: message });
          return;
        }
      }
    }

    const updated = storage.updateCompanyProfile(
      {
        companyName,
        productName,
        companyDescription,
        projectCreatorName,
        founderOrRepresentative,
        projectDevelopmentInfo,
        contactPerson,
        contactPhone,
        contactEmail,
        contactAddress,
        logoUrl: normalizedLogoUrl,
      },
      req.identity!.user!.email
    );
    broadcastCatalogUpdated('company_profile');
    res.json({ companyProfile: updated });
  });

  app.get('/api/admin/website-sync', requireAdmin, (_req, res) => {
    res.json({ sync: getExternalWebsiteSyncStatus() });
  });

  app.post('/api/admin/website-sync', requireAdmin, async (_req, res) => {
    const result = await ensureFreshExternalWebsiteSync({
      featureEnabled: true,
      waitMs: 8000,
      force: true,
    });
    broadcastCatalogUpdated('website_sync');
    res.json({
      result,
      sync: getExternalWebsiteSyncStatus(),
    });
  });

  // Expandable Software, ZIP Packages, PDFs & Organization Tools (Admin)
  app.post('/api/admin/resources/inspect-file', requireAdmin, (req, res) => {
    const { fileName, base64Data } = req.body ?? {};
    if (typeof fileName !== 'string' || !fileName.trim()) {
      res.status(400).json({ error: 'File name is required.' });
      return;
    }
    if (typeof base64Data !== 'string' || !base64Data.trim() || base64Data.length > 8_000_000) {
      res.status(400).json({ error: 'Uploaded file payload is missing or exceeds 6 MB inspection limit.' });
      return;
    }
    try {
      const inspected = inspectUploadedResourceFile(fileName.trim(), base64Data);
      res.json({ inspected });
    } catch {
      res.status(400).json({ error: 'Unable to inspect the uploaded file format.' });
    }
  });

  app.post('/api/admin/resources', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 140) {
      res.status(400).json({ error: 'Resource name is required (max 140 characters).' });
      return;
    }
    if (typeof body.purpose !== 'string' || !body.purpose.trim() || body.purpose.trim().length > 2000) {
      res.status(400).json({ error: 'Purpose description is required (max 2,000 characters).' });
      return;
    }
    const category: SoftwareResourceCategory = SOFTWARE_RESOURCE_CATEGORIES.includes(body.category)
      ? body.category
      : 'organization_tool';

    const resource = storage.createSoftwareResource(
      {
        name: body.name,
        category,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
        purpose: body.purpose,
        instructions: typeof body.instructions === 'string' ? body.instructions : undefined,
        supportedEnvironment:
          typeof body.supportedEnvironment === 'string' ? body.supportedEnvironment : undefined,
        outputLocation: typeof body.outputLocation === 'string' ? body.outputLocation : undefined,
        troubleshooting: typeof body.troubleshooting === 'string' ? body.troubleshooting : undefined,
        fileStructure: typeof body.fileStructure === 'string' ? body.fileStructure : undefined,
        documentationRef:
          typeof body.documentationRef === 'string' ? body.documentationRef : undefined,
        isApproved: body.isApproved !== false,
      },
      req.identity!.user!.email
    );
    broadcastCatalogUpdated('software');
    res.status(201).json({ resource });
  });

  app.put('/api/admin/resources/:id', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    if (
      body.name !== undefined &&
      (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 140)
    ) {
      res.status(400).json({ error: 'Resource name must be 1-140 characters.' });
      return;
    }
    const category = SOFTWARE_RESOURCE_CATEGORIES.includes(body.category)
      ? (body.category as SoftwareResourceCategory)
      : undefined;

    const updated = storage.updateSoftwareResource(
      req.params.id,
      {
        name: typeof body.name === 'string' ? body.name : undefined,
        category,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
        purpose: typeof body.purpose === 'string' ? body.purpose : undefined,
        instructions: typeof body.instructions === 'string' ? body.instructions : undefined,
        supportedEnvironment:
          typeof body.supportedEnvironment === 'string' ? body.supportedEnvironment : undefined,
        outputLocation: typeof body.outputLocation === 'string' ? body.outputLocation : undefined,
        troubleshooting: typeof body.troubleshooting === 'string' ? body.troubleshooting : undefined,
        fileStructure: typeof body.fileStructure === 'string' ? body.fileStructure : undefined,
        documentationRef:
          typeof body.documentationRef === 'string' ? body.documentationRef : undefined,
        isApproved: typeof body.isApproved === 'boolean' ? body.isApproved : undefined,
      },
      req.identity!.user!.email
    );
    if (!updated) {
      res.status(404).json({ error: 'Software resource not found.' });
      return;
    }
    broadcastCatalogUpdated('software');
    res.json({ resource: updated });
  });

  app.delete('/api/admin/resources/:id', requireAdmin, (req, res) => {
    const deleted = storage.deleteSoftwareResource(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Software resource not found.' });
      return;
    }
    broadcastCatalogUpdated('software');
    res.json({ ok: true });
  });

  // Software Store Cards, Countdown & bKash Order Approval (Admin Only)
  app.get('/api/admin/software-store', requireAdmin, (req, res) => {
    const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
    const statusFilter: SoftwareStoreOrderStatus | 'all' =
      rawStatus === 'pending' || rawStatus === 'approved' || rawStatus === 'rejected'
        ? rawStatus
        : 'all';
    res.json({
      items: storage.listSoftwareStoreItems(false),
      orders: storage.listSoftwareStoreOrders(statusFilter),
      paymentSettings: storage.getSoftwareStorePaymentSettings(),
    });
  });

  app.put('/api/admin/software-store/settings', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    if (
      body.bkashNumber !== undefined &&
      (typeof body.bkashNumber !== 'string' ||
        body.bkashNumber.trim().length < 5 ||
        body.bkashNumber.trim().length > 40)
    ) {
      res.status(400).json({ error: 'বিকাশ নম্বর ৫-৪০ অক্ষরের মধ্যে হতে হবে।' });
      return;
    }
    if (
      body.bkashAccountType !== undefined &&
      body.bkashAccountType !== 'Personal' &&
      body.bkashAccountType !== 'Merchant' &&
      body.bkashAccountType !== 'Agent'
    ) {
      res.status(400).json({ error: 'বিকাশ অ্যাকাউন্ট টাইপ সঠিক নয়।' });
      return;
    }
    if (
      body.paymentNote !== undefined &&
      (typeof body.paymentNote !== 'string' || body.paymentNote.length > 500)
    ) {
      res.status(400).json({ error: 'পেমেন্ট নির্দেশনা ৫০০ অক্ষরের বেশি হতে পারবে না।' });
      return;
    }

    const paymentSettings = storage.updateSoftwareStorePaymentSettings({
      bkashNumber: typeof body.bkashNumber === 'string' ? body.bkashNumber : undefined,
      bkashAccountType: body.bkashAccountType,
      paymentNote: typeof body.paymentNote === 'string' ? body.paymentNote : undefined,
    });
    broadcastCatalogUpdated('software_store');
    res.json({ paymentSettings });
  });

  app.post('/api/admin/software-store/resolve-thumbnail', requireAdmin, async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'অনুগ্রহ করে থাম্বনেইল বা ফেসবুক পোস্টের লিংক দিন।' });
      return;
    }

    try {
      const resolved = await resolveFacebookOrDriveThumbnail(rawUrl);
      res.json(resolved);
    } catch (err) {
      if (err instanceof ThumbnailResolveError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(422).json({
        error: 'লিংক থেকে থাম্বনেইল আনা যায়নি। অনুগ্রহ করে সরাসরি ছবি আপলোড করুন অথবা অন্য লিংক দিন।',
      });
    }
  });

  app.post('/api/admin/software-store/test-download-link', requireAdmin, async (req, res) => {
    const downloadUrl =
      typeof req.body?.downloadUrl === 'string' ? req.body.downloadUrl.trim() : '';
    const title =
      typeof req.body?.title === 'string' ? req.body.title.trim() : 'software-download';
    if (!downloadUrl) {
      res.status(400).json({ error: 'অনুগ্রহ করে প্রথমে একটি ডাউনলোড লিংক দিন।' });
      return;
    }
    try {
      const probe = await probeUpstreamDownload(downloadUrl, title || 'software-download', {
        bypassCache: true,
      });
      res.json(probe);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'লিংকটি যাচাই করা যায়নি। অনুগ্রহ করে লিংক ও শেয়ারিং পারমিশন পরীক্ষা করুন।';
      res.status(422).json({ error: msg });
    }
  });

  app.post('/api/admin/software-store/items', requireAdmin, async (req, res) => {
    const body = req.body ?? {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    let thumbnailUrl = typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl.trim() : '';
    const downloadUrl = typeof body.downloadUrl === 'string' ? body.downloadUrl.trim() : '';

    if (!title || title.length > 160) {
      res.status(400).json({ error: 'সফটওয়্যারের টাইটেল ১-১৬০ অক্ষরের মধ্যে দিন।' });
      return;
    }
    if (!description || description.length > 2000) {
      res.status(400).json({ error: 'সফটওয়্যারের বর্ণনা ১-২০০০ অক্ষরের মধ্যে দিন।' });
      return;
    }
    if (!isValidStoreThumbnailUrl(thumbnailUrl)) {
      res.status(400).json({
        error: 'থাম্বনেইল অবশ্যই বৈধ PNG/JPEG/WebP ছবি অথবা http:// / https:// লিংক হতে হবে।',
      });
      return;
    }

    if (
      thumbnailUrl &&
      !thumbnailUrl.startsWith('data:') &&
      (isFacebookThumbnailCandidateUrl(thumbnailUrl) ||
        Boolean(tryNormalizeGoogleDriveThumbnailUrl(thumbnailUrl)))
    ) {
      try {
        const resolved = await resolveFacebookOrDriveThumbnail(thumbnailUrl);
        thumbnailUrl = resolved.thumbnailUrl;
      } catch (err) {
        const message =
          err instanceof ThumbnailResolveError
            ? err.message
            : 'ফেসবুক লিংক থেকে থাম্বনেইল আনা যায়নি।';
        res.status(err instanceof ThumbnailResolveError ? err.status : 422).json({ error: message });
        return;
      }
    }

    if (!isValidStoreDownloadUrl(downloadUrl)) {
      res.status(400).json({
        error: 'ডাউনলোড লিংক অবশ্যই বৈধ http:// বা https:// লিংক হতে হবে।',
      });
      return;
    }

    const regularPriceBdt = Number(body.regularPriceBdt ?? 0);
    const offerPriceBdt = Number(body.offerPriceBdt ?? 0);
    if (
      !Number.isFinite(regularPriceBdt) ||
      regularPriceBdt < 0 ||
      !Number.isFinite(offerPriceBdt) ||
      offerPriceBdt < 0
    ) {
      res.status(400).json({ error: 'মূল্য অবশ্যই ০ বা তার বেশি হতে হবে।' });
      return;
    }

    const parsedCountdown = normalizeOptionalIsoTimestamp(body.countdownEndAt);
    if (!parsedCountdown.ok) {
      res.status(400).json({ error: 'কাউন্টডাউন তারিখ ও সময় সঠিক নয়।' });
      return;
    }

    const item = storage.createSoftwareStoreItem(
      {
        title,
        description,
        thumbnailUrl,
        downloadUrl,
        regularPriceBdt,
        offerPriceBdt,
        countdownEndAt: parsedCountdown.value,
        countdownLabel:
          typeof body.countdownLabel === 'string' ? body.countdownLabel : undefined,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
        isActive: body.isActive !== false,
      },
      req.identity!.user!.email
    );
    broadcastCatalogUpdated('software_store');
    res.status(201).json({ item });
  });

  app.put('/api/admin/software-store/items/:id', requireAdmin, async (req, res) => {
    const body = req.body ?? {};
    if (
      body.title !== undefined &&
      (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 160)
    ) {
      res.status(400).json({ error: 'টাইটেল ১-১৬০ অক্ষরের মধ্যে হতে হবে।' });
      return;
    }
    if (
      body.description !== undefined &&
      (typeof body.description !== 'string' ||
        !body.description.trim() ||
        body.description.trim().length > 2000)
    ) {
      res.status(400).json({ error: 'বর্ণনা ১-২০০০ অক্ষরের মধ্যে হতে হবে।' });
      return;
    }
    let resolvedThumbnailUrl: string | undefined =
      typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl.trim() : undefined;
    if (body.thumbnailUrl !== undefined && !isValidStoreThumbnailUrl(body.thumbnailUrl)) {
      res.status(400).json({
        error: 'থাম্বনেইল অবশ্যই বৈধ PNG/JPEG/WebP ছবি অথবা http:// / https:// লিংক হতে হবে।',
      });
      return;
    }
    if (
      resolvedThumbnailUrl &&
      !resolvedThumbnailUrl.startsWith('data:') &&
      (isFacebookThumbnailCandidateUrl(resolvedThumbnailUrl) ||
        Boolean(tryNormalizeGoogleDriveThumbnailUrl(resolvedThumbnailUrl)))
    ) {
      try {
        const resolved = await resolveFacebookOrDriveThumbnail(resolvedThumbnailUrl);
        resolvedThumbnailUrl = resolved.thumbnailUrl;
      } catch (err) {
        const message =
          err instanceof ThumbnailResolveError
            ? err.message
            : 'ফেসবুক লিংক থেকে থাম্বনেইল আনা যায়নি।';
        res.status(err instanceof ThumbnailResolveError ? err.status : 422).json({ error: message });
        return;
      }
    }
    if (body.downloadUrl !== undefined && !isValidStoreDownloadUrl(body.downloadUrl)) {
      res.status(400).json({
        error: 'ডাউনলোড লিংক অবশ্যই বৈধ http:// বা https:// লিংক হতে হবে।',
      });
      return;
    }
    if (
      body.regularPriceBdt !== undefined &&
      (!Number.isFinite(Number(body.regularPriceBdt)) || Number(body.regularPriceBdt) < 0)
    ) {
      res.status(400).json({ error: 'রেগুলার মূল্য সঠিক নয়।' });
      return;
    }
    if (
      body.offerPriceBdt !== undefined &&
      (!Number.isFinite(Number(body.offerPriceBdt)) || Number(body.offerPriceBdt) < 0)
    ) {
      res.status(400).json({ error: 'অফার মূল্য সঠিক নয়।' });
      return;
    }

    let countdownEndAt: string | null | undefined = undefined;
    if (body.countdownEndAt !== undefined) {
      const parsed = normalizeOptionalIsoTimestamp(body.countdownEndAt);
      if (!parsed.ok) {
        res.status(400).json({ error: 'কাউন্টডাউন তারিখ ও সময় সঠিক নয়।' });
        return;
      }
      countdownEndAt = parsed.value;
    }

    const updated = storage.updateSoftwareStoreItem(
      req.params.id,
      {
        title: typeof body.title === 'string' ? body.title : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        thumbnailUrl: resolvedThumbnailUrl,
        downloadUrl: typeof body.downloadUrl === 'string' ? body.downloadUrl : undefined,
        regularPriceBdt:
          body.regularPriceBdt !== undefined ? Number(body.regularPriceBdt) : undefined,
        offerPriceBdt:
          body.offerPriceBdt !== undefined ? Number(body.offerPriceBdt) : undefined,
        countdownEndAt,
        countdownLabel:
          typeof body.countdownLabel === 'string' ? body.countdownLabel : undefined,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
        isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      },
      req.identity!.user!.email
    );
    if (!updated) {
      res.status(404).json({ error: 'সফটওয়্যার কার্ডটি পাওয়া যায়নি।' });
      return;
    }
    broadcastCatalogUpdated('software_store');
    res.json({ item: updated });
  });

  app.delete('/api/admin/software-store/items/:id', requireAdmin, (req, res) => {
    const deleted = storage.deleteSoftwareStoreItem(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'সফটওয়্যার কার্ডটি পাওয়া যায়নি।' });
      return;
    }
    broadcastCatalogUpdated('software_store');
    res.json({ ok: true });
  });

  app.post('/api/admin/software-store/orders/:id/approve', requireAdmin, (req, res) => {
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : '';
    const order = storage.reviewSoftwareStoreOrder(
      req.params.id,
      'approved',
      req.identity!.user!.email,
      adminNote
    );
    if (!order) {
      res.status(404).json({ error: 'অর্ডারটি পাওয়া যায়নি।' });
      return;
    }
    broadcastPendingRequestsUpdated();
    broadcastCatalogUpdated('software_store');
    res.json({ order });
  });

  app.post('/api/admin/software-store/orders/:id/reject', requireAdmin, (req, res) => {
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : '';
    const order = storage.reviewSoftwareStoreOrder(
      req.params.id,
      'rejected',
      req.identity!.user!.email,
      adminNote
    );
    if (!order) {
      res.status(404).json({ error: 'অর্ডারটি পাওয়া যায়নি।' });
      return;
    }
    broadcastPendingRequestsUpdated();
    broadcastCatalogUpdated('software_store');
    res.json({ order });
  });

  app.post('/api/admin/software-store/orders/:id/reset-device', requireAdmin, (req, res) => {
    const order = storage.resetSoftwareStoreOrderDeviceLock(req.params.id);
    if (!order) {
      res.status(404).json({ error: 'অর্ডারটি পাওয়া যায়নি।' });
      return;
    }
    storage.addSupportAuditLog({
      actorUserId: req.identity!.user!.id,
      actorName: req.identity!.user!.name,
      actorRole: 'super_admin',
      action: 'reset_software_order_device_lock',
      summary: `Reset device lock for Software Store order ${order.bkashTrxId} (${order.buyerEmail} - ${order.softwareTitle}).`,
    });
    broadcastPendingRequestsUpdated();
    broadcastCatalogUpdated('software_store');
    res.json({ order });
  });

  app.delete('/api/admin/software-store/orders/:id', requireAdmin, (req, res) => {
    const deleted = storage.deleteSoftwareStoreOrder(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'অর্ডারটি পাওয়া যায়নি।' });
      return;
    }
    broadcastPendingRequestsUpdated();
    broadcastCatalogUpdated('software_store');
    res.json({ ok: true });
  });

  app.post('/api/admin/courses', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 120) {
      res.status(400).json({ error: 'Course name is required (max 120 characters).' });
      return;
    }

    const course = storage.createCourse(
      {
        name: body.name,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
        introduction: typeof body.introduction === 'string' ? body.introduction : undefined,
        whatStudentsLearn:
          typeof body.whatStudentsLearn === 'string' ? body.whatStudentsLearn : undefined,
        initialTopics: typeof body.initialTopics === 'string' ? body.initialTopics : undefined,
        detailedSyllabus:
          typeof body.detailedSyllabus === 'string' ? body.detailedSyllabus : undefined,
        practicalProjects:
          typeof body.practicalProjects === 'string' ? body.practicalProjects : undefined,
        softwareAndTools:
          typeof body.softwareAndTools === 'string' ? body.softwareAndTools : undefined,
        beginnerRequirements:
          typeof body.beginnerRequirements === 'string' ? body.beginnerRequirements : undefined,
        learningOutcomes:
          typeof body.learningOutcomes === 'string' ? body.learningOutcomes : undefined,
        classStructure: typeof body.classStructure === 'string' ? body.classStructure : undefined,
        studentSupport: typeof body.studentSupport === 'string' ? body.studentSupport : undefined,
        faqs: typeof body.faqs === 'string' ? body.faqs : undefined,
        duration: typeof body.duration === 'string' ? body.duration : undefined,
        fee: typeof body.fee === 'string' ? body.fee : undefined,
        certificateInfo:
          typeof body.certificateInfo === 'string' ? body.certificateInfo : undefined,
        admissionRequirements:
          typeof body.admissionRequirements === 'string' ? body.admissionRequirements : undefined,
        classSchedule: typeof body.classSchedule === 'string' ? body.classSchedule : undefined,
        isApproved: body.isApproved !== false,
      },
      req.identity!.user!.email
    );
    broadcastCatalogUpdated('courses');
    res.status(201).json({ course });
  });

  app.put('/api/admin/courses/:id', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    if (
      body.name !== undefined &&
      (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 120)
    ) {
      res.status(400).json({ error: 'Course name must be 1-120 characters.' });
      return;
    }

    const updated = storage.updateCourse(
      req.params.id,
      {
        name: typeof body.name === 'string' ? body.name : undefined,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
        introduction: typeof body.introduction === 'string' ? body.introduction : undefined,
        whatStudentsLearn:
          typeof body.whatStudentsLearn === 'string' ? body.whatStudentsLearn : undefined,
        initialTopics: typeof body.initialTopics === 'string' ? body.initialTopics : undefined,
        detailedSyllabus:
          typeof body.detailedSyllabus === 'string' ? body.detailedSyllabus : undefined,
        practicalProjects:
          typeof body.practicalProjects === 'string' ? body.practicalProjects : undefined,
        softwareAndTools:
          typeof body.softwareAndTools === 'string' ? body.softwareAndTools : undefined,
        beginnerRequirements:
          typeof body.beginnerRequirements === 'string' ? body.beginnerRequirements : undefined,
        learningOutcomes:
          typeof body.learningOutcomes === 'string' ? body.learningOutcomes : undefined,
        classStructure: typeof body.classStructure === 'string' ? body.classStructure : undefined,
        studentSupport: typeof body.studentSupport === 'string' ? body.studentSupport : undefined,
        faqs: typeof body.faqs === 'string' ? body.faqs : undefined,
        duration: typeof body.duration === 'string' ? body.duration : undefined,
        fee: typeof body.fee === 'string' ? body.fee : undefined,
        certificateInfo:
          typeof body.certificateInfo === 'string' ? body.certificateInfo : undefined,
        admissionRequirements:
          typeof body.admissionRequirements === 'string' ? body.admissionRequirements : undefined,
        classSchedule: typeof body.classSchedule === 'string' ? body.classSchedule : undefined,
        isApproved: typeof body.isApproved === 'boolean' ? body.isApproved : undefined,
      },
      req.identity!.user!.email
    );
    if (!updated) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    broadcastCatalogUpdated('courses');
    res.json({ course: updated });
  });

  app.delete('/api/admin/courses/:id', requireAdmin, (req, res) => {
    const deleted = storage.deleteCourse(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    broadcastCatalogUpdated('courses');
    res.json({ ok: true });
  });

  app.post('/api/admin/knowledge', requireAdmin, (req, res) => {
    const { category, title, content, isVerified } = req.body ?? {};
    if (typeof category !== 'string' || !category.trim() || category.trim().length > 60) {
      res.status(400).json({ error: 'Category is required (max 60 characters).' });
      return;
    }
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
      res.status(400).json({ error: 'Title is required (max 120 characters).' });
      return;
    }
    if (typeof content !== 'string' || !content.trim() || content.trim().length > 4000) {
      res.status(400).json({ error: 'Content is required (max 4,000 characters).' });
      return;
    }

    const entry = storage.createKnowledge({
      category,
      title,
      content,
      isVerified: isVerified !== false,
      updatedBy: req.identity!.user!.email,
    });
    broadcastCatalogUpdated('knowledge');
    res.status(201).json({ entry });
  });

  app.put('/api/admin/knowledge/:id', requireAdmin, (req, res) => {
    const { category, title, content, isVerified } = req.body ?? {};
    if (category !== undefined && (typeof category !== 'string' || !category.trim() || category.trim().length > 60)) {
      res.status(400).json({ error: 'Invalid category.' });
      return;
    }
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.trim().length > 120)) {
      res.status(400).json({ error: 'Invalid title.' });
      return;
    }
    if (content !== undefined && (typeof content !== 'string' || !content.trim() || content.trim().length > 4000)) {
      res.status(400).json({ error: 'Invalid content.' });
      return;
    }

    const entry = storage.updateKnowledge(req.params.id, {
      category,
      title,
      content,
      isVerified: typeof isVerified === 'boolean' ? isVerified : undefined,
      updatedBy: req.identity!.user!.email,
    });
    if (!entry) {
      res.status(404).json({ error: 'Knowledge entry not found.' });
      return;
    }
    broadcastCatalogUpdated('knowledge');
    res.json({ entry });
  });

  app.delete('/api/admin/knowledge/:id', requireAdmin, (req, res) => {
    if (req.params.id === 'core-identity') {
      res.status(400).json({ error: 'Core company identity entry cannot be deleted; you may edit it instead.' });
      return;
    }
    const deleted = storage.deleteKnowledge(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Knowledge entry not found.' });
      return;
    }
    broadcastCatalogUpdated('knowledge');
    res.json({ ok: true });
  });

  app.put('/api/admin/settings', requireAdmin, (req, res) => {
    const {
      systemInstructions,
      defaultModel,
      defaultVoiceLanguage,
      maxRequestsPerMinute,
      dailyImageLimit,
      featureSettings,
    } = req.body ?? {};

    if (
      systemInstructions !== undefined &&
      (typeof systemInstructions !== 'string' || systemInstructions.trim().length < 10 || systemInstructions.length > 6000)
    ) {
      res.status(400).json({ error: 'System instructions must be between 10 and 6,000 characters.' });
      return;
    }

    if (defaultModel !== undefined && (typeof defaultModel !== 'string' || !isSupportedModel(defaultModel))) {
      res.status(400).json({ error: 'Invalid or unsupported default model.' });
      return;
    }

    if (
      defaultVoiceLanguage !== undefined &&
      defaultVoiceLanguage !== 'bn' &&
      defaultVoiceLanguage !== 'en' &&
      defaultVoiceLanguage !== 'auto'
    ) {
      res.status(400).json({ error: 'Invalid voice language preference.' });
      return;
    }

    const updated = storage.updateSystemSettings({
      systemInstructions,
      defaultModel,
      defaultVoiceLanguage,
      maxRequestsPerMinute:
        typeof maxRequestsPerMinute === 'number' ? maxRequestsPerMinute : undefined,
      dailyImageLimit: typeof dailyImageLimit === 'number' ? dailyImageLimit : undefined,
      featureSettings:
        featureSettings && typeof featureSettings === 'object' ? featureSettings : undefined,
    });

    res.json({ settings: updated });
  });

  app.patch('/api/admin/users/:id', requireAdmin, (req, res) => {
    const target = storage.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const {
      role,
      isActive,
      supportRole,
      studentTier,
      canResumeAi,
      canManageInvitations,
      designation,
      department,
    } = req.body ?? {};
    const nextRole = role === 'admin' || role === 'user' ? role : target.role;
    const nextActive = typeof isActive === 'boolean' ? isActive : target.isActive;
    const validSupportRoles: SupportStaffRole[] = ['none', 'admin', 'support_officer', 'viewer'];
    const nextSupportRole: SupportStaffRole | undefined =
      nextRole === 'admin'
        ? 'super_admin'
        : validSupportRoles.includes(supportRole)
          ? supportRole
          : undefined;
    const nextStudentTier: StudentTier | undefined =
      nextRole === 'admin' || (nextSupportRole && nextSupportRole !== 'none')
        ? 'paid'
        : studentTier === 'paid' || studentTier === 'free'
          ? studentTier
          : undefined;
    const nextCanResumeAi = typeof canResumeAi === 'boolean' ? canResumeAi : undefined;
    const nextCanManageInvitations =
      typeof canManageInvitations === 'boolean' ? canManageInvitations : undefined;
    const nextDesignation =
      typeof designation === 'string' ? designation.trim().slice(0, 100) : undefined;
    const nextDepartment =
      typeof department === 'string' ? department.trim().slice(0, 100) : undefined;

    if (target.id === req.identity!.user!.id && (nextRole !== 'admin' || !nextActive)) {
      res
        .status(400)
        .json({ error: 'You cannot demote or deactivate your own active administrator account.' });
      return;
    }

    if (target.role === 'admin' && (nextRole !== 'admin' || !nextActive) && storage.countAdmins() <= 1) {
      res.status(400).json({ error: 'At least one active administrator must remain configured.' });
      return;
    }

    const updated = storage.updateUser(req.params.id, {
      role: nextRole,
      supportRole: nextSupportRole,
      studentTier: nextStudentTier,
      verificationStatus:
        nextStudentTier !== undefined ? 'verified' : undefined,
      verificationNote:
        nextStudentTier !== undefined ? '' : undefined,
      designation: nextDesignation,
      department: nextDepartment,
      canResumeAi: nextCanResumeAi,
      canManageInvitations: nextCanManageInvitations,
      isActive: nextActive,
    });
    if (updated) {
      const action =
        target.isActive && !updated.isActive
          ? 'deactivated_staff_member'
          : !target.isActive && updated.isActive
            ? 'reactivated_staff_member'
            : studentTier && target.studentTier !== updated.studentTier
              ? 'updated_student_tier'
              : 'updated_staff_role';
      storage.addSupportAuditLog({
        actorUserId: req.identity!.user!.id,
        actorName: req.identity!.user!.name,
        actorRole: 'super_admin',
        action,
        summary: `Updated ${updated.name} (${updated.email}): tier=${updated.studentTier}, role=${updated.supportRole}, designation=${updated.designation || 'none'}, active=${updated.isActive}, canResumeAi=${updated.canResumeAi}, canManageInvitations=${updated.canManageInvitations}`,
      });
    }
    res.json({ user: updated });
  });

  app.post('/api/admin/users/:id/reset-device', requireAdmin, (req, res) => {
    const target = storage.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const updated = storage.resetUserDeviceLock(target.id);
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    storage.addSupportAuditLog({
      actorUserId: req.identity!.user!.id,
      actorName: req.identity!.user!.name,
      actorRole: 'super_admin',
      action: 'reset_user_device_lock',
      summary: `Reset device lock and cleared sessions for ${updated.name} (${updated.email}).`,
    });
    res.json({ user: updated });
  });

  app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
    const actor = req.identity!.user!;
    const target = storage.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.id === actor.id) {
      res.status(400).json({ error: 'You cannot delete your own active administrator account.' });
      return;
    }
    if (target.role === 'admin' && target.isActive && storage.countAdmins() <= 1) {
      res.status(400).json({ error: 'At least one active Super Admin account must remain.' });
      return;
    }

    const ok = storage.deleteUser(target.id);
    if (!ok) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: 'super_admin',
      action: 'deleted_user',
      summary: `${actor.name} removed user account ${target.name} (${target.email})`,
    });

    res.json({ ok: true, id: target.id });
  });

  // Super Admin Security & Recovery Settings
  app.get('/api/admin/security-status', requireAdmin, (_req, res) => {
    res.json({
      emailProvider: getEmailProviderStatus(),
      emailSettings: storage.getEmailDeliveryPublicSummary(),
      recovery: storage.getAdminRecoveryCodeStatus(),
    });
  });

  // Super Admin Cloud Persistence & Full Backup / Restore
  app.get('/api/admin/cloud-storage/status', requireAdmin, (_req, res) => {
    res.json(getCloudPersistenceStatus());
  });

  app.post('/api/admin/cloud-storage/sync-now', requireAdmin, async (_req, res) => {
    const statusBefore = getCloudPersistenceStatus();
    if (!statusBefore.enabled) {
      res.status(400).json({
        error:
          'ক্লাউড ডাটাবেজ এখনো যুক্ত করা হয়নি। Render-এর Environment সেকশনে DATABASE_URL যোগ করে রিস্টোর/রিডিপ্লয় করুন।',
      });
      return;
    }
    const ok = await syncDatabaseToCloudNow('manual-admin-sync', { force: true });
    const status = getCloudPersistenceStatus();
    if (!ok) {
      res.status(502).json({
        error: status.lastError
          ? `ক্লাউড সিঙ্ক ব্যর্থ হয়েছে: ${status.lastError}`
          : 'ক্লাউড সিঙ্ক করা যায়নি। DATABASE_URL ঠিক আছে কিনা যাচাই করুন।',
        status,
      });
      return;
    }
    res.json({ ok: true, status });
  });

  app.get('/api/admin/backup/export', requireAdmin, (_req, res) => {
    const backup = exportFullBackupJson();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `hb1-backup-${dateStamp}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(backup, null, 2));
  });

  app.post('/api/admin/backup/import', requireAdmin, async (req, res) => {
    try {
      const result = importFullBackupJson(req.body);
      broadcastCatalogUpdated('courses');
      broadcastCatalogUpdated('software');
      broadcastCatalogUpdated('knowledge');
      broadcastCatalogUpdated('company_profile');
      broadcastCatalogUpdated('software_store');
      broadcastCatalogUpdated('paid_verification');

      const cloud = getCloudPersistenceStatus();
      let cloudSynced = false;
      if (cloud.enabled) {
        cloudSynced = await syncDatabaseToCloudNow('backup-import', { force: true });
      }
      res.json({
        ok: true,
        ...result,
        cloudSynced,
        cloudStatus: getCloudPersistenceStatus(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ব্যাকআপ ফাইল রিস্টোর করা যায়নি।';
      res.status(400).json({ error: msg });
    }
  });

  app.put('/api/admin/email-settings', requireAdmin, authLimiter, (req, res) => {
    const actor = req.identity!.user!;
    const rawMode = typeof req.body?.mode === 'string' ? req.body.mode.trim() : 'none';
    const mode: EmailDeliveryMode =
      rawMode === 'gmail' || rawMode === 'smtp' || rawMode === 'resend' ? rawMode : 'none';

    const existing = storage.getEmailDeliveryConfigDecrypted();

    if (mode === 'gmail') {
      const gmailUser = typeof req.body?.gmailUser === 'string' ? req.body.gmailUser.trim() : '';
      const rawAppPass =
        typeof req.body?.gmailAppPassword === 'string'
          ? req.body.gmailAppPassword.replace(/\s+/g, '')
          : '';
      const fromEmail = typeof req.body?.fromEmail === 'string' ? req.body.fromEmail.trim() : '';

      if (!isValidEmail(gmailUser)) {
        res.status(400).json({ error: 'একটি সঠিক Gmail ঠিকানা লিখুন।' });
        return;
      }
      const effectiveSecret =
        rawAppPass || (existing.mode === 'gmail' ? existing.gmailAppPassword : '');
      if (effectiveSecret.length < 12 || effectiveSecret.length > 128) {
        res.status(400).json({
          error: 'Google Account থেকে তৈরি করা ১৬-অক্ষরের Gmail App Password লিখুন।',
        });
        return;
      }
      if (fromEmail && !isValidEmail(fromEmail)) {
        res.status(400).json({ error: 'প্রেরকের ইমেইল ঠিকানা সঠিক নয়।' });
        return;
      }

      const emailSettings = storage.setEmailDeliveryConfig(
        {
          mode: 'gmail',
          gmailUser,
          gmailAppPassword: rawAppPass || undefined,
          fromEmail: fromEmail || gmailUser,
        },
        actor.email
      );
      storage.addSupportAuditLog({
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: 'super_admin',
        action: 'updated_email_delivery_settings',
        summary: `${actor.name} configured Gmail OTP email delivery (${gmailUser})`,
      });
      res.json({
        ok: true,
        emailProvider: getEmailProviderStatus(),
        emailSettings,
      });
      return;
    }

    if (mode === 'smtp') {
      const smtpHost = typeof req.body?.smtpHost === 'string' ? req.body.smtpHost.trim() : '';
      const smtpPort = Number(req.body?.smtpPort || 587);
      const smtpSecure = Boolean(req.body?.smtpSecure);
      const smtpUser = typeof req.body?.smtpUser === 'string' ? req.body.smtpUser.trim() : '';
      const smtpPass = typeof req.body?.smtpPass === 'string' ? req.body.smtpPass.trim() : '';
      const fromEmail = typeof req.body?.fromEmail === 'string' ? req.body.fromEmail.trim() : '';

      if (!smtpHost || !/^[a-zA-Z0-9.-]{3,180}$/.test(smtpHost)) {
        res.status(400).json({ error: 'সঠিক SMTP Host লিখুন (যেমন smtp.gmail.com)।' });
        return;
      }
      if (!Number.isFinite(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
        res.status(400).json({ error: 'সঠিক SMTP Port লিখুন (যেমন 465 বা 587)।' });
        return;
      }
      if (!smtpUser || smtpUser.length > 180) {
        res.status(400).json({ error: 'সঠিক SMTP Username দিন।' });
        return;
      }
      const effectivePass = smtpPass || (existing.mode === 'smtp' ? existing.smtpPass : '');
      if (!effectivePass || effectivePass.length > 200) {
        res.status(400).json({ error: 'SMTP Password প্রদান করুন।' });
        return;
      }
      if (fromEmail && !isValidEmail(fromEmail)) {
        res.status(400).json({ error: 'প্রেরকের (From) ইমেইল ঠিকানা সঠিক নয়।' });
        return;
      }

      const emailSettings = storage.setEmailDeliveryConfig(
        {
          mode: 'smtp',
          smtpHost,
          smtpPort,
          smtpSecure,
          smtpUser,
          smtpPass: smtpPass || undefined,
          fromEmail: fromEmail || (isValidEmail(smtpUser) ? smtpUser : ''),
        },
        actor.email
      );
      storage.addSupportAuditLog({
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: 'super_admin',
        action: 'updated_email_delivery_settings',
        summary: `${actor.name} configured custom SMTP email delivery (${smtpHost}:${smtpPort})`,
      });
      res.json({
        ok: true,
        emailProvider: getEmailProviderStatus(),
        emailSettings,
      });
      return;
    }

    if (mode === 'resend') {
      const resendApiKey =
        typeof req.body?.resendApiKey === 'string' ? req.body.resendApiKey.trim() : '';
      const fromEmail = typeof req.body?.fromEmail === 'string' ? req.body.fromEmail.trim() : '';
      const effectiveKey =
        resendApiKey || (existing.mode === 'resend' ? existing.resendApiKey : '');
      if (!effectiveKey || effectiveKey.length < 10 || effectiveKey.length > 200) {
        res.status(400).json({ error: 'সঠিক Resend API Key প্রদান করুন।' });
        return;
      }
      if (fromEmail && !isValidEmail(fromEmail)) {
        res.status(400).json({ error: 'প্রেরকের (From) ইমেইল ঠিকানা সঠিক নয়।' });
        return;
      }

      const emailSettings = storage.setEmailDeliveryConfig(
        {
          mode: 'resend',
          resendApiKey: resendApiKey || undefined,
          fromEmail,
        },
        actor.email
      );
      storage.addSupportAuditLog({
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: 'super_admin',
        action: 'updated_email_delivery_settings',
        summary: `${actor.name} configured Resend API email delivery`,
      });
      res.json({
        ok: true,
        emailProvider: getEmailProviderStatus(),
        emailSettings,
      });
      return;
    }

    const emailSettings = storage.setEmailDeliveryConfig({ mode: 'none' }, actor.email);
    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: 'super_admin',
      action: 'cleared_email_delivery_settings',
      summary: `${actor.name} cleared custom dashboard email delivery configuration`,
    });
    res.json({
      ok: true,
      emailProvider: getEmailProviderStatus(),
      emailSettings,
    });
  });

  app.post('/api/admin/email-settings/test', requireAdmin, authLimiter, async (req, res) => {
    const actor = req.identity!.user!;
    const rawTarget = typeof req.body?.testEmail === 'string' ? req.body.testEmail.trim() : '';
    const targetEmail = rawTarget || actor.email;
    if (!isValidEmail(targetEmail)) {
      res.status(400).json({ error: 'টেস্ট ইমেইল পাঠানোর জন্য একটি সঠিক ইমেইল ঠিকানা লিখুন।' });
      return;
    }

    const result = await sendTestEmail({
      toEmail: targetEmail,
      companyProfile: storage.getCompanyProfile(),
    });
    if (!result.sent) {
      res.status(502).json({
        error: `ইমেইল পাঠানো যায়নি: ${result.sanitizedError || 'SMTP/Gmail তথ্য আবার যাচাই করুন।'}`,
      });
      return;
    }

    res.json({
      ok: true,
      message: `${targetEmail} ঠিকানায় টেস্ট ইমেইল সফলভাবে পাঠানো হয়েছে! ইনবক্স (বা Spam) চেক করুন।`,
    });
  });

  app.post('/api/admin/recovery-code', requireAdmin, authLimiter, (req, res) => {
    const actor = req.identity!.user!;
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const mode = req.body?.mode === 'custom' ? 'custom' : 'generate';
    const customCode =
      typeof req.body?.customCode === 'string' ? req.body.customCode.trim() : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'নিরাপত্তার জন্য আপনার বর্তমান অ্যাডমিন পাসওয়ার্ড দিন।' });
      return;
    }

    const adminRecord = storage.findUserById(actor.id);
    if (!adminRecord || !verifyPassword(currentPassword, adminRecord.passwordHash)) {
      res.status(401).json({ error: 'বর্তমান অ্যাডমিন পাসওয়ার্ডটি সঠিক নয়।' });
      return;
    }

    let plainCode = '';
    if (mode === 'custom') {
      if (customCode.length < 10 || customCode.length > 128) {
        res.status(400).json({
          error: 'কাস্টম মাস্টার রিকভারি কী কমপক্ষে ১০ অক্ষরের (সর্বোচ্চ ১২৮) হতে হবে।',
        });
        return;
      }
      plainCode = customCode;
    } else {
      plainCode = generateMasterRecoveryCode();
    }

    storage.setAdminRecoveryHash(hashPassword(plainCode), actor.email);
    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: 'super_admin',
      action: 'updated_admin_recovery_key',
      summary: `${actor.name} (${actor.email}) ${
        mode === 'custom' ? 'set a custom' : 'generated a new'
      } Admin Master Recovery Key`,
    });

    res.json({
      ok: true,
      recoveryCode: mode === 'generate' ? plainCode : undefined,
      status: storage.getAdminRecoveryCodeStatus(),
    });
  });

  // Paid Student Pending Approval Queue (Super Admin)
  app.get('/api/admin/paid-requests', requireAdmin, (req, res) => {
    const rawStatus = typeof req.query?.status === 'string' ? req.query.status : undefined;
    const statusFilter: PaidVerificationRequestStatus | undefined =
      rawStatus === 'pending' || rawStatus === 'approved' || rawStatus === 'rejected'
        ? rawStatus
        : undefined;
    res.json({
      requests: storage.listPaidVerificationRequests(statusFilter),
      pendingCount: storage.countPendingPaidVerificationRequests(),
    });
  });

  app.post('/api/admin/paid-requests/:id/approve', requireAdmin, (req, res) => {
    const actor = req.identity!.user!;
    const purchaseType: PurchaseVerificationType =
      req.body?.purchaseType === 'software' || req.body?.purchaseType === 'bundle'
        ? req.body.purchaseType
        : 'course';
    const productName = typeof req.body?.productName === 'string' ? req.body.productName : '';
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : '';

    try {
      const outcome = storage.reviewPaidVerificationRequest({
        requestId: req.params.id,
        decision: 'approved',
        reviewedBy: actor.email,
        adminNote,
        purchaseType,
        productName,
      });
      if (!outcome) {
        res.status(404).json({ error: 'Paid verification request not found.' });
        return;
      }
      storage.addSupportAuditLog({
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: 'super_admin',
        action: 'approved_paid_student_request',
        summary: `Approved Paid Student request for ${outcome.request.email} [Order/TrxID: ${outcome.request.orderId}]`,
      });
      broadcastPendingRequestsUpdated();
      broadcastCatalogUpdated('paid_verification');
      res.json({
        ...outcome,
        pendingCount: storage.countPendingPaidVerificationRequests(),
      });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Unable to approve paid verification request.',
      });
    }
  });

  app.post('/api/admin/paid-requests/:id/reject', requireAdmin, (req, res) => {
    const actor = req.identity!.user!;
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : '';

    const outcome = storage.reviewPaidVerificationRequest({
      requestId: req.params.id,
      decision: 'rejected',
      reviewedBy: actor.email,
      adminNote,
    });
    if (!outcome) {
      res.status(404).json({ error: 'Paid verification request not found.' });
      return;
    }
    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: 'super_admin',
      action: 'rejected_paid_student_request',
      summary: `Rejected Paid Student request for ${outcome.request.email} [Order/TrxID: ${outcome.request.orderId}]${adminNote ? ` (${adminNote})` : ''}`,
    });
    broadcastPendingRequestsUpdated();
    broadcastCatalogUpdated('paid_verification');
    res.json({
      ...outcome,
      pendingCount: storage.countPendingPaidVerificationRequests(),
    });
  });

  // Verified Course & Software Buyers CRUD (Super Admin)
  app.get('/api/admin/verified-students', requireAdmin, (req, res) => {
    const q = typeof req.query?.q === 'string' ? req.query.q : undefined;
    res.json({
      buyers: storage.listVerifiedPurchases(q),
      pendingCount: storage.countPendingPaidVerificationRequests(),
      webhookConfigured: Boolean(
        process.env.COURSE_WEBHOOK_SECRET && process.env.COURSE_WEBHOOK_SECRET.trim().length >= 16
      ),
      externalLookupConfigured: Boolean(process.env.STUDENT_VERIFICATION_API_URL?.trim()),
    });
  });

  app.post('/api/admin/verified-students', requireAdmin, (req, res) => {
    const { email, phone, fullName, purchaseType, productName, orderId, notes, isActive } =
      req.body ?? {};
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'Valid buyer email address is required.' });
      return;
    }
    const cleanOrderId = typeof orderId === 'string' ? orderId.trim() : '';
    if (!isValidOrderIdFormat(cleanOrderId)) {
      res.status(400).json({
        error: 'সঠিক Order / Transaction ID (কমপক্ষে ৪ অক্ষর, কোনো স্পেস ছাড়া) প্রদান করা আবশ্যক।',
      });
      return;
    }
    if (storage.isOrderIdClaimedByAnotherAccount({ orderId: cleanOrderId, email })) {
      res.status(409).json({
        error: 'এই Order / Transaction ID-টি ইতিমধ্যে অন্য একটি অ্যাকাউন্টের সাথে যুক্ত রয়েছে।',
      });
      return;
    }

    const pType: PurchaseVerificationType =
      purchaseType === 'software' || purchaseType === 'bundle' ? purchaseType : 'course';

    const buyer = storage.upsertVerifiedPurchase({
      email,
      phone: typeof phone === 'string' ? phone : '',
      fullName: typeof fullName === 'string' ? fullName : '',
      purchaseType: pType,
      productName: typeof productName === 'string' ? productName : '',
      orderId: cleanOrderId,
      source: 'manual',
      isActive: isActive !== false,
      verifiedBy: req.identity!.user!.email,
      notes: typeof notes === 'string' ? notes : '',
    });

    storage.addSupportAuditLog({
      actorUserId: req.identity!.user!.id,
      actorName: req.identity!.user!.name,
      actorRole: 'super_admin',
      action: 'added_verified_buyer',
      summary: `Verified ${buyer.purchaseType} purchase for ${buyer.email}${buyer.productName ? ` (${buyer.productName})` : ''} [Order: ${buyer.orderId}]`,
    });

    res.status(201).json({ buyer });
  });

  app.post('/api/admin/verified-students/bulk', requireAdmin, (req, res) => {
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    if (entries.length === 0) {
      res.status(400).json({ error: 'Provide at least one buyer record to import.' });
      return;
    }

    let imported = 0;
    let skipped = 0;

    for (const item of entries.slice(0, 500)) {
      if (!item || typeof item !== 'object') {
        skipped += 1;
        continue;
      }
      const email = typeof item.email === 'string' ? item.email.trim() : '';
      const rawOrderId = typeof item.orderId === 'string' ? item.orderId.trim() : '';
      if (
        !isValidEmail(email) ||
        !isValidOrderIdFormat(rawOrderId) ||
        storage.isOrderIdClaimedByAnotherAccount({ orderId: rawOrderId, email })
      ) {
        skipped += 1;
        continue;
      }
      const pType: PurchaseVerificationType =
        item.purchaseType === 'software' || item.purchaseType === 'bundle'
          ? item.purchaseType
          : 'course';
      storage.upsertVerifiedPurchase({
        email,
        fullName: typeof item.fullName === 'string' ? item.fullName : '',
        phone: typeof item.phone === 'string' ? item.phone : '',
        purchaseType: pType,
        productName: typeof item.productName === 'string' ? item.productName : '',
        orderId: rawOrderId,
        source: 'bulk_import',
        isActive: true,
        verifiedBy: req.identity!.user!.email,
        notes: typeof item.notes === 'string' ? item.notes : '',
      });
      imported += 1;
    }

    storage.addSupportAuditLog({
      actorUserId: req.identity!.user!.id,
      actorName: req.identity!.user!.name,
      actorRole: 'super_admin',
      action: 'bulk_imported_verified_buyers',
      summary: `Bulk imported ${imported} verified course/software buyers (skipped ${skipped}).`,
    });

    res.json({ imported, skipped, buyers: storage.listVerifiedPurchases() });
  });

  app.patch('/api/admin/verified-students/:id', requireAdmin, (req, res) => {
    const { phone, fullName, purchaseType, productName, orderId, isActive, notes } =
      req.body ?? {};
    if (orderId !== undefined && (typeof orderId !== 'string' || !isValidOrderIdFormat(orderId))) {
      res.status(400).json({ error: 'Order / Transaction ID cannot be blank or invalid.' });
      return;
    }
    const updated = storage.updateVerifiedPurchase(req.params.id, {
      phone: typeof phone === 'string' ? phone : undefined,
      fullName: typeof fullName === 'string' ? fullName : undefined,
      purchaseType:
        purchaseType === 'course' || purchaseType === 'software' || purchaseType === 'bundle'
          ? purchaseType
          : undefined,
      productName: typeof productName === 'string' ? productName : undefined,
      orderId: typeof orderId === 'string' ? orderId.trim() : undefined,
      isActive: typeof isActive === 'boolean' ? isActive : undefined,
      notes: typeof notes === 'string' ? notes : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Verified buyer record not found.' });
      return;
    }
    res.json({ buyer: updated });
  });

  app.delete('/api/admin/verified-students/:id', requireAdmin, (req, res) => {
    const ok = storage.deleteVerifiedPurchase(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Verified buyer record not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // Delegated Team & Staff Invitation Management Routes (Super Admin + Admin with canManageInvitations)
  app.get('/api/admin/invitations', requireTeamManager, (req, res) => {
    const actor = req.identity!.user!;
    const isSuper = isSuperAdminUser(actor);
    const allUsers = storage.listUsers();
    const staffUsers = allUsers.filter(
      (u) => u.supportRole !== 'none' || u.role === 'admin'
    );
    res.json({
      invitations: storage.listStaffInvitations(),
      staffUsers,
      emailProviderStatus: getEmailProviderStatus(),
      canManageHighRoles: isSuper,
    });
  });

  app.post('/api/admin/invitations', requireTeamManager, async (req, res) => {
    const actor = req.identity!.user!;
    const isSuper = isSuperAdminUser(actor);
    const body = req.body ?? {};

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const designation = typeof body.designation === 'string' ? body.designation.trim() : '';
    const department = typeof body.department === 'string' ? body.department.trim().slice(0, 100) : '';
    const shortNote = typeof body.shortNote === 'string' ? body.shortNote.trim().slice(0, 400) : '';
    const rawRole = body.assignedRole;
    const validRoles: Exclude<SupportStaffRole, 'none'>[] = [
      'super_admin',
      'admin',
      'support_officer',
      'viewer',
    ];
    if (!validRoles.includes(rawRole)) {
      res.status(400).json({ error: 'Please select a valid staff role.' });
      return;
    }
    const assignedRole = rawRole as Exclude<SupportStaffRole, 'none'>;

    if (!isSuper && (assignedRole === 'super_admin' || assignedRole === 'admin')) {
      res.status(403).json({
        error: 'Only Super Admin can invite Admin or Super Admin team members.',
      });
      return;
    }

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ error: 'Full Name must be between 2 and 100 characters.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid official email address.' });
      return;
    }
    if (designation.length < 2 || designation.length > 100) {
      res.status(400).json({ error: 'Designation (পদবী) is required (2-100 characters).' });
      return;
    }

    const parsedHours = Number(body.expiryHours ?? 48);
    const expiryHours = Number.isFinite(parsedHours)
      ? Math.max(1, Math.min(168, Math.round(parsedHours)))
      : 48;
    const expiresAt = new Date(Date.now() + expiryHours * 3600_000).toISOString();

    const canResumeAi =
      assignedRole === 'super_admin'
        ? true
        : assignedRole === 'viewer'
          ? false
          : body.canResumeAi !== false;
    const canManageInvitations =
      assignedRole === 'super_admin'
        ? true
        : assignedRole === 'admin'
          ? body.canManageInvitations !== false
          : false;

    // Duplicate user protection
    const existingUser = storage.findUserByEmail(email);
    if (existingUser) {
      if (!isSuper && (existingUser.role === 'admin' || existingUser.supportRole === 'admin')) {
        res.status(403).json({
          error: 'Only Super Admin can modify or re-onboard existing Admin accounts.',
        });
        return;
      }
      if (body.confirmExistingUserReonboard !== true) {
        res.status(409).json({
          duplicateUser: true,
          existingUser: toPublicUser(existingUser),
          error:
            'An account with this email already exists. Confirm whether you want to send a controlled re-onboarding invite or update their role directly.',
        });
        return;
      }
    }

    // Duplicate pending invitation protection
    const existingInvite = storage.findActivePendingInvitationByEmail(email);
    if (existingInvite) {
      if (body.overrideExisting !== true) {
        res.status(409).json({
          duplicateInvitation: true,
          existingInvitation: existingInvite,
          error:
            'An active invitation already exists for this email. Resend the existing invitation or confirm overriding it with a fresh link.',
        });
        return;
      }
      storage.cancelStaffInvitation(existingInvite.id);
    }

    const rawToken = generateInvitationSecret();
    const invitation = storage.createStaffInvitation({
      fullName,
      email,
      designation,
      assignedRole,
      department,
      shortNote,
      canResumeAi,
      canManageInvitations,
      tokenHash: hashInvitationSecret(rawToken),
      invitedByUserId: actor.id,
      invitedByName: actor.name,
      invitedByEmail: actor.email,
      expiryHours,
      expiresAt,
    });

    const inviteUrl = `${resolveAppOrigin(req)}/?invite=${encodeURIComponent(rawToken)}`;
    const emailResult = await sendStaffInvitationEmail({
      toEmail: email,
      fullName,
      designation,
      assignedRole,
      department,
      shortNote,
      invitedByName: actor.name,
      inviteUrl,
      expiresAt,
      companyProfile: storage.getCompanyProfile(),
    });

    const updatedInvite = storage.markInvitationDeliveryResult(invitation.id, {
      status: emailResult.sent ? 'PENDING' : 'RESEND_REQUIRED',
      deliveryStatus: emailResult.sent ? 'sent' : 'failed',
      deliveryError: emailResult.sent ? null : emailResult.sanitizedError || 'Email delivery failed.',
    });

    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: isSuper ? 'super_admin' : actor.supportRole,
      action: 'created_staff_invitation',
      summary: `${actor.name} invited ${fullName} (${email}) as ${designation} [role=${assignedRole}, delivery=${emailResult.sent ? 'sent' : 'RESEND_REQUIRED'}]`,
    });

    res.status(201).json({
      invitation: updatedInvite || invitation,
      emailSent: emailResult.sent,
      emailProviderStatus: getEmailProviderStatus(),
    });
  });

  app.post('/api/admin/invitations/:id/resend', requireTeamManager, async (req, res) => {
    const actor = req.identity!.user!;
    const isSuper = isSuperAdminUser(actor);
    const existing = storage.getInvitationById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    if (!isSuper && (existing.assignedRole === 'super_admin' || existing.assignedRole === 'admin')) {
      res.status(403).json({ error: 'Only Super Admin can resend Admin or Super Admin invitations.' });
      return;
    }
    if (existing.status === 'ACCEPTED' || existing.status === 'DEACTIVATED') {
      res.status(400).json({ error: 'Cannot resend an invitation that has already been accepted.' });
      return;
    }

    const parsedHours = Number(req.body?.expiryHours ?? existing.expiryHours ?? 48);
    const expiryHours = Number.isFinite(parsedHours)
      ? Math.max(1, Math.min(168, Math.round(parsedHours)))
      : 48;
    const newExpiresAt = new Date(Date.now() + expiryHours * 3600_000).toISOString();
    const rawToken = generateInvitationSecret();

    const rotated = storage.resendStaffInvitation(existing.id, {
      newTokenHash: hashInvitationSecret(rawToken),
      newExpiresAt,
      expiryHours,
      deliveryStatus: 'pending',
    });
    if (!rotated) {
      res.status(400).json({ error: 'Unable to resend this invitation.' });
      return;
    }

    const inviteUrl = `${resolveAppOrigin(req)}/?invite=${encodeURIComponent(rawToken)}`;
    const emailResult = await sendStaffInvitationEmail({
      toEmail: rotated.email,
      fullName: rotated.fullName,
      designation: rotated.designation,
      assignedRole: rotated.assignedRole,
      department: rotated.department,
      shortNote: rotated.shortNote,
      invitedByName: actor.name,
      inviteUrl,
      expiresAt: newExpiresAt,
      companyProfile: storage.getCompanyProfile(),
    });

    const finalInvite = storage.markInvitationDeliveryResult(rotated.id, {
      status: emailResult.sent ? 'PENDING' : 'RESEND_REQUIRED',
      deliveryStatus: emailResult.sent ? 'sent' : 'failed',
      deliveryError: emailResult.sent ? null : emailResult.sanitizedError || 'Email delivery failed.',
    });

    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: isSuper ? 'super_admin' : actor.supportRole,
      action: 'resent_staff_invitation',
      summary: `${actor.name} resent invitation to ${rotated.email} (previous link invalidated; delivery=${emailResult.sent ? 'sent' : 'RESEND_REQUIRED'})`,
    });

    res.json({
      invitation: finalInvite || rotated,
      emailSent: emailResult.sent,
      emailProviderStatus: getEmailProviderStatus(),
    });
  });

  app.post('/api/admin/invitations/:id/manual-link', requireAdmin, (req, res) => {
    const actor = req.identity!.user!;
    const existing = storage.getInvitationById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    if (existing.status === 'ACCEPTED' || existing.status === 'DEACTIVATED') {
      res.status(400).json({ error: 'Cannot issue a link for an already accepted invitation.' });
      return;
    }

    const parsedHours = Number(req.body?.expiryHours ?? existing.expiryHours ?? 48);
    const expiryHours = Number.isFinite(parsedHours)
      ? Math.max(1, Math.min(168, Math.round(parsedHours)))
      : 48;
    const newExpiresAt = new Date(Date.now() + expiryHours * 3600_000).toISOString();
    const rawToken = generateInvitationSecret();

    const rotated = storage.resendStaffInvitation(existing.id, {
      newTokenHash: hashInvitationSecret(rawToken),
      newExpiresAt,
      expiryHours,
      deliveryStatus: 'manual_link',
    });
    if (!rotated) {
      res.status(400).json({ error: 'Unable to issue one-time link for this invitation.' });
      return;
    }

    const oneTimeInviteUrl = `${resolveAppOrigin(req)}/?invite=${encodeURIComponent(rawToken)}`;

    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: 'super_admin',
      action: 'issued_manual_invite_link',
      summary: `${actor.name} generated a one-time onboarding link for ${rotated.email} (previous link invalidated)`,
    });

    res.json({
      invitation: rotated,
      oneTimeInviteUrl,
    });
  });

  app.post('/api/admin/invitations/:id/cancel', requireTeamManager, (req, res) => {
    const actor = req.identity!.user!;
    const isSuper = isSuperAdminUser(actor);
    const existing = storage.getInvitationById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    if (!isSuper && (existing.assignedRole === 'super_admin' || existing.assignedRole === 'admin')) {
      res.status(403).json({ error: 'Only Super Admin can cancel Admin or Super Admin invitations.' });
      return;
    }
    const cancelled = storage.cancelStaffInvitation(existing.id);
    if (!cancelled) {
      res.status(400).json({ error: 'Only pending, resend-required, or expired invitations can be cancelled.' });
      return;
    }

    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: isSuper ? 'super_admin' : actor.supportRole,
      action: 'cancelled_staff_invitation',
      summary: `${actor.name} cancelled invitation for ${cancelled.email}`,
    });

    res.json({ invitation: cancelled });
  });

  app.delete('/api/admin/invitations/:id', requireTeamManager, (req, res) => {
    const actor = req.identity!.user!;
    const isSuper = isSuperAdminUser(actor);
    const existing = storage.getInvitationById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    if (!isSuper && (existing.assignedRole === 'super_admin' || existing.assignedRole === 'admin')) {
      res.status(403).json({ error: 'Only Super Admin can remove Admin or Super Admin invitations.' });
      return;
    }
    const ok = storage.deleteStaffInvitation(existing.id);
    if (!ok) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }

    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: isSuper ? 'super_admin' : actor.supportRole,
      action: 'deleted_staff_invitation',
      summary: `${actor.name} removed invitation for ${existing.email}`,
    });

    res.json({ ok: true, id: existing.id });
  });

  app.patch('/api/admin/staff/:id', requireTeamManager, (req, res) => {
    const actor = req.identity!.user!;
    const isSuper = isSuperAdminUser(actor);
    const target = storage.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }

    if (
      !isSuper &&
      (target.role === 'admin' ||
        target.supportRole === 'super_admin' ||
        target.supportRole === 'admin')
    ) {
      res.status(403).json({ error: 'Only Super Admin can modify Admin or Super Admin members.' });
      return;
    }

    if (target.id === actor.id && req.body?.isActive === false) {
      res.status(400).json({ error: 'You cannot deactivate your own active account.' });
      return;
    }

    const body = req.body ?? {};
    const validSubRoles: SupportStaffRole[] = isSuper
      ? ['none', 'admin', 'support_officer', 'viewer']
      : ['none', 'support_officer', 'viewer'];

    const nextSupportRole: SupportStaffRole | undefined = validSubRoles.includes(body.supportRole)
      ? body.supportRole
      : undefined;

    if (target.role === 'admin' && (body.isActive === false || nextSupportRole) && storage.countAdmins() <= 1) {
      res.status(400).json({ error: 'At least one active Super Admin must remain configured.' });
      return;
    }

    const updated = storage.updateUser(target.id, {
      supportRole: target.role === 'admin' ? undefined : nextSupportRole,
      designation:
        typeof body.designation === 'string' ? body.designation.trim().slice(0, 100) : undefined,
      department:
        typeof body.department === 'string' ? body.department.trim().slice(0, 100) : undefined,
      canResumeAi: typeof body.canResumeAi === 'boolean' ? body.canResumeAi : undefined,
      canManageInvitations:
        isSuper && typeof body.canManageInvitations === 'boolean'
          ? body.canManageInvitations
          : undefined,
      isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
    });

    if (updated) {
      const action =
        target.isActive && !updated.isActive
          ? 'deactivated_staff_member'
          : !target.isActive && updated.isActive
            ? 'reactivated_staff_member'
            : 'updated_staff_member';
      storage.addSupportAuditLog({
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: isSuper ? 'super_admin' : actor.supportRole,
        action,
        summary: `${actor.name} updated staff member ${updated.name} (${updated.email}): role=${updated.supportRole}, designation=${updated.designation || 'none'}, active=${updated.isActive}`,
      });
    }

    res.json({ user: updated });
  });

  // Student Support Desk & Escalation Management Routes (Strict RBAC)
  app.get('/api/admin/support/summary', requireSupportViewer, (_req, res) => {
    const counts = storage.getSupportQueueCounts();
    const openTickets = storage.listSupportTickets({ filter: 'open_all' });
    res.json({
      counts,
      latestTicketAt: openTickets[0]?.updatedAt || null,
      latestTicketLabel: openTickets[0]?.studentLabel || null,
    });
  });

  app.get('/api/admin/support/queue', requireSupportViewer, (req, res) => {
    const filter = typeof req.query?.filter === 'string' ? req.query.filter : 'active';
    const q = typeof req.query?.q === 'string' ? req.query.q : '';
    const tickets = storage.listSupportTickets({ filter, q });
    const counts = storage.getSupportQueueCounts();
    const staff = storage
      .listUsers()
      .filter(
        (u) =>
          u.isActive &&
          (u.role === 'admin' ||
            u.supportRole === 'super_admin' ||
            u.supportRole === 'admin' ||
            u.supportRole === 'support_officer')
      )
      .map((u) => ({
        id: u.id,
        name: u.name,
        designation: u.designation || '',
        department: u.department || '',
        supportRole: u.supportRole,
      }));
    res.json({ tickets, counts, staff });
  });

  app.get('/api/admin/support/queue/:conversationId', requireSupportViewer, (req, res) => {
    const conversation = storage.getConversationById(req.params.conversationId);
    const ticket = storage.getSupportTicketByConversationId(req.params.conversationId);
    if (!conversation || !ticket) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    const messages = storage.listMessages(conversation.id);
    const internalNotes = storage.listSupportInternalNotes(conversation.id);
    const actor = req.identity!.user!;
    const actorRole = actor.role === 'admin' ? 'super_admin' : actor.supportRole;
    if (actorRole === 'super_admin' || actorRole === 'admin' || actorRole === 'support_officer') {
      storage.addSupportAuditLog({
        conversationId: conversation.id,
        ticketId: ticket.id,
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole,
        action: 'opened_ticket',
        summary: `${actor.name} opened support ticket for ${ticket.studentLabel}`,
      });
    }
    res.json({ ticket, conversation, messages, internalNotes });
  });

  app.post('/api/admin/support/queue/:conversationId/notes', requireSupportResponder, (req, res) => {
    const ticket = storage.getSupportTicketByConversationId(req.params.conversationId);
    if (!ticket) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content || content.length > 4000) {
      res.status(400).json({ error: 'Internal note content must be between 1 and 4,000 characters.' });
      return;
    }
    const actor = req.identity!.user!;
    const note = storage.addSupportInternalNote({
      conversationId: ticket.conversationId,
      authorUserId: actor.id,
      authorName: actor.name,
      authorDesignation: actor.designation || '',
      content: redactSensitiveText(content),
    });
    storage.addSupportAuditLog({
      conversationId: ticket.conversationId,
      ticketId: ticket.id,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role === 'admin' ? 'super_admin' : actor.supportRole,
      action: 'added_internal_note',
      summary: `${actor.name} added an internal staff note on ${ticket.studentLabel}'s ticket`,
    });
    res.status(201).json({
      note,
      internalNotes: storage.listSupportInternalNotes(ticket.conversationId),
    });
  });

  app.put('/api/admin/support/queue/:conversationId/draft', requireSupportResponder, (req, res) => {
    const draftReply = typeof req.body?.draftReply === 'string' ? req.body.draftReply : '';
    if (draftReply.length > 10000) {
      res.status(400).json({ error: 'Draft reply is too long.' });
      return;
    }
    const ticket = storage.saveSupportDraft(req.params.conversationId, draftReply);
    if (!ticket) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    const actor = req.identity!.user!;
    storage.addSupportAuditLog({
      conversationId: req.params.conversationId,
      ticketId: ticket.id,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role === 'admin' ? 'super_admin' : actor.supportRole,
      action: 'saved_draft',
      summary: `${actor.name} saved a reply draft (AI state unchanged)`,
    });
    res.json({ ticket });
  });

  app.post('/api/admin/support/queue/:conversationId/reply', requireSupportResponder, (req, res) => {
    const conversation = storage.getConversationById(req.params.conversationId);
    const existingTicket = storage.getSupportTicketByConversationId(req.params.conversationId);
    if (!conversation || !existingTicket) {
      res.status(404).json({ error: 'Support conversation not found.' });
      return;
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const confirmPauseAi = req.body?.confirmPauseAi === true;
    const forceOverwrite = req.body?.forceOverwrite === true;
    const expectedLastOfficerReplyAt = req.body?.expectedLastOfficerReplyAt;
    const mode = req.body?.mode === 'suggested' ? 'suggested' : req.body?.mode === 'edited' ? 'edited' : 'custom';

    const rawAttachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
    const attachments: MessageAttachment[] = [];
    for (const item of rawAttachments.slice(0, 2)) {
      if (
        item &&
        item.kind === 'audio' &&
        typeof item.dataUrl === 'string' &&
        item.dataUrl.startsWith('data:audio/') &&
        item.dataUrl.length <= 8_500_000
      ) {
        const cleanMime =
          (typeof item.mimeType === 'string' ? item.mimeType : 'audio/webm')
            .split(';')[0]
            .trim()
            .toLowerCase() || 'audio/webm';
        attachments.push({
          kind: 'audio',
          mimeType: cleanMime,
          dataUrl: item.dataUrl,
          name: typeof item.name === 'string' ? item.name.slice(0, 80) : 'voice-reply.webm',
          durationSec:
            typeof item.durationSec === 'number' && Number.isFinite(item.durationSec)
              ? Math.max(0, Math.min(600, Math.round(item.durationSec)))
              : undefined,
        });
      }
    }

    if (!confirmPauseAi) {
      res.status(400).json({ error: 'Confirmation is required before sending an official human reply.' });
      return;
    }
    if ((!rawText && attachments.length === 0) || rawText.length > 12000) {
      res.status(400).json({ error: 'Reply message or audio cannot be empty or exceed 12,000 characters.' });
      return;
    }

    if (
      expectedLastOfficerReplyAt !== undefined &&
      !forceOverwrite &&
      (existingTicket.lastOfficerReplyAt ?? null) !== (expectedLastOfficerReplyAt ?? null)
    ) {
      res.status(409).json({
        conflict: true,
        latestTicket: existingTicket,
        error:
          'Another officer sent a reply while you were composing. Please review the latest thread or confirm sending.',
      });
      return;
    }

    const actor = req.identity!.user!;
    const designationLabel =
      actor.designation?.trim() ||
      (actor.role === 'admin' || actor.supportRole === 'admin'
        ? 'Official Student Support Team'
        : 'Student Support Officer');
    const { message, ticket } = storage.sendOfficerReply({
      conversationId: conversation.id,
      officerUserId: actor.id,
      officerName: actor.name,
      officerRoleLabel: designationLabel,
      officerDesignation: designationLabel,
      content: rawText ? redactSensitiveText(rawText) : '',
      attachments: attachments.length > 0 ? attachments : undefined,
    });

    storage.addSupportAuditLog({
      conversationId: conversation.id,
      ticketId: existingTicket.id,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role === 'admin' ? 'super_admin' : actor.supportRole,
      action: mode === 'suggested' ? 'used_suggested_reply' : 'sent_human_reply',
      summary: `${actor.name} (${designationLabel}) sent an official ${mode} reply to ${existingTicket.studentLabel} (AI paused -> HUMAN_ACTIVE)`,
    });

    emitStudentAdminSignal({
      ownerType: conversation.ownerType,
      ownerId: conversation.ownerId,
      signalKind: attachments.length > 0 ? 'voice_message' : 'text_message',
      conversationId: conversation.id,
      senderName: actor.name,
      previewText:
        attachments.length > 0
          ? 'সাপোর্ট অফিসার একটি ভয়েস বার্তা পাঠিয়েছেন'
          : message.content || 'সাপোর্ট অফিসারের নতুন উত্তর',
    });

    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({
      message,
      ticket,
      conversation: storage.getConversationById(conversation.id),
    });
  });

  app.delete('/api/admin/support/queue/:conversationId', requireSupportResponder, (req, res) => {
    const actor = req.identity!.user!;
    const removed = storage.deleteSupportTicket(req.params.conversationId);
    if (!removed) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }

    storage.addSupportAuditLog({
      conversationId: removed.conversationId,
      ticketId: removed.id,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role === 'admin' ? 'super_admin' : actor.supportRole,
      action: 'deleted_support_ticket',
      summary: `${actor.name} removed support ticket for ${removed.studentLabel}`,
    });

    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({ ok: true, conversationId: removed.conversationId });
  });

  app.patch('/api/admin/support/queue/:conversationId', requireSupportResponder, (req, res) => {
    const body = req.body ?? {};
    const validPriority: SupportPriority[] = ['urgent', 'normal', 'low'];
    const validStatus: SupportQueueStatus[] = [
      'new',
      'waiting_reply',
      'in_progress',
      'waiting_screenshot',
      'resolved',
    ];

    const priority = validPriority.includes(body.priority) ? (body.priority as SupportPriority) : undefined;
    const queueStatus = validStatus.includes(body.queueStatus)
      ? (body.queueStatus as SupportQueueStatus)
      : undefined;

    let assignedOfficerId: string | null | undefined;
    let assignedOfficerName: string | null | undefined;
    let assignedOfficerDesignation: string | null | undefined;
    if (body.assignedOfficerId === null || body.assignedOfficerId === '') {
      assignedOfficerId = null;
      assignedOfficerName = null;
      assignedOfficerDesignation = null;
    } else if (typeof body.assignedOfficerId === 'string') {
      const targetUser = storage.findUserById(body.assignedOfficerId);
      if (!targetUser || !isAssignableResponder(targetUser)) {
        res.status(400).json({
          error: 'Only active Admin, Super Admin, or Support Officer accounts can be assigned to tickets.',
        });
        return;
      }
      assignedOfficerId = targetUser.id;
      assignedOfficerName = targetUser.name;
      assignedOfficerDesignation = targetUser.designation || null;
    }

    let supportingOfficers: SupportingOfficerRef[] | undefined;
    if (Array.isArray(body.supportingOfficerIds)) {
      supportingOfficers = [];
      const seen = new Set<string>();
      for (const rawId of body.supportingOfficerIds.slice(0, 10)) {
        if (typeof rawId !== 'string' || !rawId || seen.has(rawId)) continue;
        const supUser = storage.findUserById(rawId);
        if (!supUser || !isAssignableResponder(supUser)) {
          res.status(400).json({
            error: 'Supporting officers must be active responder accounts.',
          });
          return;
        }
        seen.add(supUser.id);
        supportingOfficers.push({
          id: supUser.id,
          name: supUser.name,
          designation: supUser.designation || 'Support Officer',
        });
      }
    }

    const updated = storage.updateSupportTicketMeta(req.params.conversationId, {
      priority,
      queueStatus,
      assignedOfficerId,
      assignedOfficerName,
      assignedOfficerDesignation,
      supportingOfficers,
      needsScreenshot: typeof body.needsScreenshot === 'boolean' ? body.needsScreenshot : undefined,
      markResolved: body.markResolved === true,
    });
    if (!updated) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }

    const actor = req.identity!.user!;
    const actionName =
      body.markResolved === true
        ? 'marked_resolved'
        : body.actionType === 'take_request'
          ? 'took_request'
          : body.actionType === 'mark_waiting_student'
            ? 'marked_waiting_student'
            : 'updated_ticket';
    storage.addSupportAuditLog({
      conversationId: req.params.conversationId,
      ticketId: updated.id,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role === 'admin' ? 'super_admin' : actor.supportRole,
      action: actionName,
      summary:
        body.markResolved === true
          ? `${actor.name} marked support ticket as resolved`
          : body.actionType === 'take_request'
            ? `${actor.name} took ownership of support request for ${updated.studentLabel}`
            : body.actionType === 'mark_waiting_student'
              ? `${actor.name} marked support request as waiting for student`
              : `${actor.name} updated ticket (priority=${updated.priority}, status=${updated.queueStatus}, lead=${updated.assignedOfficerName || 'unassigned'}, supporting=${(updated.supportingOfficers || []).length})`,
    });

    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({
      ticket: updated,
      conversation: storage.getConversationById(req.params.conversationId),
    });
  });

  app.post('/api/admin/support/queue/:conversationId/resume', requireSupportResponder, (req, res) => {
    const actor = req.identity!.user!;
    if (actor.role !== 'admin' && !actor.canResumeAi) {
      res.status(403).json({
        error: 'You do not have permission to resume AI for conversations. Contact Super Admin.',
      });
      return;
    }

    const ticket = storage.getSupportTicketByConversationId(req.params.conversationId);
    const conversation = storage.getConversationById(req.params.conversationId);
    if (!ticket || !conversation) {
      res.status(404).json({ error: 'Support conversation not found.' });
      return;
    }

    const force = req.body?.force === true;
    const hasUnread = ticket.unreadStudentMessages > 0;
    const hasDraft = Boolean(ticket.draftReply && ticket.draftReply.trim().length > 0);
    if (!force && (hasUnread || hasDraft)) {
      res.status(409).json({
        needsConfirmation: true,
        unreadStudentMessages: ticket.unreadStudentMessages,
        hasDraft,
        reason: hasUnread && hasDraft
          ? 'ছাত্রের নতুন না পড়া বার্তা এবং একটি অসম্পূর্ণ draft রয়েছে।'
          : hasUnread
            ? `ছাত্রের ${ticket.unreadStudentMessages}টি নতুন বার্তা এখনো দেখা বা উত্তর দেওয়া হয়নি।`
            : 'আপনার একটি অসম্পূর্ণ draft লেখা রয়েছে যা পাঠানো হয়নি।',
      });
      return;
    }

    const updatedTicket = storage.resumeConversationAi({
      conversationId: conversation.id,
      officerName: actor.name,
    });

    storage.addSupportAuditLog({
      conversationId: conversation.id,
      ticketId: ticket.id,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role === 'admin' ? 'super_admin' : actor.supportRole,
      action: 'resumed_ai',
      summary: `${actor.name} resumed AI support for ${ticket.studentLabel}`,
    });

    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({
      ticket: updatedTicket,
      conversation: storage.getConversationById(conversation.id),
    });
  });

  app.post(
    '/api/admin/support/queue/:conversationId/simplify-reply',
    requireSupportResponder,
    async (req, res) => {
      const ticket = storage.getSupportTicketByConversationId(req.params.conversationId);
      if (!ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 8000) {
        res.status(400).json({ error: 'Draft text is required to simplify.' });
        return;
      }
      try {
        const simplified = await simplifyReplyForAdmin({
          draftText: text,
          studentContext: ticket.summaryProblemBn,
        });
        res.json({ simplifiedText: simplified });
      } catch {
        res.status(503).json({
          error: 'এই মুহূর্তে উত্তরটি সহজ করা যায়নি। অনুগ্রহ করে নিজে সহজ করে লিখুন অথবা আবার চেষ্টা করুন।',
        });
      }
    }
  );

  app.post(
    '/api/admin/support/queue/:conversationId/assistant',
    requireSupportResponder,
    async (req, res) => {
      const ticket = storage.getSupportTicketByConversationId(req.params.conversationId);
      if (!ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      if (!prompt || prompt.length > 4000) {
        res.status(400).json({ error: 'Question for private support assistant is required.' });
        return;
      }
      try {
        const messages = storage.listRecentMessages(req.params.conversationId, 20);
        const answer = await askPrivateSupportHelper({
          ticket,
          messages,
          prompt,
          companyProfile: storage.getCompanyProfile(),
          courses: storage.listCourses(true),
        });
        res.json({ answer });
      } catch {
        res.status(503).json({
          error: 'প্রাইভেট সাপোর্ট হেল্পার এই মুহূর্তে সাড়া দিতে পারছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।',
        });
      }
    }
  );

  app.get('/api/admin/support/audit', requireAdmin, (req, res) => {
    const rawLimit = Number(req.query?.limit || 100);
    const logs = storage.listSupportAuditLogs(Number.isFinite(rawLimit) ? rawLimit : 100);
    res.json({ logs });
  });

  // ==========================================================
  // MULTI-SLOT API KEY POOL ROUTES (Student 5+5, Admin 15+15)
  // Raw keys are NEVER returned in responses (masked only).
  // ==========================================================
  const parseProvider = (val: unknown): ApiKeyProvider | null =>
    val === 'gemini' || val === 'groq' ? val : null;

  const parseSlotIndex = (val: unknown, maxSlots: number): number | null => {
    const num = Number(val);
    if (!Number.isInteger(num) || num < 1 || num > maxSlots) return null;
    return num;
  };

  app.get('/api/student/api-keys', (req, res) => {
    if (!req.identity) {
      res.status(401).json({ error: 'Identity required.' });
      return;
    }
    const ownerKey = `${req.identity.ownerType}:${req.identity.ownerId}`;
    if (!storage.isValidApiKeyOwnerKey('student', ownerKey)) {
      res.status(403).json({ error: 'Invalid API key owner identity.' });
      return;
    }
    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity.user);
    res.json(storage.getApiKeyPoolSnapshot('student', ownerKey, 5, allowSharedFallback));
  });

  app.put('/api/student/api-keys', (req, res) => {
    if (!req.identity) {
      res.status(401).json({ error: 'Identity required.' });
      return;
    }
    const provider = parseProvider(req.body?.provider);
    const slotIndex = parseSlotIndex(req.body?.slotIndex, 5);
    if (!provider || !slotIndex) {
      res.status(400).json({ error: 'Invalid provider or slot index (1-5).' });
      return;
    }
    const rawKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : undefined;
    if (rawKey !== undefined && (rawKey.length < 8 || rawKey.length > 300)) {
      res.status(400).json({ error: 'API key length must be between 8 and 300 characters.' });
      return;
    }
    const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : undefined;
    const isEnabled = typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : undefined;
    const ownerKey = `${req.identity.ownerType}:${req.identity.ownerId}`;
    if (!storage.isValidApiKeyOwnerKey('student', ownerKey)) {
      res.status(403).json({ error: 'Invalid API key owner identity.' });
      return;
    }
    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity.user);

    try {
      const snapshot = storage.upsertApiKeySlot({
        scope: 'student',
        ownerKey,
        provider,
        slotIndex,
        apiKey: rawKey,
        label,
        isEnabled,
        maxPerProvider: 5,
        includeAdminPool: allowSharedFallback,
      });
      res.json(snapshot);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to save student API key slot.',
      });
    }
  });

  app.delete('/api/student/api-keys/:provider/:slotIndex', (req, res) => {
    if (!req.identity) {
      res.status(401).json({ error: 'Identity required.' });
      return;
    }
    const provider = parseProvider(req.params.provider);
    const slotIndex = parseSlotIndex(req.params.slotIndex, 5);
    if (!provider || !slotIndex) {
      res.status(400).json({ error: 'Invalid provider or slot index (1-5).' });
      return;
    }
    const ownerKey = `${req.identity.ownerType}:${req.identity.ownerId}`;
    if (!storage.isValidApiKeyOwnerKey('student', ownerKey)) {
      res.status(403).json({ error: 'Invalid API key owner identity.' });
      return;
    }
    const allowSharedFallback = canUserUseSharedAdminKeyPool(req.identity.user);
    res.json(
      storage.deleteApiKeySlot({
        scope: 'student',
        ownerKey,
        provider,
        slotIndex,
        maxPerProvider: 5,
        includeAdminPool: allowSharedFallback,
      })
    );
  });

  const requireAdminOrSuperAdmin: express.RequestHandler = (req, res, next) => {
    const u = req.identity?.user;
    if (!u || !u.isActive) {
      res.status(401).json({ error: 'Administrator authentication required.' });
      return;
    }
    if (u.role !== 'admin' && u.supportRole !== 'super_admin' && u.supportRole !== 'admin') {
      res.status(403).json({ error: 'Admin or Super Admin privileges required to manage Admin API Keys.' });
      return;
    }
    next();
  };

  app.get('/api/admin/api-keys', requireAdminOrSuperAdmin, (_req, res) => {
    res.json(storage.getApiKeyPoolSnapshot('admin', 'admin', 15));
  });

  app.put('/api/admin/api-keys', requireAdminOrSuperAdmin, (req, res) => {
    const provider = parseProvider(req.body?.provider);
    const slotIndex = parseSlotIndex(req.body?.slotIndex, 15);
    if (!provider || !slotIndex) {
      res.status(400).json({ error: 'Invalid provider or slot index (1-15).' });
      return;
    }
    const rawKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : undefined;
    if (rawKey !== undefined && (rawKey.length < 8 || rawKey.length > 300)) {
      res.status(400).json({ error: 'API key length must be between 8 and 300 characters.' });
      return;
    }
    const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : undefined;
    const isEnabled = typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : undefined;

    try {
      const snapshot = storage.upsertApiKeySlot({
        scope: 'admin',
        ownerKey: 'admin',
        provider,
        slotIndex,
        apiKey: rawKey,
        label,
        isEnabled,
        maxPerProvider: 15,
      });
      const actor = req.identity!.user!;
      storage.addSupportAuditLog({
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: isSuperAdminUser(actor) ? 'super_admin' : actor.supportRole,
        action: 'updated_admin_api_key',
        summary: `${actor.name} updated Admin ${provider.toUpperCase()} API key slot #${slotIndex}`,
      });
      res.json(snapshot);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to save admin API key slot.',
      });
    }
  });

  app.delete('/api/admin/api-keys/:provider/:slotIndex', requireAdminOrSuperAdmin, (req, res) => {
    const provider = parseProvider(req.params.provider);
    const slotIndex = parseSlotIndex(req.params.slotIndex, 15);
    if (!provider || !slotIndex) {
      res.status(400).json({ error: 'Invalid provider or slot index (1-15).' });
      return;
    }
    const snapshot = storage.deleteApiKeySlot({
      scope: 'admin',
      ownerKey: 'admin',
      provider,
      slotIndex,
      maxPerProvider: 15,
    });
    const actor = req.identity!.user!;
    storage.addSupportAuditLog({
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: isSuperAdminUser(actor) ? 'super_admin' : actor.supportRole,
      action: 'deleted_admin_api_key',
      summary: `${actor.name} removed Admin ${provider.toUpperCase()} API key slot #${slotIndex}`,
    });
    res.json(snapshot);
  });

  registerLiveSupportRoutes(app, { requestLimiter: chatLimiter });

  const httpServer = http.createServer(app);
  attachVoiceWebSocketServer(httpServer);
  attachLiveSupportWebSocketServer(httpServer);

  // Frontend Serving (Vite dev middleware in dev, static dist in prod)
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const staticGzipCache = new Map<string, { mtimeMs: number; buf: Buffer; mime: string }>();
    const MIME_BY_EXT: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.json': 'application/json; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
    };

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (!acceptEnc.includes('gzip')) return next();
      const rel = req.path;
      const ext = path.extname(rel).toLowerCase();
      const mime = MIME_BY_EXT[ext];
      if (!mime || !rel.startsWith('/assets/')) return next();

      const fullPath = path.resolve(distDir, '.' + rel);
      if (!fullPath.startsWith(distDir + path.sep)) return next();
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size < 1024) return next();
        let cached = staticGzipCache.get(fullPath);
        if (!cached || cached.mtimeMs !== stat.mtimeMs) {
          const raw = fs.readFileSync(fullPath);
          cached = { mtimeMs: stat.mtimeMs, buf: zlib.gzipSync(raw, { level: 6 }), mime };
          staticGzipCache.set(fullPath, cached);
        }
        res.setHeader('Content-Type', cached.mime);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Length', String(cached.buf.length));
        if (req.method === 'HEAD') return res.status(200).end();
        return res.status(200).send(cached.buf);
      } catch {
        return next();
      }
    });

    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    app.get('*', (req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache');
        const acceptEnc = String(req.headers['accept-encoding'] || '');
        if (acceptEnc.includes('gzip')) {
          try {
            const raw = fs.readFileSync(indexFile);
            const gz = zlib.gzipSync(raw, { level: 6 });
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
            res.setHeader('Content-Length', String(gz.length));
            return res.status(200).send(gz);
          } catch {
            // Fall through to sendFile
          }
        }
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  let shuttingDown = false;
  const shutdownGracefully = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Received ${signal}, shutting down cleanly...`);
    checkpointDatabase();
    const forceExitTimer = setTimeout(() => {
      checkpointDatabase();
      process.exit(0);
    }, 6000);
    forceExitTimer.unref();

    void flushCloudSyncNow(`shutdown:${signal}`, 4000).finally(() => {
      httpServer.close(() => {
        checkpointDatabase();
        process.exit(0);
      });
    });
  };

  process.on('SIGTERM', () => shutdownGracefully('SIGTERM'));
  process.on('SIGINT', () => shutdownGracefully('SIGINT'));

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Haidar Bhai 1 Digital Network AI Engine listening on http://localhost:${PORT}`);
    prewarmWelcomeVoiceWav();
    scheduleInitialWebsiteSync();
    const cloudStatus = getCloudPersistenceStatus();
    if (cloudStatus.enabled && !cloudStatus.hadCloudSnapshot) {
      void syncDatabaseToCloudNow('initial-boot-upload', { force: true });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
