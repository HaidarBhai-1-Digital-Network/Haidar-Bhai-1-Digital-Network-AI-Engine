export type UserRole = 'admin' | 'user';
export type StudentTier = 'paid' | 'free';
export type SupportStaffRole = 'none' | 'super_admin' | 'admin' | 'support_officer' | 'viewer';
export type InvitationStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'RESEND_REQUIRED'
  | 'DEACTIVATED';
export type SupportState =
  | 'AI_ACTIVE'
  | 'WAITING_FOR_HUMAN'
  | 'HUMAN_ACTIVE'
  | 'RESOLVED'
  | 'AI_RESUMED';
export type SupportPriority = 'urgent' | 'normal' | 'low';
export type SupportQueueStatus =
  | 'new'
  | 'waiting_reply'
  | 'in_progress'
  | 'waiting_screenshot'
  | 'resolved';
export type SupportChannel = 'chat' | 'voice';
export type MessageSenderType = 'student' | 'ai' | 'officer' | 'system';

export const KNOWLEDGE_CATEGORIES = [
  'Company Introduction',
  'Mission & Vision',
  'Services & Products',
  'Business Activities',
  'Official Contact',
  'Company Policies',
  'FAQs',
  'Announcements',
] as const;

export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export type PurchaseVerificationType = 'course' | 'software' | 'bundle';
export type PurchaseVerificationSource =
  | 'manual'
  | 'website_webhook'
  | 'website_api'
  | 'bulk_import';

export interface VerifiedPurchaseRecord {
  id: string;
  email: string;
  phone: string;
  fullName: string;
  purchaseType: PurchaseVerificationType;
  productName: string;
  orderId: string;
  source: PurchaseVerificationSource;
  isActive: boolean;
  verifiedBy: string | null;
  notes: string;
  purchasedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface GeneratedImageResult {
  mimeType: string;
  dataUrl: string;
  caption: string;
  model: string;
  aspectRatio: string;
  quota: ImageQuotaStatus;
}

export type StudentVerificationStatus = 'verified' | 'pending' | 'rejected';
export type PaidVerificationRequestStatus = 'pending' | 'approved' | 'rejected';
export type PaidVerificationRequestType = 'register' | 'upgrade';

export interface PaidVerificationRequest {
  id: string;
  userId: string;
  email: string;
  fullName: string;
  phone: string;
  orderId: string;
  requestType: PaidVerificationRequestType;
  status: PaidVerificationRequestStatus;
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  phone?: string;
  role: UserRole;
  studentTier?: StudentTier;
  supportRole?: SupportStaffRole;
  designation?: string;
  department?: string;
  canResumeAi?: boolean;
  canManageInvitations?: boolean;
  isActive: boolean;
  verificationStatus?: StudentVerificationStatus;
  verificationNote?: string | null;
  verifiedPurchaseType?: PurchaseVerificationType | null;
  verifiedProductName?: string | null;
  verifiedOrderId?: string | null;
  boundDeviceCode?: string | null;
  boundDeviceLabel?: string | null;
  boundDeviceAt?: string | null;
  deviceLockedByViolation?: boolean;
  deviceBlockedAttempts?: number;
  lastBlockedDeviceAt?: string | null;
  lastBlockedDeviceLabel?: string | null;
  personalApiKeyCount?: number;
  personalGeminiKeys?: number;
  personalGroqKeys?: number;
  lastActiveAt?: string | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  ownerId: string;
  ownerType: 'user' | 'guest';
  title: string;
  model: string;
  supportState?: SupportState;
  supportChannel?: SupportChannel;
  createdAt: string;
  updatedAt: string;
}

export interface MessageAttachment {
  kind: 'image' | 'audio';
  mimeType: string;
  dataUrl: string;
  name?: string;
  durationSec?: number;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  senderType?: MessageSenderType;
  officerUserId?: string | null;
  officerName?: string | null;
  officerRole?: string | null;
  deliveryStatus?: 'sent' | 'failed';
  content: string;
  model: string | null;
  status: 'complete' | 'stopped' | 'error';
  attachments?: MessageAttachment[];
  sources?: GroundingSource[];
  createdAt: string;
}

export interface KnowledgeEntry {
  id: string;
  category: string;
  title: string;
  content: string;
  isVerified: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export interface AIModelDescriptor {
  id: string;
  label: string;
  provider: 'gemini';
  description: string;
  available: boolean;
}

export interface CapabilityModule {
  id: string;
  name: string;
  description: string;
  status: 'active' | 'pending_configuration';
  requirement: string;
  category: 'core' | 'multimodal' | 'tools' | 'integration';
}

export interface ImageQuotaStatus {
  limit: number;
  used: number;
  remaining: number;
  resetsAtUtc: string;
  featureEnabled: boolean;
  apiConfigured: boolean;
}

export type VoiceLanguagePreference = 'bn' | 'en' | 'auto';

export interface FeatureSettings {
  voiceInput: boolean;
  voiceResponses: boolean;
  imageUnderstanding: boolean;
  imageGeneration: boolean;
  fileUploads: boolean;
  webSearch: boolean;
  autonomousAgents: boolean;
  websiteIntegration: boolean;
  requireStudentVerification: boolean;
}

export interface CompanyProfile {
  companyName: string;
  productName: string;
  companyDescription: string;
  projectCreatorName: string;
  founderOrRepresentative: string;
  projectDevelopmentInfo: string;
  contactPerson: string;
  contactPhone: string;
  contactEmail: string;
  contactAddress: string;
  logoUrl: string;
  updatedBy: string | null;
  updatedAt: string;
}

export const SOFTWARE_RESOURCE_CATEGORIES = [
  'organization_tool',
  'zip_package',
  'pdf_guide',
  'software_guide',
] as const;

export type SoftwareResourceCategory = (typeof SOFTWARE_RESOURCE_CATEGORIES)[number];

export interface SoftwareResourceRecord {
  id: string;
  name: string;
  category: SoftwareResourceCategory;
  sortOrder: number;
  purpose: string;
  instructions: string;
  supportedEnvironment: string;
  outputLocation: string;
  troubleshooting: string;
  fileStructure: string;
  documentationRef: string;
  isApproved: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export interface CourseRecord {
  id: string;
  name: string;
  sortOrder: number;
  introduction: string;
  whatStudentsLearn: string;
  initialTopics: string;
  detailedSyllabus: string;
  practicalProjects: string;
  softwareAndTools: string;
  beginnerRequirements: string;
  learningOutcomes: string;
  classStructure: string;
  studentSupport: string;
  faqs: string;
  duration: string;
  fee: string;
  certificateInfo: string;
  admissionRequirements: string;
  classSchedule: string;
  isApproved: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export interface SystemSettings {
  systemInstructions: string;
  defaultModel: string;
  defaultVoiceLanguage: VoiceLanguagePreference;
  maxRequestsPerMinute: number;
  dailyImageLimit: number;
  featureSettings: FeatureSettings;
  updatedAt: string;
}

export interface AdminOverview {
  settings: SystemSettings;
  knowledge: KnowledgeEntry[];
  companyProfile: CompanyProfile;
  courses: CourseRecord[];
  softwareResources: SoftwareResourceRecord[];
  users: User[];
  verifiedStudents?: VerifiedPurchaseRecord[];
  pendingPaidRequestsCount?: number;
  pendingStoreOrdersCount?: number;
  analytics: {
      totalUsers: number;
      totalConversations: number;
      totalMessages: number;
      totalKnowledge: number;
      totalResources: number;
      supportOpen?: number;
      supportUrgent?: number;
    };
  models: AIModelDescriptor[];
  capabilities: CapabilityModule[];
}

export interface LatencyMetrics {
  historyLoadMs: number;
  backendPrepMs: number;
  ttftMs: number;
  totalMs: number;
  thinkingLevel: string;
  model: string;
}

export interface SupportingOfficerRef {
  id: string;
  name: string;
  designation: string;
}

export interface SupportInternalNote {
  id: string;
  conversationId: string;
  authorUserId: string;
  authorName: string;
  authorDesignation: string;
  content: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  conversationId: string;
  ownerId: string;
  ownerType: 'user' | 'guest';
  studentLabel: string;
  conversationTitle: string;
  channel: SupportChannel;
  supportState: SupportState;
  queueStatus: SupportQueueStatus;
  priority: SupportPriority;
  escalationReasonBn: string;
  summaryProblemBn: string;
  summaryAiTriedBn: string;
  summaryNeededBn: string;
  summaryNextStepBn: string;
  suggestedReply: string;
  draftReply: string;
  needsScreenshot: boolean;
  hasScreenshot: boolean;
  latestScreenshotDataUrl: string | null;
  latestStudentMessage: string;
  unreadStudentMessages: number;
  assignedOfficerId: string | null;
  assignedOfficerName: string | null;
  assignedOfficerDesignation?: string | null;
  supportingOfficers?: SupportingOfficerRef[];
  requestType?: string;
  reasonCode?: string;
  lastStudentMessageId?: string | null;
  notificationStatus?: 'published' | 'acknowledged';
  escalatedAt: string;
  lastStudentMessageAt: string;
  lastOfficerReplyAt: string | null;
  resolvedAt: string | null;
  resumedAt: string | null;
  updatedAt: string;
}

export interface SupportQueueCounts {
  totalOpen: number;
  urgent: number;
  normal: number;
  low: number;
  newRequests: number;
  waitingReply: number;
  waitingForHuman: number;
  inProgress: number;
  waitingScreenshot: number;
  resolved: number;
}

export interface SupportAuditLogEntry {
  id: string;
  conversationId: string | null;
  ticketId: string | null;
  actorUserId: string;
  actorName: string;
  actorRole: string;
  action: string;
  summary: string;
  createdAt: string;
}

export interface EmailProviderStatus {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'none';
  senderSummary: string;
}

export interface StaffInvitation {
  id: string;
  fullName: string;
  email: string;
  designation: string;
  assignedRole: Exclude<SupportStaffRole, 'none'>;
  department: string;
  shortNote: string;
  canResumeAi: boolean;
  canManageInvitations: boolean;
  status: InvitationStatus;
  deliveryStatus: 'sent' | 'failed' | 'manual_link' | 'pending';
  deliveryError: string | null;
  invitedByUserId: string;
  invitedByName: string;
  invitedByEmail: string;
  expiryHours: number;
  expiresAt: string;
  acceptedAt: string | null;
  acceptedUserId: string | null;
  acceptedUserLastActiveAt: string | null;
  acceptedUserIsActive: boolean | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvitationVerifyResponse {
  invitation: {
    id: string;
    fullName: string;
    email: string;
    designation: string;
    assignedRole: Exclude<SupportStaffRole, 'none'>;
    department: string;
    shortNote: string;
    status: InvitationStatus;
    expiresAt: string;
    invitedByName: string;
  };
  organization: {
    companyName: string;
    productName: string;
  };
}

export type OfficerAvailabilityStatus = 'ONLINE' | 'BUSY' | 'AWAY' | 'OFFLINE';

export type LiveSessionStatus =
  | 'REQUESTED'
  | 'ASSIGNED'
  | 'CONNECTING'
  | 'ACTIVE'
  | 'ENDED'
  | 'CANCELLED'
  | 'FAILED';

export type LiveSupportMode =
  | 'video'
  | 'audio'
  | 'screen_share'
  | 'file_transfer';

export type LiveMediaProvider = 'livekit' | 'webrtc';

export interface OfficerAvailability {
  userId: string;
  userName: string;
  designation: string;
  supportRole: SupportStaffRole;
  status: OfficerAvailabilityStatus;
  maxConcurrentSessions: number;
  activeSessionsCount: number;
  acceptsVideo: boolean;
  lastHeartbeatAt: string | null;
  updatedAt: string;
}

export interface LiveSupportSession {
  id: string;
  sessionCode: string;
  conversationId: string | null;
  ticketId: string | null;
  studentOwnerType: 'user' | 'guest';
  studentOwnerId: string;
  studentLabel: string;
  assignedOfficerId: string | null;
  assignedOfficerName: string | null;
  status: LiveSessionStatus;
  requestedModes: LiveSupportMode[];
  activeModes: LiveSupportMode[];
  mediaProvider: LiveMediaProvider;
  livekitRoomName: string;
  issueSummary: string;
  endedByRole: string | null;
  endedReason: string | null;
  requestedAt: string;
  assignedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  updatedAt: string;
}

export interface LiveSessionParticipant {
  id: string;
  sessionId: string;
  participantType: 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';
  actorId: string;
  displayName: string;
  joinedAt: string;
  leftAt: string | null;
  isConnected: boolean;
}

export interface LiveSessionAudioAttachment {
  mimeType: string;
  dataUrl: string;
  durationSec?: number;
}

export interface LiveSessionMessage {
  id: string;
  sessionId: string;
  senderRole: 'student' | 'officer' | 'admin' | 'system';
  senderId: string;
  senderName: string;
  messageType: 'text' | 'system' | 'remote_event' | 'file_notice';
  content: string;
  audio?: LiveSessionAudioAttachment | null;
  createdAt: string;
}

export interface LiveSessionFile {
  id: string;
  sessionId: string;
  uploaderRole: 'student' | 'officer' | 'admin';
  uploaderId: string;
  uploaderName: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256Checksum: string;
  expiresAt: string;
  downloadCount: number;
  revokedAt: string | null;
  createdAt: string;
}

export interface LiveSessionEvent {
  id: string;
  sessionId: string;
  actorRole: string;
  actorId: string;
  actorName: string;
  eventType: string;
  summary: string;
  createdAt: string;
}

export interface LiveSupportSettings {
  livekitConfigured: boolean;
  livekitUrl: string;
  preferredMediaProvider: LiveMediaProvider;
  maxFileSizeMb: number;
  fileExpiryMinutes: number;
  allowGuestLiveSupport: boolean;
  updatedAt: string;
}

export interface LiveSupportAvailabilitySummary {
  onlineOfficersCount: number;
  availableOfficersCount: number;
  acceptsVideo: boolean;
  livekitConfigured: boolean;
  mediaProvider: LiveMediaProvider;
  allowGuestLiveSupport: boolean;
}

export type ApiKeyProvider = 'gemini' | 'groq';
export type ApiKeyScope = 'student' | 'admin';
export type ApiKeySlotStatus = 'empty' | 'active' | 'cooldown' | 'error' | 'disabled';

export interface ApiKeySlotPublic {
  id: string | null;
  scope: ApiKeyScope;
  provider: ApiKeyProvider;
  slotIndex: number;
  configured: boolean;
  maskedKey: string;
  label: string;
  isEnabled: boolean;
  status: ApiKeySlotStatus;
  lastError: string | null;
  cooldownUntil: string | null;
  lastUsedAt: string | null;
  updatedAt: string | null;
}

export interface ApiKeyPoolSummary {
  configuredGemini: number;
  configuredGroq: number;
  activeGemini: number;
  activeGroq: number;
  hasEnvGeminiFallback: boolean;
  adminOperationalKeys?: number;
  hasAdminPoolFallback?: boolean;
  communityIdleGemini?: number;
  communityIdleGroq?: number;
  communityIdleOperationalKeys?: number;
  hasCommunityIdleFallback?: boolean;
  idleShareHours?: number;
  totalOperationalKeys: number;
  studentGeminiConfigured: number;
  studentGroqConfigured: number;
  studentTotalConfigured: number;
  studentTotalCapacity: number;
  studentEmptySlotsCount: number;
  studentAllSlotsFilled: boolean;
}

export interface ApiKeyPoolSnapshot {
  scope: ApiKeyScope;
  maxPerProvider: number;
  geminiSlots: ApiKeySlotPublic[];
  groqSlots: ApiKeySlotPublic[];
  summary: ApiKeyPoolSummary;
}

export type AdminStudentActivityKind =
  | 'audio_call'
  | 'video_call'
  | 'screen_share'
  | 'voice_message'
  | 'file_share'
  | 'text_message'
  | 'support_ticket'
  | 'paid_verification_request'
  | 'software_store_order'
  | 'device_lock_alert';

export type LiveCallKind = 'audio_call' | 'video_call' | 'screen_share' | 'file_share';

export interface AdminLobbyActivityEvent {
  type: 'lobby:student_activity';
  activityId: string;
  activityKind: AdminStudentActivityKind;
  isCall: boolean;
  sessionId?: string | null;
  conversationId?: string | null;
  sessionCode?: string | null;
  targetTab?: 'desk' | 'verified_students' | 'software_store' | 'users' | null;
  studentLabel: string;
  previewText: string;
  createdAt: string;
}

export interface StudentIncomingCallEvent {
  type: 'student:incoming_call';
  callId: string;
  callKind: 'audio_call' | 'video_call' | 'screen_share';
  session: LiveSupportSession;
  callerName: string;
  createdAt: string;
}

export interface StudentAdminSignalEvent {
  type: 'student:admin_signal';
  signalId: string;
  signalKind: 'text_message' | 'voice_message' | 'file_share';
  sessionId?: string | null;
  conversationId?: string | null;
  senderName: string;
  previewText: string;
  createdAt: string;
}

export interface LiveStudentDirectoryEntry {
  ownerType: 'user' | 'guest';
  ownerId: string;
  name: string;
  email: string;
  isOnlineInLobby: boolean;
  lastActiveAt: string | null;
  activeSessionId: string | null;
}

export type SoftwareStoreOrderStatus = 'pending' | 'approved' | 'rejected';

export interface SoftwareStoreItemRecord {
  id: string;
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
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SoftwareStorePublicItem {
  id: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  regularPriceBdt: number;
  offerPriceBdt: number;
  countdownEndAt: string | null;
  countdownLabel: string;
  sortOrder: number;
  accessStatus: 'none' | 'pending' | 'approved' | 'rejected' | 'device_locked';
  pendingTrxId: string | null;
  rejectionReason: string | null;
  deviceLockMessage?: string | null;
  unlockedDownloadUrl: string | null;
  updatedAt: string;
}

export interface SoftwareStoreOrderRecord {
  id: string;
  softwareId: string;
  softwareTitle: string;
  ownerKey: string;
  buyerName: string;
  buyerEmail: string;
  bkashTrxId: string;
  amountBdt: number;
  status: SoftwareStoreOrderStatus;
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  deviceCode?: string | null;
  deviceLabel?: string | null;
  deviceBoundAt?: string | null;
  deviceLockedByViolation?: boolean;
  deviceBlockedAttempts?: number;
  lastBlockedDeviceAt?: string | null;
  lastBlockedDeviceLabel?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SoftwareStorePaymentSettings {
  bkashNumber: string;
  bkashAccountType: 'Personal' | 'Merchant' | 'Agent';
  paymentNote: string;
  updatedAt: string;
}

export type EmailDeliveryMode = 'none' | 'gmail' | 'smtp' | 'resend';

export interface EmailDeliveryPublicSummary {
  mode: EmailDeliveryMode;
  configuredInDb: boolean;
  gmailUser: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  fromEmail: string;
  hasSavedSecret: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface AdminSecurityStatus {
  emailProvider: EmailProviderStatus;
  emailSettings?: EmailDeliveryPublicSummary;
  recovery: {
    hasLocalRecoveryKey: boolean;
    hasEnvRecoveryKey: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
  };
}

export interface CloudPersistenceStatus {
  enabled: boolean;
  providerLabel: string;
  restoredOnBoot: boolean;
  hadCloudSnapshot: boolean;
  lastSyncedAt: string | null;
  lastBytes: number | null;
  sha256Short: string | null;
  lastError: string | null;
  syncInProgress: boolean;
  hasCustomDataDir: boolean;
  hasFixedSessionSecret: boolean;
  hasFixedEncryptionSecret: boolean;
}
