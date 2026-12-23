import {
  ArrowLeft,
  BookOpen,
  FolderArchive,
  Headphones,
  KeyRound,
  LogIn,
  MessageSquare,
  Moon,
  PhoneCall,
  PhoneOff,
  Sparkles,
  Sun,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';

const AdminSupportWorkspace = lazy(() =>
  import('./components/AdminSupportWorkspace').then((m) => ({ default: m.AdminSupportWorkspace }))
);
const ApiKeySlotsPanel = lazy(() =>
  import('./components/ApiKeySlotsPanel').then((m) => ({ default: m.ApiKeySlotsPanel }))
);
const CapabilitiesModal = lazy(() =>
  import('./components/CapabilitiesModal').then((m) => ({ default: m.CapabilitiesModal }))
);
const InlineAiVoicePanel = lazy(() =>
  import('./components/InlineAiVoicePanel').then((m) => ({ default: m.InlineAiVoicePanel }))
);
const StudentSupportBox = lazy(() =>
  import('./components/StudentSupportBox').then((m) => ({ default: m.StudentSupportBox }))
);

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  if (items.length <= 1) return items;
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
import { AuthModal, type AuthModalMode } from './components/AuthModal';
import { ChatWorkspace } from './components/ChatWorkspace';
import { CompanyLogoBadge } from './components/CompanyLogoBadge';
import { InviteAcceptModal } from './components/InviteAcceptModal';
import { LandingPage } from './components/LandingPage';
import { PendingPaidApprovalGate } from './components/PendingPaidApprovalGate';
import { Sidebar } from './components/Sidebar';
import { ApiError, api, buildLiveSupportWebSocketUrl, streamChatMessage } from './lib/api';
import {
  installAudioUnlockListeners,
  playAdminAlertTune,
  startCallRingtone,
  startRequestAlarm,
  stopCallRingtone,
  stopRequestAlarm,
  unlockAdminAudio,
} from './lib/liveCallChime';
import {
  prefetchWelcomeVoiceAudio,
  startInstantWelcomePlayback,
} from './lib/voiceAudioCache';
import { toast } from './lib/toast';
import type {
  AIModelDescriptor,
  AdminLobbyActivityEvent,
  AdminStudentActivityKind,
  ApiKeyPoolSummary,
  CompanyProfile,
  Conversation,
  CourseRecord,
  ImageQuotaStatus,
  KnowledgeEntry,
  LiveCallKind,
  LiveSupportSession,
  Message,
  MessageAttachment,
  PaidVerificationRequest,
  SoftwareResourceRecord,
  StudentAdminSignalEvent,
  StudentIncomingCallEvent,
  User,
  VoiceLanguagePreference,
} from './types';

function getInitialTheme(): 'light' | 'dark' {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
    return 'dark';
  }
  return 'light';
}

type StudentTab = 'chat' | 'courses' | 'live_support' | 'resources';

interface KnowledgePayload {
  companyName: string;
  productName: string;
  companyProfile: CompanyProfile;
  courses: CourseRecord[];
  softwareResources: SoftwareResourceRecord[];
  entries: KnowledgeEntry[];
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const [user, setUser] = useState<User | null>(null);
  const [latestPaidRequest, setLatestPaidRequest] = useState<PaidVerificationRequest | null>(null);
  const [dismissedFreeRequestId, setDismissedFreeRequestId] = useState<string | null>(null);
  const [needsAdminBootstrap, setNeedsAdminBootstrap] = useState(false);

  // Single-page navigation states
  const [workspaceMode, setWorkspaceMode] = useState<'student' | 'admin'>(() => {
    if (typeof window === 'undefined') return 'student';
    return new URLSearchParams(window.location.search).get('view') === 'admin'
      ? 'admin'
      : 'student';
  });
  const [adminSubView, setAdminSubView] = useState<'desk' | 'manage'>('desk');
  const [studentTab, setStudentTab] = useState<StudentTab>('chat');
  const [studentApiKeysOpen, setStudentApiKeysOpen] = useState(false);
  const [studentLiveFocus, setStudentLiveFocus] = useState(false);
  const [capabilitiesModalOpen, setCapabilitiesModalOpen] = useState(false);

  const [models, setModels] = useState<AIModelDescriptor[]>([
    {
      id: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      provider: 'gemini',
      description: 'Balanced general intelligence, coding, reasoning, and fluent Bengali & English.',
      available: true,
    },
  ]);
  const [selectedModel, setSelectedModel] = useState('gemini-4-hydrogen');
  const [keyPoolSummary, setKeyPoolSummary] = useState<ApiKeyPoolSummary | null>(null);

  const [knowledgeData, setKnowledgeData] = useState<KnowledgePayload | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);

  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [aiFailedForLiveSupport, setAiFailedForLiveSupport] = useState(false);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const openAuthModal = useCallback((mode: AuthModalMode = 'login') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [imageUnderstandingEnabled, setImageUnderstandingEnabled] = useState(true);
  const [imageQuota, setImageQuota] = useState<ImageQuotaStatus | null>(null);
  const [defaultVoiceLanguage, setDefaultVoiceLanguage] = useState<VoiceLanguagePreference>('bn');
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  const [voiceCaptions, setVoiceCaptions] = useState<{ studentText: string; aiText: string }>({
    studentText: '',
    aiText: '',
  });

  const [liveStatusInfo, setLiveStatusInfo] = useState<{
    connected: boolean;
    sessionCode: string | null;
    status: string | null;
  }>({ connected: false, sessionCode: null, status: null });
  const [liveOfficersOnlineCount, setLiveOfficersOnlineCount] = useState(0);

  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('invite');
    return raw && raw.trim() ? raw.trim() : null;
  });
  const [incomingLiveCall, setIncomingLiveCall] = useState<LiveSupportSession | null>(null);
  const [ringingCall, setRingingCall] = useState<{
    session: LiveSupportSession | null;
    callKind: LiveCallKind;
    sessionId: string;
    sessionCode: string | null;
    studentLabel: string;
  } | null>(null);
  const [pendingAdminAnswerCall, setPendingAdminAnswerCall] = useState<{
    session: LiveSupportSession | null;
    sessionId: string;
    callKind: LiveCallKind;
  } | null>(null);
  const [authBootstrapped, setAuthBootstrapped] = useState(false);
  const [studentIncomingCall, setStudentIncomingCall] =
    useState<StudentIncomingCallEvent | null>(null);
  const [studentAdminNotice, setStudentAdminNotice] =
    useState<StudentAdminSignalEvent | null>(null);
  const [studentAdminSignalSessionId, setStudentAdminSignalSessionId] =
    useState<string | null>(null);

  // Auto-hide admin-to-student notification popup after 5 seconds
  useEffect(() => {
    if (!studentAdminNotice) return;
    const timer = window.setTimeout(() => {
      setStudentAdminNotice((prev) => (prev === studentAdminNotice ? null : prev));
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [studentAdminNotice]);
  const [answeringStudentCall, setAnsweringStudentCall] = useState(false);
  const [pendingAcceptedCall, setPendingAcceptedCall] = useState<{
    sessionId: string;
    callKind: 'audio_call' | 'video_call' | 'screen_share';
    seq: number;
  } | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);
  const [adminSoundEnabled, setAdminSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return localStorage.getItem('hb_admin_sound_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [latestStudentActivity, setLatestStudentActivity] =
    useState<AdminLobbyActivityEvent | null>(null);
  const [activeRequestAlarm, setActiveRequestAlarm] =
    useState<AdminLobbyActivityEvent | null>(null);
  const [pendingPaidRequestsCount, setPendingPaidRequestsCount] = useState(0);
  const [pendingStoreOrdersCount, setPendingStoreOrdersCount] = useState(0);
  const [pendingRequestsPulse, setPendingRequestsPulse] = useState(0);
  const [lobbyQueuePulse, setLobbyQueuePulse] = useState(0);
  const [unreadActivityByKey, setUnreadActivityByKey] = useState<
    Record<
      string,
      {
        count: number;
        lastKind: AdminStudentActivityKind;
        previewText: string;
        updatedAt: string;
      }
    >
  >({});
  const adminSoundEnabledRef = useRef(adminSoundEnabled);
  const workspaceModeRef = useRef(workspaceMode);
  const tabIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab-${Math.random().toString(36).slice(2, 10)}`
  );
  const handledActivityIdsRef = useRef<Set<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    workspaceModeRef.current = workspaceMode;
  }, [workspaceMode]);

  useEffect(() => {
    adminSoundEnabledRef.current = adminSoundEnabled;
    if (!adminSoundEnabled) {
      stopCallRingtone();
      stopRequestAlarm();
    }
  }, [adminSoundEnabled]);

  const clearInviteParam = useCallback(() => {
    setInviteToken(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        window.history.replaceState({}, '', nextUrl || '/');
      }
    }
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      try {
        localStorage.setItem('hb_theme', next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const loadBootstrapData = useCallback(async () => {
    try {
      const [meRes, capRes, convRes, knowRes] = await Promise.all([
        api.getMe(),
        api.getCapabilities(),
        api.listConversations(),
        api.getKnowledge().catch(() => null),
      ]);

      setUser(meRes.user);
      setLatestPaidRequest(meRes.latestPaidRequest || null);
      setNeedsAdminBootstrap(meRes.needsAdminBootstrap);

      if (capRes.models.length > 0) {
        setModels(capRes.models);
      }
      setKeyPoolSummary(capRes.keyPoolSummary || null);
      setSelectedModel(capRes.defaultModel || 'gemini-4-hydrogen');
      setDefaultVoiceLanguage(capRes.defaultVoiceLanguage || 'bn');
      setVoiceEnabled(Boolean(capRes.voiceEnabled));
      if (capRes.voiceEnabled && typeof window !== 'undefined') {
        window.setTimeout(() => {
          void prefetchWelcomeVoiceAudio();
        }, 4000);
      }
      setImageUnderstandingEnabled(Boolean(capRes.imageUnderstandingEnabled));
      setImageQuota(capRes.imageQuota || null);
      setConversations(convRes.conversations);
      if (
        activeConversationIdRef.current &&
        !convRes.conversations.some((c) => c.id === activeConversationIdRef.current)
      ) {
        setActiveConversationId(null);
        setMessages([]);
      }
      if (knowRes) {
        setKnowledgeData(knowRes);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to initialize workspace.');
    } finally {
      setAuthBootstrapped(true);
    }
  }, []);

  const userRef = useRef<User | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    void loadBootstrapData();
  }, [loadBootstrapData]);

  // Keep auth state synchronized across browser tabs (e.g. if another tab logs out or signs in)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let inFlight = false;
    let lastCheckedAt = 0;

    const syncAuthFromServer = async (force = false) => {
      const now = Date.now();
      if (inFlight || (!force && now - lastCheckedAt < 1500)) return;
      inFlight = true;
      lastCheckedAt = now;
      try {
        const meRes = await api.getMe();
        const prev = userRef.current;
        const next = meRes.user;
        const changed =
          (prev?.id || null) !== (next?.id || null) ||
          prev?.role !== next?.role ||
          prev?.supportRole !== next?.supportRole ||
          prev?.studentTier !== next?.studentTier ||
          prev?.verificationStatus !== next?.verificationStatus ||
          (prev?.verifiedOrderId || null) !== (next?.verifiedOrderId || null) ||
          (prev?.verificationNote || null) !== (next?.verificationNote || null);
        setLatestPaidRequest(meRes.latestPaidRequest || null);
        if (changed) {
          setUser(next);
          setNeedsAdminBootstrap(meRes.needsAdminBootstrap);
          setActiveConversationId(null);
          setMessages([]);
          setErrorMessage(null);
          if (!next) {
            setRingingCall(null);
            setIncomingLiveCall(null);
          }
          await loadBootstrapData();
        }
      } catch {
        // Ignore transient offline error
      } finally {
        inFlight = false;
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'hb_session_token' || e.key === 'hb_auth_sync') {
        void syncAuthFromServer(true);
      }
    };
    const onFocus = () => {
      if (userRef.current || workspaceModeRef.current === 'admin') {
        void syncAuthFromServer(false);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && (userRef.current || workspaceModeRef.current === 'admin')) {
        void syncAuthFromServer(false);
      }
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadBootstrapData]);

  useEffect(() => {
    if (voiceEnabled) {
      void prefetchWelcomeVoiceAudio();
    }
  }, [voiceEnabled]);

  const handleSelectConversation = async (id: string) => {
    if (isStreaming) {
      abortRef.current?.abort();
      setIsStreaming(false);
      setStreamingText('');
    }
    setErrorMessage(null);
    setAiFailedForLiveSupport(false);
    setVoiceCaptions({ studentText: '', aiText: '' });
    setActiveConversationId(id);
    setStudentApiKeysOpen(false);
    setStudentTab('chat');

    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }

    try {
      const data = await api.getConversation(id);
      setMessages(dedupeById(data.messages));
      setSelectedModel(data.conversation.model);
    } catch (err) {
      setActiveConversationId(null);
      setMessages([]);
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load conversation.');
      api.listConversations().then((res) => setConversations(dedupeById(res.conversations))).catch(() => {});
    }
  };

  const handleNewChat = () => {
    if (isStreaming) {
      abortRef.current?.abort();
      setIsStreaming(false);
      setStreamingText('');
    }
    setActiveConversationId(null);
    setMessages([]);
    setErrorMessage(null);
    setAiFailedForLiveSupport(false);
    setVoiceCaptions({ studentText: '', aiText: '' });
    setStudentApiKeysOpen(false);
    setStudentTab('chat');

    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  const handleRenameConversation = async (id: string, title: string) => {
    try {
      const res = await api.updateConversation(id, { title });
      setConversations((prev) => prev.map((c) => (c.id === id ? res.conversation : c)));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to rename conversation.');
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await api.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
        setVoiceCaptions({ studentText: '', aiText: '' });
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  };

  const handleClearConversation = async () => {
    if (!activeConversationId || isStreaming) return;
    try {
      await api.clearMessages(activeConversationId);
      setMessages([]);
      setAiFailedForLiveSupport(false);
      setVoiceCaptions({ studentText: '', aiText: '' });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to clear messages.');
    }
  };

  const handleSelectModel = async (modelId: string) => {
    setSelectedModel(modelId);
    if (activeConversationId) {
      try {
        const res = await api.updateConversation(activeConversationId, { model: modelId });
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConversationId ? res.conversation : c))
        );
      } catch {
        // Non-critical update
      }
    }
  };

  const runStream = async (
    conversationId: string,
    payload: {
      message?: string;
      attachments?: MessageAttachment[];
      regenerate?: boolean;
      model?: string;
    }
  ) => {
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setStreamingText('');
    setIsStreaming(true);

    let accumulated = '';

    try {
      await streamChatMessage(conversationId, payload, {
        signal: controller.signal,
        onMeta: (meta) => {
          if (meta.conversation) {
            setConversations((prev) => {
              const exists = prev.some((c) => c.id === meta.conversation!.id);
              const next = exists
                ? prev.map((c) => (c.id === meta.conversation!.id ? meta.conversation! : c))
                : [meta.conversation!, ...prev];
              return dedupeById(next).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            });
          }
          if (meta.userMessage) {
            setMessages((prev) => {
              const withoutOptimistic = prev.filter((m) => !m.id.startsWith('optimistic-'));
              const exists = withoutOptimistic.some((m) => m.id === meta.userMessage!.id);
              if (exists) {
                return withoutOptimistic.map((m) =>
                  m.id === meta.userMessage!.id ? meta.userMessage! : m
                );
              }
              return dedupeById([...withoutOptimistic, meta.userMessage!]);
            });
          }
        },
        onChunk: (delta) => {
          accumulated += delta;
          setStreamingText(accumulated);
        },
        onDone: (done) => {
          setIsStreaming(false);
          setStreamingText('');
          if (done.message) {
            setMessages((prev) => {
              const exists = prev.some((m) => m.id === done.message!.id);
              if (exists) {
                return prev.map((m) => (m.id === done.message!.id ? done.message! : m));
              }
              return dedupeById([...prev, done.message!]);
            });
            if (
              done.message.role === 'assistant' &&
              /(?:সমাধান\s*করতে\s*পার(?:ছি|লাম)\s*না|পারছি\s*না|সম্ভব\s*(?:হচ্ছে\s*)?না|সাপোর্ট\s*(?:অফিসার|টিম)|লাইভ\s*সাপোর্ট|unable\s+to\s+(?:solve|resolve|help|fix)|cannot\s+(?:solve|resolve|fix)|contact\s+(?:live\s+)?support)/i.test(
                done.message.content || ''
              )
            ) {
              setAiFailedForLiveSupport(true);
            }
          }
          if (done.conversation) {
            setConversations((prev) =>
              dedupeById(
                prev.map((c) => (c.id === done.conversation!.id ? done.conversation! : c))
              ).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            );
          }
        },
        onError: (errMsg) => {
          setIsStreaming(false);
          setStreamingText('');
          setErrorMessage(errMsg);
          setAiFailedForLiveSupport(true);
        },
      });
    } catch (err) {
      setIsStreaming(false);
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (accumulated.trim()) {
          setMessages((prev) => [
            ...prev,
            {
              id: `stopped-${Date.now()}`,
              conversationId,
              role: 'assistant',
              content: accumulated,
              model: selectedModel,
              status: 'stopped',
              createdAt: new Date().toISOString(),
            },
          ]);
        }
        setStreamingText('');
      } else if (
        err instanceof ApiError &&
        err.status === 404 &&
        !payload.regenerate
      ) {
        setStreamingText('');
        setActiveConversationId(null);
        setMessages((prev) => prev.filter((m) => !m.id.startsWith('optimistic-')));
        return 'not_found' as const;
      } else {
        setStreamingText('');
        setMessages((prev) => prev.filter((m) => !m.id.startsWith('optimistic-')));
        setErrorMessage(err instanceof Error ? err.message : 'Failed to receive AI response.');
        setAiFailedForLiveSupport(true);
      }
    } finally {
      abortRef.current = null;
    }
    return 'done' as const;
  };

  const handleSendMessage = async (content: string, attachments?: MessageAttachment[]) => {
    if (isStreaming) return;
    setErrorMessage(null);

    let convId =
      activeConversationId && conversations.some((c) => c.id === activeConversationId)
        ? activeConversationId
        : null;
    if (!convId) {
      try {
        const res = await api.createConversation({ model: selectedModel });
        convId = res.conversation.id;
        setActiveConversationId(convId);
        setConversations((prev) => dedupeById([res.conversation, ...prev]));
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to start conversation.');
        return;
      }
    }

    const hasAudioAttachment = Boolean(attachments?.some((a) => a.kind === 'audio'));
    const hasImageAttachment = Boolean(attachments?.some((a) => a.kind === 'image'));

    const buildOptimisticMsg = (targetConvId: string): Message => ({
      id: `optimistic-${Date.now()}`,
      conversationId: targetConvId,
      role: 'user',
      content:
        content ||
        (hasAudioAttachment && !hasImageAttachment
          ? ''
          : 'Please inspect the attached screenshot and guide me.'),
      model: null,
      status: 'complete',
      attachments,
      createdAt: new Date().toISOString(),
    });

    setMessages((prev) => [...prev, buildOptimisticMsg(convId)]);

    const status = await runStream(convId, { message: content, attachments, model: selectedModel });
    if (status === 'not_found') {
      try {
        const fresh = await api.createConversation({ model: selectedModel });
        const freshId = fresh.conversation.id;
        setActiveConversationId(freshId);
        setConversations((prev) =>
          dedupeById([
            fresh.conversation,
            ...prev.filter((c) => c.id !== convId && c.id !== freshId),
          ])
        );
        setMessages([buildOptimisticMsg(freshId)]);
        await runStream(freshId, { message: content, attachments, model: selectedModel });
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to start conversation.');
      }
    }
  };

  const handleAskInChat = (promptText: string) => {
    setStudentApiKeysOpen(false);
    setStudentTab('chat');
    void handleSendMessage(promptText);
  };

  const handleStopGeneration = () => {
    abortRef.current?.abort();
  };

  const handleRegenerate = async () => {
    if (!activeConversationId || isStreaming) return;
    setMessages((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].role === 'assistant') {
        return prev.slice(0, -1);
      }
      return prev;
    });
    await runStream(activeConversationId, { regenerate: true, model: selectedModel });
  };

  const handleAuthSuccess = async (
    authenticatedUser: User,
    paidRequest?: PaidVerificationRequest | null
  ) => {
    setUser(authenticatedUser);
    if (paidRequest !== undefined) {
      setLatestPaidRequest(paidRequest);
    }
    setNeedsAdminBootstrap(false);
    setStudentApiKeysOpen(false);
    setActiveConversationId(null);
    setMessages([]);
    setAiFailedForLiveSupport(false);
    await loadBootstrapData();
  };

  const handleInviteAccepted = async (acceptedUser: User) => {
    clearInviteParam();
    await handleAuthSuccess(acceptedUser);
    setAdminSubView('desk');
    setWorkspaceMode('admin');
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setLatestPaidRequest(null);
    setWorkspaceMode('student');
    setStudentApiKeysOpen(false);
    setActiveConversationId(null);
    setMessages([]);
    setAiFailedForLiveSupport(false);
    setStudentAdminNotice(null);
    setStudentAdminSignalSessionId(null);
    await loadBootstrapData();
  };

  const activeConversation = conversations.find((c) => c.id === activeConversationId) || null;
  const activeSupportState = activeConversation?.supportState;
  const liveSupportUnlocked = Boolean(
    aiFailedForLiveSupport ||
      activeSupportState === 'WAITING_FOR_HUMAN' ||
      activeSupportState === 'HUMAN_ACTIVE' ||
      liveStatusInfo.connected ||
      studentIncomingCall ||
      pendingAcceptedCall ||
      studentAdminNotice?.sessionId ||
      studentAdminSignalSessionId ||
      studentTab === 'live_support'
  );

  // Refresh active escalated/human-handled conversation gently
  useEffect(() => {
    if (
      !activeConversationId ||
      isStreaming ||
      (activeSupportState !== 'WAITING_FOR_HUMAN' && activeSupportState !== 'HUMAN_ACTIVE')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const detail = await api.getConversation(activeConversationId);
          const uniqueDetailMsgs = dedupeById(detail.messages);
          setMessages((prev) => {
            if (
              prev.length === uniqueDetailMsgs.length &&
              prev[prev.length - 1]?.id === uniqueDetailMsgs[uniqueDetailMsgs.length - 1]?.id
            ) {
              return prev;
            }
            return uniqueDetailMsgs;
          });
          setConversations((prev) =>
            dedupeById(
              prev.map((c) => (c.id === detail.conversation.id ? detail.conversation : c))
            )
          );
        } catch {
          // Ignore transient polling failure
        }
      })();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeConversationId, activeSupportState, isStreaming]);

  const canAccessSupportDesk = Boolean(
    user &&
      (user.role === 'admin' ||
        user.supportRole === 'super_admin' ||
        user.supportRole === 'admin' ||
        user.supportRole === 'support_officer' ||
        user.supportRole === 'viewer')
  );

  const toggleAdminSound = useCallback(() => {
    setAdminSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hb_admin_sound_enabled', next ? 'true' : 'false');
      } catch {
        // Ignore storage error
      }
      if (next) {
        unlockAdminAudio();
        playAdminAlertTune('text_message');
      } else {
        stopCallRingtone();
        stopRequestAlarm();
      }
      return next;
    });
  }, []);

  const silenceRingtone = useCallback(() => {
    stopCallRingtone();
    stopRequestAlarm();
    setRingingCall(null);
    setIncomingLiveCall(null);
    setActiveRequestAlarm(null);
  }, []);

  const clearUnreadForKey = useCallback((key: string) => {
    setUnreadActivityByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  // Sync ?view=admin URL param & broadcast active Admin tab presence so two-tab same-browser testing never double-rings
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (workspaceMode === 'admin' && canAccessSupportDesk && url.searchParams.get('view') !== 'admin') {
      url.searchParams.set('view', 'admin');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } else if (workspaceMode === 'student' && url.searchParams.get('view') === 'admin') {
      url.searchParams.delete('view');
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState({}, '', nextUrl || '/');
    }

    if (!canAccessSupportDesk || workspaceMode !== 'admin') {
      try {
        const raw = localStorage.getItem('hb_active_admin_tab');
        if (raw) {
          const parsed = JSON.parse(raw) as { tabId?: string };
          if (parsed?.tabId === tabIdRef.current) {
            localStorage.removeItem('hb_active_admin_tab');
          }
        }
      } catch {
        // Ignore storage errors
      }
      return;
    }

    const writePresence = () => {
      try {
        localStorage.setItem(
          'hb_active_admin_tab',
          JSON.stringify({ tabId: tabIdRef.current, ts: Date.now() })
        );
      } catch {
        // Ignore storage errors
      }
    };
    writePresence();
    const timer = window.setInterval(writePresence, 2000);
    const onUnload = () => {
      try {
        const raw = localStorage.getItem('hb_active_admin_tab');
        if (raw && JSON.parse(raw)?.tabId === tabIdRef.current) {
          localStorage.removeItem('hb_active_admin_tab');
        }
      } catch {
        // Ignore
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', onUnload);
      onUnload();
    };
  }, [canAccessSupportDesk, workspaceMode]);

  const shouldPlayLobbyAudioInThisTab = useCallback((): boolean => {
    if (!adminSoundEnabledRef.current) return false;
    if (workspaceModeRef.current === 'admin') return true;
    try {
      const raw = localStorage.getItem('hb_active_admin_tab');
      if (!raw) return true;
      const parsed = JSON.parse(raw) as { tabId?: string; ts?: number };
      if (
        parsed?.tabId &&
        parsed.tabId !== tabIdRef.current &&
        typeof parsed.ts === 'number' &&
        Date.now() - parsed.ts < 5500
      ) {
        return false;
      }
    } catch {
      // Ignore storage error
    }
    return true;
  }, []);

  // Real-time staff lobby WebSocket (isolated strictly to Admin Panel /?view=admin)
  useEffect(() => {
    if (workspaceMode !== 'admin' || !canAccessSupportDesk || user?.supportRole === 'viewer') {
      stopCallRingtone();
      setIncomingLiveCall(null);
      setRingingCall(null);
      return;
    }

    installAudioUnlockListeners();

    let cancelled = false;
    let activeWs: WebSocket | null = null;
    let hb: number | null = null;
    let reconnectTimer: number | null = null;

    const handleActivityEvent = (ev: AdminLobbyActivityEvent) => {
      if (!ev.activityId || handledActivityIdsRef.current.has(ev.activityId)) {
        return;
      }
      handledActivityIdsRef.current.add(ev.activityId);
      if (handledActivityIdsRef.current.size > 300) {
        const first = handledActivityIdsRef.current.values().next().value;
        if (first) handledActivityIdsRef.current.delete(first);
      }

      setLatestStudentActivity(ev);
      setLobbyQueuePulse((n) => n + 1);

      const targetKeys: string[] = [];
      if (ev.sessionId) targetKeys.push(`sess:${ev.sessionId}`);
      if (ev.conversationId) targetKeys.push(`ticket:${ev.conversationId}`);
      if (targetKeys.length > 0) {
        setUnreadActivityByKey((prev) => {
          const next = { ...prev };
          for (const k of targetKeys) {
            const existing = next[k];
            next[k] = {
              count: (existing?.count || 0) + 1,
              lastKind: ev.activityKind,
              previewText: ev.previewText,
              updatedAt: ev.createdAt,
            };
          }
          return next;
        });
      }

      if (
        ev.isCall &&
        (ev.activityKind === 'audio_call' ||
          ev.activityKind === 'video_call' ||
          ev.activityKind === 'screen_share' ||
          ev.activityKind === 'file_share')
      ) {
        const ringKey = ev.sessionId || ev.activityId;
        const callKind = ev.activityKind as LiveCallKind;
        setRingingCall((prev) => ({
          session: prev?.session && prev.session.id === ev.sessionId ? prev.session : null,
          callKind,
          sessionId: ev.sessionId || ringKey,
          sessionCode: ev.sessionCode || prev?.sessionCode || null,
          studentLabel: ev.studentLabel,
        }));
        if (shouldPlayLobbyAudioInThisTab()) {
          startCallRingtone(ringKey, callKind);
        }
      } else if (
        ev.activityKind === 'paid_verification_request' ||
        ev.activityKind === 'software_store_order' ||
        ev.activityKind === 'support_ticket' ||
        ev.activityKind === 'device_lock_alert'
      ) {
        setActiveRequestAlarm(ev);
        if (shouldPlayLobbyAudioInThisTab()) {
          startRequestAlarm(ev.activityId, ev.activityKind);
        }
        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted' &&
          document.hidden
        ) {
          try {
            const title =
              ev.activityKind === 'device_lock_alert'
                ? 'সতর্কতা: ডিভাইস লক অ্যালার্ট!'
                : ev.activityKind === 'paid_verification_request'
                  ? 'নতুন Paid স্টুডেন্ট রিকোয়েস্ট!'
                  : ev.activityKind === 'software_store_order'
                    ? 'নতুন সফটওয়্যার অর্ডার!'
                    : 'নতুন লাইভ সাপোর্ট রিকোয়েস্ট!';
            new Notification(title, {
              body: `${ev.studentLabel}: ${ev.previewText}`,
            });
          } catch {
            // Ignore browser Notification errors
          }
        }
      } else {
        if (shouldPlayLobbyAudioInThisTab()) {
          playAdminAlertTune(ev.activityKind);
        }
      }
    };

    const resolveSessionCallKind = (sess: LiveSupportSession): LiveCallKind => {
      const primaryActive = sess.activeModes?.[0];
      const primaryReq = sess.requestedModes?.[0];
      if (primaryReq === 'screen_share' || primaryActive === 'screen_share') {
        return 'screen_share';
      }
      if (primaryReq === 'video' || primaryActive === 'video') return 'video_call';
      if (primaryReq === 'audio' || primaryActive === 'audio') return 'audio_call';
      if (sess.requestedModes?.includes('video') || sess.activeModes?.includes('video')) {
        return 'video_call';
      }
      if (
        (sess.requestedModes?.includes('screen_share') ||
          sess.activeModes?.includes('screen_share')) &&
        !sess.requestedModes?.includes('audio')
      ) {
        return 'screen_share';
      }
      return 'audio_call';
    };

    const connectLobby = (attempt = 0) => {
      if (cancelled) return;
      const ws = new WebSocket(buildLiveSupportWebSocketUrl({ mode: 'staff-lobby' }));
      activeWs = ws;

      ws.onopen = () => {
        if (hb !== null) window.clearInterval(hb);
        hb = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'presence:heartbeat' }));
          }
        }, 25000);
      };

      ws.onmessage = (ev) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'lobby:student_activity') {
            handleActivityEvent(msg as AdminLobbyActivityEvent);
            setLobbyQueuePulse((n) => n + 1);
            return;
          }

          if (msg.type === 'lobby:pending_requests_updated') {
            const nextPaid = Number(msg.pendingPaidRequestsCount || 0);
            const nextStore = Number(msg.pendingStoreOrdersCount || 0);
            setPendingPaidRequestsCount(nextPaid);
            setPendingStoreOrdersCount(nextStore);
            setPendingRequestsPulse((n) => n + 1);
            if (nextPaid === 0 && nextStore === 0) {
              setActiveRequestAlarm((prev) => {
                if (
                  prev &&
                  (prev.activityKind === 'paid_verification_request' ||
                    prev.activityKind === 'software_store_order')
                ) {
                  stopRequestAlarm(prev.activityId);
                  return null;
                }
                return prev;
              });
            }
            return;
          }

          if (msg.type === 'lobby:incoming_request' && msg.session) {
            const incoming = msg.session as LiveSupportSession;
            const callKind = resolveSessionCallKind(incoming);
            setIncomingLiveCall(incoming);
            setRingingCall({
              session: incoming,
              callKind,
              sessionId: incoming.id,
              sessionCode: incoming.sessionCode,
              studentLabel: incoming.studentLabel,
            });
            setLobbyQueuePulse((n) => n + 1);
            if (shouldPlayLobbyAudioInThisTab()) {
              startCallRingtone(incoming.id, callKind);
            }
          } else if (
            (msg.type === 'lobby:init' || msg.type === 'lobby:queue_updated') &&
            Array.isArray(msg.queue)
          ) {
            if (typeof msg.pendingPaidRequestsCount === 'number') {
              setPendingPaidRequestsCount(msg.pendingPaidRequestsCount);
            }
            if (typeof msg.pendingStoreOrdersCount === 'number') {
              setPendingStoreOrdersCount(msg.pendingStoreOrdersCount);
            }
            setLobbyQueuePulse((n) => n + 1);
            const queue = msg.queue as LiveSupportSession[];
            const requestedCall =
              queue.find(
                (q) =>
                  q.status === 'REQUESTED' &&
                  q.requestedModes?.some(
                    (m) => m === 'audio' || m === 'video' || m === 'screen_share'
                  )
              ) || null;

            if (!requestedCall) {
              setIncomingLiveCall(null);
              setRingingCall((prev) => {
                if (prev?.session && prev.session.status === 'REQUESTED') {
                  stopCallRingtone(prev.sessionId);
                  return null;
                }
                if (
                  prev &&
                  !queue.some(
                    (q) =>
                      q.id === prev.sessionId &&
                      (q.status === 'REQUESTED' ||
                        q.status === 'ACTIVE' ||
                        q.status === 'CONNECTING' ||
                        q.status === 'ASSIGNED')
                  )
                ) {
                  stopCallRingtone(prev.sessionId);
                  return null;
                }
                return prev;
              });
            } else {
              const callKind = resolveSessionCallKind(requestedCall);
              setIncomingLiveCall(requestedCall);
              setRingingCall({
                session: requestedCall,
                callKind,
                sessionId: requestedCall.id,
                sessionCode: requestedCall.sessionCode,
                studentLabel: requestedCall.studentLabel,
              });
              if (msg.type === 'lobby:queue_updated' && shouldPlayLobbyAudioInThisTab()) {
                startCallRingtone(requestedCall.id, callKind);
              }
            }
          }
        } catch {
          // Ignore malformed lobby message
        }
      };

      ws.onclose = () => {
        if (hb !== null) {
          window.clearInterval(hb);
          hb = null;
        }
        if (!cancelled && attempt < 6) {
          const delay = Math.min(10000, 1000 * Math.pow(2, attempt));
          reconnectTimer = window.setTimeout(() => connectLobby(attempt + 1), delay);
        }
      };
    };

    connectLobby(0);

    return () => {
      cancelled = true;
      stopCallRingtone();
      stopRequestAlarm();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (hb !== null) window.clearInterval(hb);
      try {
        activeWs?.close();
      } catch {
        // Ignore
      }
    };
  }, [canAccessSupportDesk, shouldPlayLobbyAudioInThisTab, user?.supportRole, workspaceMode]);

  // Reflect pending requests / active alarms in browser tab title for Admin visibility
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const baseTitle = 'Haidar Bhai 1 Digital Network';
    if (workspaceMode !== 'admin' || !canAccessSupportDesk) {
      document.title = baseTitle;
      return;
    }
    const pendingTotal = pendingPaidRequestsCount + pendingStoreOrdersCount;
    if (ringingCall || activeRequestAlarm || pendingTotal > 0) {
      const badge = Math.max(1, pendingTotal);
      document.title = `(${badge}) নতুন রিকোয়েস্ট! · ${baseTitle}`;
    } else {
      document.title = `Admin Panel · ${baseTitle}`;
    }
  }, [
    activeRequestAlarm,
    canAccessSupportDesk,
    pendingPaidRequestsCount,
    pendingStoreOrdersCount,
    ringingCall,
    workspaceMode,
  ]);

  const isStaffOrAdmin = Boolean(
    user && (user.role === 'admin' || (user.supportRole && user.supportRole !== 'none'))
  );
  const isPaidVerificationBlocked = Boolean(
    user &&
      !isStaffOrAdmin &&
      user.studentTier === 'paid' &&
      user.verificationStatus !== 'verified'
  );

  // Student-side Lobby WebSocket: receives incoming calls from Admin Panel with mobile ringtone across all tabs
  useEffect(() => {
    if (workspaceMode !== 'student' || !authBootstrapped || isPaidVerificationBlocked) {
      setStudentIncomingCall(null);
      return;
    }

    installAudioUnlockListeners();

    let cancelled = false;
    let activeWs: WebSocket | null = null;
    let hb: number | null = null;
    let reconnectTimer: number | null = null;

    const connectStudentLobby = (attempt = 0) => {
      if (cancelled) return;
      const ws = new WebSocket(buildLiveSupportWebSocketUrl({ mode: 'student-lobby' }));
      activeWs = ws;

      ws.onopen = () => {
        if (hb !== null) window.clearInterval(hb);
        hb = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (ev) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'student_lobby:init') {
            const pending = msg.pendingCall as StudentIncomingCallEvent | null | undefined;
            if (pending?.session?.id) {
              setStudentIncomingCall(pending);
              startCallRingtone(`student-in:${pending.session.id}`, pending.callKind, () => {
                setStudentIncomingCall((prev) =>
                  prev?.session.id === pending.session.id ? null : prev
                );
              });
            }
            return;
          }

          if (msg.type === 'student:incoming_call' && msg.session?.id) {
            const incoming = msg as StudentIncomingCallEvent;
            setStudentIncomingCall(incoming);
            startCallRingtone(`student-in:${incoming.session.id}`, incoming.callKind, () => {
              setStudentIncomingCall((prev) =>
                prev?.session.id === incoming.session.id ? null : prev
              );
            });
            return;
          }

          if (msg.type === 'student:call_cancelled') {
            const cancelledId = msg.sessionId as string | null;
            if (cancelledId) {
              stopCallRingtone(`student-in:${cancelledId}`);
            } else {
              stopCallRingtone();
            }
            setStudentIncomingCall((prev) =>
              !cancelledId || prev?.session.id === cancelledId ? null : prev
            );
            return;
          }

          if (msg.type === 'student:admin_signal' && msg.signalKind) {
            const sig = msg as StudentAdminSignalEvent;
            playAdminAlertTune(sig.signalKind);
            setStudentAdminNotice(sig);
            if (sig.sessionId) {
              setStudentAdminSignalSessionId(sig.sessionId);
            }
            if (sig.conversationId && sig.conversationId === activeConversationIdRef.current) {
              void api
                .getConversation(sig.conversationId)
                .then((detail) => setMessages(dedupeById(detail.messages)))
                .catch(() => {});
            }
            return;
          }

          if (msg.type === 'catalog:updated') {
            if (msg.kind === 'paid_verification') {
              void loadBootstrapData();
            } else {
              void api
                .getKnowledge()
                .then((knowRes) => setKnowledgeData(knowRes))
                .catch(() => {});
            }
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('hb1:catalog-updated', { detail: msg }));
            }
          }
        } catch {
          // Ignore malformed student lobby message
        }
      };

      ws.onclose = () => {
        if (hb !== null) {
          window.clearInterval(hb);
          hb = null;
        }
        if (!cancelled && attempt < 6) {
          const delay = Math.min(10000, 1000 * Math.pow(2, attempt));
          reconnectTimer = window.setTimeout(() => connectStudentLobby(attempt + 1), delay);
        }
      };
    };

    connectStudentLobby(0);

    return () => {
      cancelled = true;
      stopCallRingtone();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (hb !== null) window.clearInterval(hb);
      try {
        activeWs?.close();
      } catch {
        // Ignore
      }
    };
  }, [authBootstrapped, isPaidVerificationBlocked, user?.id, workspaceMode]);

  // Live officer availability indicator for student UI
  useEffect(() => {
    let cancelled = false;
    const checkAvail = async () => {
      try {
        const res = await api.getLiveSupportAvailability();
        if (!cancelled) {
          setLiveOfficersOnlineCount(res.availableOfficersCount);
        }
      } catch {
        // Ignore transient error
      }
    };
    void checkAvail();
    const timer = window.setInterval(() => {
      void checkAvail();
    }, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // Track pending software orders in background so students get an instant toast when Admin approves (even if store modal is closed)
  const pendingSoftwareRef = useRef<Record<string, string>>({});
  const wasPaidBlockedRef = useRef(false);

  useEffect(() => {
    if (wasPaidBlockedRef.current && !isPaidVerificationBlocked && user?.verificationStatus === 'verified') {
      toast.success(
        'অভিনন্দন! আপনার পেইড অ্যাকাউন্ট অনুমোদিত হয়েছে — সম্পূর্ণ ড্যাশবোর্ড চালু হয়েছে।',
        6500
      );
    }
    wasPaidBlockedRef.current = Boolean(isPaidVerificationBlocked);
  }, [isPaidVerificationBlocked, user?.verificationStatus]);

  useEffect(() => {
    if (!authBootstrapped || workspaceMode !== 'student') return;
    let cancelled = false;

    const checkStoreApprovals = async (force = false) => {
      if (!force && Object.keys(pendingSoftwareRef.current).length === 0) return;
      try {
        const res = await api.getSoftwareStoreItems();
        if (cancelled) return;
        const items = res.items || [];
        const prev = pendingSoftwareRef.current;
        const next: Record<string, string> = {};
        for (const it of items) {
          if (it.accessStatus === 'pending') {
            next[it.id] = it.title;
          } else if (prev[it.id] && it.accessStatus === 'approved') {
            toast.success(
              `"${it.title}" অনুমোদিত হয়েছে! এখনই ডাউনলোডের জন্য প্রস্তুত।`,
              7000
            );
          } else if (prev[it.id] && it.accessStatus === 'rejected') {
            toast.error(`"${it.title}"-এর পেমেন্ট যাচাই বাতিল হয়েছে।`, 5500);
          }
        }
        pendingSoftwareRef.current = next;
      } catch {
        // Ignore transient network error during background check
      }
    };

    void checkStoreApprovals(true);

    const onCatalogEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ kind?: string }>).detail;
      if (!detail?.kind || detail.kind === 'software_store') {
        void checkStoreApprovals(true);
      }
    };
    const onOrderSubmitted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ softwareId?: string; title?: string }>).detail;
      if (detail?.softwareId) {
        pendingSoftwareRef.current[detail.softwareId] = detail.title || 'সফটওয়্যার';
      }
      void checkStoreApprovals(true);
    };
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkStoreApprovals(false);
      }
    };

    window.addEventListener('hb1:catalog-updated', onCatalogEvent);
    window.addEventListener('hb1:store-order-submitted', onOrderSubmitted);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkStoreApprovals(false);
      }
    }, 6000);

    return () => {
      cancelled = true;
      window.removeEventListener('hb1:catalog-updated', onCatalogEvent);
      window.removeEventListener('hb1:store-order-submitted', onOrderSubmitted);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.clearInterval(timer);
    };
  }, [authBootstrapped, workspaceMode, user?.id]);

  const handleVoiceConversationSync = useCallback(async (syncedConvId: string) => {
    try {
      const [convRes, detail] = await Promise.all([
        api.listConversations(),
        api.getConversation(syncedConvId),
      ]);
      setConversations(dedupeById(convRes.conversations));
      setActiveConversationId(syncedConvId);
      setMessages(dedupeById(detail.messages));
    } catch {
      // Ignore transient sync error
    }
  }, []);

  const handleAdminAuthExpired = useCallback(() => {
    void loadBootstrapData();
    openAuthModal('login');
  }, [loadBootstrapData, openAuthModal]);

  // Admin Single-Page Workspace View
  if (workspaceMode === 'admin' && canAccessSupportDesk && user) {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-dvh w-full items-center justify-center bg-[#0B0F17] text-xs font-medium text-slate-300">
              অ্যাডমিন প্যানেল লোড হচ্ছে…
            </div>
          }
        >
          <AdminSupportWorkspace
            user={user}
            companyLogoUrl={knowledgeData?.companyProfile?.logoUrl || ''}
            incomingCallFromLobby={incomingLiveCall}
            ringingCall={ringingCall}
            pendingAnswerCall={pendingAdminAnswerCall}
            onConsumePendingAnswerCall={() => setPendingAdminAnswerCall(null)}
            soundEnabled={adminSoundEnabled}
            onToggleSound={toggleAdminSound}
            onSilenceRingtone={silenceRingtone}
            unreadActivityByKey={unreadActivityByKey}
            onClearUnreadForKey={clearUnreadForKey}
            latestActivity={latestStudentActivity}
            activeRequestAlarm={activeRequestAlarm}
            onDismissRequestAlarm={() => {
              stopRequestAlarm();
              setActiveRequestAlarm(null);
            }}
            pendingPaidRequestsCount={pendingPaidRequestsCount}
            pendingStoreOrdersCount={pendingStoreOrdersCount}
            pendingRequestsPulse={pendingRequestsPulse}
            lobbyQueuePulse={lobbyQueuePulse}
            initialSubView={adminSubView}
            onExitAdmin={() => setWorkspaceMode('student')}
            onLogout={handleLogout}
            onSettingsUpdated={() => void loadBootstrapData()}
            onAuthExpired={handleAdminAuthExpired}
          />
        </Suspense>
        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          needsAdminBootstrap={needsAdminBootstrap}
          allowAdminBootstrap={true}
          initialMode={authModalMode}
          currentUser={user}
          onSuccess={(u, req) => void handleAuthSuccess(u, req)}
        />
        <InviteAcceptModal
          token={inviteToken}
          onDismiss={clearInviteParam}
          onAccepted={(u) => void handleInviteAccepted(u)}
        />
      </>
    );
  }

  // Wait for auth check cleanly before showing Student View or Admin Login Gate when /?view=admin is requested
  if (!authBootstrapped && workspaceMode === 'admin') {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-[#F4F6F9] p-4 text-[#101828] dark:bg-[#0B0F17] dark:text-[#F3F4F6]">
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 text-center shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <CompanyLogoBadge
            logoUrl={knowledgeData?.companyProfile?.logoUrl}
            companyName={knowledgeData?.companyProfile?.companyName}
            className="mx-auto h-10 w-10 rounded-xl"
          />
          <p className="mt-3 text-xs font-medium text-slate-600 dark:text-slate-300">
            অ্যাডমিন সেশন যাচাই হচ্ছে...
          </p>
        </div>
      </div>
    );
  }

  // Explicit Admin Login / Permission Gate when /?view=admin is open without an active staff session
  if (authBootstrapped && workspaceMode === 'admin' && (!user || !canAccessSupportDesk)) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-[#F4F6F9] p-4 text-[#101828] dark:bg-[#0B0F17] dark:text-[#F3F4F6]">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center gap-3">
            <CompanyLogoBadge
              logoUrl={knowledgeData?.companyProfile?.logoUrl}
              companyName={knowledgeData?.companyProfile?.companyName}
              className="h-10 w-10 rounded-xl"
            />
            <div>
              <h1 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                অ্যাডমিন প্যানেল অ্যাক্সেস
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Haidar Bhai 1 Digital Network · Admin Panel
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            {!user
              ? 'আপনি বর্তমানে Sign Out অবস্থায় আছেন (অথবা অন্য ব্রাউজার ট্যাব থেকে Sign Out করা হয়েছে)। টিকেট হেল্প কিউ ও লাইভ কল দেখতে অনুগ্রহ করে Admin অ্যাকাউন্ট দিয়ে পুনরায় Sign In করুন।'
              : `আপনি বর্তমানে "${user.name}" (শিক্ষার্থী অ্যাকাউন্ট) হিসেবে লগইন আছেন। অ্যাডমিন প্যানেল দেখার জন্য Staff / Admin অ্যাকাউন্ট দিয়ে Sign In করুন।`}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="hb-btn-anim inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 dark:bg-teal-600"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>{user ? 'অন্য অ্যাকাউন্টে Sign In' : 'Admin Sign In'}</span>
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('forgot')}
              className="hb-btn-anim inline-flex h-9 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/50"
            >
              পাসওয়ার্ড রিসেট
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('student')}
              className="hb-btn-anim inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Student View
            </button>
          </div>
        </div>

        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          needsAdminBootstrap={needsAdminBootstrap}
          allowAdminBootstrap={true}
          initialMode={authModalMode}
          currentUser={user}
          onSuccess={(u, req) => void handleAuthSuccess(u, req)}
        />
        <InviteAcceptModal
          token={inviteToken}
          onDismiss={clearInviteParam}
          onAccepted={(u) => void handleInviteAccepted(u)}
        />
      </div>
    );
  }

  const courses = knowledgeData?.courses || [];
  const resources = knowledgeData?.softwareResources || [];
  const knowledgeEntries = knowledgeData?.entries || [];
  const companyProfile = knowledgeData?.companyProfile || null;

  // Loading splash before auth state finishes bootstrapping (prevents dashboard flash)
  if (!authBootstrapped && workspaceMode === 'student') {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-[#070B12] p-4 text-slate-100">
        <div className="rounded-2xl border border-slate-800 bg-[#0D131F] px-6 py-5 text-center shadow-lg">
          <CompanyLogoBadge
            logoUrl={companyProfile?.logoUrl}
            companyName={companyProfile?.companyName}
            className="mx-auto h-10 w-10 rounded-xl"
          />
          <p className="mt-3 text-xs font-medium text-slate-300">
            লোড হচ্ছে...
          </p>
        </div>
      </div>
    );
  }

  // Public Dark Landing Page for unauthenticated visitors
  if (authBootstrapped && !user && workspaceMode === 'student') {
    return (
      <>
        <LandingPage
          companyProfile={companyProfile}
          courses={courses}
          softwareResources={resources}
          onOpenLogin={() => openAuthModal('login')}
          onOpenFreeRegister={() => openAuthModal('register-free')}
          onOpenPaidRegister={() => openAuthModal('register-paid')}
        />
        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          needsAdminBootstrap={needsAdminBootstrap}
          allowAdminBootstrap={false}
          initialMode={authModalMode}
          currentUser={user}
          onSuccess={(u, req) => void handleAuthSuccess(u, req)}
        />
        <InviteAcceptModal
          token={inviteToken}
          onDismiss={clearInviteParam}
          onAccepted={(u) => void handleInviteAccepted(u)}
        />
      </>
    );
  }

  // Hard Gate: Unapproved / Rejected Paid Students cannot access AI chat, Live Support, or Courses until Admin approves
  if (authBootstrapped && workspaceMode === 'student' && isPaidVerificationBlocked && user) {
    return (
      <>
        <PendingPaidApprovalGate
          user={user}
          latestPaidRequest={latestPaidRequest}
          companyProfile={companyProfile}
          theme={theme}
          onToggleTheme={toggleTheme}
          onRefresh={loadBootstrapData}
          onVerificationUpdated={(updatedUser, updatedReq) => {
            setUser(updatedUser);
            setLatestPaidRequest(updatedReq);
          }}
          onSwitchedToFree={(updatedUser, updatedReq) => {
            setUser(updatedUser);
            setLatestPaidRequest(updatedReq);
          }}
          onLogout={handleLogout}
        />
        <InviteAcceptModal
          token={inviteToken}
          onDismiss={clearInviteParam}
          onAccepted={(u) => void handleInviteAccepted(u)}
        />
      </>
    );
  }

  const isFreeStudentLocked = Boolean(
    user &&
      !isStaffOrAdmin &&
      user.studentTier !== 'paid' &&
      (keyPoolSummary ? keyPoolSummary.totalOperationalKeys === 0 : true)
  );
  const freeRequestNoticeKey = latestPaidRequest
    ? `${latestPaidRequest.id}:${latestPaidRequest.status}`
    : null;
  const showFreeUpgradeNotice = Boolean(
    user &&
      !isStaffOrAdmin &&
      user.studentTier === 'free' &&
      latestPaidRequest &&
      (latestPaidRequest.status === 'pending' || latestPaidRequest.status === 'rejected') &&
      freeRequestNoticeKey !== dismissedFreeRequestId
  );

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#F4F6F9] text-[#101828] dark:bg-[#0B0F17] dark:text-[#F3F4F6]">
      {/* Unified Student Single-Page Top Navigation Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-slate-200 bg-white px-3 py-2 shadow-2xs sm:px-4 lg:flex-nowrap lg:gap-x-1.5 lg:py-2.5 dark:border-slate-800 dark:bg-[#111827]">
        {/* Left Brand Lockup */}
        <button
          type="button"
          onClick={() => {
            setStudentApiKeysOpen(false);
            setStudentTab('chat');
          }}
          className="order-1 flex min-w-0 shrink-0 items-center gap-2 text-left transition-opacity hover:opacity-90 sm:gap-2.5"
          title="ড্যাশবোর্ডে ফিরে যান"
        >
          <CompanyLogoBadge
            logoUrl={companyProfile?.logoUrl}
            companyName={companyProfile?.companyName}
            className="h-8 w-8 sm:h-9 sm:w-9"
          />
          <div className="min-w-0">
            <div className="max-w-[150px] truncate font-display text-xs font-bold tracking-tight text-slate-900 sm:max-w-[205px] sm:text-sm xl:max-w-none dark:text-slate-100">
              Haidar Bhai 1 Digital Network
            </div>
            <div className="hidden truncate text-[10.5px] font-medium text-teal-700 sm:block xl:text-[11px] dark:text-teal-400">
              Official Student Support
            </div>
          </div>
        </button>

        {/* Theme Button (In Front) + Connected Navigation, API Keys & AI Model Toolbar */}
        <div className="order-3 flex w-full max-w-full min-w-0 items-center justify-end gap-1.5 lg:order-2 lg:ml-auto lg:w-auto">
          <button
            type="button"
            onClick={toggleTheme}
            className="hb-btn-anim inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-gradient-to-b from-slate-100 to-slate-200/80 text-slate-700 hover:from-slate-200 hover:to-slate-300/80 dark:border-slate-700 dark:from-slate-800 dark:to-slate-900 dark:text-amber-300 dark:hover:from-slate-700 dark:hover:to-slate-800"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="hb-btn-icon h-4 w-4" /> : <Moon className="hb-btn-icon h-4 w-4" />}
          </button>

          <div className="flex max-w-full min-w-0 flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-slate-200/90 bg-slate-100/85 p-1 shadow-2xs dark:border-slate-700/80 dark:bg-slate-900/85">
            <nav
              aria-label="Student workspace sections"
              className="flex shrink-0 flex-nowrap items-center gap-1"
            >
              {(
                [
                  {
                    id: 'chat',
                    label: 'ড্যাশবোর্ড / AI চ্যাট',
                    shortLabel: 'AI চ্যাট',
                    icon: <MessageSquare className="hb-btn-icon h-3.5 w-3.5" />,
                    activeClass:
                      'border-emerald-400/70 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm',
                    inactiveClass:
                      'border-teal-300/80 bg-gradient-to-r from-teal-50 to-emerald-50 text-teal-800 hover:from-teal-100 hover:to-emerald-100 dark:border-teal-700/70 dark:from-teal-950/75 dark:to-emerald-950/75 dark:text-teal-200 dark:hover:from-teal-900/90 dark:hover:to-emerald-900/90',
                  },
                  {
                    id: 'courses',
                    label: 'কোর্সসমূহ',
                    shortLabel: 'কোর্স',
                    icon: <BookOpen className="hb-btn-icon h-3.5 w-3.5" />,
                    activeClass:
                      'border-blue-400/70 bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm',
                    inactiveClass:
                      'border-blue-300/80 bg-gradient-to-r from-blue-50 to-indigo-50 text-blue-800 hover:from-blue-100 hover:to-indigo-100 dark:border-blue-700/70 dark:from-blue-950/75 dark:to-indigo-950/75 dark:text-blue-200 dark:hover:from-blue-900/90 dark:hover:to-indigo-900/90',
                  },
                  {
                    id: 'live_support',
                    label: 'লাইভ সাপোর্ট',
                    shortLabel: 'সাপোর্ট',
                    icon: <Headphones className="hb-btn-icon h-3.5 w-3.5" />,
                    activeClass:
                      'border-cyan-400/70 bg-gradient-to-r from-cyan-600 to-sky-600 text-white shadow-sm',
                    inactiveClass:
                      'border-cyan-300/80 bg-gradient-to-r from-cyan-50 to-sky-50 text-cyan-800 hover:from-cyan-100 hover:to-sky-100 dark:border-cyan-700/70 dark:from-cyan-950/75 dark:to-sky-950/75 dark:text-cyan-200 dark:hover:from-cyan-900/90 dark:hover:to-sky-900/90',
                  },
                  {
                    id: 'resources',
                    label: 'রিসোর্স',
                    shortLabel: 'রিসোর্স',
                    icon: <FolderArchive className="hb-btn-icon h-3.5 w-3.5" />,
                    activeClass:
                      'border-violet-400/70 bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-sm',
                    inactiveClass:
                      'border-purple-300/80 bg-gradient-to-r from-violet-50 to-purple-50 text-purple-800 hover:from-violet-100 hover:to-purple-100 dark:border-purple-700/70 dark:from-violet-950/75 dark:to-purple-950/75 dark:text-purple-200 dark:hover:from-violet-900/90 dark:hover:to-purple-900/90',
                  },
                ] as const
              )
                .filter((t) => t.id !== 'live_support' || liveSupportUnlocked)
                .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setStudentApiKeysOpen(false);
                    setStudentTab(t.id);
                  }}
                  className={`hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-1.5 text-[11px] font-semibold transition-all whitespace-nowrap sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                    !studentApiKeysOpen && studentTab === t.id ? t.activeClass : t.inactiveClass
                  }`}
                >
                  {t.icon}
                  <span className="sm:hidden">{t.shortLabel}</span>
                  <span className="hidden sm:inline">{t.label}</span>
                </button>
              ))}
            </nav>

            {/* Student 5+5 API Keys Toggle — Joined directly with the Nav Group */}
            <button
              type="button"
              onClick={() => setStudentApiKeysOpen((p) => !p)}
              className={`hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-1.5 text-[11px] font-semibold whitespace-nowrap sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                studentApiKeysOpen
                  ? 'border-amber-400 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-sm ring-2 ring-amber-400/40'
                  : 'border-amber-500/80 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs hover:from-amber-600 hover:to-orange-600'
              }`}
              title="Manage your personal 5 Gemini + 5 Groq API key slots"
            >
              <KeyRound className="hb-btn-icon h-3.5 w-3.5" />
              <span className="lg:hidden">API Keys</span>
              <span className="hidden lg:inline">API Keys (5 + 5)</span>
            </button>

            {/* AI Model Selector (Gemini 4 Hydrogen) — Placed directly after API Keys */}
            <label className="sr-only" htmlFor="model-selector">
              AI Model
            </label>
            <select
              id="model-selector"
              value={selectedModel}
              onChange={(e) => void handleSelectModel(e.target.value)}
              disabled={isStreaming}
              className="hb-btn-anim h-8 shrink-0 max-w-[145px] truncate rounded-lg border border-sky-300/80 bg-gradient-to-b from-sky-50 to-indigo-50 px-2 text-[11px] font-semibold text-sky-900 shadow-xs focus:border-sky-500 focus:outline-none disabled:opacity-60 sm:max-w-[205px] sm:px-2.5 sm:text-xs dark:border-sky-700/70 dark:from-sky-950/80 dark:to-indigo-950/80 dark:text-sky-100"
              title="Select AI Model"
            >
              {models.map((m) => (
                <option
                  key={m.id}
                  value={m.id}
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      {/* Free Student Paid-Upgrade Request Status Banner */}
      {showFreeUpgradeNotice && latestPaidRequest && (
        <div
          className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs ${
            latestPaidRequest.status === 'rejected'
              ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200'
              : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200'
          }`}
        >
          <div className="min-w-0 flex-1">
            {latestPaidRequest.status === 'rejected' ? (
              <span>
                <strong>Paid আপগ্রেড আবেদন বাতিল হয়েছে</strong> (TrxID:{' '}
                <span className="font-mono font-semibold">{latestPaidRequest.orderId}</span>)
                {latestPaidRequest.adminNote ? ` — কারণ: ${latestPaidRequest.adminNote}` : '।'}
              </span>
            ) : (
              <span>
                <strong>Paid আপগ্রেড আবেদন পর্যালোচনাধীন</strong> (TrxID:{' '}
                <span className="font-mono font-semibold">{latestPaidRequest.orderId}</span>) — অ্যাডমিন
                অনুমোদনের আগ পর্যন্ত আপনার নিজস্ব API Key দিয়ে Free প্ল্যান ব্যবহার করতে পারবেন।
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => openAuthModal('upgrade-paid')}
              className="rounded-md bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700"
            >
              {latestPaidRequest.status === 'rejected'
                ? 'সঠিক Transaction ID দিন'
                : 'Transaction ID আপডেট'}
            </button>
            <button
              type="button"
              onClick={() => setDismissedFreeRequestId(freeRequestNoticeKey)}
              className="rounded-md px-2 py-1 text-[11px] font-medium opacity-75 hover:opacity-100"
            >
              লুকান
            </button>
          </div>
        </div>
      )}

      {/* Dedicated Student 5+5 API Keys View (Exclusive workspace below header) */}
      {studentApiKeysOpen && (
        <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-6xl">
            <Suspense
              fallback={
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
                  API Keys প্যানেল লোড হচ্ছে…
                </div>
              }
            >
              <ApiKeySlotsPanel
                key={user ? `user:${user.id}` : 'guest'}
                scope="student"
                fullPage={true}
                isPaidOrStaff={Boolean(
                  isStaffOrAdmin ||
                    (user?.studentTier === 'paid' && user?.verificationStatus === 'verified')
                )}
                onClose={() => setStudentApiKeysOpen(false)}
                onKeysChanged={() => void loadBootstrapData()}
              />
            </Suspense>
          </div>
        </main>
      )}

      {/* TAB 1: ড্যাশবোর্ড / AI চ্যাট */}
      {!studentApiKeysOpen && studentTab === 'chat' && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Sidebar
            open={sidebarOpen}
            onClose={() => setSidebarOpen(false)}
            conversations={conversations}
            activeConversationId={activeConversationId}
            onSelectConversation={(id) => void handleSelectConversation(id)}
            onNewChat={handleNewChat}
            onRenameConversation={handleRenameConversation}
            onDeleteConversation={handleDeleteConversation}
            onOpenKnowledge={() => setStudentTab('courses')}
            onOpenCapabilities={() => {
              setCapabilitiesModalOpen(true);
              if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                setSidebarOpen(false);
              }
            }}
          />

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <ChatWorkspace
              embedded={true}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
              theme={theme}
              onToggleTheme={toggleTheme}
              models={models}
              selectedModel={selectedModel}
              onSelectModel={(m) => void handleSelectModel(m)}
              conversation={activeConversation}
              messages={messages}
              streamingText={streamingText}
              isStreaming={isStreaming}
              errorMessage={errorMessage}
              onDismissError={() => setErrorMessage(null)}
              onSendMessage={handleSendMessage}
              onStopGeneration={handleStopGeneration}
              onRegenerate={handleRegenerate}
              onClearConversation={handleClearConversation}
              onOpenAuth={() => openAuthModal('login')}
              voiceEnabled={voiceEnabled}
              imageUnderstandingEnabled={imageUnderstandingEnabled}
              imageQuota={imageQuota}
              onImageQuotaChange={setImageQuota}
              keyPoolSummary={keyPoolSummary}
              onOpenApiKeys={() => setStudentApiKeysOpen(true)}
              isFreeStudentLocked={isFreeStudentLocked}
              onOpenPaidUpgrade={() => openAuthModal('upgrade-paid')}
              defaultVoiceLanguage={defaultVoiceLanguage}
              onOpenVoice={() => {
                const isSupportPaused =
                  activeSupportState === 'WAITING_FOR_HUMAN' ||
                  activeSupportState === 'HUMAN_ACTIVE';
                if (isSupportPaused) {
                  if (voicePanelOpen) {
                    setVoiceCaptions({ studentText: '', aiText: '' });
                    setVoicePanelOpen(false);
                  }
                  return;
                }
                if (isFreeStudentLocked || !voiceEnabled) {
                  setStudentApiKeysOpen(true);
                  setErrorMessage(
                    isFreeStudentLocked
                      ? 'ফ্রি স্টুডেন্ট অ্যাকাউন্টে AI ভয়েস চালু করতে উপরে নিজের Gemini API Key যোগ করুন অথবা Paid Student ভেরিফাই করুন।'
                      : 'রিয়েল-টাইম AI ভয়েস চালু করতে উপরে অন্তত ১টি সক্রিয় Gemini API Key যোগ করুন।'
                  );
                  return;
                }
                if (!voicePanelOpen) {
                  startInstantWelcomePlayback();
                } else {
                  setVoiceCaptions({ studentText: '', aiText: '' });
                }
                setVoicePanelOpen((prev) => !prev);
              }}
              onOpenLiveSupport={() => setStudentTab('live_support')}
              liveSupportUnlocked={liveSupportUnlocked}
              liveSupportLoading={false}
              liveOfficersOnlineCount={liveOfficersOnlineCount}
              user={user}
              voiceActive={voicePanelOpen}
              voiceStudentCaption={voiceCaptions.studentText}
              voiceAiCaption={voiceCaptions.aiText}
              voiceFooterNode={
                voicePanelOpen ? (
                  <Suspense
                    fallback={
                      <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2 text-center text-xs text-teal-800 dark:border-teal-800/60 dark:bg-teal-950/40 dark:text-teal-200">
                        AI Voice চালু হচ্ছে…
                      </div>
                    }
                  >
                    <InlineAiVoicePanel
                      active={voicePanelOpen}
                      compact={true}
                      defaultLanguage={defaultVoiceLanguage}
                      conversationId={activeConversationId}
                      onConversationSync={handleVoiceConversationSync}
                      onTranscriptChange={({ studentText, aiText }) => {
                        setVoiceCaptions({ studentText, aiText });
                      }}
                      onClose={() => {
                        setVoiceCaptions({ studentText: '', aiText: '' });
                        setVoicePanelOpen(false);
                      }}
                    />
                  </Suspense>
                ) : null
              }
            />
          </div>
        </div>
      )}

      {/* TAB 2: লাইভ সাপোর্ট (3-Zone Single-Page Reference Layout; auto-focuses full-width on Screen Share) */}
      {!studentApiKeysOpen && studentTab === 'live_support' && (
        <main
          className={`grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-2.5 sm:p-3 lg:overflow-hidden ${
            studentLiveFocus
              ? 'lg:grid-cols-1'
              : 'lg:grid-cols-[240px_minmax(0,1fr)_250px] xl:grid-cols-[270px_minmax(0,1fr)_280px]'
          }`}
        >
          {/* Left Zone: AI Assistant & Course Quick Access */}
          {!studentLiveFocus && (
            <aside className="order-2 flex min-h-0 flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs lg:order-1 lg:h-full lg:overflow-y-auto dark:border-slate-800 dark:bg-[#111827]">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                AI Assistant & Course Quick Access
              </h2>
              <button
                type="button"
                onClick={() => setStudentTab('chat')}
                className="hb-btn-anim mt-2.5 w-full rounded-xl border border-teal-400/60 bg-gradient-to-br from-teal-600 to-emerald-600 p-3 text-left text-white shadow-xs hover:from-teal-700 hover:to-emerald-700"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Sparkles className="hb-btn-icon h-3.5 w-3.5" />
                  <span>আজ আপনাকে কীভাবে সাহায্য করতে পারি?</span>
                </div>
                <p className="mt-1 text-[11px] text-teal-100">
                  How can I assist you today? → AI চ্যাটে যান
                </p>
              </button>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Course Access
              </div>
              <div className="mt-1.5 space-y-1.5">
                {courses.length > 0 ? (
                  courses.slice(0, 4).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        handleAskInChat(
                          `${c.name} কোর্স সম্পর্কে বিস্তারিত এবং কীভাবে শুরু করব তা সহজ বাংলায় বলো।`
                        )
                      }
                      className="hb-btn-anim w-full rounded-lg border border-sky-200/80 bg-gradient-to-r from-sky-50/90 to-slate-50 px-2.5 py-2 text-left text-xs font-medium text-slate-800 hover:border-sky-400 hover:from-sky-100/80 hover:to-sky-50 dark:border-sky-800/50 dark:from-slate-800/90 dark:to-sky-950/35 dark:text-slate-100 dark:hover:border-sky-500/70"
                    >
                      <div className="truncate">{c.name}</div>
                      {c.duration && c.duration !== 'Not yet configured' && (
                        <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{c.duration}</div>
                      )}
                    </button>
                  ))
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      handleAskInChat('কোর্স তালিকা ও AI Automation সম্পর্কে বলো।')
                    }
                    className="hb-btn-anim w-full rounded-lg border border-sky-200/80 bg-gradient-to-r from-sky-50/90 to-slate-50 px-2.5 py-2 text-left text-xs font-medium text-slate-800 hover:border-sky-400 dark:border-sky-800/50 dark:from-slate-800/90 dark:to-sky-950/35 dark:text-slate-100"
                  >
                    কোর্স তালিকা ও AI Automation
                  </button>
                )}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-2.5 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Sidebar Tools
              </div>
              <div className="mt-1.5 space-y-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setStudentTab('chat')}
                  className="hb-btn-anim flex w-full items-center gap-2 rounded-lg border border-teal-200/70 bg-teal-50/70 px-2.5 py-1.5 text-left font-medium text-teal-900 hover:bg-teal-100/80 dark:border-teal-800/50 dark:bg-teal-950/35 dark:text-teal-200 dark:hover:bg-teal-900/50"
                >
                  <MessageSquare className="hb-btn-icon h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                  <span>AI Chat</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudentTab('courses')}
                  className="hb-btn-anim flex w-full items-center gap-2 rounded-lg border border-indigo-200/70 bg-indigo-50/70 px-2.5 py-1.5 text-left font-medium text-indigo-900 hover:bg-indigo-100/80 dark:border-indigo-800/50 dark:bg-indigo-950/35 dark:text-indigo-200 dark:hover:bg-indigo-900/50"
                >
                  <BookOpen className="hb-btn-icon h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>কোর্সসমূহ / Courses</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudentTab('resources')}
                  className="hb-btn-anim flex w-full items-center gap-2 rounded-lg border border-cyan-200/70 bg-cyan-50/70 px-2.5 py-1.5 text-left font-medium text-cyan-900 hover:bg-cyan-100/80 dark:border-cyan-800/50 dark:bg-cyan-950/35 dark:text-cyan-200 dark:hover:bg-cyan-900/50"
                >
                  <FolderArchive className="hb-btn-icon h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                  <span>ফাইল ও সফটওয়্যার</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudentApiKeysOpen((p) => !p)}
                  className="hb-btn-anim flex w-full items-center gap-2 rounded-lg border border-amber-200/80 bg-amber-50/80 px-2.5 py-1.5 text-left font-medium text-amber-900 hover:bg-amber-100/90 dark:border-amber-800/50 dark:bg-amber-950/35 dark:text-amber-200 dark:hover:bg-amber-900/50"
                >
                  <KeyRound className="hb-btn-icon h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  <span>API Keys (5 Gemini + 5 Groq)</span>
                </button>
              </div>
            </div>
          </aside>
          )}

          {/* Center Zone: Student Support Box */}
          <section className="order-1 flex min-w-0 flex-col lg:order-2 lg:h-full lg:min-h-0">
            <Suspense
              fallback={
                <div className="flex h-64 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
                  লাইভ সাপোর্ট লোড হচ্ছে…
                </div>
              }
            >
              <StudentSupportBox
                user={user}
                activeConversationId={activeConversationId}
                activeConversationTitle={activeConversation?.title}
                voiceEnabled={voiceEnabled}
                defaultVoiceLanguage={defaultVoiceLanguage}
                incomingAcceptedCall={pendingAcceptedCall}
                onConsumeAcceptedCall={() => setPendingAcceptedCall(null)}
                onConversationSync={handleVoiceConversationSync}
                onRequireAuth={() => setAuthModalOpen(true)}
                onSessionStateChange={setLiveStatusInfo}
                focusExpanded={studentLiveFocus}
                onToggleFocusExpanded={() => setStudentLiveFocus((p) => !p)}
                onScreenShareActiveChange={(active) => setStudentLiveFocus(active)}
              />
            </Suspense>
          </section>

          {/* Right Zone: সাপোর্ট তথ্য ও স্ট্যাটাস & Quick Resources */}
          {!studentLiveFocus && (
            <aside className="order-3 flex min-h-0 flex-col gap-3 pr-0.5 lg:h-full lg:overflow-y-auto">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                সাপোর্ট তথ্য ও স্ট্যাটাস
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Support Info</p>

              <div className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Connection:</span>
                  <span
                    className={`font-semibold ${
                      liveStatusInfo.connected
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {liveStatusInfo.connected ? 'Connected' : 'Ready to Call'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Room ID:</span>
                  <span className="font-mono font-semibold">
                    {liveStatusInfo.sessionCode || 'Auto-assign'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Officers Online:</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {liveOfficersOnlineCount}
                  </span>
                </div>
                <div className="border-t border-slate-100 pt-2 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Topic:</div>
                  <div className="mt-0.5 font-medium text-slate-800 dark:text-slate-200">
                    {activeConversation?.title || 'শিক্ষার্থী সহায়তা ও সাপোর্ট'}
                  </div>
                </div>
                {keyPoolSummary && (
                  <div className="border-t border-slate-100 pt-2 text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                    <strong>24/7 Key Pool:</strong> {keyPoolSummary.activeGemini} Gemini ·{' '}
                    {keyPoolSummary.activeGroq} Groq active
                  </div>
                )}
              </div>
            </div>

            <div className="flex-1 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Quick Resources
              </h3>
              <div className="mt-2.5 space-y-1.5 text-xs">
                {resources.length > 0 ? (
                  resources.slice(0, 4).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() =>
                        handleAskInChat(`${r.name} টুল বা ফাইলটি কীভাবে ব্যবহার করব?`)
                      }
                      className="hb-btn-anim flex w-full items-center gap-2 rounded-lg border border-cyan-200/70 bg-gradient-to-r from-cyan-50/80 to-slate-50 px-2.5 py-2 text-left font-medium text-slate-800 hover:border-cyan-400 hover:from-cyan-100/70 dark:border-cyan-800/50 dark:from-slate-800/90 dark:to-cyan-950/35 dark:text-slate-100 dark:hover:border-cyan-500/70"
                    >
                      <FolderArchive className="hb-btn-icon h-3.5 w-3.5 shrink-0 text-cyan-700 dark:text-cyan-400" />
                      <span className="truncate">{r.name}</span>
                    </button>
                  ))
                ) : (
                  <button
                    type="button"
                    onClick={() => setStudentTab('resources')}
                    className="hb-btn-anim flex w-full items-center gap-2 rounded-lg border border-cyan-200/70 bg-gradient-to-r from-cyan-50/80 to-slate-50 px-2.5 py-2 text-left font-medium text-slate-800 hover:border-cyan-400 dark:border-cyan-800/50 dark:from-slate-800/90 dark:to-cyan-950/35 dark:text-slate-100"
                  >
                    <FolderArchive className="hb-btn-icon h-3.5 w-3.5 shrink-0 text-cyan-700 dark:text-cyan-400" />
                    <span>সকল রিসোর্স ও গাইড দেখুন</span>
                  </button>
                )}
              </div>
            </div>
          </aside>
          )}
        </main>
      )}

      {/* TAB 3: কোর্সসমূহ (Inline Single-Page Courses Directory) */}
      {!studentApiKeysOpen && studentTab === 'courses' && (
        <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-6xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  কোর্সসমূহ / Official Courses
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Haidar Bhai 1 Digital Network-এর অনুমোদিত কোর্স ও সিলেবাসের তথ্য
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {liveSupportUnlocked && (
                  <button
                    type="button"
                    onClick={() => setStudentTab('live_support')}
                    className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-emerald-700 hover:to-teal-700"
                  >
                    <Headphones className="hb-btn-icon h-3.5 w-3.5" />
                    <span>কোর্স নিয়ে লাইভ সাপোর্ট নিন</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStudentTab('chat')}
                  className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs hover:border-teal-500 hover:bg-teal-50 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-teal-500/60 dark:hover:bg-teal-950/50"
                >
                  <ArrowLeft className="hb-btn-icon h-3.5 w-3.5" />
                  <span>ড্যাশবোর্ডে ফিরে যান</span>
                </button>
              </div>
            </div>

            {courses.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
                এখনো কোনো পাবলিক কোর্স যুক্ত করা হয়নি।
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {courses.map((course) => (
                  <article
                    key={course.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]"
                  >
                    <div className="space-y-2">
                      <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        {course.name}
                      </h2>
                      {course.introduction && (
                        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {course.introduction}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                        {course.duration && course.duration !== 'Not yet configured' && (
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            সময়কাল: {course.duration}
                          </span>
                        )}
                        {course.fee && course.fee !== 'Not yet configured' && (
                          <span className="rounded bg-teal-50 px-2 py-0.5 font-medium text-teal-800 dark:bg-teal-950/50 dark:text-teal-300">
                            ফি: {course.fee}
                          </span>
                        )}
                      </div>
                      {course.whatStudentsLearn && (
                        <p className="line-clamp-3 text-xs text-slate-500 dark:text-slate-400">
                          <strong>যা শিখবেন:</strong> {course.whatStudentsLearn}
                        </p>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() =>
                          handleAskInChat(
                            `"${course.name}" কোর্স সম্পর্কে বিস্তারিত, ভর্তি প্রক্রিয়া ও কীভাবে শুরু করব তা বলো।`
                          )
                        }
                        className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-teal-700 hover:to-emerald-700"
                      >
                        <Sparkles className="hb-btn-icon h-3.5 w-3.5" />
                        <span>AI-কে জিজ্ঞাসা করুন</span>
                      </button>
                      {liveSupportUnlocked && (
                        <button
                          type="button"
                          onClick={() => setStudentTab('live_support')}
                          className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-400/70 bg-gradient-to-r from-indigo-600 to-violet-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-indigo-700 hover:to-violet-700"
                        >
                          <Headphones className="hb-btn-icon h-3.5 w-3.5" />
                          <span>লাইভ সাপোর্ট</span>
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </main>
      )}

      {/* TAB 4: রিসোর্স (Inline Resources, Tools & Official Contact Directory) */}
      {!studentApiKeysOpen && studentTab === 'resources' && (
        <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-6xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  রিসোর্স ও সফটওয়্যার গাইড
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  প্রয়োজনীয় ফাইল, সফটওয়্যার গাইড এবং Haidar Bhai 1 Digital Network-এর অফিসিয়াল যোগাযোগ তথ্য
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStudentTab('chat')}
                className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs hover:border-teal-500 hover:bg-teal-50 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-teal-500/60 dark:hover:bg-teal-950/50"
              >
                <ArrowLeft className="hb-btn-icon h-3.5 w-3.5" />
                <span>ড্যাশবোর্ডে ফিরে যান</span>
              </button>
            </div>

            {resources.length > 0 && (
              <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {resources.map((res) => (
                  <div
                    key={res.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {res.name}
                      </h2>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {res.category}
                      </span>
                    </div>
                    {res.purpose && (
                      <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
                        {res.purpose}
                      </p>
                    )}
                    {res.instructions && (
                      <p className="mt-1.5 line-clamp-3 text-xs text-slate-500 dark:text-slate-400">
                        <strong>ব্যবহারবিধি:</strong> {res.instructions}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleAskInChat(`"${res.name}" কীভাবে সেটআপ ও ব্যবহার করব?`)
                      }
                      className="hb-btn-anim mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-cyan-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-teal-700 hover:to-cyan-700"
                    >
                      <Sparkles className="hb-btn-icon h-3.5 w-3.5" />
                      <span>সেটআপ সাহায্য নিন</span>
                    </button>
                  </div>
                ))}
              </section>
            )}

            {knowledgeEntries.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  গুরুত্বপূর্ণ নীতিমালা ও FAQ
                </h2>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {knowledgeEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]"
                    >
                      <div className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                        {entry.category}
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {entry.title}
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {entry.content}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {companyProfile && (
              <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  অফিসিয়াল প্রতিষ্ঠান ও যোগাযোগ তথ্য
                </h2>
                <div className="mt-2 grid grid-cols-1 gap-2 text-xs text-slate-600 sm:grid-cols-2 dark:text-slate-300">
                  <div>
                    <strong>প্রতিষ্ঠান:</strong> {companyProfile.companyName}
                  </div>
                  {companyProfile.contactPerson && (
                    <div>
                      <strong>যোগাযোগ ব্যক্তি:</strong> {companyProfile.contactPerson}
                    </div>
                  )}
                  {companyProfile.contactPhone && (
                    <div>
                      <strong>ফোন:</strong> {companyProfile.contactPhone}
                    </div>
                  )}
                  {companyProfile.contactEmail && (
                    <div>
                      <strong>ইমেইল:</strong> {companyProfile.contactEmail}
                    </div>
                  )}
                  {companyProfile.contactAddress && (
                    <div className="sm:col-span-2">
                      <strong>ঠিকানা:</strong> {companyProfile.contactAddress}
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>
        </main>
      )}

      {/* Auth & Invite Modals ONLY (All Support/Voice/API Key/Admin tools are single-page inline) */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        needsAdminBootstrap={needsAdminBootstrap}
        allowAdminBootstrap={false}
        initialMode={authModalMode}
        currentUser={user}
        onSuccess={(u, req) => void handleAuthSuccess(u, req)}
      />

      <InviteAcceptModal
        token={inviteToken}
        onDismiss={clearInviteParam}
        onAccepted={(u) => void handleInviteAccepted(u)}
      />

      {capabilitiesModalOpen && (
        <Suspense fallback={null}>
          <CapabilitiesModal
            open={capabilitiesModalOpen}
            onClose={() => setCapabilitiesModalOpen(false)}
            currentUser={user}
          />
        </Suspense>
      )}

      {/* Non-modal Student Incoming Call Banner (when Support Officer calls Student) */}
      {workspaceMode === 'student' && studentIncomingCall && (
        <div className="fixed bottom-4 left-4 right-4 z-[60] mx-auto flex max-w-md flex-col gap-3 rounded-2xl border-2 border-emerald-400 bg-slate-950 p-4 text-xs text-white shadow-2xl sm:left-auto sm:right-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <span className="relative flex h-4 w-4 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-4 w-4 rounded-full bg-emerald-500" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-bold text-emerald-300">
                  {studentIncomingCall.callKind === 'video_call'
                    ? 'সাপোর্ট অফিসারের ভিডিও কল আসছে'
                    : studentIncomingCall.callKind === 'screen_share'
                      ? 'সাপোর্ট অফিসারের স্ক্রিন শেয়ার কল'
                      : 'সাপোর্ট অফিসারের অডিও কল আসছে'}
                </div>
                <div className="truncate text-slate-200">
                  {studentIncomingCall.callerName} · Room {studentIncomingCall.session.sessionCode}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={answeringStudentCall}
              onClick={() => {
                const target = studentIncomingCall;
                unlockAdminAudio();
                stopCallRingtone(`student-in:${target.session.id}`);
                setAnsweringStudentCall(true);
                void (async () => {
                  try {
                    await api.answerStudentIncomingCall(target.session.id).catch(() => {});
                    setStudentIncomingCall(null);
                    setStudentApiKeysOpen(false);
                    setStudentTab('live_support');
                    setPendingAcceptedCall({
                      sessionId: target.session.id,
                      callKind: target.callKind,
                      seq: Date.now(),
                    });
                  } finally {
                    setAnsweringStudentCall(false);
                  }
                })();
              }}
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              <PhoneCall className="h-4 w-4" />
              <span>{answeringStudentCall ? 'যুক্ত হচ্ছে...' : 'কল ধরুন / Answer'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = studentIncomingCall;
                stopCallRingtone(`student-in:${target.session.id}`);
                setStudentIncomingCall(null);
                void api.declineStudentIncomingCall(target.session.id).catch(() => {});
              }}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
            >
              <PhoneOff className="h-4 w-4" />
              <span>কেটে দিন</span>
            </button>
          </div>
        </div>
      )}

      {workspaceMode === 'student' && studentAdminNotice && !studentIncomingCall && (
        <div className="fixed bottom-4 left-4 z-50 flex max-w-sm items-center gap-3 rounded-xl border border-teal-300 bg-white px-4 py-3 text-xs shadow-lg dark:border-teal-700 dark:bg-slate-900">
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-teal-800 dark:text-teal-300">
              {studentAdminNotice.signalKind === 'file_share'
                ? 'সাপোর্ট অফিসার ফাইল পাঠিয়েছেন'
                : studentAdminNotice.signalKind === 'voice_message'
                  ? 'সাপোর্ট অফিসারের ভয়েস মেসেজ'
                  : 'সাপোর্ট অফিসারের নতুন বার্তা'}
            </div>
            <div className="truncate text-slate-600 dark:text-slate-300">
              {studentAdminNotice.senderName}: {studentAdminNotice.previewText}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const targetConvId = studentAdminNotice.conversationId;
              const targetSessId = studentAdminNotice.sessionId;
              setStudentAdminNotice(null);
              if (targetSessId) {
                setStudentApiKeysOpen(false);
                setStudentTab('live_support');
              } else if (targetConvId) {
                setStudentApiKeysOpen(false);
                setStudentTab('chat');
                void handleSelectConversation(targetConvId);
              }
            }}
            className="hb-btn-anim shrink-0 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:from-teal-700 hover:to-emerald-700"
          >
            দেখুন
          </button>
          <button
            type="button"
            onClick={() => setStudentAdminNotice(null)}
            className="shrink-0 text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
