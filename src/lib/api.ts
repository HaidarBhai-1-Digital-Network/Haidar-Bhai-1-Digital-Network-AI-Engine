import type {
  AdminOverview,
  AdminSecurityStatus,
  AIModelDescriptor,
  ApiKeyPoolSnapshot,
  ApiKeyPoolSummary,
  ApiKeyProvider,
  CapabilityModule,
  CloudPersistenceStatus,
  CompanyProfile,
  Conversation,
  CourseRecord,
  EmailDeliveryMode,
  EmailDeliveryPublicSummary,
  EmailProviderStatus,
  GeneratedImageResult,
  ImageQuotaStatus,
  InvitationVerifyResponse,
  KnowledgeEntry,
  LatencyMetrics,
  LiveMediaProvider,
  LiveSessionAudioAttachment,
  LiveSessionEvent,
  LiveSessionFile,
  LiveSessionMessage,
  LiveSessionParticipant,
  LiveStudentDirectoryEntry,
  LiveSupportAvailabilitySummary,
  LiveSupportMode,
  LiveSupportSession,
  LiveSupportSettings,
  Message,
  MessageAttachment,
  OfficerAvailability,
  OfficerAvailabilityStatus,
  PaidVerificationRequest,
  PaidVerificationRequestStatus,
  PurchaseVerificationType,
  SoftwareResourceRecord,
  SoftwareStoreItemRecord,
  SoftwareStoreOrderRecord,
  SoftwareStoreOrderStatus,
  SoftwareStorePaymentSettings,
  SoftwareStorePublicItem,
  StaffInvitation,
  StudentTier,
  SupportAuditLogEntry,
  SupportInternalNote,
  SupportPriority,
  SupportQueueCounts,
  SupportQueueStatus,
  SupportStaffRole,
  SupportTicket,
  SystemSettings,
  User,
  VerifiedPurchaseRecord,
  VoiceLanguagePreference,
} from '../types';

const GUEST_TOKEN_KEY = 'hb_guest_token';
const SESSION_TOKEN_KEY = 'hb_session_token';
const DEVICE_ID_KEY = 'hb_device_id';

let memoryGuestToken = '';
let memorySessionToken = '';
let memoryDeviceId = '';

function readStoredToken(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeStoredToken(key: string, value: string): void {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage restriction errors in sandboxed iframes
  }
}

function getGuestToken(): string {
  return readStoredToken(GUEST_TOKEN_KEY, memoryGuestToken);
}

function setGuestToken(token: string): void {
  if (!token) return;
  memoryGuestToken = token;
  writeStoredToken(GUEST_TOKEN_KEY, token);
}

function clearGuestToken(): void {
  memoryGuestToken = '';
  writeStoredToken(GUEST_TOKEN_KEY, '');
}

function getSessionToken(): string {
  return readStoredToken(SESSION_TOKEN_KEY, memorySessionToken);
}

const AUTH_SYNC_KEY = 'hb_auth_sync';

function notifyAuthSync(): void {
  try {
    localStorage.setItem(AUTH_SYNC_KEY, String(Date.now()));
  } catch {
    // Ignore storage restriction errors
  }
}

function setSessionToken(token: string): void {
  memorySessionToken = token;
  writeStoredToken(SESSION_TOKEN_KEY, token);
}

export function buildVoiceWebSocketUrl(
  lang?: VoiceLanguagePreference,
  conversationId?: string | null
): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = new URL(`${proto}//${window.location.host}/ws/live-voice`);
  const sessionToken = getSessionToken();
  const guestToken = getGuestToken();
  if (sessionToken) url.searchParams.set('sessionToken', sessionToken);
  if (guestToken) url.searchParams.set('guestToken', guestToken);
  if (lang) url.searchParams.set('lang', lang);
  if (conversationId) url.searchParams.set('conversationId', conversationId);
  return url.toString();
}

export function buildLiveSupportWebSocketUrl(params: {
  mode: 'staff-lobby' | 'student-lobby' | 'session';
  sessionId?: string;
  monitor?: boolean;
  asRole?: 'officer' | 'monitor';
}): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = new URL(`${proto}//${window.location.host}/ws/live-support`);
  const sessionToken = getSessionToken();
  const guestToken = getGuestToken();
  if (sessionToken) url.searchParams.set('sessionToken', sessionToken);
  if (guestToken) url.searchParams.set('guestToken', guestToken);
  url.searchParams.set('mode', params.mode);
  if (params.sessionId) url.searchParams.set('sessionId', params.sessionId);
  if (params.monitor) url.searchParams.set('monitor', '1');
  if (params.asRole) url.searchParams.set('as', params.asRole);
  return url.toString();
}

function getOrCreateDeviceId(): string {
  const existing = readStoredToken(DEVICE_ID_KEY, memoryDeviceId);
  if (existing && /^[a-zA-Z0-9_-]{16,120}$/.test(existing)) {
    memoryDeviceId = existing;
    return existing;
  }
  const randomId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `d_${crypto.randomUUID()}`
      : `d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 16)}`;
  memoryDeviceId = randomId;
  writeStoredToken(DEVICE_ID_KEY, randomId);
  return randomId;
}

function buildAuthHeaders(extra?: HeadersInit): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (extra) {
    const normalized = new Headers(extra);
    normalized.forEach((value, key) => {
      headers[key] = value;
    });
  }
  const guestToken = getGuestToken();
  if (guestToken) {
    headers['X-Guest-Token'] = guestToken;
  }
  const deviceId = getOrCreateDeviceId();
  if (deviceId) {
    headers['X-Device-Id'] = deviceId;
  }
  const sessionToken = getSessionToken();
  if (sessionToken) {
    headers['Authorization'] = `Bearer ${sessionToken}`;
  }
  return headers;
}

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data: any = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: buildAuthHeaders(options.headers),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed with status ${res.status}`, res.status, data);
  }
  return data as T;
}

export const api = {
  async getMe() {
    const data = await requestJson<{
      user: User | null;
      ownerType: 'user' | 'guest';
      guestToken?: string;
      needsAdminBootstrap: boolean;
      latestPaidRequest?: PaidVerificationRequest | null;
    }>('/api/auth/me');
    if (data.guestToken) {
      setGuestToken(data.guestToken);
    }
    return data;
  },

  async bootstrapAdmin(payload: { name: string; email: string; password: string }) {
    const data = await requestJson<{ user: User; sessionToken?: string }>('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.sessionToken) setSessionToken(data.sessionToken);
    notifyAuthSync();
    return data;
  },

  async register(payload: {
    name: string;
    email: string;
    password: string;
    plan?: StudentTier;
    orderId?: string;
    phone?: string;
  }) {
    const data = await requestJson<{
      user: User;
      sessionToken?: string;
      pendingApproval?: boolean;
      latestPaidRequest?: PaidVerificationRequest | null;
      message?: string;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.sessionToken) setSessionToken(data.sessionToken);
    notifyAuthSync();
    return data;
  },

  async verifyPaid(payload: { orderId: string; phone?: string }) {
    const data = await requestJson<{
      user: User;
      pendingApproval?: boolean;
      latestPaidRequest?: PaidVerificationRequest | null;
      message?: string;
    }>('/api/auth/verify-paid', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    notifyAuthSync();
    return data;
  },

  async switchToFree() {
    const data = await requestJson<{
      user: User;
      latestPaidRequest?: PaidVerificationRequest | null;
    }>('/api/auth/switch-to-free', {
      method: 'POST',
    });
    notifyAuthSync();
    return data;
  },

  async login(payload: { email: string; password: string }) {
    const data = await requestJson<{
      user: User;
      sessionToken?: string;
      latestPaidRequest?: PaidVerificationRequest | null;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.sessionToken) setSessionToken(data.sessionToken);
    notifyAuthSync();
    return data;
  },

  async logout() {
    const data = await requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    setSessionToken('');
    clearGuestToken();
    notifyAuthSync();
    return data;
  },

  forgotPassword(email: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  verifyResetOtp(payload: { email: string; code: string }) {
    return requestJson<{
      ok: boolean;
      resetToken: string;
      minPasswordLength: number;
      message: string;
    }>('/api/auth/verify-reset-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async resetPassword(payload: {
    email: string;
    newPassword: string;
    resetToken?: string;
    code?: string;
  }) {
    const data = await requestJson<{ ok: boolean; user: User; sessionToken?: string }>(
      '/api/auth/reset-password',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    if (data.sessionToken) setSessionToken(data.sessionToken);
    notifyAuthSync();
    return data;
  },

  async adminRecoveryReset(payload: { email: string; recoveryKey: string; newPassword: string }) {
    const data = await requestJson<{ ok: boolean; user: User; sessionToken?: string }>(
      '/api/auth/admin-recovery-reset',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    if (data.sessionToken) setSessionToken(data.sessionToken);
    notifyAuthSync();
    return data;
  },

  async changePassword(payload: { currentPassword: string; newPassword: string }) {
    const data = await requestJson<{ ok: boolean; user: User; sessionToken?: string }>(
      '/api/auth/change-password',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    if (data.sessionToken) setSessionToken(data.sessionToken);
    notifyAuthSync();
    return data;
  },

  getAdminSecurityStatus() {
    return requestJson<AdminSecurityStatus>('/api/admin/security-status');
  },

  updateAdminEmailSettings(payload: {
    mode: EmailDeliveryMode;
    gmailUser?: string;
    gmailAppPassword?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    fromEmail?: string;
    resendApiKey?: string;
  }) {
    return requestJson<{
      ok: boolean;
      emailProvider: EmailProviderStatus;
      emailSettings: EmailDeliveryPublicSummary;
    }>('/api/admin/email-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  testAdminEmailSettings(testEmail?: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/admin/email-settings/test', {
      method: 'POST',
      body: JSON.stringify({ testEmail }),
    });
  },

  setAdminRecoveryCode(payload: {
    currentPassword: string;
    mode: 'generate' | 'custom';
    customCode?: string;
  }) {
    return requestJson<{
      ok: boolean;
      recoveryCode?: string;
      status: AdminSecurityStatus['recovery'];
    }>('/api/admin/recovery-code', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCloudStorageStatus() {
    return requestJson<CloudPersistenceStatus>('/api/admin/cloud-storage/status');
  },

  syncCloudStorageNow() {
    return requestJson<{ ok: boolean; status: CloudPersistenceStatus }>(
      '/api/admin/cloud-storage/sync-now',
      { method: 'POST' }
    );
  },

  async downloadFullBackup(): Promise<{ filename: string; blob: Blob }> {
    const res = await fetch('/api/admin/backup/export', {
      method: 'GET',
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(
        errData.error || 'ব্যাকআপ ডাউনলোড করা যায়নি।',
        res.status,
        errData
      );
    }
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename = match?.[1] || `hb1-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = await res.blob();
    return { filename, blob };
  },

  importFullBackup(backupJson: unknown) {
    return requestJson<{
      ok: boolean;
      importedCounts: Record<string, number>;
      totalRows: number;
      cloudSynced: boolean;
      cloudStatus: CloudPersistenceStatus;
    }>('/api/admin/backup/import', {
      method: 'POST',
      body: JSON.stringify(backupJson),
    });
  },

  getCapabilities() {
    return requestJson<{
      models: AIModelDescriptor[];
      defaultModel: string;
      defaultVoiceLanguage: VoiceLanguagePreference;
      capabilities: CapabilityModule[];
      imageQuota: ImageQuotaStatus;
      voiceEnabled: boolean;
      webSearchEnabled: boolean;
      imageUnderstandingEnabled: boolean;
      keyPoolSummary?: ApiKeyPoolSummary;
    }>('/api/capabilities');
  },

  getKnowledge() {
    return requestJson<{
      companyName: string;
      productName: string;
      companyProfile: CompanyProfile;
      courses: CourseRecord[];
      softwareResources: SoftwareResourceRecord[];
      entries: KnowledgeEntry[];
    }>('/api/knowledge');
  },

  listConversations() {
    return requestJson<{ conversations: Conversation[] }>('/api/conversations');
  },

  createConversation(payload?: { title?: string; model?: string }) {
    return requestJson<{ conversation: Conversation }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  getConversation(id: string) {
    return requestJson<{ conversation: Conversation; messages: Message[] }>(
      `/api/conversations/${encodeURIComponent(id)}`
    );
  },

  updateConversation(id: string, payload: { title?: string; model?: string }) {
    return requestJson<{ conversation: Conversation }>(
      `/api/conversations/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteConversation(id: string) {
    return requestJson<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  clearMessages(id: string) {
    return requestJson<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}/messages`, {
      method: 'DELETE',
    });
  },

  transcribeVoiceTyping(payload: {
    audioBase64: string;
    mimeType: string;
    language?: VoiceLanguagePreference;
    conversationId?: string;
  }) {
    return requestJson<{ text: string }>('/api/voice/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  generateImage(payload: {
    prompt: string;
    aspectRatio?: '1:1' | '3:4' | '4:3' | '9:16' | '16:9';
    quality?: 'standard' | 'hd';
    sourceImageDataUrl?: string;
    conversationId?: string;
  }) {
    return requestJson<GeneratedImageResult>('/api/images/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Admin endpoints
  getAdminOverview() {
    return requestJson<AdminOverview>('/api/admin/overview');
  },

  createKnowledge(payload: {
    category: string;
    title: string;
    content: string;
    isVerified: boolean;
  }) {
    return requestJson<{ entry: KnowledgeEntry }>('/api/admin/knowledge', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateKnowledge(
    id: string,
    payload: { category?: string; title?: string; content?: string; isVerified?: boolean }
  ) {
    return requestJson<{ entry: KnowledgeEntry }>(
      `/api/admin/knowledge/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteKnowledge(id: string) {
    return requestJson<{ ok: boolean }>(`/api/admin/knowledge/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  updateCompanyProfile(
    payload: Partial<Omit<CompanyProfile, 'updatedBy' | 'updatedAt'>>
  ) {
    return requestJson<{ companyProfile: CompanyProfile }>('/api/admin/company-profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  createCourse(
    payload: Partial<Omit<CourseRecord, 'id' | 'updatedBy' | 'updatedAt'>> & { name: string }
  ) {
    return requestJson<{ course: CourseRecord }>('/api/admin/courses', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCourse(
    id: string,
    payload: Partial<Omit<CourseRecord, 'id' | 'updatedBy' | 'updatedAt'>>
  ) {
    return requestJson<{ course: CourseRecord }>(
      `/api/admin/courses/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteCourse(id: string) {
    return requestJson<{ ok: boolean }>(`/api/admin/courses/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  inspectResourceFile(payload: { fileName: string; base64Data: string }) {
    return requestJson<{
      inspected: {
        fileName: string;
        detectedCategory: 'zip_package' | 'pdf_guide' | 'organization_tool';
        fileStructure: string;
        extractedSummary: string;
      };
    }>('/api/admin/resources/inspect-file', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createResource(
    payload: Partial<Omit<SoftwareResourceRecord, 'id' | 'updatedBy' | 'updatedAt'>> & {
      name: string;
      purpose: string;
    }
  ) {
    return requestJson<{ resource: SoftwareResourceRecord }>('/api/admin/resources', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateResource(
    id: string,
    payload: Partial<Omit<SoftwareResourceRecord, 'id' | 'updatedBy' | 'updatedAt'>>
  ) {
    return requestJson<{ resource: SoftwareResourceRecord }>(
      `/api/admin/resources/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteResource(id: string) {
    return requestJson<{ ok: boolean }>(`/api/admin/resources/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getWebsiteSyncStatus() {
    return requestJson<{
      sync: {
        sourceBaseUrl: string;
        lastSyncedAt: string | null;
        recordCount: number;
        lastError: string | null;
      };
    }>('/api/admin/website-sync');
  },

  triggerWebsiteSync() {
    return requestJson<{
      result: { syncedCount: number; error?: string };
      sync: {
        sourceBaseUrl: string;
        lastSyncedAt: string | null;
        recordCount: number;
        lastError: string | null;
      };
    }>('/api/admin/website-sync', {
      method: 'POST',
    });
  },

  // Software Store & bKash Approval Endpoints
  getSoftwareStoreItems() {
    return requestJson<{
      items: SoftwareStorePublicItem[];
      paymentSettings: SoftwareStorePaymentSettings;
    }>('/api/software-store/items');
  },

  submitSoftwareStoreOrder(payload: {
    softwareId: string;
    buyerName: string;
    buyerEmail: string;
    bkashTrxId: string;
  }) {
    return requestJson<{ order: SoftwareStoreOrderRecord }>('/api/software-store/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifySoftwareStoreAccess(payload: { email: string; bkashTrxId: string }) {
    return requestJson<{
      result: {
        verified: boolean;
        status: 'not_found' | SoftwareStoreOrderStatus | 'device_locked';
        softwareId?: string;
        softwareTitle?: string;
        downloadUrl?: string | null;
        adminNote?: string;
        message?: string;
      };
    }>('/api/software-store/verify-access', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async checkSoftwareStoreDownload(url: string): Promise<{
    ok: boolean;
    isFolder?: boolean;
    fileName?: string;
    contentType?: string;
    contentLength?: string | null;
    files?: Array<{ fileName: string; downloadUrl: string }>;
    error?: string;
  }> {
    const checkUrl = `${url}${url.includes('?') ? '&' : '?'}check=1`;
    const res = await fetch(checkUrl, {
      method: 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'X-Device-Id': getOrCreateDeviceId(),
      },
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        return {
          ok: true,
          isFolder: Boolean(data.isFolder),
          fileName: typeof data.fileName === 'string' ? data.fileName : undefined,
          contentType: typeof data.contentType === 'string' ? data.contentType : undefined,
          contentLength: typeof data.contentLength === 'string' ? data.contentLength : null,
          files: Array.isArray(data.files)
            ? data.files
                .filter(
                  (f: any) =>
                    f && typeof f.fileName === 'string' && typeof f.downloadUrl === 'string'
                )
                .map((f: any) => ({ fileName: f.fileName, downloadUrl: f.downloadUrl }))
            : undefined,
        };
      }
      return {
        ok: false,
        error:
          typeof data?.error === 'string' && data.error.trim()
            ? data.error
            : 'ফাইলটি বর্তমানে ডাউনলোড করা যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।',
      };
    }
    return {
      ok: false,
      error: 'ফাইলটি যাচাই করতে সমস্যা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
    };
  },

  getAdminSoftwareStore(status: SoftwareStoreOrderStatus | 'all' = 'all') {
    const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
    return requestJson<{
      items: SoftwareStoreItemRecord[];
      orders: SoftwareStoreOrderRecord[];
      paymentSettings: SoftwareStorePaymentSettings;
    }>(`/api/admin/software-store${qs}`);
  },

  testAdminSoftwareStoreDownloadLink(payload: { downloadUrl: string; title?: string }) {
    return requestJson<{
      ok: true;
      isFolder?: boolean;
      provider: 'gdrive' | 'dropbox' | 'onedrive' | 'mediafire' | 'direct';
      fileName: string;
      contentType: string;
      contentLength: string | null;
      files?: Array<{ id: string; name: string }>;
    }>('/api/admin/software-store/test-download-link', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAdminSoftwareStoreSettings(payload: {
    bkashNumber?: string;
    bkashAccountType?: 'Personal' | 'Merchant' | 'Agent';
    paymentNote?: string;
  }) {
    return requestJson<{ paymentSettings: SoftwareStorePaymentSettings }>(
      '/api/admin/software-store/settings',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  createAdminSoftwareStoreItem(payload: {
    title: string;
    description: string;
    thumbnailUrl?: string;
    downloadUrl: string;
    regularPriceBdt: number;
    offerPriceBdt: number;
    countdownEndAt: string | null;
    countdownLabel?: string;
    sortOrder?: number;
    isActive?: boolean;
  }) {
    return requestJson<{ item: SoftwareStoreItemRecord }>('/api/admin/software-store/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAdminSoftwareStoreItem(
    id: string,
    payload: Partial<{
      title: string;
      description: string;
      thumbnailUrl: string;
      downloadUrl: string;
      regularPriceBdt: number;
      offerPriceBdt: number;
      countdownEndAt: string | null;
      countdownLabel: string;
      sortOrder: number;
      isActive: boolean;
    }>
  ) {
    return requestJson<{ item: SoftwareStoreItemRecord }>(
      `/api/admin/software-store/items/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteAdminSoftwareStoreItem(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/admin/software-store/items/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  resolveAdminSoftwareStoreThumbnail(url: string) {
    return requestJson<{
      thumbnailUrl: string;
      source: 'google_drive' | 'facebook_direct_cdn' | 'facebook_og_image';
    }>('/api/admin/software-store/resolve-thumbnail', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  approveSoftwareStoreOrder(id: string, adminNote?: string) {
    return requestJson<{ order: SoftwareStoreOrderRecord }>(
      `/api/admin/software-store/orders/${encodeURIComponent(id)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ adminNote: adminNote || '' }),
      }
    );
  },

  rejectSoftwareStoreOrder(id: string, adminNote?: string) {
    return requestJson<{ order: SoftwareStoreOrderRecord }>(
      `/api/admin/software-store/orders/${encodeURIComponent(id)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ adminNote: adminNote || '' }),
      }
    );
  },

  resetSoftwareStoreOrderDeviceLock(id: string) {
    return requestJson<{ order: SoftwareStoreOrderRecord }>(
      `/api/admin/software-store/orders/${encodeURIComponent(id)}/reset-device`,
      { method: 'POST' }
    );
  },

  deleteSoftwareStoreOrder(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/admin/software-store/orders/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  resetUserDeviceLock(id: string) {
    return requestJson<{ user: User }>(
      `/api/admin/users/${encodeURIComponent(id)}/reset-device`,
      { method: 'POST' }
    );
  },

  updateSettings(payload: Partial<SystemSettings>) {
    return requestJson<{ settings: SystemSettings }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  updateUser(
    id: string,
    payload: {
      role?: 'admin' | 'user';
      studentTier?: StudentTier;
      supportRole?: SupportStaffRole;
      designation?: string;
      department?: string;
      canResumeAi?: boolean;
      canManageInvitations?: boolean;
      isActive?: boolean;
    }
  ) {
    return requestJson<{ user: User }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteUser(id: string) {
    return requestJson<{ ok: boolean; id: string }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Paid Student Pending Approval Queue (Admin)
  listPaidVerificationRequests(status?: PaidVerificationRequestStatus) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return requestJson<{
      requests: PaidVerificationRequest[];
      pendingCount: number;
    }>(`/api/admin/paid-requests${qs}`);
  },

  approvePaidVerificationRequest(
    id: string,
    payload?: {
      purchaseType?: PurchaseVerificationType;
      productName?: string;
      adminNote?: string;
    }
  ) {
    return requestJson<{
      request: PaidVerificationRequest;
      user: User | null;
      pendingCount: number;
    }>(`/api/admin/paid-requests/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
  },

  rejectPaidVerificationRequest(id: string, payload?: { adminNote?: string }) {
    return requestJson<{
      request: PaidVerificationRequest;
      user: User | null;
      pendingCount: number;
    }>(`/api/admin/paid-requests/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
  },

  // Verified Course & Software Buyers Management
  listVerifiedStudents(q?: string) {
    const qs = q ? `?q=${encodeURIComponent(q)}` : '';
    return requestJson<{
      buyers: VerifiedPurchaseRecord[];
      pendingCount?: number;
      webhookConfigured: boolean;
      externalLookupConfigured: boolean;
    }>(`/api/admin/verified-students${qs}`);
  },

  addVerifiedStudent(payload: {
    email: string;
    fullName?: string;
    phone?: string;
    purchaseType: PurchaseVerificationType;
    productName?: string;
    orderId: string;
    notes?: string;
    isActive?: boolean;
  }) {
    return requestJson<{ buyer: VerifiedPurchaseRecord }>('/api/admin/verified-students', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  bulkImportVerifiedStudents(
    entries: Array<{
      email: string;
      fullName?: string;
      phone?: string;
      purchaseType?: PurchaseVerificationType;
      productName?: string;
      orderId: string;
      notes?: string;
    }>
  ) {
    return requestJson<{
      imported: number;
      skipped: number;
      buyers: VerifiedPurchaseRecord[];
    }>('/api/admin/verified-students/bulk', {
      method: 'POST',
      body: JSON.stringify({ entries }),
    });
  },

  updateVerifiedStudent(
    id: string,
    payload: {
      fullName?: string;
      phone?: string;
      purchaseType?: PurchaseVerificationType;
      productName?: string;
      orderId?: string;
      isActive?: boolean;
      notes?: string;
    }
  ) {
    return requestJson<{ buyer: VerifiedPurchaseRecord }>(
      `/api/admin/verified-students/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteVerifiedStudent(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/admin/verified-students/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
  },

  // Staff Invitation & Team Onboarding Endpoints
  verifyInvitation(token: string) {
    return requestJson<InvitationVerifyResponse>(
      `/api/invitations/verify?token=${encodeURIComponent(token)}`
    );
  },

  async acceptInvitation(payload: {
    token: string;
    password: string;
    confirmPassword: string;
    acceptedPolicy: boolean;
  }) {
    const data = await requestJson<{
      user: User;
      sessionToken?: string;
      invitation: StaffInvitation;
    }>('/api/invitations/accept', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.sessionToken) setSessionToken(data.sessionToken);
    return data;
  },

  listInvitations() {
    return requestJson<{
      invitations: StaffInvitation[];
      staffUsers: User[];
      emailProviderStatus: EmailProviderStatus;
      canManageHighRoles: boolean;
    }>('/api/admin/invitations');
  },

  createInvitation(payload: {
    fullName: string;
    email: string;
    designation: string;
    assignedRole: Exclude<SupportStaffRole, 'none'>;
    department?: string;
    shortNote?: string;
    expiryHours?: number;
    canResumeAi?: boolean;
    canManageInvitations?: boolean;
    overrideExisting?: boolean;
    confirmExistingUserReonboard?: boolean;
  }) {
    return requestJson<{
      invitation: StaffInvitation;
      emailSent: boolean;
      emailProviderStatus: EmailProviderStatus;
    }>('/api/admin/invitations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resendInvitation(id: string, payload?: { expiryHours?: number }) {
    return requestJson<{
      invitation: StaffInvitation;
      emailSent: boolean;
      emailProviderStatus: EmailProviderStatus;
    }>(`/api/admin/invitations/${encodeURIComponent(id)}/resend`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  generateManualInviteLink(id: string, payload?: { expiryHours?: number }) {
    return requestJson<{
      invitation: StaffInvitation;
      oneTimeInviteUrl: string;
    }>(`/api/admin/invitations/${encodeURIComponent(id)}/manual-link`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  cancelInvitation(id: string) {
    return requestJson<{ invitation: StaffInvitation }>(
      `/api/admin/invitations/${encodeURIComponent(id)}/cancel`,
      { method: 'POST' }
    );
  },

  deleteInvitation(id: string) {
    return requestJson<{ ok: boolean; id: string }>(
      `/api/admin/invitations/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  updateStaffMember(
    id: string,
    payload: {
      supportRole?: SupportStaffRole;
      designation?: string;
      department?: string;
      canResumeAi?: boolean;
      canManageInvitations?: boolean;
      isActive?: boolean;
    }
  ) {
    return requestJson<{ user: User }>(`/api/admin/staff/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  // Support Desk endpoints
  getSupportSummary() {
    return requestJson<{
      counts: SupportQueueCounts;
      latestTicketAt: string | null;
      latestTicketLabel: string | null;
    }>('/api/admin/support/summary');
  },

  getSupportQueue(params?: { filter?: string; q?: string }) {
    const query = new URLSearchParams();
    if (params?.filter) query.set('filter', params.filter);
    if (params?.q) query.set('q', params.q);
    const qs = query.toString();
    return requestJson<{
      tickets: SupportTicket[];
      counts: SupportQueueCounts;
      staff: Array<{
        id: string;
        name: string;
        designation: string;
        department: string;
        supportRole: SupportStaffRole;
      }>;
    }>(`/api/admin/support/queue${qs ? `?${qs}` : ''}`);
  },

  getSupportTicketDetail(conversationId: string) {
    return requestJson<{
      ticket: SupportTicket;
      conversation: Conversation;
      messages: Message[];
      internalNotes: SupportInternalNote[];
    }>(`/api/admin/support/queue/${encodeURIComponent(conversationId)}`);
  },

  addSupportInternalNote(conversationId: string, content: string) {
    return requestJson<{
      note: SupportInternalNote;
      internalNotes: SupportInternalNote[];
    }>(`/api/admin/support/queue/${encodeURIComponent(conversationId)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  },

  saveSupportDraft(conversationId: string, draftReply: string) {
    return requestJson<{ ticket: SupportTicket }>(
      `/api/admin/support/queue/${encodeURIComponent(conversationId)}/draft`,
      {
        method: 'PUT',
        body: JSON.stringify({ draftReply }),
      }
    );
  },

  sendSupportReply(
    conversationId: string,
    payload: {
      text: string;
      mode: 'suggested' | 'edited' | 'custom';
      confirmPauseAi: boolean;
      expectedLastOfficerReplyAt?: string | null;
      forceOverwrite?: boolean;
      attachments?: MessageAttachment[];
    }
  ) {
    return requestJson<{
      message: Message;
      ticket: SupportTicket;
      conversation: Conversation;
    }>(`/api/admin/support/queue/${encodeURIComponent(conversationId)}/reply`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateSupportTicket(
    conversationId: string,
    payload: {
      priority?: SupportPriority;
      assignedOfficerId?: string | null;
      supportingOfficerIds?: string[];
      queueStatus?: SupportQueueStatus;
      needsScreenshot?: boolean;
      markResolved?: boolean;
      actionType?: 'take_request' | 'mark_waiting_student';
    }
  ) {
    return requestJson<{
      ticket: SupportTicket;
      conversation: Conversation;
    }>(`/api/admin/support/queue/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteSupportTicket(conversationId: string) {
    return requestJson<{ ok: boolean; conversationId: string }>(
      `/api/admin/support/queue/${encodeURIComponent(conversationId)}`,
      { method: 'DELETE' }
    );
  },

  async resumeSupportAi(
    conversationId: string,
    payload?: { force?: boolean }
  ): Promise<
    | { ok: true; ticket: SupportTicket; conversation: Conversation }
    | {
        ok: false;
        needsConfirmation: true;
        unreadStudentMessages: number;
        hasDraft: boolean;
        reason: string;
      }
  > {
    const res = await fetch(
      `/api/admin/support/queue/${encodeURIComponent(conversationId)}/resume`,
      {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(),
        body: JSON.stringify(payload || {}),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && data.needsConfirmation) {
      return {
        ok: false,
        needsConfirmation: true,
        unreadStudentMessages: Number(data.unreadStudentMessages || 0),
        hasDraft: Boolean(data.hasDraft),
        reason: String(data.reason || 'অসম্পূর্ণ তথ্য রয়েছে।'),
      };
    }
    if (!res.ok) {
      throw new Error(data.error || `Request failed with status ${res.status}`);
    }
    return {
      ok: true,
      ticket: data.ticket as SupportTicket,
      conversation: data.conversation as Conversation,
    };
  },

  simplifySupportReply(conversationId: string, text: string) {
    return requestJson<{ simplifiedText: string }>(
      `/api/admin/support/queue/${encodeURIComponent(conversationId)}/simplify-reply`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    );
  },

  askSupportAssistant(conversationId: string, prompt: string) {
    return requestJson<{ answer: string }>(
      `/api/admin/support/queue/${encodeURIComponent(conversationId)}/assistant`,
      {
        method: 'POST',
        body: JSON.stringify({ prompt }),
      }
    );
  },

  getSupportAuditLogs(limit = 100) {
    return requestJson<{ logs: SupportAuditLogEntry[] }>(
      `/api/admin/support/audit?limit=${encodeURIComponent(String(limit))}`
    );
  },

  // Live Support Engine endpoints
  getLiveSupportAvailability() {
    return requestJson<LiveSupportAvailabilitySummary>('/api/live-support/availability');
  },

  getLiveSupportHistory() {
    return requestJson<{
      sessions: LiveSupportSession[];
      activeSession: LiveSupportSession | null;
    }>('/api/live-support/history');
  },

  createLiveSupportSession(payload: {
    conversationId?: string | null;
    requestedModes?: LiveSupportMode[];
    issueSummary?: string;
  }) {
    return requestJson<{
      session: LiveSupportSession;
      reused: boolean;
      participants: LiveSessionParticipant[];
      messages: LiveSessionMessage[];
      files: LiveSessionFile[];
      events: LiveSessionEvent[];
    }>('/api/live-support/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getLiveSupportSession(sessionId: string, asRole?: 'officer' | 'monitor') {
    const qs = asRole ? `?as=${encodeURIComponent(asRole)}` : '';
    return requestJson<{
      session: LiveSupportSession;
      participants: LiveSessionParticipant[];
      messages: LiveSessionMessage[];
      files: LiveSessionFile[];
      events: LiveSessionEvent[];
      viewerRole: 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';
    }>(`/api/live-support/sessions/${encodeURIComponent(sessionId)}${qs}`);
  },

  getLiveSupportMediaToken(sessionId: string, asRole?: 'officer' | 'monitor') {
    const qs = asRole ? `?as=${encodeURIComponent(asRole)}` : '';
    return requestJson<{
      sessionId: string;
      roomName: string;
      role: 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';
      provider: LiveMediaProvider;
      livekitUrl: string | null;
      token: string | null;
      iceServers: RTCIceServer[];
    }>(`/api/live-support/sessions/${encodeURIComponent(sessionId)}/token${qs}`, {
      method: 'POST',
    });
  },

  sendLiveSupportMessage(
    sessionId: string,
    payloadOrText: string | { content?: string; audio?: LiveSessionAudioAttachment | null },
    asRole?: 'officer' | 'monitor'
  ) {
    const qs = asRole ? `?as=${encodeURIComponent(asRole)}` : '';
    const body =
      typeof payloadOrText === 'string'
        ? { content: payloadOrText }
        : {
            content: payloadOrText.content ?? '',
            ...(payloadOrText.audio ? { audio: payloadOrText.audio } : {}),
          };
    return requestJson<{ message: LiveSessionMessage }>(
      `/api/live-support/sessions/${encodeURIComponent(sessionId)}/messages${qs}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    );
  },

  async uploadLiveSupportFile(
    sessionId: string,
    file: File,
    asRole?: 'officer'
  ): Promise<{ file: LiveSessionFile; message?: LiveSessionMessage | null }> {
    const qs = asRole ? `?as=${encodeURIComponent(asRole)}` : '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
      'X-File-Mime': file.type || 'application/octet-stream',
    };
    const guestToken = getGuestToken();
    if (guestToken) headers['X-Guest-Token'] = guestToken;
    const sessionToken = getSessionToken();
    if (sessionToken) headers['Authorization'] = `Bearer ${sessionToken}`;

    const res = await fetch(
      `/api/live-support/sessions/${encodeURIComponent(sessionId)}/files${qs}`,
      {
        method: 'POST',
        credentials: 'include',
        headers,
        body: file,
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(data.error || `File upload failed (${res.status})`, res.status, data);
    }
    return data as { file: LiveSessionFile; message?: LiveSessionMessage | null };
  },

  getLiveSupportFileDownloadUrl(
    sessionId: string,
    fileId: string,
    asRole?: 'officer' | 'monitor',
    preview = false
  ) {
    const params = new URLSearchParams();
    if (asRole) params.set('as', asRole);
    if (preview) params.set('preview', '1');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return `/api/live-support/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(fileId)}/download${qs}`;
  },

  async downloadLiveSupportFile(
    sessionId: string,
    fileId: string,
    filename: string,
    asRole?: 'officer' | 'monitor'
  ): Promise<void> {
    const headers: Record<string, string> = {};
    const guestToken = getGuestToken();
    if (guestToken) headers['X-Guest-Token'] = guestToken;
    const sessionToken = getSessionToken();
    if (sessionToken) headers['Authorization'] = `Bearer ${sessionToken}`;

    const res = await fetch(this.getLiveSupportFileDownloadUrl(sessionId, fileId, asRole, false), {
      credentials: 'include',
      headers,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },

  async fetchLiveSupportFileBlob(
    sessionId: string,
    fileId: string,
    asRole?: 'officer' | 'monitor',
    preview = true
  ): Promise<{ blob: Blob; blobUrl: string; mimeType: string }> {
    const headers: Record<string, string> = {};
    const guestToken = getGuestToken();
    if (guestToken) headers['X-Guest-Token'] = guestToken;
    const sessionToken = getSessionToken();
    if (sessionToken) headers['Authorization'] = `Bearer ${sessionToken}`;

    const res = await fetch(this.getLiveSupportFileDownloadUrl(sessionId, fileId, asRole, preview), {
      credentials: 'include',
      headers,
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Preview failed (${res.status})`);
    }
    const rawBlob = await res.blob();
    const headerMime = (res.headers.get('Content-Type') || rawBlob.type || 'application/octet-stream')
      .split(';')[0]
      .trim();
    const typedBlob =
      rawBlob.type === headerMime ? rawBlob : new Blob([rawBlob], { type: headerMime });
    return {
      blob: typedBlob,
      blobUrl: URL.createObjectURL(typedBlob),
      mimeType: headerMime,
    };
  },

  async fetchLiveSupportFileBlobUrl(
    sessionId: string,
    fileId: string,
    asRole?: 'officer' | 'monitor'
  ): Promise<string> {
    const { blobUrl } = await this.fetchLiveSupportFileBlob(sessionId, fileId, asRole, true);
    return blobUrl;
  },

  revokeLiveSupportFile(sessionId: string, fileId: string, asRole?: 'officer' | 'monitor') {
    const qs = asRole ? `?as=${encodeURIComponent(asRole)}` : '';
    return requestJson<{ file: LiveSessionFile }>(
      `/api/live-support/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(fileId)}/revoke${qs}`,
      { method: 'POST' }
    );
  },

  endLiveSupportSession(sessionId: string, reason?: string, asRole?: 'officer' | 'monitor') {
    const qs = asRole ? `?as=${encodeURIComponent(asRole)}` : '';
    return requestJson<{ session: LiveSupportSession }>(
      `/api/live-support/sessions/${encodeURIComponent(sessionId)}/end${qs}`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    );
  },

  // Officer Live Support Endpoints
  getOfficerLiveAvailability() {
    return requestJson<{ availability: OfficerAvailability | null }>('/api/live-support/officer/me');
  },

  updateOfficerLiveAvailability(payload: {
    status: OfficerAvailabilityStatus;
    maxConcurrentSessions?: number;
    acceptsVideo?: boolean;
  }) {
    return requestJson<{ availability: OfficerAvailability | null }>(
      '/api/live-support/officer/availability',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  getLiveSupportQueue() {
    return requestJson<{
      queue: LiveSupportSession[];
      officers: OfficerAvailability[];
    }>('/api/live-support/queue');
  },

  acceptLiveSupportSession(sessionId: string) {
    return requestJson<{
      session: LiveSupportSession;
      participants: LiveSessionParticipant[];
      messages: LiveSessionMessage[];
      files: LiveSessionFile[];
      events: LiveSessionEvent[];
    }>(`/api/live-support/sessions/${encodeURIComponent(sessionId)}/accept`, {
      method: 'POST',
    });
  },

  startLiveSessionFromTicket(conversationId: string) {
    return requestJson<{
      session: LiveSupportSession;
      participants: LiveSessionParticipant[];
      messages: LiveSessionMessage[];
      files: LiveSessionFile[];
      events: LiveSessionEvent[];
    }>('/api/live-support/sessions/from-ticket', {
      method: 'POST',
      body: JSON.stringify({ conversationId }),
    });
  },

  listLiveSupportStudents() {
    return requestJson<{ students: LiveStudentDirectoryEntry[] }>('/api/live-support/students');
  },

  callStudentFromAdmin(payload: {
    sessionId?: string;
    conversationId?: string;
    targetOwnerType?: 'user' | 'guest';
    targetOwnerId?: string;
    studentLabel?: string;
    callKind?: 'audio_call' | 'video_call' | 'screen_share';
  }) {
    return requestJson<{
      session: LiveSupportSession;
      studentOnline: boolean;
      participants: LiveSessionParticipant[];
      messages: LiveSessionMessage[];
      files: LiveSessionFile[];
      events: LiveSessionEvent[];
    }>('/api/live-support/sessions/call-student', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  ringStudentInSession(
    sessionId: string,
    callKind: 'audio_call' | 'video_call' | 'screen_share' = 'audio_call'
  ) {
    return requestJson<{ ok: boolean; studentOnline: boolean }>(
      `/api/live-support/sessions/${encodeURIComponent(sessionId)}/ring-student`,
      {
        method: 'POST',
        body: JSON.stringify({ callKind }),
      }
    );
  },

  answerStudentIncomingCall(sessionId: string) {
    return requestJson<{ session: LiveSupportSession }>(
      `/api/live-support/sessions/${encodeURIComponent(sessionId)}/answer-student`,
      { method: 'POST' }
    );
  },

  declineStudentIncomingCall(sessionId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/live-support/sessions/${encodeURIComponent(sessionId)}/decline`,
      { method: 'POST' }
    );
  },

  // Admin Live Support Monitoring & Settings
  getAdminLiveSupportSessions(filter: 'active' | 'history' | 'all' = 'all', limit = 80) {
    return requestJson<{
      sessions: LiveSupportSession[];
      officers: OfficerAvailability[];
    }>(
      `/api/admin/live-support/sessions?filter=${encodeURIComponent(filter)}&limit=${encodeURIComponent(String(limit))}`
    );
  },

  forceEndAdminLiveSession(sessionId: string, reason?: string) {
    return requestJson<{ session: LiveSupportSession }>(
      `/api/admin/live-support/sessions/${encodeURIComponent(sessionId)}/force-end`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    );
  },

  deleteAdminLiveSession(sessionId: string) {
    return requestJson<{ ok: boolean; id: string }>(
      `/api/admin/live-support/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' }
    );
  },

  getAdminLiveSupportSettings() {
    return requestJson<{ settings: LiveSupportSettings }>('/api/admin/live-support/settings');
  },

  updateAdminLiveSupportSettings(payload: Partial<LiveSupportSettings>) {
    return requestJson<{ settings: LiveSupportSettings }>('/api/admin/live-support/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // Multi-Slot API Key Pool Endpoints (Student 5+5, Admin 15+15)
  getStudentApiKeys() {
    return requestJson<ApiKeyPoolSnapshot>('/api/student/api-keys');
  },

  saveStudentApiKey(payload: {
    provider: ApiKeyProvider;
    slotIndex: number;
    apiKey?: string;
    label?: string;
    isEnabled?: boolean;
  }) {
    return requestJson<ApiKeyPoolSnapshot>('/api/student/api-keys', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteStudentApiKey(provider: ApiKeyProvider, slotIndex: number) {
    return requestJson<ApiKeyPoolSnapshot>(
      `/api/student/api-keys/${encodeURIComponent(provider)}/${encodeURIComponent(String(slotIndex))}`,
      { method: 'DELETE' }
    );
  },

  getAdminApiKeys() {
    return requestJson<ApiKeyPoolSnapshot>('/api/admin/api-keys');
  },

  saveAdminApiKey(payload: {
    provider: ApiKeyProvider;
    slotIndex: number;
    apiKey?: string;
    label?: string;
    isEnabled?: boolean;
  }) {
    return requestJson<ApiKeyPoolSnapshot>('/api/admin/api-keys', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteAdminApiKey(provider: ApiKeyProvider, slotIndex: number) {
    return requestJson<ApiKeyPoolSnapshot>(
      `/api/admin/api-keys/${encodeURIComponent(provider)}/${encodeURIComponent(String(slotIndex))}`,
      { method: 'DELETE' }
    );
  },
};

export interface StreamCallbacks {
  signal: AbortSignal;
  onMeta?: (data: {
    conversation: Conversation | null;
    userMessage: Message | null;
    model: string;
  }) => void;
  onChunk: (delta: string) => void;
  onDone?: (data: {
    message: Message | null;
    aborted?: boolean;
    paused?: boolean;
    escalated?: boolean;
    conversation: Conversation | null;
    metrics?: LatencyMetrics;
  }) => void;
  onError?: (errorMessage: string) => void;
}

export async function streamChatMessage(
  conversationId: string,
  payload: {
    message?: string;
    attachments?: MessageAttachment[];
    regenerate?: boolean;
    model?: string;
  },
  callbacks: StreamCallbacks
): Promise<void> {
  const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/chat`, {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify(payload),
    signal: callbacks.signal,
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new ApiError(
      errData.error || `Chat request failed (${response.status})`,
      response.status,
      errData
    );
  }

  if (!response.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawJson = dataLines.join('\n');
    let parsed: any;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }

    if (eventName === 'meta') {
      callbacks.onMeta?.(parsed);
    } else if (eventName === 'chunk') {
      if (typeof parsed.text === 'string') {
        callbacks.onChunk(parsed.text);
      }
    } else if (eventName === 'done') {
      callbacks.onDone?.(parsed);
    } else if (eventName === 'error') {
      callbacks.onError?.(parsed.error || 'Failed to generate AI response.');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separatorIdx = buffer.indexOf('\n\n');
    while (separatorIdx !== -1) {
      const block = buffer.slice(0, separatorIdx).trim();
      buffer = buffer.slice(separatorIdx + 2);
      if (block) processBlock(block);
      separatorIdx = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    processBlock(buffer.trim());
  }
}
