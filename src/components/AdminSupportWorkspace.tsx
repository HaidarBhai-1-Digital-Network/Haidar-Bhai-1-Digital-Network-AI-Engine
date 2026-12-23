import {
  AlertCircle,
  BellRing,
  BookOpen,
  Check,
  CheckCircle2,
  Download,
  Eye,
  FileUp,
  Headphones,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  LogOut,
  Maximize2,
  MessageSquare,
  Mic,
  Minimize2,
  Monitor,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
  Users,
  Video,
  Voicemail,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../lib/api';
import {
  startOutgoingRingback,
  stopOutgoingRingback,
  unlockAdminAudio,
} from '../lib/liveCallChime';
import { useLiveSupportSession } from '../lib/useLiveSupportSession';
import { toast } from '../lib/toast';
import type {
  AdminLobbyActivityEvent,
  AdminStudentActivityKind,
  LiveCallKind,
  LiveSessionFile,
  LiveStudentDirectoryEntry,
  LiveSupportSession,
  Message,
  OfficerAvailabilityStatus,
  SupportInternalNote,
  SupportTicket,
  User,
} from '../types';
import { AdminModal, type AdminTab } from './AdminModal';
import { ApiKeySlotsPanel } from './ApiKeySlotsPanel';
import { CompanyLogoBadge } from './CompanyLogoBadge';
import {
  ChatInlineFileCard,
  LiveFilePreviewModal,
  LiveFileThumbnail,
  LiveFileTypeBadge,
  isImageFileRecord,
  matchLiveFileForMessage,
} from './LiveFilePreviewModal';
import { LiveMediaGrid } from './LiveMediaGrid';

interface AdminSupportWorkspaceProps {
  user: User;
  companyLogoUrl?: string;
  incomingCallFromLobby?: LiveSupportSession | null;
  ringingCall?: {
    session: LiveSupportSession | null;
    callKind: LiveCallKind;
    sessionId: string;
    sessionCode: string | null;
    studentLabel: string;
  } | null;
  pendingAnswerCall?: {
    session: LiveSupportSession | null;
    sessionId: string;
    callKind: LiveCallKind;
  } | null;
  onConsumePendingAnswerCall?: () => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onSilenceRingtone?: () => void;
  unreadActivityByKey?: Record<
    string,
    {
      count: number;
      lastKind: AdminStudentActivityKind;
      previewText: string;
      updatedAt: string;
    }
  >;
  onClearUnreadForKey?: (key: string) => void;
  latestActivity?: AdminLobbyActivityEvent | null;
  activeRequestAlarm?: AdminLobbyActivityEvent | null;
  onDismissRequestAlarm?: () => void;
  pendingPaidRequestsCount?: number;
  pendingStoreOrdersCount?: number;
  pendingRequestsPulse?: number;
  lobbyQueuePulse?: number;
  initialSubView?: 'desk' | 'manage';
  onExitAdmin: () => void;
  onLogout: () => Promise<void>;
  onSettingsUpdated: () => void;
  onAuthExpired?: () => void;
}

type QueueTabFilter = 'all' | 'waiting' | 'in_call' | 'resolved';

interface UnifiedQueueItem {
  key: string;
  studentName: string;
  studentBadge: string;
  topic: string;
  lastMessage: string;
  channel: string;
  bucket: 'waiting' | 'in_call' | 'resolved';
  statusLabel: string;
  isTicketResolved: boolean;
  sessionEndedOnly: boolean;
  updatedAt: string;
  session: LiveSupportSession | null;
  ticket: SupportTicket | null;
  isCallSession?: boolean;
}

const RESOLVED_SESSIONS_STORAGE_KEY = 'hb_admin_resolved_sessions_v1';

function loadManuallyResolvedSessions(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(RESOLVED_SESSIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function formatWaitMinutes(iso: string): string {
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'এখনই';
  if (mins < 60) return `${mins} মি.`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} ঘ.`;
}

function formatTicketClockTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatActivityBadgeLabel(kind: AdminStudentActivityKind): string {
  switch (kind) {
    case 'audio_call':
      return 'অডিও কল';
    case 'video_call':
      return 'ভিডিও কল';
    case 'screen_share':
      return 'স্ক্রিন শেয়ার';
    case 'voice_message':
      return 'ভয়েস মেসেজ';
    case 'file_share':
      return 'ফাইল শেয়ার';
    case 'support_ticket':
      return 'নতুন অনুরোধ';
    case 'paid_verification_request':
      return 'Paid আবেদন';
    case 'software_store_order':
      return 'সফটওয়্যার অর্ডার';
    case 'device_lock_alert':
      return 'ডিভাইস লক অ্যালার্ট';
    case 'text_message':
    default:
      return 'নতুন মেসেজ';
  }
}

export function AdminSupportWorkspace({
  user,
  companyLogoUrl,
  incomingCallFromLobby: _incomingCallFromLobby,
  ringingCall,
  pendingAnswerCall,
  onConsumePendingAnswerCall,
  soundEnabled = true,
  onToggleSound,
  onSilenceRingtone,
  unreadActivityByKey,
  onClearUnreadForKey,
  latestActivity,
  activeRequestAlarm = null,
  onDismissRequestAlarm,
  pendingPaidRequestsCount = 0,
  pendingStoreOrdersCount = 0,
  pendingRequestsPulse = 0,
  lobbyQueuePulse = 0,
  initialSubView = 'desk',
  onExitAdmin,
  onLogout,
  onSettingsUpdated,
  onAuthExpired,
}: AdminSupportWorkspaceProps) {
  const isSuperAdmin = user.role === 'admin' || user.supportRole === 'super_admin';
  const isAdminLevel = isSuperAdmin || user.supportRole === 'admin';
  const canManageTeamOrCourse =
    isSuperAdmin || (user.supportRole === 'admin' && Boolean(user.canManageInvitations));
  const isViewerOnly = user.supportRole === 'viewer';

  const [subView, setSubView] = useState<'desk' | 'manage'>(initialSubView);
  const [manageTabSignal, setManageTabSignal] = useState<{ tab: AdminTab; seq: number } | null>(
    null
  );
  const [adminApiKeysOpen, setAdminApiKeysOpen] = useState(false);
  const [logoPanelOpen, setLogoPanelOpen] = useState(false);
  const [logoDraftUrl, setLogoDraftUrl] = useState(companyLogoUrl || '');
  const [logoPreviewFailed, setLogoPreviewFailed] = useState(false);
  const [savingLogo, setSavingLogo] = useState(false);
  const [focusStageExpanded, setFocusStageExpanded] = useState(false);
  const prevAdminScreenLiveRef = useRef(false);

  useEffect(() => {
    setLogoDraftUrl(companyLogoUrl || '');
    setLogoPreviewFailed(false);
  }, [companyLogoUrl]);

  // Officer online status
  const [availabilityStatus, setAvailabilityStatus] =
    useState<OfficerAvailabilityStatus>('ONLINE');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Unified queue state
  const [liveSessions, setLiveSessions] = useState<LiveSupportSession[]>([]);
  const [openTickets, setOpenTickets] = useState<SupportTicket[]>([]);
  const [resolvedTickets, setResolvedTickets] = useState<SupportTicket[]>([]);
  const [queueFilter, setQueueFilter] = useState<QueueTabFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  // Selected Ticket Detail (for AI Assist, Chat History, Notes)
  const [ticketDetailMessages, setTicketDetailMessages] = useState<Message[]>([]);
  const [ticketInternalNotes, setTicketInternalNotes] = useState<SupportInternalNote[]>([]);
  const [ticketSnapshot, setTicketSnapshot] = useState<SupportTicket | null>(null);
  const [localSessionNotes, setLocalSessionNotes] = useState<Record<string, string[]>>({});

  // Center & Right Column Interaction State
  const [composerText, setComposerText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceTypingActive, setVoiceTypingActive] = useState(false);
  const [voiceTypingTranscribing, setVoiceTypingTranscribing] = useState(false);
  const [voiceTypingSeconds, setVoiceTypingSeconds] = useState(0);
  const [answeringKey, setAnsweringKey] = useState<string | null>(null);
  const [callingKey, setCallingKey] = useState<string | null>(null);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [directoryStudents, setDirectoryStudents] = useState<LiveStudentDirectoryEntry[]>([]);
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [callingStudentPending, setCallingStudentPending] = useState<{
    sessionId: string;
    studentName: string;
    callKind: 'audio_call' | 'video_call' | 'screen_share';
  } | null>(null);
  const [resolving, setResolving] = useState(false);
  const [requestingScreen, setRequestingScreen] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [adminAudioCallOn, setAdminAudioCallOn] = useState(false);
  const [adminVideoCallOn, setAdminVideoCallOn] = useState(false);
  const [adminScreenCallOn, setAdminScreenCallOn] = useState(false);

  // AI Assist panel inside Right Column
  const [aiAssistOpen, setAiAssistOpen] = useState(false);
  const [aiDraftText, setAiDraftText] = useState('');
  const [simplifying, setSimplifying] = useState(false);
  const [privatePrompt, setPrivatePrompt] = useState('');
  const [privateAnswer, setPrivateAnswer] = useState<string | null>(null);
  const [askingAi, setAskingAi] = useState(false);

  // Session Notes
  const [noteInput, setNoteInput] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Banners
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);
  const [visibleActivityBanner, setVisibleActivityBanner] =
    useState<AdminLobbyActivityEvent | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [previewImage, setPreviewImage] = useState<{ src: string; title: string } | null>(null);
  const [previewFile, setPreviewFile] = useState<LiveSessionFile | null>(null);
  const [manuallyResolvedSessionIds, setManuallyResolvedSessionIds] = useState<
    Record<string, boolean>
  >(() => loadManuallyResolvedSessions());

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollChatRef = useRef(true);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);
  const voiceStartedAtRef = useRef<number>(0);
  const vtSpeechRecRef = useRef<any>(null);
  const vtStreamRef = useRef<MediaStream | null>(null);
  const vtRecorderRef = useRef<MediaRecorder | null>(null);
  const vtChunksRef = useRef<Blob[]>([]);
  const vtTimerRef = useRef<number | null>(null);
  const vtBaseRef = useRef('');
  const vtFinalRef = useRef('');
  const vtManualStopRef = useRef(false);
  const vtDiscardRef = useRef(false);
  const prevActiveSessionIdRef = useRef<string | null>(null);
  const prevAdminScreenRef = useRef(false);
  const pendingAutoMediaRef = useRef<{
    sessionId: string;
    callKind: 'audio_call' | 'video_call' | 'share_screen' | 'view_screen_share';
  } | null>(null);
  const lastLoadedConvIdRef = useRef<string | null>(null);
  const authExpiredNotifiedRef = useRef(false);

  useEffect(() => {
    if (!previewImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewImage(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewImage]);

  const showNotice = useCallback((msg: string) => {
    setWorkspaceNotice(msg);
    window.setTimeout(() => {
      setWorkspaceNotice((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const handleUnauthorizedError = useCallback(() => {
    setSessionExpired(true);
    setWorkspaceError(
      'আপনার অ্যাডমিন সেশন লগআউট বা মেয়াদোত্তীর্ণ হয়েছে (অন্য ট্যাব থেকে Sign out করা হয়ে থাকতে পারে)। টিকেট দেখতে পুনরায় Sign In করুন।'
    );
    if (!authExpiredNotifiedRef.current) {
      authExpiredNotifiedRef.current = true;
      onAuthExpired?.();
    }
  }, [onAuthExpired]);

  // Load Officer Availability on mount
  useEffect(() => {
    if (isViewerOnly) return;
    void api
      .getOfficerLiveAvailability()
      .then((res) => {
        if (res.availability?.status) {
          setAvailabilityStatus(res.availability.status);
        }
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorizedError();
        }
      });
  }, [handleUnauthorizedError, isViewerOnly]);

  const handleStatusChange = async (next: OfficerAvailabilityStatus) => {
    if (isViewerOnly || updatingStatus) return;
    setUpdatingStatus(true);
    setWorkspaceError(null);
    try {
      const res = await api.updateOfficerLiveAvailability({
        status: next,
        acceptsVideo: true,
      });
      setAvailabilityStatus(res.availability?.status || next);
      showNotice(`অবস্থান আপডেট হয়েছে: ${next}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleUnauthorizedError();
      } else {
        setWorkspaceError(err instanceof Error ? err.message : 'Status আপডেট করা যায়নি।');
      }
    } finally {
      setUpdatingStatus(false);
    }
  };

  const upsertLiveSessionInState = useCallback((sess: LiveSupportSession | null | undefined) => {
    if (!sess || !sess.id) return;
    setLiveSessions((prev) => {
      const idx = prev.findIndex((item) => item.id === sess.id);
      if (idx === -1) {
        return [sess, ...prev];
      }
      const next = [...prev];
      next[idx] = sess;
      return next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, []);

  // Fetch unified Queue + History + Support Tickets
  const refreshQueue = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingQueue(true);
      try {
        const [queueResult, adminSessionsResult, openTicketsResult, resolvedTicketsResult] =
          await Promise.allSettled([
            api.getLiveSupportQueue(),
            isAdminLevel
              ? api.getAdminLiveSupportSessions('all', 50)
              : Promise.resolve({ sessions: [] as LiveSupportSession[], officers: [] }),
            api.getSupportQueue({ filter: 'open_all' }),
            api.getSupportQueue({ filter: 'resolved' }),
          ]);

        const results = [queueResult, adminSessionsResult, openTicketsResult, resolvedTicketsResult];
        const rejectedReasons = results
          .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
          .map((r) => r.reason);

        const has401 = rejectedReasons.some(
          (reason) => reason instanceof ApiError && reason.status === 401
        );
        if (has401) {
          handleUnauthorizedError();
          return;
        }

        if (queueResult.status === 'fulfilled' || adminSessionsResult.status === 'fulfilled') {
          const sessionMap = new Map<string, LiveSupportSession>();
          if (adminSessionsResult.status === 'fulfilled') {
            for (const s of adminSessionsResult.value.sessions || []) {
              sessionMap.set(s.id, s);
            }
          }
          if (queueResult.status === 'fulfilled') {
            for (const s of queueResult.value.queue || []) {
              sessionMap.set(s.id, s);
            }
          }
          if (queueResult.status === 'fulfilled' && (!isAdminLevel || adminSessionsResult.status === 'fulfilled')) {
            setLiveSessions(
              Array.from(sessionMap.values()).sort((a, b) =>
                b.updatedAt.localeCompare(a.updatedAt)
              )
            );
          } else {
            setLiveSessions((prev) => {
              const merged = new Map<string, LiveSupportSession>();
              for (const s of prev) merged.set(s.id, s);
              for (const s of sessionMap.values()) merged.set(s.id, s);
              return Array.from(merged.values()).sort((a, b) =>
                b.updatedAt.localeCompare(a.updatedAt)
              );
            });
          }
        }

        if (openTicketsResult.status === 'fulfilled') {
          setOpenTickets(openTicketsResult.value.tickets || []);
        }
        if (resolvedTicketsResult.status === 'fulfilled') {
          setResolvedTickets(resolvedTicketsResult.value.tickets || []);
        }

        if (rejectedReasons.length === 0) {
          setSessionExpired(false);
          authExpiredNotifiedRef.current = false;
          setWorkspaceError((prev) =>
            prev && (prev.includes('সাপোর্ট কিউ লোড করা যায়নি') || prev.includes('সেশন লগআউট'))
              ? null
              : prev
          );
        } else if (!silent || rejectedReasons.length === results.length) {
          const firstErr = rejectedReasons[0];
          setWorkspaceError(
            firstErr instanceof Error ? firstErr.message : 'সাপোর্ট কিউ লোড করা যায়নি।'
          );
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorizedError();
        } else if (!silent) {
          setWorkspaceError(
            err instanceof Error ? err.message : 'সাপোর্ট কিউ লোড করা যায়নি।'
          );
        }
      } finally {
        if (!silent) setLoadingQueue(false);
      }
    },
    [handleUnauthorizedError, isAdminLevel]
  );

  useEffect(() => {
    void refreshQueue(false);
    const timer = window.setInterval(() => {
      void refreshQueue(true);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [refreshQueue]);

  // Trigger immediate queue refresh whenever unified staff-lobby WS emits an update
  useEffect(() => {
    if (lobbyQueuePulse > 0) {
      void refreshQueue(true);
    }
  }, [lobbyQueuePulse, refreshQueue]);

  // Show transient activity notification strip inside Admin Panel for regular chat/voice events
  useEffect(() => {
    if (
      !latestActivity ||
      latestActivity.isCall ||
      latestActivity.activityKind === 'paid_verification_request' ||
      latestActivity.activityKind === 'software_store_order' ||
      latestActivity.activityKind === 'support_ticket'
    ) {
      return;
    }
    setVisibleActivityBanner(latestActivity);
    const id = latestActivity.activityId;
    const timer = window.setTimeout(() => {
      setVisibleActivityBanner((prev) => (prev?.activityId === id ? null : prev));
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [latestActivity]);

  // Build unified queue list
  const unifiedItems = useMemo<UnifiedQueueItem[]>(() => {
    const items: UnifiedQueueItem[] = [];
    const consumedConvIds = new Set<string>();

    const ticketsByConv = new Map<string, SupportTicket>();
    for (const t of [...openTickets, ...resolvedTickets]) {
      ticketsByConv.set(t.conversationId, t);
    }

    // 1) Process Live Sessions first (with linked tickets if present)
    for (const sess of liveSessions) {
      const linkedTicket = sess.conversationId
        ? ticketsByConv.get(sess.conversationId) || null
        : null;
      if (linkedTicket) {
        consumedConvIds.add(linkedTicket.conversationId);
      }

      const isEnded =
        sess.status === 'ENDED' ||
        sess.status === 'CANCELLED' ||
        sess.status === 'FAILED';
      const sessHasCall =
        sess.activeModes.some(
          (m) => m === 'audio' || m === 'video' || m === 'screen_share'
        ) ||
        sess.requestedModes.some(
          (m) => m === 'audio' || m === 'video' || m === 'screen_share'
        );
      const isActiveCall =
        sessHasCall &&
        (sess.status === 'ASSIGNED' ||
          sess.status === 'CONNECTING' ||
          sess.status === 'ACTIVE');

      const isTicketResolved = linkedTicket
        ? linkedTicket.queueStatus === 'resolved' || linkedTicket.supportState === 'RESOLVED'
        : sess.endedReason === 'Marked as resolved by support counselor' ||
          Boolean(manuallyResolvedSessionIds[sess.id]);

      const isTicketInProgress = Boolean(
        linkedTicket &&
          (linkedTicket.queueStatus === 'in_progress' ||
            linkedTicket.supportState === 'HUMAN_ACTIVE')
      );

      const bucket: UnifiedQueueItem['bucket'] = isTicketResolved
        ? 'resolved'
        : isActiveCall || isTicketInProgress
          ? 'in_call'
          : 'waiting';

      const statusLabel = isTicketResolved
        ? 'সমাধান হয়েছে'
        : isActiveCall
          ? 'চলমান (In Call)'
          : isEnded
            ? 'সেশন শেষ · সমাধান বাকি'
            : sessHasCall
              ? 'অপেক্ষমান (Waiting)'
              : sess.status === 'REQUESTED'
                ? 'নতুন মেসেজ / ফাইল'
                : 'মেসেজ / ফাইল চালু';

      const lastMsgText =
        (linkedTicket?.latestStudentMessage || '').trim() ||
        (sess.issueSummary || '').trim() ||
        'লাইভ সাপোর্ট অনুরোধ';

      items.push({
        key: `sess:${sess.id}`,
        studentName: sess.studentLabel || linkedTicket?.studentLabel || 'Guest Student',
        studentBadge: sess.sessionCode,
        topic:
          (sess.issueSummary || '').trim() ||
          (linkedTicket?.conversationTitle || '').trim() ||
          lastMsgText,
        lastMessage: lastMsgText,
        channel:
          sess.activeModes.length > 0
            ? sess.activeModes.join(', ')
            : 'Live Call / Support',
        bucket,
        statusLabel,
        isTicketResolved,
        sessionEndedOnly: isEnded && !isTicketResolved,
        updatedAt: sess.updatedAt,
        session: sess,
        ticket: linkedTicket,
        isCallSession: sessHasCall,
      });
    }

    // 2) Add remaining tickets without a live session
    for (const ticket of [...openTickets, ...resolvedTickets]) {
      if (consumedConvIds.has(ticket.conversationId)) continue;
      consumedConvIds.add(ticket.conversationId);
      const isResolved =
        ticket.queueStatus === 'resolved' || ticket.supportState === 'RESOLVED';
      const isInProgress =
        ticket.queueStatus === 'in_progress' || ticket.supportState === 'HUMAN_ACTIVE';
      const bucket: UnifiedQueueItem['bucket'] = isResolved
        ? 'resolved'
        : isInProgress
          ? 'in_call'
          : 'waiting';
      const lastMsgText =
        (ticket.latestStudentMessage || '').trim() ||
        (ticket.conversationTitle || '').trim() ||
        'সাপোর্ট টিকেট';

      items.push({
        key: `ticket:${ticket.conversationId}`,
        studentName: ticket.studentLabel || 'Student',
        studentBadge: `#${ticket.conversationId.slice(-5).toUpperCase()}`,
        topic:
          (ticket.conversationTitle || '').trim() ||
          lastMsgText,
        lastMessage: lastMsgText,
        channel: ticket.channel === 'voice' ? 'Voice Escalation' : 'Chat Support',
        bucket,
        statusLabel: isResolved
          ? 'সমাধান হয়েছে'
          : isInProgress
            ? 'চলমান (Active)'
            : 'অপেক্ষমান (Waiting)',
        isTicketResolved: isResolved,
        sessionEndedOnly: false,
        updatedAt: ticket.updatedAt,
        session: null,
        ticket,
      });
    }

    return items.sort((a, b) => {
      const rank = (x: UnifiedQueueItem) =>
        x.bucket === 'waiting' ? 0 : x.bucket === 'in_call' ? 1 : 2;
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [liveSessions, manuallyResolvedSessionIds, openTickets, resolvedTickets]);

  const counts = useMemo(() => {
    let waiting = 0;
    let inCall = 0;
    let resolved = 0;
    for (const item of unifiedItems) {
      if (item.bucket === 'waiting') waiting++;
      else if (item.bucket === 'in_call') inCall++;
      else resolved++;
    }
    return { waiting, inCall, resolved, all: unifiedItems.length };
  }, [unifiedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (queueFilter === 'waiting' && item.bucket !== 'waiting') return false;
      if (queueFilter === 'in_call' && item.bucket !== 'in_call') return false;
      if (queueFilter === 'resolved' && item.bucket !== 'resolved') return false;
      if (!q) return true;
      return (
        item.studentName.toLowerCase().includes(q) ||
        item.studentBadge.toLowerCase().includes(q) ||
        item.topic.toLowerCase().includes(q) ||
        item.lastMessage.toLowerCase().includes(q)
      );
    });
  }, [queueFilter, searchQuery, unifiedItems]);

  const selectedItem = useMemo(
    () => unifiedItems.find((i) => i.key === selectedKey) || null,
    [selectedKey, unifiedItems]
  );

  // Sync activeSessionId strictly to the currently selected ticket so one ticket never leaks into another
  useEffect(() => {
    if (!selectedKey) {
      setActiveSessionId(null);
      return;
    }
    if (selectedItem?.session) {
      setActiveSessionId(selectedItem.session.id);
    } else if (selectedKey.startsWith('sess:')) {
      setActiveSessionId(selectedKey.slice(5));
    } else if (selectedItem) {
      setActiveSessionId(null);
    }
  }, [selectedItem, selectedKey]);

  // Fetch ticket detail when selectedItem has a ticket (also silently re-syncs when student sends follow-ups)
  const activeConversationId =
    selectedItem?.ticket?.conversationId || selectedItem?.session?.conversationId || null;

  useEffect(() => {
    if (!activeConversationId) {
      lastLoadedConvIdRef.current = null;
      setTicketDetailMessages([]);
      setTicketInternalNotes([]);
      setTicketSnapshot(null);
      setAiDraftText('');
      setPrivateAnswer(null);
      return;
    }
    const isConvSwitch = lastLoadedConvIdRef.current !== activeConversationId;
    lastLoadedConvIdRef.current = activeConversationId;
    let cancelled = false;
    void api
      .getSupportTicketDetail(activeConversationId)
      .then((res) => {
        if (cancelled) return;
        setTicketSnapshot(res.ticket);
        setTicketDetailMessages(res.messages || []);
        setTicketInternalNotes(res.internalNotes || []);
        if (isConvSwitch) {
          setAiDraftText(res.ticket.draftReply || res.ticket.suggestedReply || '');
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeConversationId, lobbyQueuePulse]);

  const loadStudentDirectory = useCallback(async (silent = false) => {
    if (isViewerOnly) return;
    if (!silent) setLoadingDirectory(true);
    try {
      const res = await api.listLiveSupportStudents();
      setDirectoryStudents(res.students || []);
    } catch {
      // Non-critical directory fetch
    } finally {
      if (!silent) setLoadingDirectory(false);
    }
  }, [isViewerOnly]);

  useEffect(() => {
    if (!directoryOpen) return;
    void loadStudentDirectory(false);
  }, [directoryOpen, lobbyQueuePulse, loadStudentDirectory]);

  const {
    loading: sessionLoading,
    error: sessionError,
    wsConnected,
    myPeerId,
    connectedPeers,
    livekitRemotePeers,
    session: liveSession,
    setSession: setLiveSession,
    messages: liveMessages,
    files: liveFiles,
    studentCallResponse,
    micEnabled,
    cameraEnabled,
    screenShareEnabled,
    mediaBusy,
    localCameraStream,
    localScreenStream,
    localScreenSurface,
    sameDeviceScreenMirrorRisk,
    remoteMediaEntries,
    toggleMicrophone,
    toggleCamera,
    enableCallMedia,
    toggleScreenShare,
    sendChatMessage,
    recordUploadedFile,
    stopAllMedia,
    unlockMediaPlayback,
  } = useLiveSupportSession({
    sessionId: activeSessionId,
    open: Boolean(activeSessionId),
    asRole: isViewerOnly ? 'monitor' : 'officer',
  });

  const liveSessionEnded =
    liveSession?.status === 'ENDED' ||
    liveSession?.status === 'CANCELLED' ||
    liveSession?.status === 'FAILED';

  const isAdminAnyScreenShareLive = Boolean(
    activeSessionId &&
      !liveSessionEnded &&
      (localScreenStream || remoteMediaEntries.some((e) => e.isScreen))
  );

  useEffect(() => {
    if (prevAdminScreenLiveRef.current !== isAdminAnyScreenShareLive) {
      prevAdminScreenLiveRef.current = isAdminAnyScreenShareLive;
      setFocusStageExpanded(isAdminAnyScreenShareLive);
    }
  }, [isAdminAnyScreenShareLive]);

  // Keep liveSessions hydrated with active liveSession or incoming ringingCall session so selectedItem never drops
  useEffect(() => {
    if (ringingCall?.session) {
      upsertLiveSessionInState(ringingCall.session);
    }
  }, [ringingCall?.session, upsertLiveSessionInState]);

  useEffect(() => {
    if (!liveSession || liveSession.id !== activeSessionId) return;
    setLiveSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === liveSession.id);
      if (idx === -1) {
        return [liveSession, ...prev];
      }
      const existing = prev[idx];
      if (
        existing.updatedAt === liveSession.updatedAt &&
        existing.status === liveSession.status &&
        existing.conversationId === liveSession.conversationId &&
        existing.ticketId === liveSession.ticketId
      ) {
        return prev;
      }
      const next = [...prev];
      next[idx] = liveSession;
      return next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, [activeSessionId, liveSession]);

  // Reset independent call button states when switching sessions or when session ends
  useEffect(() => {
    if (prevActiveSessionIdRef.current !== activeSessionId) {
      prevActiveSessionIdRef.current = activeSessionId;
      setAdminAudioCallOn(false);
      setAdminVideoCallOn(false);
      setAdminScreenCallOn(false);
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (!liveSession || liveSessionEnded) {
      setAdminAudioCallOn(false);
      setAdminVideoCallOn(false);
      setAdminScreenCallOn(false);
    }
  }, [liveSession, liveSessionEnded]);

  const remoteStudents = useMemo(() => {
    const merged = [...livekitRemotePeers, ...connectedPeers];
    return merged.filter((p) => p.peerId !== myPeerId && p.role === 'student');
  }, [connectedPeers, livekitRemotePeers, myPeerId]);

  // Auto-enable officer microphone/camera/screen right after answering or placing a call once WS & session are connected
  useEffect(() => {
    const pending = pendingAutoMediaRef.current;
    if (!pending || activeSessionId !== pending.sessionId || sessionLoading || !wsConnected) {
      return;
    }
    if (!liveSession || liveSessionEnded || isViewerOnly) return;
    pendingAutoMediaRef.current = null;
    if (pending.callKind === 'share_screen') {
      void toggleScreenShare().then((ok) => {
        if (ok) {
          setAdminScreenCallOn(true);
          void enableCallMedia({ audio: true });
        } else {
          setAdminScreenCallOn(false);
          if (
            !adminAudioCallOn &&
            !adminVideoCallOn &&
            !cameraEnabled &&
            !micEnabled &&
            remoteStudents.length === 0
          ) {
            stopOutgoingRingback();
            setCallingStudentPending((prev) => (prev?.sessionId === pending.sessionId ? null : prev));
            void api
              .endLiveSupportSession(pending.sessionId, 'Screen share cancelled', 'officer')
              .then((endRes) => {
                setLiveSession(endRes.session);
                void refreshQueue(true);
              })
              .catch(() => {});
          }
        }
      });
      return;
    }
    if (pending.callKind === 'view_screen_share') {
      void enableCallMedia({ audio: true }).then(({ audioOk }) => {
        setAdminAudioCallOn(audioOk);
      });
      return;
    }
    if (pending.callKind === 'video_call') {
      void enableCallMedia({ audio: true, video: true }).then(({ audioOk, videoOk }) => {
        if (videoOk || audioOk) {
          setAdminVideoCallOn(true);
        } else {
          setAdminVideoCallOn(false);
        }
        if (audioOk && !videoOk) {
          setWorkspaceError(
            'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে।'
          );
        } else if (!audioOk) {
          setWorkspaceError(
            'মাইক্রোফোন স্বয়ংক্রিয়ভাবে চালু করা যায়নি — কথা বলতে "অডিও কল" বাটনে ক্লিক করে অনুমতি দিন।'
          );
        }
      });
      return;
    }
    void enableCallMedia({ audio: true }).then(({ audioOk }) => {
      setAdminAudioCallOn(audioOk);
      if (!audioOk) {
        setWorkspaceError(
          'মাইক্রোফোন স্বয়ংক্রিয়ভাবে চালু করা যায়নি — কথা বলতে "অডিও কল" বাটনে ক্লিক করে অনুমতি দিন।'
        );
      }
    });
  }, [
    activeSessionId,
    adminAudioCallOn,
    adminVideoCallOn,
    cameraEnabled,
    enableCallMedia,
    isViewerOnly,
    liveSession,
    liveSessionEnded,
    micEnabled,
    refreshQueue,
    remoteStudents.length,
    sessionLoading,
    setLiveSession,
    toggleScreenShare,
    wsConnected,
  ]);

  const isOutgoingStudentRing = Boolean(
    callingStudentPending &&
      activeSessionId === callingStudentPending.sessionId &&
      liveSession &&
      !liveSessionEnded &&
      remoteStudents.length === 0
  );

  const sessionHasCallMode = Boolean(
    liveSession &&
      !liveSessionEnded &&
      (liveSession.activeModes.some(
        (m) => m === 'audio' || m === 'video' || m === 'screen_share'
      ) ||
        liveSession.requestedModes.some(
          (m) => m === 'audio' || m === 'video' || m === 'screen_share'
        ))
  );

  const hasLiveCallNow = Boolean(
    liveSession &&
      !liveSessionEnded &&
      (adminAudioCallOn ||
        adminVideoCallOn ||
        adminScreenCallOn ||
        micEnabled ||
        cameraEnabled ||
        screenShareEnabled ||
        remoteMediaEntries.length > 0 ||
        isOutgoingStudentRing ||
        sessionHasCallMode)
  );

  useEffect(() => {
    if (!isOutgoingStudentRing || !callingStudentPending) {
      stopOutgoingRingback();
      return;
    }
    startOutgoingRingback(callingStudentPending.sessionId);
    return () => {
      stopOutgoingRingback(callingStudentPending.sessionId);
    };
  }, [callingStudentPending, isOutgoingStudentRing]);

  useEffect(() => {
    if (!callingStudentPending) return;
    if (
      liveSessionEnded ||
      (activeSessionId === callingStudentPending.sessionId && remoteStudents.length > 0)
    ) {
      stopOutgoingRingback(callingStudentPending.sessionId);
      setCallingStudentPending(null);
    }
  }, [activeSessionId, callingStudentPending, liveSessionEnded, remoteStudents.length]);

  useEffect(() => {
    if (!studentCallResponse) return;
    if (studentCallResponse.type === 'declined') {
      stopOutgoingRingback();
      setCallingStudentPending(null);
      setWorkspaceError(
        `${studentCallResponse.studentName || 'শিক্ষার্থী'} কলটি রিসিভ করেননি / কেটে দিয়েছেন।`
      );
    } else if (studentCallResponse.type === 'answered') {
      stopOutgoingRingback();
      setCallingStudentPending(null);
      showNotice(`${studentCallResponse.studentName || 'শিক্ষার্থী'} কল রিসিভ করেছেন!`);
    }
  }, [showNotice, studentCallResponse]);

  useEffect(() => {
    if (!hasLiveCallNow || !liveSession || liveSessionEnded) {
      setElapsedSec(0);
      return;
    }
    const anchor = liveSession.startedAt || liveSession.requestedAt;
    const calc = () =>
      Math.max(0, Math.floor((Date.now() - new Date(anchor).getTime()) / 1000));
    setElapsedSec(calc());
    const timer = window.setInterval(() => setElapsedSec(calc()), 1000);
    return () => window.clearInterval(timer);
  }, [hasLiveCallNow, liveSession, liveSessionEnded]);

  useEffect(() => {
    shouldAutoScrollChatRef.current = true;
  }, [selectedKey]);

  useEffect(() => {
    const el = chatListRef.current;
    if (!el || !shouldAutoScrollChatRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [liveMessages.length, ticketDetailMessages.length, liveFiles.length]);

  const handleChatListScroll = useCallback(() => {
    const el = chatListRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollChatRef.current = distanceFromBottom < 80;
  }, []);

  const stopVoiceCleanup = useCallback(() => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
      try {
        voiceRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    voiceRecorderRef.current = null;
    if (voiceStreamRef.current) {
      voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
    }
    voiceChunksRef.current = [];
    setVoiceRecording(false);
    setVoiceSeconds(0);
  }, []);

  const stopVoiceTyping = useCallback((discard = false) => {
    vtManualStopRef.current = true;
    vtDiscardRef.current = discard;
    if (discard) {
      vtBaseRef.current = '';
      vtFinalRef.current = '';
    }
    if (vtSpeechRecRef.current) {
      try {
        if (discard) {
          vtSpeechRecRef.current.abort();
        } else {
          vtSpeechRecRef.current.stop();
        }
      } catch {
        // Ignore
      }
      vtSpeechRecRef.current = null;
    }
    if (vtRecorderRef.current && vtRecorderRef.current.state !== 'inactive') {
      try {
        vtRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    if (vtTimerRef.current !== null) {
      window.clearInterval(vtTimerRef.current);
      vtTimerRef.current = null;
    }
    setVoiceTypingActive(false);
    setVoiceTypingSeconds(0);
  }, []);

  useEffect(() => {
    return () => {
      stopVoiceCleanup();
      vtManualStopRef.current = true;
      try {
        vtSpeechRecRef.current?.abort();
      } catch {
        // Ignore
      }
      vtStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (vtTimerRef.current !== null) {
        window.clearInterval(vtTimerRef.current);
      }
    };
  }, [stopVoiceCleanup]);

  const clearItemUnread = useCallback(
    (item: UnifiedQueueItem) => {
      onClearUnreadForKey?.(item.key);
      if (item.session?.id) onClearUnreadForKey?.(`sess:${item.session.id}`);
      if (item.session?.conversationId) {
        onClearUnreadForKey?.(`ticket:${item.session.conversationId}`);
      }
      if (item.ticket?.conversationId) {
        onClearUnreadForKey?.(`ticket:${item.ticket.conversationId}`);
      }
    },
    [onClearUnreadForKey]
  );

  const handleSelectItem = (item: UnifiedQueueItem) => {
    if (selectedKey !== item.key) {
      setComposerText('');
      setNoteInput('');
      setPrivatePrompt('');
      setPrivateAnswer(null);
      setPreviewImage(null);
      setPreviewFile(null);
      stopVoiceCleanup();
      stopVoiceTyping(true);
    }
    setSelectedKey(item.key);
    setWorkspaceError(null);
    clearItemUnread(item);
    if (item.session) {
      setActiveSessionId(item.session.id);
    } else {
      setActiveSessionId(null);
    }
  };

  const handleAnswerCall = async (item: UnifiedQueueItem) => {
    if (isViewerOnly) return;
    unlockAdminAudio();
    unlockMediaPlayback();
    setAnsweringKey(item.key);
    setWorkspaceError(null);
    onSilenceRingtone?.();
    clearItemUnread(item);
    try {
      let acceptedSession: LiveSupportSession | null = item.session;
      let sessionIdToJoin = item.session?.id || null;
      if (item.session && item.session.status === 'REQUESTED') {
        const res = await api.acceptLiveSupportSession(item.session.id);
        acceptedSession = res.session;
        sessionIdToJoin = res.session.id;
      } else if (!item.session && item.ticket) {
        const res = await api.startLiveSessionFromTicket(item.ticket.conversationId);
        acceptedSession = res.session;
        sessionIdToJoin = res.session.id;
      }
      if (acceptedSession) {
        upsertLiveSessionInState(acceptedSession);
        if (acceptedSession.id === activeSessionId) {
          setLiveSession(acceptedSession);
        }
      }
      const primaryMode = acceptedSession?.requestedModes?.[0];
      const resolvedKind: 'audio_call' | 'video_call' | 'screen_share' =
        primaryMode === 'video'
          ? 'video_call'
          : primaryMode === 'screen_share'
            ? 'screen_share'
            : 'audio_call';

      if (sessionIdToJoin) {
        setSelectedKey(`sess:${sessionIdToJoin}`);
        if (
          sessionIdToJoin === activeSessionId &&
          !sessionLoading &&
          wsConnected &&
          liveSession &&
          !liveSessionEnded
        ) {
          pendingAutoMediaRef.current = null;
          if (resolvedKind === 'video_call') {
            void enableCallMedia({ audio: true, video: true }).then(({ audioOk, videoOk }) => {
              setAdminVideoCallOn(videoOk || audioOk);
              if (audioOk && !videoOk) {
                setWorkspaceError(
                  'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে।'
                );
              } else if (!audioOk) {
                setWorkspaceError(
                  'মাইক্রোফোন স্বয়ংক্রিয়ভাবে চালু করা যায়নি — কথা বলতে "অডিও কল" বাটনে ক্লিক করে অনুমতি দিন।'
                );
              }
            });
          } else if (resolvedKind === 'screen_share') {
            void enableCallMedia({ audio: true }).then(({ audioOk }) => {
              setAdminAudioCallOn(audioOk);
            });
          } else {
            void enableCallMedia({ audio: true }).then(({ audioOk }) => {
              setAdminAudioCallOn(audioOk);
              if (!audioOk) {
                setWorkspaceError(
                  'মাইক্রোফোন স্বয়ংক্রিয়ভাবে চালু করা যায়নি — কথা বলতে "অডিও কল" বাটনে ক্লিক করে অনুমতি দিন।'
                );
              }
            });
          }
        } else {
          pendingAutoMediaRef.current = {
            sessionId: sessionIdToJoin,
            callKind: resolvedKind === 'screen_share' ? 'view_screen_share' : resolvedKind,
          };
          setActiveSessionId(sessionIdToJoin);
        }
      } else {
        setSelectedKey(item.key);
      }
      showNotice(`কল যুক্ত হয়েছে: ${item.studentName}`);
      await refreshQueue(true);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'কল ধরতে সমস্যা হয়েছে।');
    } finally {
      setAnsweringKey(null);
    }
  };

  const handleCallStudent = async (opts: {
    item?: UnifiedQueueItem;
    student?: LiveStudentDirectoryEntry;
    callKind: 'audio_call' | 'video_call' | 'screen_share';
  }) => {
    if (isViewerOnly) return;
    unlockAdminAudio();
    unlockMediaPlayback();
    onSilenceRingtone?.();
    const callKey = opts.student
      ? `${opts.student.ownerType}:${opts.student.ownerId}`
      : opts.item?.key || 'active';
    setCallingKey(callKey);
    setWorkspaceError(null);
    try {
      const res = await api.callStudentFromAdmin({
        sessionId: opts.item?.session?.id || opts.student?.activeSessionId || undefined,
        conversationId:
          opts.item?.ticket?.conversationId || opts.item?.session?.conversationId || undefined,
        targetOwnerType: opts.student?.ownerType || opts.item?.session?.studentOwnerType || undefined,
        targetOwnerId: opts.student?.ownerId || opts.item?.session?.studentOwnerId || undefined,
        studentLabel: opts.student?.name || opts.item?.studentName || undefined,
        callKind: opts.callKind,
      });
      const targetId = res.session.id;
      const studentName = opts.student?.name || opts.item?.studentName || res.session.studentLabel;
      setSelectedKey(`sess:${targetId}`);
      setCallingStudentPending({
        sessionId: targetId,
        studentName,
        callKind: opts.callKind,
      });
      const wantVideo = opts.callKind === 'video_call';
      const wantScreen = opts.callKind === 'screen_share';
      if (
        targetId === activeSessionId &&
        !sessionLoading &&
        wsConnected &&
        liveSession &&
        !liveSessionEnded
      ) {
        pendingAutoMediaRef.current = null;
        setLiveSession(res.session);
        if (wantScreen) {
          void toggleScreenShare().then((ok) => {
            if (ok) {
              setAdminScreenCallOn(true);
              void enableCallMedia({ audio: true });
            } else {
              setAdminScreenCallOn(false);
              if (
                !adminAudioCallOn &&
                !adminVideoCallOn &&
                !cameraEnabled &&
                !micEnabled &&
                remoteStudents.length === 0
              ) {
                stopOutgoingRingback();
                setCallingStudentPending((prev) => (prev?.sessionId === targetId ? null : prev));
                void api
                  .endLiveSupportSession(targetId, 'Screen share cancelled', 'officer')
                  .then((endRes) => {
                    setLiveSession(endRes.session);
                    void refreshQueue(true);
                  })
                  .catch(() => {});
              }
            }
          });
        } else if (wantVideo) {
          void enableCallMedia({ audio: true, video: true }).then(({ audioOk, videoOk }) => {
            if (videoOk || audioOk) {
              setAdminVideoCallOn(true);
            } else {
              setAdminVideoCallOn(false);
            }
            if (audioOk && !videoOk) {
              setWorkspaceError(
                'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে।'
              );
            }
          });
        } else {
          void enableCallMedia({ audio: true }).then(({ audioOk }) => {
            setAdminAudioCallOn(audioOk);
          });
        }
      } else {
        pendingAutoMediaRef.current = {
          sessionId: targetId,
          callKind: opts.callKind === 'screen_share' ? 'share_screen' : opts.callKind,
        };
        setActiveSessionId(targetId);
      }
      showNotice(
        res.studentOnline
          ? `${studentName}-কে কল রিং করা হচ্ছে...`
          : `${studentName}-এর ড্যাশবোর্ডে কল পাঠানো হয়েছে (অপেক্ষমান)`
      );
      setDirectoryOpen(false);
      await refreshQueue(true);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'শিক্ষার্থীকে কল করা যায়নি।');
    } finally {
      setCallingKey(null);
    }
  };

  const handleAnswerRingingCall = async () => {
    if (!ringingCall || isViewerOnly) return;
    const targetId = ringingCall.sessionId;
    const resolvedKind: 'audio_call' | 'video_call' | 'screen_share' =
      ringingCall.callKind === 'video_call'
        ? 'video_call'
        : ringingCall.callKind === 'screen_share'
          ? 'screen_share'
          : 'audio_call';
    unlockAdminAudio();
    unlockMediaPlayback();
    onSilenceRingtone?.();
    onClearUnreadForKey?.(`sess:${targetId}`);
    if (ringingCall.session?.conversationId) {
      onClearUnreadForKey?.(`ticket:${ringingCall.session.conversationId}`);
    }
    setSubView('desk');
    setWorkspaceError(null);
    try {
      let acceptedSession: LiveSupportSession | null = ringingCall.session;
      if (!acceptedSession || acceptedSession.status === 'REQUESTED') {
        const accepted = await api.acceptLiveSupportSession(targetId);
        acceptedSession = accepted.session;
      }
      if (acceptedSession) {
        upsertLiveSessionInState(acceptedSession);
        if (acceptedSession.conversationId) {
          onClearUnreadForKey?.(`ticket:${acceptedSession.conversationId}`);
        }
        if (targetId === activeSessionId) {
          setLiveSession(acceptedSession);
        }
      }
      setSelectedKey(`sess:${targetId}`);
      if (
        targetId === activeSessionId &&
        !sessionLoading &&
        wsConnected &&
        liveSession &&
        !liveSessionEnded
      ) {
        pendingAutoMediaRef.current = null;
        if (resolvedKind === 'video_call') {
          void enableCallMedia({ audio: true, video: true }).then(({ audioOk, videoOk }) => {
            setAdminVideoCallOn(videoOk || audioOk);
            if (audioOk && !videoOk) {
              setWorkspaceError(
                'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে।'
              );
            } else if (!audioOk) {
              setWorkspaceError(
                'মাইক্রোফোন স্বয়ংক্রিয়ভাবে চালু করা যায়নি — কথা বলতে "অডিও কল" বাটনে ক্লিক করে অনুমতি দিন।'
              );
            }
          });
        } else if (resolvedKind === 'screen_share') {
          void enableCallMedia({ audio: true }).then(({ audioOk }) => {
            setAdminAudioCallOn(audioOk);
          });
        } else {
          void enableCallMedia({ audio: true }).then(({ audioOk }) => {
            setAdminAudioCallOn(audioOk);
            if (!audioOk) {
              setWorkspaceError(
                'মাইক্রোফোন স্বয়ংক্রিয়ভাবে চালু করা যায়নি — কথা বলতে "অডিও কল" বাটনে ক্লিক করে অনুমতি দিন।'
              );
            }
          });
        }
      } else {
        pendingAutoMediaRef.current = {
          sessionId: targetId,
          callKind: resolvedKind === 'screen_share' ? 'view_screen_share' : resolvedKind,
        };
        setActiveSessionId(targetId);
      }
      showNotice(`কল যুক্ত হয়েছে: ${ringingCall.studentLabel}`);
      await refreshQueue(true);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'কল ধরতে সমস্যা হয়েছে।');
    }
  };

  useEffect(() => {
    if (!pendingAnswerCall || isViewerOnly) return;
    const { session, sessionId, callKind } = pendingAnswerCall;
    const resolvedKind: 'audio_call' | 'video_call' | 'view_screen_share' =
      callKind === 'video_call'
        ? 'video_call'
        : callKind === 'screen_share'
          ? 'view_screen_share'
          : 'audio_call';
    unlockAdminAudio();
    unlockMediaPlayback();
    onSilenceRingtone?.();
    onClearUnreadForKey?.(`sess:${sessionId}`);
    if (session?.conversationId) {
      onClearUnreadForKey?.(`ticket:${session.conversationId}`);
    }
    setSubView('desk');
    setWorkspaceError(null);
    if (session) {
      upsertLiveSessionInState(session);
      if (sessionId === activeSessionId) {
        setLiveSession(session);
      }
    }
    setSelectedKey(`sess:${sessionId}`);
    pendingAutoMediaRef.current = {
      sessionId,
      callKind: resolvedKind,
    };
    setActiveSessionId(sessionId);
    showNotice(`কল যুক্ত হয়েছে: ${session?.studentLabel || 'শিক্ষার্থী'}`);
    onConsumePendingAnswerCall?.();
    void refreshQueue(true);
  }, [
    activeSessionId,
    isViewerOnly,
    onClearUnreadForKey,
    onConsumePendingAnswerCall,
    onSilenceRingtone,
    pendingAnswerCall,
    refreshQueue,
    setLiveSession,
    showNotice,
    unlockMediaPlayback,
    upsertLiveSessionInState,
  ]);

  const handleEndCall = useCallback(async () => {
    if (!activeSessionId || !liveSession || liveSessionEnded || !hasLiveCallNow) return;
    setWorkspaceError(null);
    setAdminAudioCallOn(false);
    setAdminVideoCallOn(false);
    setAdminScreenCallOn(false);
    stopOutgoingRingback();
    setCallingStudentPending(null);
    try {
      const res = await api.endLiveSupportSession(
        activeSessionId,
        'Completed by counselor',
        isViewerOnly ? 'monitor' : 'officer'
      );
      setLiveSession(res.session);
      stopAllMedia();
      showNotice('লাইভ কল সমাপ্ত হয়েছে।');
      await refreshQueue(true);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'কল শেষ করা যায়নি।');
    }
  }, [
    activeSessionId,
    hasLiveCallNow,
    isViewerOnly,
    liveSession,
    liveSessionEnded,
    refreshQueue,
    setLiveSession,
    showNotice,
    stopAllMedia,
  ]);

  // Sync Screen Share toggle state if browser native "Stop sharing" ends the track
  useEffect(() => {
    if (prevAdminScreenRef.current && !screenShareEnabled) {
      setAdminScreenCallOn(false);
      if (
        activeSessionId &&
        liveSession &&
        !liveSessionEnded &&
        !adminAudioCallOn &&
        !adminVideoCallOn &&
        !cameraEnabled &&
        !micEnabled
      ) {
        void handleEndCall();
      }
    } else if (screenShareEnabled) {
      setAdminScreenCallOn(true);
    }
    prevAdminScreenRef.current = screenShareEnabled;
  }, [
    activeSessionId,
    adminAudioCallOn,
    adminVideoCallOn,
    cameraEnabled,
    handleEndCall,
    liveSession,
    liveSessionEnded,
    micEnabled,
    screenShareEnabled,
  ]);

  const handleDeleteQueueItem = async (item: UnifiedQueueItem) => {
    if (isViewerOnly || deletingKey) return;
    setDeletingKey(item.key);
    setWorkspaceError(null);
    try {
      if (item.session) {
        if (activeSessionId === item.session.id) {
          stopAllMedia();
          stopOutgoingRingback(item.session.id);
          setCallingStudentPending(null);
          setActiveSessionId(null);
        }
        await api.deleteAdminLiveSession(item.session.id);
      }
      if (item.ticket) {
        await api.deleteSupportTicket(item.ticket.conversationId);
      }
      if (selectedKey === item.key) {
        setSelectedKey(null);
      }
      clearItemUnread(item);
      showNotice(`সাপোর্ট আইটেম রিমুভ করা হয়েছে (${item.studentName})।`);
      await refreshQueue(true);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'আইটেম রিমুভ করা যায়নি।');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleSendChat = async () => {
    const text = composerText.trim();
    if (!text || sendingMsg || isViewerOnly) return;
    if (voiceTypingActive) {
      stopVoiceTyping(true);
    }
    shouldAutoScrollChatRef.current = true;
    setSendingMsg(true);
    setWorkspaceError(null);
    setComposerText('');
    try {
      if (activeSessionId && liveSession && !liveSessionEnded) {
        if (liveSession.status === 'REQUESTED') {
          const accepted = await api.acceptLiveSupportSession(activeSessionId).catch(() => null);
          if (accepted?.session) setLiveSession(accepted.session);
        }
        if (wsConnected) {
          await sendChatMessage(text);
        } else {
          await api.sendLiveSupportMessage(activeSessionId, text, 'officer');
        }
      } else if (activeConversationId) {
        const res = await api.sendSupportReply(activeConversationId, {
          text,
          mode: 'custom',
          confirmPauseAi: true,
        });
        setTicketDetailMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
        setTicketSnapshot(res.ticket);
      } else {
        setWorkspaceError('বার্তা পাঠাতে প্রথমে বাম পাশের তালিকা থেকে একটি কল ধরুন বা টিকেট খুলুন।');
        setComposerText(text);
      }
    } catch (err) {
      setComposerText(text);
      setWorkspaceError(err instanceof Error ? err.message : 'বার্তা পাঠানো যায়নি।');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleUploadFile = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || isViewerOnly) return;
    if (!activeSessionId) {
      setWorkspaceError('ফাইল পাঠাতে প্রথমে কল ধরুন বা লাইভ সেশন সক্রিয় করুন।');
      return;
    }
    const file = fileList[0];
    setUploadingFile(true);
    setWorkspaceError(null);
    try {
      const res = await api.uploadLiveSupportFile(activeSessionId, file, 'officer');
      recordUploadedFile(res.file, res.message);
      showNotice(`ফাইল পাঠানো হয়েছে: ${file.name}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'ফাইল আপলোড করা যায়নি।');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleVoiceMessageToggle = async () => {
    if (voiceTranscribing || isViewerOnly) return;
    if (voiceTypingActive) {
      stopVoiceTyping(true);
    }
    if (!activeSessionId && !activeConversationId) {
      setWorkspaceError('ভয়েস মেসেজ পাঠাতে প্রথমে একটি কল বা টিকেট নির্বাচন করুন।');
      return;
    }
    if (voiceRecording) {
      if (voiceTimerRef.current !== null) {
        window.clearInterval(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
        try {
          voiceRecorderRef.current.stop();
        } catch {
          stopVoiceCleanup();
        }
      } else {
        stopVoiceCleanup();
      }
      setVoiceRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setWorkspaceError('এই ব্রাউজারে ভয়েস রেকর্ডিং সমর্থিত নয়।');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      voiceChunksRef.current = [];
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) =>
        MediaRecorder.isTypeSupported(m)
      );
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      voiceRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      voiceStartedAtRef.current = Date.now();

      recorder.onstop = () => {
        const rawMime = recorder.mimeType || preferredMime || 'audio/webm';
        const cleanMime = rawMime.split(';')[0].trim() || 'audio/webm';
        const durationSec = Math.max(1, Math.round((Date.now() - voiceStartedAtRef.current) / 1000));
        const blob = new Blob(voiceChunksRef.current, { type: cleanMime });
        voiceChunksRef.current = [];
        if (voiceStreamRef.current) {
          voiceStreamRef.current.getTracks().forEach((t) => t.stop());
          voiceStreamRef.current = null;
        }
        voiceRecorderRef.current = null;
        setVoiceSeconds(0);

        if (blob.size < 250) {
          setWorkspaceError('ভয়েস মেসেজ খুব ছোট ছিল — অন্তত ১ সেকেন্ড কথা বলুন।');
          return;
        }

        setVoiceTranscribing(true);
        void (async () => {
          try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('Audio read failed'));
              reader.readAsDataURL(blob);
            });
            const audioPayload = {
              mimeType: cleanMime,
              dataUrl,
              durationSec,
            };
            if (activeSessionId && liveSession && !liveSessionEnded) {
              if (liveSession.status === 'REQUESTED') {
                const accepted = await api.acceptLiveSupportSession(activeSessionId).catch(() => null);
                if (accepted?.session) setLiveSession(accepted.session);
              }
              if (wsConnected) {
                await sendChatMessage('', audioPayload);
              } else {
                await api.sendLiveSupportMessage(
                  activeSessionId,
                  { content: '', audio: audioPayload },
                  'officer'
                );
              }
            } else if (activeConversationId) {
              const res = await api.sendSupportReply(activeConversationId, {
                text: '',
                mode: 'custom',
                confirmPauseAi: true,
                attachments: [
                  {
                    kind: 'audio',
                    mimeType: cleanMime,
                    dataUrl,
                    name: `officer-voice-${Date.now()}.webm`,
                    durationSec,
                  },
                ],
              });
              setTicketDetailMessages((prev) =>
                prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
              );
            }
          } catch (err) {
            setWorkspaceError(
              err instanceof Error ? err.message : 'ভয়েস মেসেজ পাঠানো যায়নি।'
            );
          } finally {
            setVoiceTranscribing(false);
          }
        })();
      };

      recorder.start(250);
      setVoiceRecording(true);
      setVoiceSeconds(0);
      voiceTimerRef.current = window.setInterval(() => setVoiceSeconds((s) => s + 1), 1000);
    } catch {
      stopVoiceCleanup();
      setWorkspaceError('ভয়েস মেসেজ রেকর্ড করতে মাইক্রোফোন অনুমতি দিন।');
    }
  };

  // Composer Mic button: Voice Typing ONLY (dictates speech directly into composerText)
  const appendDictatedText = useCallback((spoken: string) => {
    const cleaned = spoken.trim();
    if (!cleaned) return;
    setComposerText((prev) => {
      const trimmedPrev = prev.trimEnd();
      return trimmedPrev ? `${trimmedPrev} ${cleaned}` : cleaned;
    });
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }, []);

  const startVoiceTypingRecorderFallback = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setWorkspaceError('আপনার ব্রাউজারে ভয়েস টাইপিং সাপোর্ট পাওয়া যায়নি।');
      setVoiceTypingActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      vtStreamRef.current = stream;
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) =>
        MediaRecorder.isTypeSupported(m)
      );
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      vtChunksRef.current = [];
      vtRecorderRef.current = recorder;
      vtDiscardRef.current = false;
      setVoiceTypingSeconds(0);
      setVoiceTypingActive(true);
      vtTimerRef.current = window.setInterval(() => setVoiceTypingSeconds((s) => s + 1), 1000);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) vtChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        if (vtTimerRef.current !== null) {
          window.clearInterval(vtTimerRef.current);
          vtTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        vtStreamRef.current = null;
        vtRecorderRef.current = null;
        setVoiceTypingActive(false);
        setVoiceTypingSeconds(0);

        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(vtChunksRef.current, { type: mimeType });
        vtChunksRef.current = [];
        const wasDiscarded = vtDiscardRef.current;
        vtDiscardRef.current = false;
        if (wasDiscarded || blob.size < 300) return;

        setVoiceTypingTranscribing(true);
        void (async () => {
          try {
            const base64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('Audio read failed'));
              reader.readAsDataURL(blob);
            });
            const res = await api.transcribeVoiceTyping({
              audioBase64: base64,
              mimeType,
              language: 'bn',
            });
            if (res.text) {
              appendDictatedText(res.text);
            } else {
              setWorkspaceError('কোনো কথা পরিষ্কার শোনা যায়নি, আবার চেষ্টা করুন।');
            }
          } catch (err) {
            setWorkspaceError(
              err instanceof Error ? err.message : 'ভয়েস থেকে লেখা তৈরি করা যায়নি।'
            );
          } finally {
            setVoiceTypingTranscribing(false);
          }
        })();
      };

      recorder.start(250);
    } catch {
      setVoiceTypingActive(false);
      setWorkspaceError('ভয়েস টাইপিং চালু করতে মাইক্রোফোনের অনুমতি দিন।');
    }
  }, [appendDictatedText]);

  const handleVoiceTypingToggle = () => {
    if (isViewerOnly || voiceTypingTranscribing) return;
    if (voiceTypingActive) {
      stopVoiceTyping();
      return;
    }
    if (voiceRecording) {
      stopVoiceCleanup();
    }
    setWorkspaceError(null);
    vtManualStopRef.current = false;

    const w = window as unknown as {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      void startVoiceTypingRecorderFallback();
      return;
    }

    try {
      const recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'bn-BD';

      vtBaseRef.current = composerText.trimEnd();
      vtFinalRef.current = '';
      vtSpeechRecRef.current = recognition;
      setVoiceTypingActive(true);

      recognition.onresult = (event: any) => {
        let interimText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result[0]?.transcript ?? '';
          if (result.isFinal) {
            vtFinalRef.current = `${vtFinalRef.current} ${transcript}`.trim();
          } else {
            interimText += transcript;
          }
        }
        const spoken = [vtFinalRef.current, interimText.trim()].filter(Boolean).join(' ').trim();
        const merged = [vtBaseRef.current, spoken].filter(Boolean).join(' ');
        setComposerText(merged);
      };

      recognition.onerror = (event: any) => {
        const code = event?.error;
        if (code === 'aborted' || vtManualStopRef.current) return;
        if (code === 'not-allowed' || code === 'audio-capture') {
          setWorkspaceError('মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে Allow করুন।');
          setVoiceTypingActive(false);
          vtSpeechRecRef.current = null;
          return;
        }
        if (
          code === 'network' ||
          code === 'service-not-allowed' ||
          code === 'language-not-supported'
        ) {
          try {
            recognition.abort();
          } catch {
            // Ignore
          }
          vtSpeechRecRef.current = null;
          void startVoiceTypingRecorderFallback();
          return;
        }
        if (code === 'no-speech') {
          setWorkspaceError('কোনো কথা শোনা যায়নি, আবার চেষ্টা করুন।');
        }
      };

      recognition.onend = () => {
        if (vtSpeechRecRef.current === recognition) {
          vtSpeechRecRef.current = null;
          setVoiceTypingActive(false);
        }
      };

      recognition.start();
    } catch {
      vtSpeechRecRef.current = null;
      void startVoiceTypingRecorderFallback();
    }
  };

  const handleRequestScreenShare = async () => {
    if (isViewerOnly || requestingScreen) return;
    setRequestingScreen(true);
    setWorkspaceError(null);
    const reqMsg =
      'অনুগ্রহ করে আপনার স্ক্রিন শেয়ার করুন (নিচের "Screen Share" বাটনে ক্লিক করুন) যাতে আমরা সরাসরি দেখে সমাধান দিতে পারি। / Please share your screen so I can assist you directly.';
    try {
      if (activeSessionId && liveSession && !liveSessionEnded) {
        if (wsConnected) {
          await sendChatMessage(reqMsg);
        } else {
          await api.sendLiveSupportMessage(activeSessionId, reqMsg, 'officer');
        }
      }
      if (activeConversationId) {
        await api.updateSupportTicket(activeConversationId, { needsScreenshot: true });
      }
      showNotice('শিক্ষার্থীর কাছে স্ক্রিন শেয়ার অনুরোধ পাঠানো হয়েছে।');
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'স্ক্রিন শেয়ার অনুরোধ পাঠানো যায়নি।');
    } finally {
      setRequestingScreen(false);
    }
  };

  const handleSaveNote = async () => {
    const clean = noteInput.trim();
    if (!clean || savingNote) return;
    setSavingNote(true);
    setWorkspaceError(null);
    try {
      if (activeConversationId) {
        const res = await api.addSupportInternalNote(activeConversationId, clean);
        setTicketInternalNotes(res.internalNotes);
      } else if (selectedItem) {
        setLocalSessionNotes((prev) => ({
          ...prev,
          [selectedItem.key]: [...(prev[selectedItem.key] || []), clean],
        }));
      }
      setNoteInput('');
      showNotice('Session note সংরক্ষণ হয়েছে।');
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'নোট সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingNote(false);
    }
  };

  const handleMarkAsResolved = async () => {
    if (!selectedItem || resolving || isViewerOnly) return;
    setResolving(true);
    setWorkspaceError(null);
    try {
      setAdminAudioCallOn(false);
      setAdminVideoCallOn(false);
      setAdminScreenCallOn(false);
      stopOutgoingRingback();
      setCallingStudentPending(null);

      if (activeSessionId && liveSession && !liveSessionEnded) {
        const endRes = await api.endLiveSupportSession(
          activeSessionId,
          'Marked as resolved by support counselor',
          'officer'
        );
        setLiveSession(endRes.session);
        stopAllMedia();
      }
      if (selectedItem.session?.id) {
        setManuallyResolvedSessionIds((prev) => {
          const next = { ...prev, [selectedItem.session!.id]: true };
          try {
            localStorage.setItem(RESOLVED_SESSIONS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage restriction
          }
          return next;
        });
      }
      if (activeConversationId) {
        const res = await api.updateSupportTicket(activeConversationId, { markResolved: true });
        setTicketSnapshot(res.ticket);
      }
      showNotice(`${selectedItem.studentName}-এর সমস্যাটি সমাধান হিসাবে চিহ্নিত হয়েছে।`);
      await refreshQueue(true);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'সমাধান চিহ্নিত করা যায়নি।');
    } finally {
      setResolving(false);
    }
  };

  const handleSimplifyAiReply = async () => {
    if (!activeConversationId || !aiDraftText.trim() || simplifying) return;
    setSimplifying(true);
    try {
      const res = await api.simplifySupportReply(activeConversationId, aiDraftText);
      setAiDraftText(res.simplifiedText);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'AI Simplify ব্যর্থ হয়েছে।');
    } finally {
      setSimplifying(false);
    }
  };

  const handleAskPrivateAi = async () => {
    if (!activeConversationId || !privatePrompt.trim() || askingAi) return;
    setAskingAi(true);
    try {
      const res = await api.askSupportAssistant(activeConversationId, privatePrompt.trim());
      setPrivateAnswer(res.answer);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'AI Assist উত্তর আনতে পারেনি।');
    } finally {
      setAskingAi(false);
    }
  };

  const activeTicketInfo = ticketSnapshot || selectedItem?.ticket || null;
  const displayStudentName = selectedItem?.studentName || 'কোনো শিক্ষার্থী নির্বাচিত নয়';
  const displayStudentId = selectedItem?.studentBadge || '—';
  const displayTopic =
    activeTicketInfo?.conversationTitle ||
    selectedItem?.topic ||
    'বাম পাশের তালিকা থেকে শিক্ষার্থী নির্বাচন করুন';

  const statusColor =
    availabilityStatus === 'ONLINE'
      ? 'bg-emerald-500'
      : availabilityStatus === 'BUSY'
        ? 'bg-amber-500'
        : availabilityStatus === 'AWAY'
          ? 'bg-orange-400'
          : 'bg-slate-400';

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#F4F6F9] text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100">
      {/* Top Admin Header — Responsive Single-Row Desktop / Clean Mobile Alignment */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200 bg-white px-3 py-2 shadow-2xs sm:px-4 xl:flex-nowrap dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex min-w-0 items-center gap-2">
          <CompanyLogoBadge
            logoUrl={companyLogoUrl}
            className="h-8 w-8"
          />
          <div className="min-w-0">
            <div className="max-w-[210px] truncate font-display text-xs font-bold tracking-tight text-slate-900 sm:max-w-xs sm:text-sm xl:max-w-none dark:text-slate-100">
              Haidar Bhai 1 Digital Network · Admin Panel
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap text-slate-700 dark:text-slate-200">
                <span className={`h-2 w-2 rounded-full ${statusColor}`} />
                Status:
                {!isViewerOnly ? (
                  <select
                    value={availabilityStatus}
                    disabled={updatingStatus}
                    onChange={(e) =>
                      void handleStatusChange(e.target.value as OfficerAvailabilityStatus)
                    }
                    aria-label="Admin Availability Status"
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold focus:outline-none ${
                      availabilityStatus === 'ONLINE'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700/80 dark:bg-emerald-950/60 dark:text-emerald-200'
                        : availabilityStatus === 'BUSY'
                          ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/80 dark:bg-amber-950/60 dark:text-amber-200'
                          : availabilityStatus === 'AWAY'
                            ? 'border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-700/80 dark:bg-orange-950/60 dark:text-orange-200'
                            : 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700/80 dark:bg-sky-950/60 dark:text-sky-200'
                    }`}
                  >
                    <option value="ONLINE">Online</option>
                    <option value="BUSY">Busy</option>
                    <option value="AWAY">Away</option>
                    <option value="OFFLINE">Offline</option>
                  </select>
                ) : (
                  <span>Viewer</span>
                )}
              </span>
              <span className="whitespace-nowrap tabular-nums">
                Wait: <strong className="text-amber-700 dark:text-amber-400">{counts.waiting}</strong>
                {' · '}
                Live: <strong className="text-emerald-700 dark:text-emerald-400">{counts.inCall}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Right Controls + Sub-view Switcher — Joined on the Right */}
        <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-auto xl:flex-nowrap">
          <nav className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setSubView('desk')}
              className={`hb-btn-anim inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                subView === 'desk'
                  ? 'border-teal-400 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-xs'
                  : 'border-teal-300/80 bg-teal-50 text-teal-800 hover:bg-teal-100 dark:border-teal-700/70 dark:bg-teal-900/55 dark:text-teal-100 dark:hover:bg-teal-800/70'
              }`}
            >
              <Headphones className="hb-btn-icon h-3.5 w-3.5" />
              <span>সাপোর্ট ডেক্স</span>
            </button>
            {canManageTeamOrCourse && (
              <button
                type="button"
                onClick={() => setSubView('manage')}
                className={`hb-btn-anim inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                  subView === 'manage'
                    ? 'border-indigo-400 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs'
                    : 'border-indigo-300/80 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-700/70 dark:bg-indigo-900/55 dark:text-indigo-100 dark:hover:bg-indigo-800/70'
                }`}
              >
                <BookOpen className="hb-btn-icon h-3.5 w-3.5" />
                <span>কোর্স ও টিম</span>
                {isSuperAdmin && pendingPaidRequestsCount + pendingStoreOrdersCount > 0 && (
                  <span className="ml-0.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-xs animate-pulse">
                    {pendingPaidRequestsCount + pendingStoreOrdersCount}
                  </span>
                )}
              </button>
            )}
          </nav>

          <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5 xl:flex-nowrap">
          {onToggleSound && (
            <button
              type="button"
              onClick={onToggleSound}
              className={`hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap ${
                soundEnabled
                  ? 'border-emerald-500/80 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-xs hover:from-emerald-500 hover:to-teal-500'
                  : 'border-slate-500 bg-gradient-to-r from-slate-600 to-slate-700 text-white hover:from-slate-500 hover:to-slate-600'
              }`}
              title={soundEnabled ? 'অ্যালার্ট টিউন ও রিংটোন চালু আছে (মিউট করতে ক্লিক করুন)' : 'সাউন্ড মিউট আছে (চালু করতে ক্লিক করুন)'}
            >
              {soundEnabled ? (
                <Volume2 className="hb-btn-icon h-3.5 w-3.5" />
              ) : (
                <VolumeX className="hb-btn-icon h-3.5 w-3.5" />
              )}
              <span>{soundEnabled ? 'সাউন্ড চালু' : 'মিউট'}</span>
            </button>
          )}

          {isAdminLevel && (
            <button
              type="button"
              onClick={() => {
                setLogoPanelOpen((p) => !p);
                setAdminApiKeysOpen(false);
              }}
              className={`hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap ${
                logoPanelOpen
                  ? 'border-teal-400 bg-gradient-to-r from-teal-600 to-emerald-600 text-white ring-2 ring-teal-400/50 shadow-xs'
                  : 'border-teal-500/80 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-xs hover:from-teal-500 hover:to-emerald-500'
              }`}
              title="ব্লগার বা সরাসরি ইমেজ লিংক দিয়ে কোম্পানির লোগো সেট করুন"
            >
              <ImageIcon className="hb-btn-icon h-3.5 w-3.5" />
              <span>কোম্পানির লোগো</span>
            </button>
          )}

          {isAdminLevel && (
            <button
              type="button"
              onClick={() => {
                setAdminApiKeysOpen((p) => !p);
                setLogoPanelOpen(false);
              }}
              className={`hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap ${
                adminApiKeysOpen
                  ? 'border-amber-400 bg-gradient-to-r from-amber-500 to-orange-500 text-white ring-2 ring-amber-400/50 shadow-xs'
                  : 'border-amber-500/80 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs hover:from-amber-400 hover:to-orange-400'
              }`}
            >
              <KeyRound className="hb-btn-icon h-3.5 w-3.5" />
              <span>Admin API Keys</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExitAdmin}
            className="hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-500/80 bg-gradient-to-r from-indigo-600 to-violet-600 px-2.5 text-xs font-semibold text-white shadow-xs hover:from-indigo-500 hover:to-violet-500 whitespace-nowrap"
          >
            <UserCheck className="hb-btn-icon h-3.5 w-3.5" />
            <span>Student View</span>
          </button>

          <div className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-700 px-2.5 text-white dark:border-slate-600 dark:bg-slate-800 whitespace-nowrap">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-300" />
            <div className="leading-tight">
              <div className="max-w-[130px] truncate text-[11px] font-semibold">
                {user.name}
              </div>
              <div className="text-[9px] text-slate-300">
                {isSuperAdmin ? 'Super Admin' : user.designation || user.supportRole || 'Staff'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-rose-500/80 bg-gradient-to-r from-rose-600 to-red-600 px-2.5 text-xs font-semibold text-white shadow-xs hover:from-rose-500 hover:to-red-500 whitespace-nowrap"
            title="Sign Out"
            aria-label="Logout"
          >
            <LogOut className="hb-btn-icon h-3.5 w-3.5" />
            <span>Logout</span>
          </button>
          </div>
        </div>
      </header>

      {/* Inline Company Logo Link Panel (Quick Blogger / Direct URL Setup) */}
      {logoPanelOpen && isAdminLevel && (
        <div className="shrink-0 border-b border-slate-200 bg-teal-50/60 px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-2xs dark:border-slate-700 dark:bg-slate-950">
              {logoDraftUrl.trim() && !logoPreviewFailed ? (
                <img
                  src={logoDraftUrl.trim()}
                  alt="Company Logo Preview"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoPreviewFailed(true)}
                  className="h-full w-full rounded-lg object-contain"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center rounded-lg bg-teal-700 font-display text-xs font-bold text-white dark:bg-teal-600">
                  HB1
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  কোম্পানির লোগো লিংক যুক্ত করুন (HB1-এর জায়গায় ইউজার ও অ্যাডমিন ড্যাশবোর্ডে দেখাবে)
                </span>
                <button
                  type="button"
                  onClick={() => setLogoPanelOpen(false)}
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  aria-label="Close logo panel"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="url"
                  value={logoDraftUrl}
                  onChange={(e) => {
                    setLogoDraftUrl(e.target.value);
                    setLogoPreviewFailed(false);
                  }}
                  placeholder="https://blogger.googleusercontent.com/img/... (ব্লগার ইমেজ বা পোস্ট লিংক পেস্ট করুন)"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingLogo}
                    onClick={async () => {
                      setSavingLogo(true);
                      setWorkspaceError(null);
                      try {
                        const res = await api.updateCompanyProfile({
                          logoUrl: logoDraftUrl.trim(),
                        });
                        setLogoDraftUrl(res.companyProfile.logoUrl || '');
                        setLogoPreviewFailed(false);
                        onSettingsUpdated();
                        setWorkspaceNotice(
                          res.companyProfile.logoUrl
                            ? 'কোম্পানির লোগো সফলভাবে সেভ হয়েছে — ইউজার ড্যাশবোর্ডে এখন নতুন লোগো শো করবে।'
                            : 'ডিফল্ট HB1 লোগো পুনরায় চালু হয়েছে।'
                        );
                      } catch (err) {
                        setWorkspaceError(
                          err instanceof Error ? err.message : 'লোগো সেভ করা যায়নি।'
                        );
                      } finally {
                        setSavingLogo(false);
                      }
                    }}
                    className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                  >
                    {savingLogo ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    <span>{savingLogo ? 'সেভ হচ্ছে…' : 'লোগো সেভ করুন'}</span>
                  </button>

                  {logoDraftUrl.trim() && (
                    <button
                      type="button"
                      disabled={savingLogo}
                      onClick={async () => {
                        setSavingLogo(true);
                        setWorkspaceError(null);
                        try {
                          await api.updateCompanyProfile({ logoUrl: '' });
                          setLogoDraftUrl('');
                          setLogoPreviewFailed(false);
                          onSettingsUpdated();
                          setWorkspaceNotice('ডিফল্ট HB1 ব্যাজ পুনরায় চালু হয়েছে।');
                        } catch (err) {
                          setWorkspaceError(
                            err instanceof Error ? err.message : 'রিসেট করা যায়নি।'
                          );
                        } finally {
                          setSavingLogo(false);
                        }
                      }}
                      className="hb-btn-anim inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      ডিফল্ট HB1
                    </button>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                ব্লগার ওয়েবসাইটে লোগোর ছবির ওপর Right Click → “Copy image address” কপি করে অথবা ব্লগার পোস্টের লিংক পেস্ট করে “লোগো সেভ করুন” চাপুন।
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Inline Admin 15+15 API Keys Panel */}
      {adminApiKeysOpen && isAdminLevel && (
        <div className="shrink-0 border-b border-slate-200 bg-slate-50/90 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/60 max-h-[60dvh] overflow-y-auto">
          <div className="mx-auto max-w-6xl">
            <ApiKeySlotsPanel
              scope="admin"
              onClose={() => setAdminApiKeysOpen(false)}
              onKeysChanged={onSettingsUpdated}
            />
          </div>
        </div>
      )}

      {/* Live Incoming Call Ringing Strip + Request Alarm + Student Activity Alerts */}
      {(ringingCall ||
        activeRequestAlarm ||
        (isSuperAdmin &&
          subView === 'desk' &&
          pendingPaidRequestsCount + pendingStoreOrdersCount > 0) ||
        visibleActivityBanner ||
        workspaceError ||
        sessionError ||
        workspaceNotice) && (
        <div className="shrink-0 space-y-1.5 px-4 pt-2.5">
          {ringingCall && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400 bg-emerald-950 px-3.5 py-2.5 text-xs text-white shadow-md">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-3 w-3 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500" />
                </span>
                <div className="min-w-0">
                  <span className="font-bold text-emerald-300">
                    {ringingCall.callKind === 'video_call'
                      ? 'ভিডিও কল আসছে!'
                      : ringingCall.callKind === 'screen_share'
                        ? 'স্ক্রিন শেয়ার কল আসছে!'
                        : ringingCall.callKind === 'file_share'
                          ? 'শিক্ষার্থী ফাইল পাঠিয়েছেন!'
                          : 'অডিও কল আসছে!'}{' '}
                    {ringingCall.sessionCode ? `(${ringingCall.sessionCode})` : ''}
                  </span>
                  <span className="ml-2 truncate text-slate-200">
                    {ringingCall.studentLabel}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!isViewerOnly && (
                  <button
                    type="button"
                    onClick={() => void handleAnswerRingingCall()}
                    className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-600 px-3 text-xs font-semibold text-white shadow-sm hover:from-emerald-400 hover:to-teal-500 whitespace-nowrap"
                  >
                    <PhoneCall className="hb-btn-icon h-3.5 w-3.5" />
                    <span>কল ধরুন / Answer</span>
                  </button>
                )}
                {onSilenceRingtone && (
                  <button
                    type="button"
                    onClick={onSilenceRingtone}
                    className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg border border-slate-600 bg-slate-800 px-2.5 text-[11px] font-medium text-slate-100 hover:bg-slate-700 whitespace-nowrap"
                  >
                    <VolumeX className="hb-btn-icon h-3.5 w-3.5" />
                    <span>রিং বন্ধ করুন</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {activeRequestAlarm && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-amber-400 bg-gradient-to-r from-amber-950 via-rose-950 to-slate-950 px-3.5 py-2.5 text-xs text-white shadow-lg">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-slate-950 shadow-xs">
                  <BellRing className="h-4 w-4 animate-bounce" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-amber-300">
                      {activeRequestAlarm.activityKind === 'paid_verification_request'
                        ? 'নতুন Paid স্টুডেন্ট রিকোয়েস্ট!'
                        : activeRequestAlarm.activityKind === 'software_store_order'
                          ? 'নতুন সফটওয়্যার অর্ডার রিকোয়েস্ট!'
                          : 'নতুন লাইভ সাপোর্ট রিকোয়েস্ট!'}
                    </span>
                    <span className="truncate font-semibold text-white">
                      {activeRequestAlarm.studentLabel}
                    </span>
                  </div>
                  {activeRequestAlarm.previewText && (
                    <div className="mt-0.5 truncate text-[11px] text-amber-100/90">
                      {activeRequestAlarm.previewText}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const alarm = activeRequestAlarm;
                    onDismissRequestAlarm?.();
                    if (
                      (alarm.activityKind === 'paid_verification_request' ||
                        alarm.targetTab === 'verified_students') &&
                      canManageTeamOrCourse
                    ) {
                      setManageTabSignal({ tab: 'verified_students', seq: Date.now() });
                      setSubView('manage');
                      return;
                    }
                    if (
                      (alarm.activityKind === 'software_store_order' ||
                        alarm.targetTab === 'software_store') &&
                      canManageTeamOrCourse
                    ) {
                      setManageTabSignal({ tab: 'software_store', seq: Date.now() });
                      setSubView('manage');
                      return;
                    }
                    const targetKey = alarm.sessionId
                      ? `sess:${alarm.sessionId}`
                      : alarm.conversationId
                        ? `ticket:${alarm.conversationId}`
                        : null;
                    if (targetKey) {
                      setSelectedKey(targetKey);
                      onClearUnreadForKey?.(targetKey);
                      setActiveSessionId(alarm.sessionId || null);
                    }
                    setSubView('desk');
                  }}
                  className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-3 text-xs font-bold text-slate-950 shadow-sm hover:from-amber-400 hover:to-orange-400 whitespace-nowrap"
                >
                  <span>দেখুন ও অনুমোদন করুন</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDismissRequestAlarm?.()}
                  className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg border border-amber-400/50 bg-slate-900/80 px-2.5 text-[11px] font-medium text-amber-100 hover:bg-slate-800 whitespace-nowrap"
                >
                  <VolumeX className="h-3.5 w-3.5" />
                  <span>অ্যালার্ম বন্ধ</span>
                </button>
              </div>
            </div>
          )}

          {!activeRequestAlarm &&
            isSuperAdmin &&
            subView === 'desk' &&
            pendingPaidRequestsCount + pendingStoreOrdersCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/35 dark:text-amber-100">
                <div className="flex items-center gap-2 font-medium">
                  <BellRing className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    অনুমোদনের অপেক্ষায় রয়েছে:
                    {pendingPaidRequestsCount > 0 && ` Paid আবেদন (${pendingPaidRequestsCount})`}
                    {pendingPaidRequestsCount > 0 && pendingStoreOrdersCount > 0 && ' · '}
                    {pendingStoreOrdersCount > 0 && ` সফটওয়্যার অর্ডার (${pendingStoreOrdersCount})`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {pendingPaidRequestsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setManageTabSignal({ tab: 'verified_students', seq: Date.now() });
                        setSubView('manage');
                      }}
                      className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                    >
                      Paid আবেদন দেখুন ({pendingPaidRequestsCount})
                    </button>
                  )}
                  {pendingStoreOrdersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setManageTabSignal({ tab: 'software_store', seq: Date.now() });
                        setSubView('manage');
                      }}
                      className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                    >
                      স্টোর অর্ডার ({pendingStoreOrdersCount})
                    </button>
                  )}
                </div>
              </div>
            )}

          {visibleActivityBanner && !ringingCall && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900 dark:border-teal-800/70 dark:bg-teal-950/40 dark:text-teal-200">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-2 w-2 shrink-0 rounded-full bg-teal-600 animate-pulse" />
                <span className="font-semibold shrink-0">
                  {formatActivityBadgeLabel(visibleActivityBanner.activityKind)}:
                </span>
                <span className="truncate font-medium">
                  {visibleActivityBanner.studentLabel}
                </span>
                {visibleActivityBanner.previewText && (
                  <span className="hidden sm:inline truncate text-teal-700 dark:text-teal-300">
                    — {visibleActivityBanner.previewText}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const targetKey = visibleActivityBanner.sessionId
                      ? `sess:${visibleActivityBanner.sessionId}`
                      : visibleActivityBanner.conversationId
                        ? `ticket:${visibleActivityBanner.conversationId}`
                        : null;
                    if (targetKey) {
                      if (selectedKey !== targetKey) {
                        setComposerText('');
                        setNoteInput('');
                        setPrivatePrompt('');
                        setPrivateAnswer(null);
                        setPreviewImage(null);
                        stopVoiceCleanup();
                      }
                      setSelectedKey(targetKey);
                      onClearUnreadForKey?.(targetKey);
                      if (visibleActivityBanner.sessionId) {
                        setActiveSessionId(visibleActivityBanner.sessionId);
                      } else {
                        setActiveSessionId(null);
                      }
                      setSubView('desk');
                    }
                    setVisibleActivityBanner(null);
                  }}
                  className="hb-btn-anim rounded bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500"
                >
                  দেখুন
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleActivityBanner(null)}
                  className="hb-btn-anim rounded bg-teal-100 px-2 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-200 dark:bg-teal-900/50 dark:text-teal-200 dark:hover:bg-teal-800/70"
                >
                  বন্ধ
                </button>
              </div>
            </div>
          )}

          {workspaceNotice && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{workspaceNotice}</span>
              </span>
            </div>
          )}
          {(workspaceError || sessionError) && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span className="flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{workspaceError || sessionError}</span>
              </span>
              <button
                type="button"
                onClick={() => setWorkspaceError(null)}
                className="text-[11px] font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      {subView === 'manage' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 sm:p-4">
          <AdminModal
            open={true}
            inline={true}
            hideSupportTabs={true}
            initialTab={isSuperAdmin ? 'courses' : 'team'}
            requestedTabSignal={manageTabSignal}
            externalRefreshPulse={pendingRequestsPulse}
            externalPendingPaidCount={pendingPaidRequestsCount}
            externalPendingStoreCount={pendingStoreOrdersCount}
            currentUser={user}
            onClose={() => setSubView('desk')}
            onSettingsUpdated={onSettingsUpdated}
            onOpenLiveRoom={(sid) => {
              setSelectedKey(`sess:${sid}`);
              setActiveSessionId(sid);
              setSubView('desk');
            }}
          />
        </div>
      ) : (
        <div
          className={`grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-2.5 sm:p-3 lg:overflow-hidden ${
            focusStageExpanded && selectedItem
              ? 'lg:grid-cols-1'
              : 'lg:grid-cols-[250px_minmax(0,1fr)_250px] xl:grid-cols-[300px_minmax(0,1fr)_300px]'
          }`}
        >
          {/* COLUMN 1: টিকেট হেল্প কিউ / Student Help Queue */}
          {!(focusStageExpanded && selectedItem) && (
          <section className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:h-full lg:min-h-0 dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-3 dark:border-slate-800">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  টিকেট হেল্প কিউ
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Student Help Queue · Active: {counts.inCall} · Waiting: {counts.waiting}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {!isViewerOnly && (
                  <button
                    type="button"
                    onClick={() => setDirectoryOpen((p) => !p)}
                    className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold ${
                      directoryOpen
                        ? 'border-emerald-500 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-xs'
                        : 'border-emerald-300/80 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-900/60'
                    }`}
                    title="শিক্ষার্থীদের সরাসরি কল করুন"
                  >
                    <Users className="hb-btn-icon h-3 w-3" />
                    <span>কল</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={loadingQueue}
                  onClick={async () => {
                    const minSpin = new Promise((r) => window.setTimeout(r, 380));
                    await Promise.all([refreshQueue(false), minSpin]);
                    toast.success('কিউ রিফ্রেশ হয়েছে!');
                  }}
                  className="hb-btn-anim inline-flex h-7 w-7 items-center justify-center rounded-md border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                  title="Refresh queue"
                  aria-label="Refresh queue"
                >
                  <RefreshCw className={`hb-btn-icon h-3.5 w-3.5 ${loadingQueue ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {directoryOpen && !isViewerOnly && (
              <div className="max-h-52 space-y-1.5 overflow-y-auto border-b border-slate-200 bg-emerald-50/40 p-2.5 dark:border-slate-800 dark:bg-emerald-950/15">
                <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-900 dark:text-emerald-300">
                  <span>শিক্ষার্থী কল ডিরেক্টরি ({directoryStudents.length})</span>
                  <button
                    type="button"
                    disabled={loadingDirectory}
                    onClick={async () => {
                      const minSpin = new Promise((r) => window.setTimeout(r, 380));
                      await Promise.all([loadStudentDirectory(false), minSpin]);
                      toast.success('শিক্ষার্থী ডিরেক্টরি রিফ্রেশ হয়েছে!');
                    }}
                    className="text-[10px] underline disabled:opacity-50"
                  >
                    {loadingDirectory ? 'রিফ্রেশ হচ্ছে…' : 'রিফ্রেশ'}
                  </button>
                </div>
                {loadingDirectory ? (
                  <div className="py-3 text-center text-[11px] text-slate-500">লোড হচ্ছে...</div>
                ) : directoryStudents.length === 0 ? (
                  <div className="py-3 text-center text-[11px] text-slate-500">
                    কোনো শিক্ষার্থী পাওয়া যায়নি।
                  </div>
                ) : (
                  directoryStudents.map((st) => {
                    const stKey = `${st.ownerType}:${st.ownerId}`;
                    const isCalling = callingKey === stKey;
                    return (
                      <div
                        key={stKey}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                st.isOnlineInLobby ? 'bg-emerald-500' : 'bg-slate-400'
                              }`}
                            />
                            <span className="truncate">{st.name}</span>
                          </div>
                          <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                            {st.isOnlineInLobby ? 'অনলাইন ড্যাশবোর্ড' : st.email || 'অফলাইন'}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {(() => {
                            const isActiveStudentCall = Boolean(
                              hasLiveCallNow &&
                                liveSession &&
                                (st.activeSessionId === activeSessionId ||
                                  (liveSession.studentOwnerType === st.ownerType &&
                                    liveSession.studentOwnerId === st.ownerId))
                            );
                            const isAudioActiveForStudent =
                              isActiveStudentCall &&
                              (adminAudioCallOn ||
                                (!adminVideoCallOn &&
                                  !cameraEnabled &&
                                  !adminScreenCallOn &&
                                  !screenShareEnabled));
                            const isVideoActiveForStudent =
                              isActiveStudentCall && (adminVideoCallOn || cameraEnabled);
                            return (
                              <>
                                <button
                                  type="button"
                                  disabled={isCalling}
                                  onClick={() => {
                                    if (isAudioActiveForStudent) {
                                      void handleEndCall();
                                    } else {
                                      void handleCallStudent({
                                        student: st,
                                        callKind: 'audio_call',
                                      });
                                    }
                                  }}
                                  className={`hb-btn-anim inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10px] font-semibold text-white disabled:opacity-50 ${
                                    isAudioActiveForStudent
                                      ? 'bg-gradient-to-r from-emerald-600 to-teal-600 ring-2 ring-emerald-400/50'
                                      : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500'
                                  }`}
                                  title={
                                    isAudioActiveForStudent ? 'অডিও কল শেষ করুন' : 'অডিও কল দিন'
                                  }
                                >
                                  <PhoneCall className="hb-btn-icon h-3 w-3" />
                                  <span>অডিও</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isCalling}
                                  onClick={() => {
                                    if (isVideoActiveForStudent) {
                                      void handleEndCall();
                                    } else {
                                      void handleCallStudent({
                                        student: st,
                                        callKind: 'video_call',
                                      });
                                    }
                                  }}
                                  className={`hb-btn-anim inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10px] font-semibold text-white disabled:opacity-50 ${
                                    isVideoActiveForStudent
                                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 ring-2 ring-blue-400/50'
                                      : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500'
                                  }`}
                                  title={
                                    isVideoActiveForStudent ? 'ভিডিও কল শেষ করুন' : 'ভিডিও কল দিন'
                                  }
                                >
                                  <Video className="hb-btn-icon h-3 w-3" />
                                  <span>ভিডিও</span>
                                </button>
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Search & 4 Filter Tabs */}
            <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="শিক্ষার্থীর নাম বা আইডি..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-2.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-teal-500 dark:focus:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] font-medium dark:bg-slate-900">
                {(
                  [
                    {
                      id: 'all',
                      label: `All (${counts.all})`,
                      active: 'bg-gradient-to-r from-sky-600 to-blue-600 font-semibold text-white shadow-xs',
                      inactive:
                        'bg-sky-50/80 text-sky-800 hover:bg-sky-100 dark:bg-sky-950/45 dark:text-sky-200 dark:hover:bg-sky-900/60',
                    },
                    {
                      id: 'waiting',
                      label: `Wait (${counts.waiting})`,
                      active: 'bg-gradient-to-r from-amber-500 to-orange-500 font-semibold text-white shadow-xs',
                      inactive:
                        'bg-amber-50/80 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/45 dark:text-amber-200 dark:hover:bg-amber-900/60',
                    },
                    {
                      id: 'in_call',
                      label: `Live (${counts.inCall})`,
                      active: 'bg-gradient-to-r from-emerald-600 to-teal-600 font-semibold text-white shadow-xs',
                      inactive:
                        'bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/45 dark:text-emerald-200 dark:hover:bg-emerald-900/60',
                    },
                    {
                      id: 'resolved',
                      label: `Done (${counts.resolved})`,
                      active: 'bg-gradient-to-r from-indigo-600 to-violet-600 font-semibold text-white shadow-xs',
                      inactive:
                        'bg-indigo-50/80 text-indigo-800 hover:bg-indigo-100 dark:bg-indigo-950/45 dark:text-indigo-200 dark:hover:bg-indigo-900/60',
                    },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setQueueFilter(t.id)}
                    className={`hb-btn-anim rounded-md py-1 text-center ${
                      queueFilter === t.id ? t.active : t.inactive
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Queue List */}
            <div className="min-h-0 max-h-[320px] flex-1 space-y-2 overflow-y-auto p-2.5 lg:max-h-none">
              {filteredItems.length === 0 ? (
                sessionExpired ? (
                  <div className="m-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-center text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
                    <div className="font-semibold">অ্যাডমিন সেশন বিচ্ছিন্ন / Sign Out হয়েছে</div>
                    <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                      অন্য ট্যাব থেকে Sign Out করা হয়েছে বা সেশনের মেয়াদ শেষ হয়েছে। টিকেটগুলো দেখতে পুনরায় Sign In করুন।
                    </p>
                    <button
                      type="button"
                      onClick={() => onAuthExpired?.()}
                      className="hb-btn-anim mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500"
                    >
                      পুনরায় Sign In করুন
                    </button>
                  </div>
                ) : workspaceError ? (
                  <div className="m-2 rounded-xl border border-red-200 bg-red-50 p-4 text-center text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                    <div className="font-semibold">টিকেট কিউ লোড করা যায়নি</div>
                    <p className="mt-1 text-[11px] opacity-90">{workspaceError}</p>
                    <button
                      type="button"
                      onClick={() => void refreshQueue(false)}
                      className="hb-btn-anim mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-rose-500 hover:to-red-500"
                    >
                      পুনরায় চেষ্টা করুন
                    </button>
                  </div>
                ) : (
                  <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    এই ফিল্টারে কোনো সাপোর্ট অনুরোধ নেই।
                  </div>
                )
              ) : (
                filteredItems.map((item) => {
                  const isSelected = selectedKey === item.key;
                  const isAnswering = answeringKey === item.key;
                  const unreadInfo =
                    unreadActivityByKey?.[item.key] ||
                    (item.ticket
                      ? unreadActivityByKey?.[`ticket:${item.ticket.conversationId}`]
                      : undefined) ||
                    (item.session?.conversationId
                      ? unreadActivityByKey?.[`ticket:${item.session.conversationId}`]
                      : undefined);
                  const isRingingThisCard = Boolean(
                    ringingCall && item.session && ringingCall.sessionId === item.session.id
                  );
                  return (
                    <div
                      key={item.key}
                      onClick={() => handleSelectItem(item)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectItem(item);
                        }
                      }}
                      className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                        isRingingThisCard
                          ? 'border-emerald-500 bg-emerald-50/80 dark:border-emerald-500 dark:bg-emerald-950/35'
                          : isSelected
                            ? 'border-teal-600 bg-teal-50/70 dark:border-teal-500 dark:bg-teal-950/30'
                            : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {(unreadInfo || isRingingThisCard) && (
                              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
                            )}
                            <span className="truncate">{item.studentName}</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                              {item.studentBadge}
                            </span>
                            <span>·</span>
                            <span>{formatWaitMinutes(item.updatedAt)}</span>
                            {formatTicketClockTime(item.updatedAt) && (
                              <>
                                <span>·</span>
                                <span className="tabular-nums">
                                  {formatTicketClockTime(item.updatedAt)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                              item.isTicketResolved
                                ? 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                : item.bucket === 'in_call'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {item.statusLabel}
                          </span>
                          {!isViewerOnly && (
                            <button
                              type="button"
                              disabled={deletingKey === item.key}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteQueueItem(item);
                              }}
                              className="hb-btn-anim inline-flex h-5 w-5 items-center justify-center rounded bg-rose-50/70 text-rose-500 hover:bg-rose-100 hover:text-rose-700 disabled:opacity-40 dark:bg-rose-950/35 dark:text-rose-400 dark:hover:bg-rose-900/60"
                              title="রিমুভ করুন / Remove"
                              aria-label="Remove item"
                            >
                              <Trash2 className="hb-btn-icon h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {unreadInfo && (
                        <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-teal-200 bg-teal-50 px-2 py-1 text-[10px] font-semibold text-teal-800 dark:border-teal-800/70 dark:bg-teal-950/40 dark:text-teal-300">
                          <span className="truncate">
                            {formatActivityBadgeLabel(unreadInfo.lastKind)}
                            {unreadInfo.previewText ? ` · ${unreadInfo.previewText}` : ''}
                          </span>
                          <span className="shrink-0 rounded bg-teal-700 px-1.5 py-0.2 font-mono text-[9px] text-white">
                            {unreadInfo.count}
                          </span>
                        </div>
                      )}

                      <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-slate-600 dark:text-slate-300">
                        {item.lastMessage}
                      </p>

                      {item.bucket === 'waiting' && item.isCallSession && !item.sessionEndedOnly && !isViewerOnly && (
                        <button
                          type="button"
                          disabled={isAnswering}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleAnswerCall(item);
                          }}
                          className="hb-btn-anim mt-2.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60"
                        >
                          {isAnswering ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <PhoneCall className="hb-btn-icon h-3.5 w-3.5" />
                          )}
                          <span>কল ধরুন / Answer Call</span>
                        </button>
                      )}

                      {(item.bucket !== 'waiting' || !item.isCallSession || item.sessionEndedOnly) && !isViewerOnly && (() => {
                        const isCardActiveCall = Boolean(
                          item.session && activeSessionId === item.session.id && hasLiveCallNow
                        );
                        const isCardAudioActive =
                          isCardActiveCall &&
                          (adminAudioCallOn ||
                            (!adminVideoCallOn &&
                              !cameraEnabled &&
                              !adminScreenCallOn &&
                              !screenShareEnabled));
                        const isCardVideoActive =
                          isCardActiveCall && (adminVideoCallOn || cameraEnabled);
                        return (
                          <div className="mt-2 flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={callingKey === item.key}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isCardAudioActive) {
                                  void handleEndCall();
                                } else {
                                  void handleCallStudent({ item, callKind: 'audio_call' });
                                }
                              }}
                              className={`hb-btn-anim inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold disabled:opacity-50 ${
                                isCardAudioActive
                                  ? 'border-emerald-500 bg-gradient-to-r from-emerald-600 to-teal-600 text-white ring-2 ring-emerald-400/45 shadow-xs'
                                  : 'border-emerald-300/90 bg-gradient-to-r from-emerald-50 to-teal-50 text-emerald-800 hover:from-emerald-100 hover:to-teal-100 dark:border-emerald-800/70 dark:from-emerald-950/55 dark:to-teal-950/40 dark:text-emerald-200 dark:hover:from-emerald-900/65 dark:hover:to-teal-900/50'
                              }`}
                            >
                              <PhoneCall className="hb-btn-icon h-3 w-3" />
                              <span>অডিও কল দিন</span>
                            </button>
                            <button
                              type="button"
                              disabled={callingKey === item.key}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isCardVideoActive) {
                                  void handleEndCall();
                                } else {
                                  void handleCallStudent({ item, callKind: 'video_call' });
                                }
                              }}
                              className={`hb-btn-anim inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold disabled:opacity-50 ${
                                isCardVideoActive
                                  ? 'border-blue-500 bg-gradient-to-r from-blue-600 to-indigo-600 text-white ring-2 ring-blue-400/45 shadow-xs'
                                  : 'border-blue-300/90 bg-gradient-to-r from-blue-50 to-indigo-50 text-blue-800 hover:from-blue-100 hover:to-indigo-100 dark:border-blue-800/70 dark:from-blue-950/55 dark:to-indigo-950/40 dark:text-blue-200 dark:hover:from-blue-900/65 dark:hover:to-indigo-900/50'
                              }`}
                            >
                              <Video className="hb-btn-icon h-3 w-3" />
                              <span>ভিডিও কল</span>
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })
              )}
            </div>
          </section>
          )}

          {!selectedItem ? (
            <section className="flex min-h-[340px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-6 text-center shadow-2xs lg:col-span-2 lg:h-full lg:min-h-0 dark:border-slate-800 dark:bg-[#111827]">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300">
                <MessageSquare className="h-7 w-7" />
              </div>
              <h3 className="mt-4 font-display text-base font-bold text-slate-900 dark:text-slate-100">
                একটি টিকিট নির্বাচন করুন এবং শিক্ষার্থীকে সহায়তা শুরু করুন।
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                বাম পাশের Ticket Help Queue থেকে যেকোনো শিক্ষার্থীর টিকিটে ক্লিক করলে সংশ্লিষ্ট
                বার্তা, স্ক্রিনশট/ফাইল প্রিভিউ, ভয়েস মেসেজ, কল কন্ট্রোল ও শিক্ষার্থীর তথ্য এখানে
                দৃশ্যমান হবে।
              </p>
            </section>
          ) : (
            <>
              {/* COLUMN 2: লাইভ সাপোর্ট ওয়ার্কস্পেস / Live Support Workspace (STRICTLY 6 PROVIDER CONTROLS, NO AI SUPPORT BUTTON) */}
              <section className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:h-full lg:min-h-0 dark:border-slate-800 dark:bg-[#111827]">
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <div className="min-w-0">
                    <h2 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      লাইভ সাপোর্ট ওয়ার্কস্পেস / Live Support Workspace
                    </h2>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {liveSession
                        ? `${displayStudentName} · Ticket ${selectedItem.studentBadge} · ${
                            isOutgoingStudentRing
                              ? 'শিক্ষার্থীকে কল রিং হচ্ছে...'
                              : hasLiveCallNow
                                ? wsConnected
                                  ? 'Live Connected'
                                  : 'Connecting…'
                                : liveSessionEnded
                                  ? selectedItem.isTicketResolved
                                    ? 'টিকিট সমাধান হয়েছে'
                                    : 'সেশন শেষ · টিকিট চলমান'
                                  : wsConnected
                                    ? 'মেসেজ / ফাইল সংযুক্ত'
                                    : 'Connecting…'
                          }`
                        : `${displayStudentName} · ${displayStudentId} · ${selectedItem.statusLabel}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFocusStageExpanded((p) => !p)}
                      className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold whitespace-nowrap ${
                        focusStageExpanded
                          ? 'border-teal-500 bg-teal-50 text-teal-800 hover:bg-teal-100 dark:border-teal-600 dark:bg-teal-950/60 dark:text-teal-200 dark:hover:bg-teal-900/60'
                          : isAdminAnyScreenShareLive
                            ? 'border-teal-400 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-xs'
                            : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                      title={
                        focusStageExpanded
                          ? 'কিউ ও তথ্য প্যানেলসহ সাধারণ ভিউ দেখুন'
                          : 'স্ক্রিন বড় করে দেখতে ফোকাস ভিউ চালু করুন'
                      }
                    >
                      {focusStageExpanded ? (
                        <>
                          <Minimize2 className="h-3 w-3" />
                          <span className="hidden sm:inline">সাইড প্যানেল দেখান</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="h-3 w-3" />
                          <span className="hidden sm:inline">বড় ভিউ</span>
                        </>
                      )}
                    </button>
                    {hasLiveCallNow && (
                      <span className="shrink-0 rounded-md bg-emerald-50 px-2 py-1 font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        {formatDuration(elapsedSec)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-3 p-3.5 lg:overflow-y-auto">
                  {/* Dual Video / Screen Stage */}
                  <div className="shrink-0">
                    <LiveMediaGrid
                      localLabel={`আপনি (${user.name})`}
                      remoteLabel={
                        remoteStudents[0]?.displayName || selectedItem?.studentName || 'শিক্ষার্থী (Student)'
                      }
                      localCameraStream={localCameraStream}
                      localScreenStream={localScreenStream}
                      localScreenSurface={localScreenSurface}
                      sameDeviceMirrorRisk={sameDeviceScreenMirrorRisk}
                      remoteMediaEntries={remoteMediaEntries}
                      micEnabled={micEnabled}
                      cameraEnabled={cameraEnabled}
                      remoteConnected={remoteStudents.length > 0}
                      isRinging={isOutgoingStudentRing}
                      onStopScreenShare={
                        adminScreenCallOn || screenShareEnabled || localScreenStream
                          ? () => {
                              void (async () => {
                                setAdminScreenCallOn(false);
                                setWorkspaceError(null);
                                if (screenShareEnabled) {
                                  await toggleScreenShare();
                                }
                                if (!adminAudioCallOn && !adminVideoCallOn && !cameraEnabled) {
                                  await handleEndCall();
                                }
                              })();
                            }
                          : undefined
                      }
                    />
                  </div>

                  {/* ONLY 6 Support Provider Controls (NO AI Support Button) */}
                  <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
                    {/* Video Call: Blue */}
                    <button
                      type="button"
                      disabled={!selectedItem || isViewerOnly || mediaBusy === 'camera'}
                      onClick={() => {
                        void (async () => {
                          unlockAdminAudio();
                          unlockMediaPlayback();
                          if (adminVideoCallOn || cameraEnabled) {
                            setAdminVideoCallOn(false);
                            setWorkspaceError(null);
                            if (cameraEnabled) {
                              await toggleCamera();
                            }
                            if (micEnabled && !adminAudioCallOn) {
                              await toggleMicrophone();
                            }
                            if (!adminAudioCallOn && !adminScreenCallOn && !screenShareEnabled) {
                              await handleEndCall();
                            }
                            return;
                          }
                          if (!activeSessionId || liveSessionEnded) {
                            if (selectedItem) {
                              await handleCallStudent({ item: selectedItem, callKind: 'video_call' });
                            }
                            return;
                          }
                          const { audioOk, videoOk } = await enableCallMedia({ audio: true, video: true });
                          if (videoOk || audioOk) {
                            setAdminVideoCallOn(true);
                            if (remoteStudents.length === 0) {
                              void api.ringStudentInSession(activeSessionId, 'video_call').catch(() => {});
                              setCallingStudentPending({
                                sessionId: activeSessionId,
                                studentName: displayStudentName,
                                callKind: 'video_call',
                              });
                            }
                            if (audioOk && !videoOk) {
                              setWorkspaceError(
                                'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে।'
                              );
                            }
                          } else {
                            setAdminVideoCallOn(false);
                          }
                        })();
                      }}
                      className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-center disabled:opacity-45 ${
                        adminVideoCallOn || cameraEnabled
                          ? 'border-blue-500 bg-gradient-to-b from-blue-500 to-indigo-700 text-white ring-2 ring-blue-400/50 shadow-sm'
                          : 'border-blue-300/90 bg-gradient-to-b from-blue-50/90 to-indigo-100/70 text-blue-800 hover:from-blue-100 hover:to-indigo-200/80 dark:border-blue-800/80 dark:from-blue-950/60 dark:to-indigo-950/35 dark:text-blue-200 dark:hover:from-blue-900/70 dark:hover:to-indigo-900/50'
                      }`}
                    >
                      {mediaBusy === 'camera' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Video className="hb-btn-icon h-4 w-4" />
                      )}
                      <span className="text-[11px] font-semibold leading-tight">ভিডিও কল</span>
                      <span className="text-[10px] opacity-80">Video Call</span>
                    </button>

                    {/* Audio Call: Green */}
                    <button
                      type="button"
                      disabled={!selectedItem || isViewerOnly || mediaBusy === 'mic'}
                      onClick={() => {
                        void (async () => {
                          unlockAdminAudio();
                          unlockMediaPlayback();
                          if (adminAudioCallOn) {
                            setAdminAudioCallOn(false);
                            setWorkspaceError(null);
                            if (micEnabled && !adminVideoCallOn) {
                              await toggleMicrophone();
                            }
                            if (
                              !adminVideoCallOn &&
                              !adminScreenCallOn &&
                              !cameraEnabled &&
                              !screenShareEnabled
                            ) {
                              await handleEndCall();
                            }
                            return;
                          }
                          if (!activeSessionId || liveSessionEnded) {
                            if (selectedItem) {
                              await handleCallStudent({ item: selectedItem, callKind: 'audio_call' });
                            }
                            return;
                          }
                          const { audioOk } = await enableCallMedia({ audio: true });
                          if (audioOk) {
                            setAdminAudioCallOn(true);
                            if (remoteStudents.length === 0) {
                              void api.ringStudentInSession(activeSessionId, 'audio_call').catch(() => {});
                              setCallingStudentPending({
                                sessionId: activeSessionId,
                                studentName: displayStudentName,
                                callKind: 'audio_call',
                              });
                            }
                          } else {
                            setAdminAudioCallOn(false);
                          }
                        })();
                      }}
                      className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-center disabled:opacity-45 ${
                        adminAudioCallOn
                          ? 'border-emerald-500 bg-gradient-to-b from-emerald-500 to-teal-700 text-white ring-2 ring-emerald-400/50 shadow-sm'
                          : 'border-emerald-300/90 bg-gradient-to-b from-emerald-50/90 to-teal-100/70 text-emerald-800 hover:from-emerald-100 hover:to-teal-200/80 dark:border-emerald-800/80 dark:from-emerald-950/60 dark:to-teal-950/35 dark:text-emerald-200 dark:hover:from-emerald-900/70 dark:hover:to-teal-900/50'
                      }`}
                    >
                      {mediaBusy === 'mic' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Mic className="hb-btn-icon h-4 w-4" />
                      )}
                      <span className="text-[11px] font-semibold leading-tight">অডিও কল</span>
                      <span className="text-[10px] opacity-80">Audio Call</span>
                    </button>

                    {/* Screen Share: Purple */}
                    <button
                      type="button"
                      disabled={!selectedItem || isViewerOnly || mediaBusy === 'screen'}
                      onClick={() => {
                        void (async () => {
                          unlockAdminAudio();
                          unlockMediaPlayback();
                          if (adminScreenCallOn || screenShareEnabled) {
                            setAdminScreenCallOn(false);
                            setWorkspaceError(null);
                            if (screenShareEnabled) {
                              await toggleScreenShare();
                            }
                            if (!adminAudioCallOn && !adminVideoCallOn && !cameraEnabled) {
                              await handleEndCall();
                            }
                            return;
                          }
                          if (!activeSessionId || liveSessionEnded) {
                            if (selectedItem) {
                              await handleCallStudent({ item: selectedItem, callKind: 'screen_share' });
                            }
                            return;
                          }
                          const ok = await toggleScreenShare();
                          if (ok) {
                            setAdminScreenCallOn(true);
                            if (remoteStudents.length === 0) {
                              void api.ringStudentInSession(activeSessionId, 'screen_share').catch(() => {});
                              setCallingStudentPending({
                                sessionId: activeSessionId,
                                studentName: displayStudentName,
                                callKind: 'screen_share',
                              });
                            }
                          } else {
                            setAdminScreenCallOn(false);
                          }
                        })();
                      }}
                      className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-center disabled:opacity-45 ${
                        adminScreenCallOn || screenShareEnabled
                          ? 'border-purple-500 bg-gradient-to-b from-purple-500 to-violet-700 text-white ring-2 ring-purple-400/50 shadow-sm'
                          : 'border-purple-300/90 bg-gradient-to-b from-purple-50/90 to-violet-100/70 text-purple-800 hover:from-purple-100 hover:to-violet-200/80 dark:border-purple-800/80 dark:from-purple-950/60 dark:to-violet-950/35 dark:text-purple-200 dark:hover:from-purple-900/70 dark:hover:to-violet-900/50'
                      }`}
                    >
                      {mediaBusy === 'screen' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Monitor className="hb-btn-icon h-4 w-4" />
                      )}
                      <span className="text-[11px] font-semibold leading-tight">স্ক্রিন শেয়ার</span>
                      <span className="text-[10px] opacity-80">Screen Share</span>
                    </button>

                    {/* File Share: Orange (One-Time Action) */}
                    <button
                      type="button"
                      disabled={!activeSessionId || liveSessionEnded || isViewerOnly || uploadingFile}
                      onClick={() => fileInputRef.current?.click()}
                      className="hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border border-amber-300/90 bg-gradient-to-b from-amber-50/90 to-orange-100/70 px-2 py-2.5 text-center text-amber-800 hover:from-amber-100 hover:to-orange-200/80 disabled:opacity-45 dark:border-amber-800/80 dark:from-amber-950/60 dark:to-orange-950/35 dark:text-amber-200 dark:hover:from-amber-900/70 dark:hover:to-orange-900/50"
                    >
                      {uploadingFile ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <FileUp className="hb-btn-icon h-4 w-4" />
                      )}
                      <span className="text-[11px] font-semibold leading-tight">ফাইল শেয়ার</span>
                      <span className="text-[10px] opacity-80">File Share</span>
                    </button>

                    {/* Voice Message: Cyan / Teal */}
                    <button
                      type="button"
                      disabled={
                        (!activeSessionId && !activeConversationId) ||
                        isViewerOnly ||
                        voiceTranscribing
                      }
                      onClick={() => void handleVoiceMessageToggle()}
                      className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-center disabled:opacity-45 ${
                        voiceRecording
                          ? 'border-cyan-500 bg-gradient-to-b from-cyan-500 to-teal-700 text-white ring-2 ring-cyan-400/50 shadow-sm'
                          : 'border-cyan-300/90 bg-gradient-to-b from-cyan-50/90 to-teal-100/70 text-cyan-800 hover:from-cyan-100 hover:to-teal-200/80 dark:border-cyan-800/80 dark:from-cyan-950/60 dark:to-teal-950/35 dark:text-cyan-200 dark:hover:from-cyan-900/70 dark:hover:to-teal-900/50'
                      }`}
                    >
                      {voiceTranscribing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : voiceRecording ? (
                        <Square className="hb-btn-icon h-4 w-4 fill-current" />
                      ) : (
                        <Voicemail className="hb-btn-icon h-4 w-4" />
                      )}
                      <span className="text-[11px] font-semibold leading-tight">
                        {voiceRecording ? `${voiceSeconds}s পাঠান` : voiceTranscribing ? 'পাঠানো হচ্ছে…' : 'ভয়েস মেসেজ'}
                      </span>
                      <span className="text-[10px] opacity-80">Voice Message</span>
                    </button>

                    {/* End Call: Red */}
                    <button
                      type="button"
                      disabled={!hasLiveCallNow || isViewerOnly}
                      onClick={() => void handleEndCall()}
                      className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-center disabled:opacity-45 ${
                        hasLiveCallNow
                          ? 'border-rose-500 bg-gradient-to-b from-rose-500 to-red-700 text-white shadow-sm hover:from-rose-400 hover:to-red-600'
                          : 'border-rose-200 bg-gradient-to-b from-rose-50/80 to-red-100/60 text-rose-700 dark:border-rose-900/50 dark:from-rose-950/45 dark:to-red-950/30 dark:text-rose-300'
                      }`}
                    >
                      <PhoneOff className="hb-btn-icon h-4 w-4" />
                      <span className="text-[11px] font-semibold leading-tight">কল শেষ করুন</span>
                      <span className={`text-[10px] ${hasLiveCallNow ? 'opacity-90' : 'opacity-80'}`}>
                        End Call
                      </span>
                    </button>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => void handleUploadFile(e.target.files)}
                  />

                  {/* Ticket Screenshot Preview (if attached to ticket) */}
                  {activeTicketInfo?.latestScreenshotDataUrl && (
                    <div className="shrink-0 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          <ImageIcon className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                          <span>শিক্ষার্থীর স্ক্রিনশট প্রিভিউ / Screenshot Preview</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              src: activeTicketInfo.latestScreenshotDataUrl!,
                              title: `${displayStudentName} — Screenshot`,
                            })
                          }
                          className="hb-btn-anim inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-200 dark:hover:bg-sky-900/60"
                        >
                          <Maximize2 className="hb-btn-icon h-3 w-3" />
                          <span>বড় করে দেখুন</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewImage({
                            src: activeTicketInfo.latestScreenshotDataUrl!,
                            title: `${displayStudentName} — Screenshot`,
                          })
                        }
                        className="block overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950"
                      >
                        <img
                          src={activeTicketInfo.latestScreenshotDataUrl}
                          alt="Student screenshot preview"
                          referrerPolicy="no-referrer"
                          className="max-h-36 w-auto object-contain"
                        />
                      </button>
                    </div>
                  )}

                  {/* Shared Files & Image Previews Strip */}
                  {liveFiles.length > 0 && (
                    <div className="shrink-0 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                      <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        শেয়ার করা ফাইল ও ছবি ({liveFiles.length})
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {liveFiles.map((f) => {
                          const isImageFile =
                            !f.revokedAt &&
                            Boolean(activeSessionId) &&
                            isImageFileRecord(f);
                          return (
                            <div
                              key={f.id}
                              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-1.5 pr-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                            >
                              {isImageFile && activeSessionId ? (
                                <LiveFileThumbnail
                                  sessionId={activeSessionId}
                                  file={f}
                                  asRole={isViewerOnly ? 'monitor' : 'officer'}
                                  sizeClass="h-12 w-12"
                                  onClick={() => setPreviewFile(f)}
                                />
                              ) : (
                                <LiveFileTypeBadge
                                  filename={f.originalFilename}
                                  mimeType={f.mimeType}
                                />
                              )}
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  disabled={Boolean(f.revokedAt) || !activeSessionId}
                                  onClick={() => setPreviewFile(f)}
                                  className="block max-w-[160px] truncate text-left font-medium text-slate-800 hover:text-teal-700 hover:underline disabled:no-underline dark:text-slate-100 dark:hover:text-teal-300"
                                  title="ক্লিক করে ভেতরেই দেখুন"
                                >
                                  {f.originalFilename}
                                </button>
                                <div className="text-[10px] text-slate-400">
                                  {f.revokedAt ? 'মুছে ফেলা হয়েছে' : formatBytes(f.sizeBytes)}
                                </div>
                              </div>
                              {!f.revokedAt && activeSessionId && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setPreviewFile(f)}
                                    className="hb-btn-anim inline-flex h-6 items-center gap-1 rounded bg-gradient-to-r from-teal-600 to-emerald-600 px-2 text-[10px] font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500"
                                    title="ডাউনলোড ছাড়াই ওপেন করে দেখুন"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>দেখুন</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void api.downloadLiveSupportFile(
                                        activeSessionId,
                                        f.id,
                                        f.originalFilename,
                                        isViewerOnly ? 'monitor' : 'officer'
                                      )
                                    }
                                    className="hb-btn-anim rounded bg-sky-50 p-1 text-sky-700 hover:bg-sky-100 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                                    title="Download"
                                  >
                                    <Download className="hb-btn-icon h-3.5 w-3.5" />
                                  </button>
                                  {!isViewerOnly && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void api.revokeLiveSupportFile(activeSessionId, f.id, 'officer')
                                      }
                                      className="hb-btn-anim rounded bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 hover:text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-900/60"
                                      title="Revoke"
                                    >
                                      <Trash2 className="hb-btn-icon h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Live Chat + Ticket Thread */}
                  <div className="flex min-h-[220px] shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/40">
                    <div
                      ref={chatListRef}
                      onScroll={handleChatListScroll}
                      className="min-h-[140px] max-h-[300px] flex-1 space-y-2 overflow-y-auto p-3"
                    >
                      {sessionLoading ? (
                        <div className="flex items-center justify-center py-6 text-xs text-slate-500">
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          সাপোর্ট রুম লোড হচ্ছে...
                        </div>
                      ) : liveMessages.length > 0 ? (
                        liveMessages.map((m) => {
                          const isFileNotice =
                            m.messageType === 'file_notice' || m.content.includes('shared file:');
                          const matchedFile =
                            isFileNotice && activeSessionId
                              ? matchLiveFileForMessage(m.content, liveFiles)
                              : null;
                          const isOfficer =
                            m.senderRole === 'officer' ||
                            m.senderRole === 'admin' ||
                            (isFileNotice &&
                              (matchedFile?.uploaderRole === 'officer' ||
                                matchedFile?.uploaderRole === 'admin'));
                          const isSys = m.senderRole === 'system' && !isFileNotice;
                          if (isSys) {
                            return (
                              <div
                                key={m.id}
                                className="text-center text-[11px] text-slate-500 dark:text-slate-400"
                              >
                                {m.content}
                              </div>
                            );
                          }
                          const fallbackFilename = isFileNotice
                            ? m.content.split('shared file:')[1]?.trim() || m.content
                            : '';
                          return (
                            <div
                              key={m.id}
                              className={`flex flex-col ${isOfficer ? 'items-end' : 'items-start'}`}
                            >
                              <div
                                className={`max-w-[85%] space-y-1.5 rounded-xl px-3 py-2 text-xs leading-relaxed ${
                                  isOfficer
                                    ? 'bg-teal-700 text-white dark:bg-teal-600'
                                    : 'border border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                                }`}
                              >
                                <div className="mb-0.5 text-[10px] font-semibold opacity-80">
                                  {matchedFile?.uploaderName ||
                                    (m.senderRole === 'system'
                                      ? isOfficer
                                        ? user.name
                                        : displayStudentName
                                      : m.senderName)}
                                </div>
                                {m.audio?.dataUrl && (
                                  <div className="my-1 flex flex-col gap-1">
                                    <div className="flex items-center justify-between gap-2 text-[10px] font-medium opacity-85">
                                      <span className="inline-flex items-center gap-1">
                                        <Voicemail className="h-3 w-3" />
                                        <span>ভয়েস মেসেজ</span>
                                      </span>
                                      {typeof m.audio.durationSec === 'number' && (
                                        <span className="font-mono tabular-nums">
                                          {formatDuration(m.audio.durationSec)}
                                        </span>
                                      )}
                                    </div>
                                    <audio
                                      controls
                                      preload="metadata"
                                      src={m.audio.dataUrl}
                                      className="h-8 w-56 max-w-full"
                                    />
                                  </div>
                                )}
                                {isFileNotice && activeSessionId ? (
                                  <ChatInlineFileCard
                                    sessionId={activeSessionId}
                                    file={matchedFile}
                                    fallbackFilename={fallbackFilename}
                                    isMine={isOfficer}
                                    asRole={isViewerOnly ? 'monitor' : 'officer'}
                                    onOpen={(f) => setPreviewFile(f)}
                                    onDownload={(f) =>
                                      void api.downloadLiveSupportFile(
                                        activeSessionId,
                                        f.id,
                                        f.originalFilename,
                                        isViewerOnly ? 'monitor' : 'officer'
                                      )
                                    }
                                  />
                                ) : (
                                  m.content && (
                                    <p className="whitespace-pre-wrap break-words">{m.content}</p>
                                  )
                                )}
                              </div>
                            </div>
                          );
                        })
                      ) : ticketDetailMessages.length > 0 ? (
                        Array.from(
                          new Map(ticketDetailMessages.map((m) => [m.id, m])).values()
                        )
                          .slice(-20)
                          .map((m) => {
                          const isStudent = m.role === 'user';
                          const imageAtts = (m.attachments ?? []).filter((att) => att.kind === 'image');
                          const audioAtts = (m.attachments ?? []).filter((att) => att.kind === 'audio');
                          return (
                            <div
                              key={m.id}
                              className={`flex flex-col ${isStudent ? 'items-start' : 'items-end'}`}
                            >
                              <div
                                className={`max-w-[85%] space-y-1.5 rounded-xl px-3 py-2 text-xs leading-relaxed ${
                                  isStudent
                                    ? 'border border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                                    : m.senderType === 'officer'
                                      ? 'bg-teal-700 text-white dark:bg-teal-600'
                                      : 'border border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                                }`}
                              >
                                <div className="text-[10px] font-semibold opacity-75">
                                  {isStudent
                                    ? displayStudentName
                                    : m.senderType === 'officer'
                                      ? m.officerName || 'Counselor'
                                      : 'AI Assistant'}
                                </div>
                                {imageAtts.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {imageAtts.map((att, idx) => (
                                      <button
                                        key={`ad-img-${idx}`}
                                        type="button"
                                        onClick={() =>
                                          setPreviewImage({
                                            src: att.dataUrl,
                                            title: att.name || 'Attachment Image',
                                          })
                                        }
                                        className="overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
                                        title="ছবি বড় করে দেখুন"
                                      >
                                        <img
                                          src={att.dataUrl}
                                          alt={att.name || 'Image attachment'}
                                          referrerPolicy="no-referrer"
                                          className="max-h-36 w-auto object-contain"
                                        />
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {audioAtts.map((att, idx) => (
                                  <div key={`ad-aud-${idx}`} className="my-1">
                                    <audio
                                      controls
                                      preload="metadata"
                                      src={att.dataUrl}
                                      className="h-8 w-56 max-w-full"
                                    />
                                  </div>
                                ))}
                                {m.content && (
                                  <p className="whitespace-pre-wrap break-words">{m.content}</p>
                                )}
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          এখানে শিক্ষার্থীর সাথে সরাসরি চ্যাট ও সেশন মেসেজ দেখা যাবে।
                        </div>
                      )}
                      <div ref={chatEndRef} />
                    </div>

                    {/* Chat Input */}
                    <div className="flex items-center gap-2 border-t border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-[#111827]">
                      <input
                        ref={composerInputRef}
                        type="text"
                        value={composerText}
                        onChange={(e) => setComposerText(e.target.value)}
                        disabled={isViewerOnly}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleSendChat();
                          }
                        }}
                        placeholder="এখানে বার্তা লিখুন... / Type your message here..."
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-teal-500 dark:focus:bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => void handleVoiceTypingToggle()}
                        disabled={isViewerOnly || voiceTypingTranscribing}
                        title={
                          voiceTypingTranscribing
                            ? 'ভয়েস থেকে লেখা তৈরি হচ্ছে...'
                            : voiceTypingActive
                              ? 'ভয়েস টাইপিং বন্ধ করুন'
                              : 'ভয়েস টাইপিং — কথা বলে টেক্সট লিখুন'
                        }
                        aria-label={
                          voiceTypingActive ? 'ভয়েস টাইপিং বন্ধ করুন' : 'ভয়েস টাইপিং শুরু করুন'
                        }
                        data-testid="admin-voice-typing-btn"
                        className={`hb-btn-anim inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-all disabled:opacity-45 ${
                          voiceTypingActive
                            ? 'animate-pulse border-rose-500 bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-sm'
                            : voiceTypingTranscribing
                              ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/50 dark:text-amber-300'
                              : 'border-cyan-300/90 bg-cyan-50/90 text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800/70 dark:bg-cyan-950/50 dark:text-cyan-200 dark:hover:bg-cyan-900/60'
                        }`}
                      >
                        {voiceTypingTranscribing ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : voiceTypingActive ? (
                          <>
                            <Square className="h-3.5 w-3.5 fill-current" />
                            {voiceTypingSeconds > 0 && (
                              <span className="font-mono text-[11px]">{voiceTypingSeconds}s</span>
                            )}
                          </>
                        ) : (
                          <Mic className="hb-btn-icon h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={!composerText.trim() || sendingMsg || isViewerOnly}
                        onClick={() => void handleSendChat()}
                        className="hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 text-xs font-semibold text-white shadow-sm shadow-teal-950/20 hover:from-teal-500 hover:to-emerald-500 disabled:opacity-45"
                      >
                        {sendingMsg ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="hb-btn-icon h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">Send</span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>

          {/* COLUMN 3: শিক্ষার্থীর তথ্য / Student Info & কুইক অ্যাডমিন অ্যাকশন / Quick Actions */}
          {!focusStageExpanded && (
          <aside className="flex min-h-0 flex-col gap-3 pr-0.5 lg:h-full lg:overflow-y-auto">
            {/* Student Info Card */}
            <div className="shrink-0 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                শিক্ষার্থীর তথ্য / Student Info
              </h3>
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Name:</span>
                  <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                    {displayStudentName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">ID / Code:</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {displayStudentId}
                  </span>
                </div>
                <div className="border-t border-slate-100 pt-2 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Course / Issue Topic:
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                    {displayTopic}
                  </div>
                </div>
                {selectedItem && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-slate-500 dark:text-slate-400">Channel:</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {selectedItem.channel}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Quick Admin Actions Card */}
            <div className="flex shrink-0 flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                কুইক অ্যাডমিন অ্যাকশন / Quick Actions
              </h3>

              <div className="mt-3 space-y-2.5">
                {/* Request Screen Share */}
                <button
                  type="button"
                  disabled={!selectedItem || isViewerOnly || requestingScreen}
                  onClick={() => void handleRequestScreenShare()}
                  className="hb-btn-anim inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-purple-300/90 bg-gradient-to-r from-purple-50 to-violet-100 px-3 text-xs font-semibold text-purple-800 hover:from-purple-100 hover:to-violet-200 disabled:opacity-50 dark:border-purple-700/80 dark:from-purple-950/60 dark:to-violet-950/45 dark:text-purple-200 dark:hover:from-purple-900/65 dark:hover:to-violet-900/55"
                >
                  {requestingScreen ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Monitor className="hb-btn-icon h-3.5 w-3.5" />
                  )}
                  <span>স্ক্রিন শেয়ার রিকোয়েস্ট / Request Screen Share</span>
                </button>

                {/* AI Assist Toggle */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-700 dark:bg-slate-900/50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                      এআই অ্যাসিস্ট / AI Assist
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={aiAssistOpen}
                      onClick={() => setAiAssistOpen((p) => !p)}
                      className={`hb-btn-anim relative inline-flex h-5 w-9 shrink-0 items-center rounded-full ${
                        aiAssistOpen ? 'bg-gradient-to-r from-indigo-600 to-violet-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform duration-200 ${
                          aiAssistOpen ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {aiAssistOpen && (
                    <div className="mt-2.5 space-y-2 border-t border-slate-200 pt-2.5 text-[11px] dark:border-slate-700">
                      {activeTicketInfo ? (
                        <>
                          <div className="space-y-1 rounded bg-white p-2 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            <div>
                              <strong>সমস্যা:</strong>{' '}
                              {activeTicketInfo.summaryProblemBn || activeTicketInfo.latestStudentMessage}
                            </div>
                            {activeTicketInfo.summaryNextStepBn && (
                              <div>
                                <strong>পরবর্তী ধাপ:</strong> {activeTicketInfo.summaryNextStepBn}
                              </div>
                            )}
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-slate-700 dark:text-slate-200">
                                Suggested Reply:
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={simplifying || !aiDraftText.trim()}
                                  onClick={() => void handleSimplifyAiReply()}
                                  className="hb-btn-anim rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                                >
                                  {simplifying ? 'Simplifying…' : 'Simplify'}
                                </button>
                                <button
                                  type="button"
                                  disabled={!aiDraftText.trim()}
                                  onClick={() => setComposerText(aiDraftText)}
                                  className="hb-btn-anim rounded bg-gradient-to-r from-indigo-600 to-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-xs hover:from-indigo-500 hover:to-violet-500"
                                >
                                  Use Draft
                                </button>
                              </div>
                            </div>
                            <textarea
                              rows={3}
                              value={aiDraftText}
                              onChange={(e) => setAiDraftText(e.target.value)}
                              className="w-full rounded border border-slate-200 bg-white p-1.5 text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                            />
                          </div>

                          <div className="space-y-1">
                            <div className="flex gap-1">
                              <input
                                type="text"
                                value={privatePrompt}
                                onChange={(e) => setPrivatePrompt(e.target.value)}
                                placeholder="AI-কে গোপনে প্রশ্ন করুন…"
                                className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
                              />
                              <button
                                type="button"
                                disabled={askingAi || !privatePrompt.trim()}
                                onClick={() => void handleAskPrivateAi()}
                                className="hb-btn-anim rounded bg-gradient-to-r from-indigo-600 to-blue-600 px-2 py-1 text-[10px] font-semibold text-white shadow-xs hover:from-indigo-500 hover:to-blue-500"
                              >
                                {askingAi ? '…' : 'Ask'}
                              </button>
                            </div>
                            {privateAnswer && (
                              <div className="rounded bg-indigo-50 p-2 text-[11px] text-indigo-950 dark:bg-indigo-950/40 dark:text-indigo-200">
                                {privateAnswer}
                              </div>
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="text-slate-500 dark:text-slate-400">
                          এই সেশনের সাথে কোনো টিকেট যুক্ত হলে AI সারাংশ ও পরামর্শ এখানে দেখা যাবে।
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Session Notes */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Session Notes
                  </label>
                  <textarea
                    rows={3}
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    disabled={!selectedItem}
                    placeholder="শিক্ষার্থীর সমস্যা বা সমাধানের নোট লিখুন…"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-teal-500 dark:focus:bg-slate-950"
                  />
                  <button
                    type="button"
                    disabled={!noteInput.trim() || savingNote || !selectedItem}
                    onClick={() => void handleSaveNote()}
                    className="hb-btn-anim inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/80 bg-gradient-to-r from-sky-600 to-blue-600 text-xs font-semibold text-white shadow-xs hover:from-sky-500 hover:to-blue-500 disabled:opacity-45"
                  >
                    <Check className="hb-btn-icon h-3.5 w-3.5" />
                    <span>{savingNote ? 'Saving…' : 'Save Note'}</span>
                  </button>

                  {(ticketInternalNotes.length > 0 ||
                    (selectedItem && (localSessionNotes[selectedItem.key]?.length || 0) > 0)) && (
                    <div className="max-h-28 space-y-1 overflow-y-auto pt-1">
                      {ticketInternalNotes.map((n) => (
                        <div
                          key={n.id}
                          className="rounded border border-slate-100 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-800 dark:bg-slate-900"
                        >
                          <span className="font-semibold">{n.authorName}: </span>
                          <span>{n.content}</span>
                        </div>
                      ))}
                      {selectedItem &&
                        (localSessionNotes[selectedItem.key] || []).map((txt, idx) => (
                          <div
                            key={`ln-${idx}`}
                            className="rounded border border-slate-100 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-800 dark:bg-slate-900"
                          >
                            {txt}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Mark as Resolved */}
              <div className="mt-auto pt-3">
                <button
                  type="button"
                  disabled={!selectedItem || resolving || isViewerOnly || selectedItem.isTicketResolved}
                  onClick={() => void handleMarkAsResolved()}
                  className="hb-btn-anim inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 text-xs font-semibold text-white shadow-sm shadow-emerald-950/20 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50"
                >
                  {resolving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="hb-btn-icon h-4 w-4" />
                  )}
                  <span>
                    {selectedItem.isTicketResolved
                      ? 'সমাধান সম্পন্ন হয়েছে / Resolved'
                      : 'সমাধান হিসাবে চিহ্নিত করুন / Mark as Resolved'}
                  </span>
                </button>
              </div>
            </div>
          </aside>
          )}
            </>
          )}
        </div>
      )}

      {/* Image & Screenshot Lightbox Preview Modal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-4 border-b border-slate-800 pb-2 text-xs text-slate-200">
              <span className="truncate font-semibold">{previewImage.title}</span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="hb-btn-anim inline-flex h-7 w-7 items-center justify-center rounded-lg bg-rose-950/70 text-rose-200 hover:bg-gradient-to-r hover:from-rose-600 hover:to-red-600 hover:text-white"
                aria-label="Close preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={previewImage.src}
              alt={previewImage.title}
              referrerPolicy="no-referrer"
              className="max-h-[78vh] w-auto max-w-full rounded-lg object-contain"
            />
          </div>
        </div>
      )}
      {activeSessionId && (
        <LiveFilePreviewModal
          file={previewFile}
          sessionId={activeSessionId}
          asRole={isViewerOnly ? 'monitor' : 'officer'}
          onClose={() => setPreviewFile(null)}
          onDownload={(f) =>
            void api.downloadLiveSupportFile(
              activeSessionId,
              f.id,
              f.originalFilename,
              isViewerOnly ? 'monitor' : 'officer'
            )
          }
        />
      )}
    </div>
  );
}
