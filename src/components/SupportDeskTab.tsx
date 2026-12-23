import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  FileText,
  Headphones,
  HelpCircle,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Mic,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, buildLiveSupportWebSocketUrl } from '../lib/api';
import { playSoftRingPulse } from '../lib/liveCallChime';
import { toast } from '../lib/toast';
import type {
  LiveSupportSession,
  Message,
  OfficerAvailabilityStatus,
  SupportInternalNote,
  SupportPriority,
  SupportQueueCounts,
  SupportQueueStatus,
  SupportStaffRole,
  SupportTicket,
  User,
} from '../types';

interface SupportDeskTabProps {
  currentUser: User;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onCountsChange?: (counts: SupportQueueCounts) => void;
  onOpenLiveRoom?: (sessionId: string, asRole: 'officer' | 'monitor') => void;
}

type QueueFilter = 'active' | 'urgent' | 'waiting_screenshot' | 'low' | 'resolved';

const PRIORITY_STYLES: Record<SupportPriority, string> = {
  urgent:
    'border-red-300 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300',
  normal:
    'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300',
  low: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

const PRIORITY_LABELS: Record<SupportPriority, string> = {
  urgent: 'Urgent',
  normal: 'Normal',
  low: 'Low',
};

const QUEUE_STATUS_LABELS: Record<SupportQueueStatus, string> = {
  new: 'নতুন অনুরোধ',
  waiting_reply: 'উত্তরের অপেক্ষায়',
  in_progress: 'চলমান (Human)',
  waiting_screenshot: 'Screenshot অপেক্ষায়',
  resolved: 'সমাধান হয়েছে',
};

const QUICK_ASSISTANT_PROMPTS = [
  'ছাত্রের screenshot আমাকে বুঝিয়ে বলো',
  'এই সমস্যাটা সহজ ভাষায় ব্যাখ্যা করো',
  'ছাত্রকে দেওয়ার জন্য খুব সহজ reply লিখে দাও',
  'পরবর্তী ধাপ কী হওয়া উচিত?',
  'এটা কি urgent নাকি normal?',
  'এই reply-টা আরও সহজ ও নরম ভাষায় লিখে দাও',
];

function formatRelativeTime(iso: string | null): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'এইমাত্র';
  if (diffMin < 60) return `${diffMin} মি. আগে`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ঘ. আগে`;
  return new Date(iso).toLocaleDateString('bn-BD', {
    day: 'numeric',
    month: 'short',
  });
}

function formatWaitingDuration(iso: string | null): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'অপেক্ষা: ১ মি.';
  if (diffMin < 60) return `অপেক্ষা: ${diffMin} মি.`;
  const diffHr = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  if (diffHr < 24) return remMin > 0 ? `অপেক্ষা: ${diffHr} ঘ. ${remMin} মি.` : `অপেক্ষা: ${diffHr} ঘ.`;
  return `অপেক্ষা: ${Math.floor(diffHr / 24)} দিন`;
}

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

function getSpeechRecCtor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function SupportDeskTab({
  currentUser,
  onNotice,
  onError,
  onCountsChange,
  onOpenLiveRoom,
}: SupportDeskTabProps) {
  const isReadOnly = currentUser.role !== 'admin' && currentUser.supportRole === 'viewer';
  const canResumeAi = currentUser.role === 'admin' || currentUser.canResumeAi !== false;

  const [myLiveStatus, setMyLiveStatus] = useState<OfficerAvailabilityStatus>('OFFLINE');
  const [liveQueue, setLiveQueue] = useState<LiveSupportSession[]>([]);
  const [updatingAvailability, setUpdatingAvailability] = useState(false);

  const [filter, setFilter] = useState<QueueFilter>('active');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [counts, setCounts] = useState<SupportQueueCounts>({
    totalOpen: 0,
    urgent: 0,
    normal: 0,
    low: 0,
    newRequests: 0,
    waitingReply: 0,
    waitingForHuman: 0,
    inProgress: 0,
    waitingScreenshot: 0,
    resolved: 0,
  });
  const [staff, setStaff] = useState<
    Array<{
      id: string;
      name: string;
      designation: string;
      department: string;
      supportRole: SupportStaffRole;
    }>
  >([]);

  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [internalNotes, setInternalNotes] = useState<SupportInternalNote[]>([]);
  const [noteInput, setNoteInput] = useState('');

  // Reply box & focused sub-tab state
  const [ticketSubTab, setTicketSubTab] = useState<'reply' | 'details' | 'notes'>('reply');
  const [replyText, setReplyText] = useState('');
  const [replyMode, setReplyMode] = useState<'suggested' | 'edited' | 'custom'>('custom');
  const lastLoadedTicketIdRef = useRef<string | null>(null);

  // Confirmation modal states
  const [pendingSend, setPendingSend] = useState<{
    text: string;
    mode: 'suggested' | 'edited' | 'custom';
  } | null>(null);
  const [pendingConflictSend, setPendingConflictSend] = useState<{
    text: string;
    mode: 'suggested' | 'edited' | 'custom';
    latestTicket: SupportTicket | null;
  } | null>(null);
  const [pendingResumeWarning, setPendingResumeWarning] = useState<{
    conversationId: string;
    reason: string;
  } | null>(null);

  // Lightbox image preview
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);

  // Private Admin Assistant state
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantPrompt, setAssistantPrompt] = useState('');
  const [assistantAnswer, setAssistantAnswer] = useState<string | null>(null);
  const [assistantLoading, setAssistantLoading] = useState(false);

  // Admin Voice-to-Draft dictation state (populates draft preview only, never auto-sends)
  const [voiceDraftActive, setVoiceDraftActive] = useState(false);
  const [voiceDraftTranscribing, setVoiceDraftTranscribing] = useState(false);
  const [voiceDraftLang, setVoiceDraftLang] = useState<'bn' | 'en'>('bn');
  const voiceDraftRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const voiceDraftMediaRecRef = useRef<MediaRecorder | null>(null);
  const voiceDraftStreamRef = useRef<MediaStream | null>(null);
  const voiceDraftChunksRef = useRef<Blob[]>([]);
  const voiceDraftBaseRef = useRef('');
  const voiceDraftFinalRef = useRef('');
  const voiceDraftManualStopRef = useRef(false);
  const knownTicketIdsRef = useRef<Set<string> | null>(null);
  const onNoticeRef = useRef(onNotice);
  const onErrorRef = useRef(onError);
  const onCountsChangeRef = useRef(onCountsChange);

  useEffect(() => {
    onNoticeRef.current = onNotice;
    onErrorRef.current = onError;
    onCountsChangeRef.current = onCountsChange;
  }, [onCountsChange, onError, onNotice]);

  const loadQueue = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingQueue(true);
      try {
        const res = await api.getSupportQueue({
          filter,
          q: (searchQuery ?? '').trim() || undefined,
        });

        // Notify live when silent auto-refresh detects newly arrived support requests
        if (silent && knownTicketIdsRef.current !== null) {
          const newArrivals = res.tickets.filter(
            (t) => t.queueStatus !== 'resolved' && !knownTicketIdsRef.current!.has(t.id)
          );
          if (newArrivals.length > 0) {
            onNoticeRef.current(
              `নতুন Officer/Support অনুরোধ এসেছে: ${newArrivals[0].studentLabel}${
                newArrivals.length > 1 ? ` (+${newArrivals.length - 1})` : ''
              }`
            );
          }
        }
        knownTicketIdsRef.current = new Set(res.tickets.map((t) => t.id));

        setTickets(res.tickets);
        setCounts(res.counts);
        setStaff(res.staff);
        onCountsChangeRef.current?.(res.counts);

        setSelectedConversationId((prev) => {
          if (prev && res.tickets.some((t) => t.conversationId === prev)) {
            return prev;
          }
          return res.tickets[0]?.conversationId || null;
        });
      } catch (err) {
        if (!silent) {
          onErrorRef.current(err instanceof Error ? err.message : 'Support queue লোড করা যায়নি।');
        }
      } finally {
        if (!silent) setLoadingQueue(false);
      }
    },
    [filter, searchQuery]
  );

  const loadTicketDetail = useCallback(
    async (conversationId: string, preserveEditor = false) => {
      if (!preserveEditor) setLoadingDetail(true);
      try {
        const detail = await api.getSupportTicketDetail(conversationId);
        setSelectedTicket(detail.ticket);
        setMessages(detail.messages);
        setInternalNotes(detail.internalNotes || []);

        if (!preserveEditor || lastLoadedTicketIdRef.current !== conversationId) {
          lastLoadedTicketIdRef.current = conversationId;
          if ((detail.ticket?.draftReply ?? '').trim()) {
            setReplyText(detail.ticket?.draftReply ?? '');
            setReplyMode('edited');
          } else {
            setReplyText('');
            setReplyMode('custom');
          }
          setNoteInput('');
          setAssistantAnswer(null);
        }
      } catch (err) {
        if (!preserveEditor) {
          onErrorRef.current(err instanceof Error ? err.message : 'টিকেট বিস্তারিত লোড করা যায়নি।');
        }
      } finally {
        if (!preserveEditor) setLoadingDetail(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadQueue(false);
  }, [loadQueue]);

  useEffect(() => {
    if (!selectedConversationId) {
      setSelectedTicket(null);
      setMessages([]);
      setInternalNotes([]);
      lastLoadedTicketIdRef.current = null;
      return;
    }
    const isSame = lastLoadedTicketIdRef.current === selectedConversationId;
    void loadTicketDetail(selectedConversationId, isSame);
  }, [selectedConversationId, loadTicketDetail]);

  // Live auto-refresh for new Officer requests & student follow-ups
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadQueue(true);
      if (selectedConversationId) {
        void loadTicketDetail(selectedConversationId, true);
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [loadQueue, loadTicketDetail, selectedConversationId]);

  const stopVoiceDraft = useCallback(() => {
    voiceDraftManualStopRef.current = true;
    if (voiceDraftRecRef.current) {
      try {
        voiceDraftRecRef.current.stop();
      } catch {
        // Ignore
      }
      voiceDraftRecRef.current = null;
    }
    if (voiceDraftMediaRecRef.current && voiceDraftMediaRecRef.current.state !== 'inactive') {
      try {
        voiceDraftMediaRecRef.current.stop();
      } catch {
        // Ignore
      }
    }
    setVoiceDraftActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVoiceDraft();
      if (voiceDraftStreamRef.current) {
        voiceDraftStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [stopVoiceDraft]);

  const startVoiceDraftRecorder = useCallback(
    async (lang: 'bn' | 'en') => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        onError('এই ব্রাউজারে মাইক্রোফোন রেকর্ডিং সমর্থিত নয়।');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        voiceDraftStreamRef.current = stream;
        voiceDraftChunksRef.current = [];
        const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
          (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
        );
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
        voiceDraftMediaRecRef.current = recorder;
        setVoiceDraftActive(true);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            voiceDraftChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          voiceDraftStreamRef.current = null;
          voiceDraftMediaRecRef.current = null;
          const mimeType = recorder.mimeType || 'audio/webm';
          const blob = new Blob(voiceDraftChunksRef.current, { type: mimeType });
          voiceDraftChunksRef.current = [];
          if (blob.size < 400) {
            setVoiceDraftActive(false);
            return;
          }
          setVoiceDraftTranscribing(true);
          try {
            const base64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('Audio read failed'));
              reader.readAsDataURL(blob);
            });
            const result = await api.transcribeVoiceTyping({
              audioBase64: base64,
              mimeType,
              language: lang,
            });
            if (result.text) {
              setReplyText((prev) => ((prev ?? '').trim() ? `${(prev ?? '').trim()} ${result.text}` : result.text));
              setReplyMode((prev) => (prev === 'suggested' ? 'edited' : prev));
              onNotice('ভয়েস থেকে draft লেখা হয়েছে — পাঠানোর আগে দেখে নিন।');
            } else {
              onError('কোনো কথা পরিষ্কার শোনা যায়নি, আবার চেষ্টা করুন।');
            }
          } catch (err) {
            onError(err instanceof Error ? err.message : 'ভয়েস থেকে draft তৈরি করা যায়নি।');
          } finally {
            setVoiceDraftTranscribing(false);
          }
        };

        recorder.start(250);
      } catch {
        onError('মাইক্রোফোন চালু করা যায়নি। ব্রাউজারের মাইক্রোফোন অনুমতি যাচাই করুন।');
        setVoiceDraftActive(false);
      }
    },
    [onError, onNotice]
  );

  const toggleVoiceDraft = () => {
    if (voiceDraftActive) {
      stopVoiceDraft();
      return;
    }
    if (voiceDraftTranscribing || busyAction !== null) return;
    voiceDraftManualStopRef.current = false;
    const SpeechRec = getSpeechRecCtor();
    if (!SpeechRec) {
      void startVoiceDraftRecorder(voiceDraftLang);
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = voiceDraftLang === 'en' ? 'en-US' : 'bn-BD';
      voiceDraftBaseRef.current = (replyText ?? '').trimEnd();
      voiceDraftFinalRef.current = '';
      voiceDraftRecRef.current = rec;
      setVoiceDraftActive(true);

      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          const text = item[0]?.transcript ?? '';
          if (item.isFinal) {
            voiceDraftFinalRef.current = `${voiceDraftFinalRef.current ?? ''} ${text}`.trim();
          } else {
            interim += text;
          }
        }
        const spoken = [voiceDraftFinalRef.current ?? '', interim.trim()].filter(Boolean).join(' ').trim();
        const combined = [voiceDraftBaseRef.current, spoken].filter(Boolean).join(' ');
        setReplyText(combined);
        if (replyMode === 'suggested') setReplyMode('edited');
      };

      rec.onerror = (event) => {
        if (event.error === 'aborted' || voiceDraftManualStopRef.current) return;
        if (
          event.error === 'network' ||
          event.error === 'service-not-allowed' ||
          event.error === 'language-not-supported'
        ) {
          try {
            rec.abort();
          } catch {
            // Ignore
          }
          voiceDraftRecRef.current = null;
          void startVoiceDraftRecorder(voiceDraftLang);
          return;
        }
        onError('ভয়েস ডিক্টেশন চালু রাখা যায়নি, আবার চেষ্টা করুন।');
        setVoiceDraftActive(false);
      };

      rec.onend = () => {
        if (voiceDraftRecRef.current === rec) {
          voiceDraftRecRef.current = null;
          setVoiceDraftActive(false);
        }
      };

      rec.start();
    } catch {
      voiceDraftRecRef.current = null;
      void startVoiceDraftRecorder(voiceDraftLang);
    }
  };

  const allScreenshots = useMemo(() => {
    const urls: string[] = [];
    for (const msg of messages) {
      for (const att of msg.attachments || []) {
        if (att.kind === 'image' && att.dataUrl && !urls.includes(att.dataUrl)) {
          urls.push(att.dataUrl);
        }
      }
    }
    if (
      selectedTicket?.latestScreenshotDataUrl &&
      !urls.includes(selectedTicket.latestScreenshotDataUrl)
    ) {
      urls.unshift(selectedTicket.latestScreenshotDataUrl);
    }
    return urls;
  }, [messages, selectedTicket?.latestScreenshotDataUrl]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchQuery(searchInput);
  };

  const handleMetaUpdate = async (patch: {
    priority?: SupportPriority;
    assignedOfficerId?: string | null;
    supportingOfficerIds?: string[];
    queueStatus?: SupportQueueStatus;
    needsScreenshot?: boolean;
    markResolved?: boolean;
    actionType?: 'take_request' | 'mark_waiting_student';
  }) => {
    if (!selectedTicket || isReadOnly) return;
    setBusyAction('meta');
    try {
      const res = await api.updateSupportTicket(selectedTicket.conversationId, patch);
      setSelectedTicket(res.ticket);
      await loadQueue(true);
      onNotice(
        patch.markResolved
          ? 'টিকেটটি Resolved হিসেবে চিহ্নিত হয়েছে।'
          : patch.actionType === 'take_request'
            ? 'অনুরোধটি আপনার নামে নেওয়া হয়েছে (In Progress)।'
            : patch.actionType === 'mark_waiting_student'
              ? 'অনুরোধটি Waiting for Student হিসেবে চিহ্নিত হয়েছে।'
              : 'টিকেটের তথ্য আপডেট করা হয়েছে।'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'টিকেটের তথ্য আপডেট করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleSupportingOfficer = (officerId: string) => {
    if (!selectedTicket || isReadOnly) return;
    const current = (selectedTicket.supportingOfficers || []).map((o) => o.id);
    const exists = current.includes(officerId);
    const next = exists ? current.filter((id) => id !== officerId) : [...current, officerId];
    void handleMetaUpdate({ supportingOfficerIds: next });
  };

  const handleAddInternalNote = async () => {
    if (!selectedTicket || isReadOnly) return;
    const trimmed = (noteInput ?? '').trim();
    if (!trimmed) return;
    setBusyAction('note');
    try {
      const res = await api.addSupportInternalNote(selectedTicket.conversationId, trimmed);
      setInternalNotes(res.internalNotes);
      setNoteInput('');
      onNotice('Internal note সংরক্ষণ করা হয়েছে (শুধু স্টাফদের জন্য)।');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Internal note সংরক্ষণ করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUseSuggestedReply = (autoPromptSend: boolean) => {
    if (!selectedTicket || isReadOnly) return;
    const suggested = (selectedTicket.suggestedReply ?? '').trim();
    if (!suggested) {
      onError('এই টিকেটের জন্য কোনো suggested reply তৈরি নেই।');
      return;
    }
    setReplyText(suggested);
    setReplyMode('suggested');
    if (autoPromptSend) {
      setPendingSend({ text: suggested, mode: 'suggested' });
    }
  };

  const handleSimplifyReply = async () => {
    if (!selectedTicket || isReadOnly) return;
    const source = (replyText ?? '').trim() || (selectedTicket.suggestedReply ?? '').trim();
    if (!source) {
      onError('সহজ করার জন্য আগে কিছু টেক্সট লিখুন বা Suggested Reply নিন।');
      return;
    }
    setBusyAction('simplify');
    try {
      const res = await api.simplifySupportReply(selectedTicket.conversationId, source);
      setReplyText(res.simplifiedText ?? '');
      setReplyMode('edited');
      onNotice('Reply আরও সহজ ও ভদ্র ভাষায় সাজানো হয়েছে।');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Reply সহজ করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDraft = async (overrideText?: string) => {
    if (!selectedTicket || isReadOnly) return;
    const draft = (overrideText ?? replyText ?? '').trim();
    setBusyAction('draft');
    try {
      const res = await api.saveSupportDraft(selectedTicket.conversationId, draft);
      setSelectedTicket(res.ticket);
      setPendingSend(null);
      await loadQueue(true);
      onNotice(draft ? 'Draft সংরক্ষণ করা হয়েছে।' : 'Draft মুছে ফেলা হয়েছে।');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Draft সংরক্ষণ করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmSendReply = async (forceOverwrite = false) => {
    const activePayload = forceOverwrite ? pendingConflictSend : pendingSend;
    if (!selectedTicket || !activePayload || isReadOnly) return;
    setBusyAction('send');
    try {
      const res = await api.sendSupportReply(selectedTicket.conversationId, {
        text: activePayload.text,
        mode: activePayload.mode,
        confirmPauseAi: true,
        expectedLastOfficerReplyAt: forceOverwrite
          ? undefined
          : selectedTicket.lastOfficerReplyAt ?? null,
        forceOverwrite,
      });
      setSelectedTicket(res.ticket);
      setReplyText('');
      setReplyMode('custom');
      setPendingSend(null);
      setPendingConflictSend(null);
      await Promise.all([
        loadTicketDetail(selectedTicket.conversationId, true),
        loadQueue(true),
      ]);
      onNotice('ছাত্রের কাছে আপনার উত্তর পাঠানো হয়েছে (AI পজ রয়েছে)।');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.conflict) {
        const latestTicket = (err.data.latestTicket as SupportTicket | undefined) || null;
        setPendingSend(null);
        setPendingConflictSend({
          text: activePayload.text,
          mode: activePayload.mode,
          latestTicket,
        });
        await Promise.all([
          loadTicketDetail(selectedTicket.conversationId, true),
          loadQueue(true),
        ]);
      } else {
        onError(err instanceof Error ? err.message : 'উত্তর পাঠানো যায়নি।');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleResumeAi = async (force = false) => {
    if (!selectedTicket || isReadOnly || !canResumeAi) return;
    setBusyAction('resume');
    try {
      const res = await api.resumeSupportAi(selectedTicket.conversationId, { force });
      if (!res.ok) {
        setPendingResumeWarning({
          conversationId: selectedTicket.conversationId,
          reason: res.reason,
        });
        return;
      }
      setPendingResumeWarning(null);
      setSelectedTicket(res.ticket);
      await Promise.all([
        loadTicketDetail(selectedTicket.conversationId, true),
        loadQueue(true),
      ]);
      onNotice('এই কথোপকথনে AI পুনরায় চালু হয়েছে।');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'AI পুনরায় চালু করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAskPrivateAssistant = async (promptToSend?: string) => {
    if (!selectedTicket || isReadOnly) return;
    const question = (promptToSend ?? assistantPrompt ?? '').trim();
    if (!question) return;
    setAssistantOpen(true);
    setAssistantLoading(true);
    try {
      const res = await api.askSupportAssistant(selectedTicket.conversationId, question);
      setAssistantAnswer(res.answer);
      if (!promptToSend) setAssistantPrompt('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Private Admin Assistant সাড়া দেয়নি।');
    } finally {
      setAssistantLoading(false);
    }
  };

  const refreshLiveState = useCallback(async () => {
    try {
      const [qRes, meRes] = await Promise.all([
        api.getLiveSupportQueue(),
        isReadOnly ? Promise.resolve({ availability: null }) : api.getOfficerLiveAvailability(),
      ]);
      setLiveQueue(qRes.queue);
      if (meRes.availability) {
        setMyLiveStatus(meRes.availability.status);
      }
    } catch {
      // Ignore transient live queue error
    }
  }, [isReadOnly]);

  // Load officer availability + connect staff lobby WS for incoming live support requests
  useEffect(() => {
    let cancelled = false;
    let activeWs: WebSocket | null = null;
    let hb: number | null = null;
    let reconnectTimer: number | null = null;

    const init = async () => {
      try {
        const [qRes, meRes] = await Promise.all([
          api.getLiveSupportQueue(),
          isReadOnly ? Promise.resolve({ availability: null }) : api.getOfficerLiveAvailability(),
        ]);
        if (cancelled) return;
        setLiveQueue(qRes.queue);
        if (meRes.availability) {
          setMyLiveStatus(meRes.availability.status);
        }
      } catch {
        // Ignore transient live queue error
      }
    };
    void init();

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
          if ((msg.type === 'lobby:init' || msg.type === 'lobby:queue_updated') && Array.isArray(msg.queue)) {
            setLiveQueue(msg.queue);
          } else if (msg.type === 'lobby:incoming_request' && msg.session) {
            if (Array.isArray(msg.queue)) setLiveQueue(msg.queue);
            playSoftRingPulse('incoming');
            onNoticeRef.current(`নতুন Live Support (Video/Screen) কল আসছে: ${msg.session.studentLabel}`);
          }
        } catch {
          // Ignore malformed lobby frame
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
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (hb !== null) {
        window.clearInterval(hb);
      }
      if (activeWs) {
        try {
          activeWs.close();
        } catch {
          // Ignore close error
        }
      }
    };
  }, [isReadOnly]);

  const handleSetLiveAvailability = async (status: OfficerAvailabilityStatus) => {
    if (isReadOnly) return;
    setUpdatingAvailability(true);
    try {
      const res = await api.updateOfficerLiveAvailability({ status });
      if (res.availability) setMyLiveStatus(res.availability.status);
      await refreshLiveState();
      onNotice(`Live Support status set to ${status}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update availability.');
    } finally {
      setUpdatingAvailability(false);
    }
  };

  const handleAcceptLiveSession = async (sessionId: string) => {
    setBusyAction(`live-${sessionId}`);
    try {
      await api.acceptLiveSupportSession(sessionId);
      await refreshLiveState();
      onOpenLiveRoom?.(sessionId, 'officer');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not accept live session.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartLiveFromTicket = async () => {
    if (!selectedTicket || isReadOnly) return;
    setBusyAction('start-live-ticket');
    try {
      const res = await api.startLiveSessionFromTicket(selectedTicket.conversationId);
      await refreshLiveState();
      onOpenLiveRoom?.(res.session.id, 'officer');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not start live session for ticket.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-3">
      {/* Compact Top Bar: Live Status + Summary Counts + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
            <Headphones className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <span>লাইভ কল স্ট্যাটাস:</span>
          </div>
          {!isReadOnly && (
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
              {(['ONLINE', 'BUSY', 'AWAY', 'OFFLINE'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  disabled={updatingAvailability}
                  onClick={() => void handleSetLiveAvailability(st)}
                  className={`hb-btn-anim h-7 rounded-md px-2.5 text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                    myLiveStatus === st
                      ? st === 'ONLINE'
                        ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm'
                        : st === 'BUSY'
                          ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-sm'
                          : st === 'AWAY'
                            ? 'bg-gradient-to-r from-slate-600 to-slate-700 text-white shadow-sm'
                            : 'bg-gradient-to-r from-slate-700 to-slate-800 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white/80 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  {st === 'ONLINE'
                    ? 'অনলাইন'
                    : st === 'BUSY'
                      ? 'ব্যস্ত'
                      : st === 'AWAY'
                        ? 'বাহিরে'
                        : 'অফলাইন'}
                </button>
              ))}
            </div>
          )}
          {liveQueue.length > 0 && (
            <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
              কল অপেক্ষায়: {liveQueue.filter((q) => q.status === 'REQUESTED').length}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-slate-600 dark:text-slate-300">
          <span>
            সক্রিয়: <strong className="text-slate-900 dark:text-slate-100">{counts.totalOpen}</strong>
          </span>
          <span>
            জরুরি: <strong className="text-red-600 dark:text-red-400">{counts.urgent}</strong>
          </span>
          <span>
            উত্তরের অপেক্ষায়:{' '}
            <strong className="text-amber-700 dark:text-amber-400">{counts.waitingForHuman}</strong>
          </span>
          <span className="hidden sm:inline">
            সমাধান: <strong className="text-emerald-700 dark:text-emerald-400">{counts.resolved}</strong>
          </span>
          <button
            type="button"
            disabled={loadingQueue}
            onClick={async () => {
              const minSpin = new Promise((r) => window.setTimeout(r, 380));
              try {
                await Promise.all([
                  loadQueue(false),
                  refreshLiveState(),
                  selectedConversationId
                    ? loadTicketDetail(selectedConversationId, true)
                    : Promise.resolve(),
                  minSpin,
                ]);
                toast.success('সাপোর্ট তালিকা ও লাইভ কল রিফ্রেশ হয়েছে!');
              } catch {
                toast.error('রিফ্রেশ করা যায়নি। আবার চেষ্টা করুন।');
              }
            }}
            className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50/90 px-2.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
            title="তালিকা ও লাইভ কল রিফ্রেশ করুন"
          >
            <RefreshCw className={`h-3 w-3 ${loadingQueue ? 'animate-spin' : ''}`} />
            <span>{loadingQueue ? 'রিফ্রেশ হচ্ছে…' : 'রিফ্রেশ'}</span>
          </button>
        </div>
      </div>

      {/* Incoming Live Calls Banner (Visible Only When Active/Waiting Calls Exist) */}
      {liveQueue.length > 0 && (
        <div className="rounded-xl border border-teal-300 bg-teal-50/70 p-3 space-y-2 dark:border-teal-900/60 dark:bg-teal-950/25">
          <div className="flex items-center justify-between text-xs font-semibold text-teal-900 dark:text-teal-200">
            <span>চলমান ও নতুন লাইভ কল ({liveQueue.length})</span>
          </div>
          <div className="divide-y divide-teal-200/70 rounded-lg border border-teal-200 bg-white dark:divide-teal-900/50 dark:border-teal-900/60 dark:bg-slate-900">
            {liveQueue.map((ls) => (
              <div
                key={ls.id}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                    <span className="font-mono text-[11px] tabular-nums text-teal-700 dark:text-teal-300">
                      {ls.sessionCode}
                    </span>
                    <span className="truncate">{ls.studentLabel}</span>
                    <span
                      className={`text-[11px] font-medium ${
                        ls.status === 'REQUESTED'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      · {ls.status === 'REQUESTED' ? 'অপেক্ষমাণ' : ls.status === 'ACTIVE' ? 'কল চলছে' : 'অফিসার যুক্ত'}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {ls.requestedModes.join(', ')}
                    {ls.assignedOfficerName ? ` · দায়িত্বে: ${ls.assignedOfficerName}` : ''}
                  </p>
                </div>

                {!isReadOnly ? (
                  ls.status === 'REQUESTED' ? (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleAcceptLiveSession(ls.id)}
                      className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 text-xs font-semibold text-white shadow-sm hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <span className="h-2 w-2 animate-ping rounded-full bg-white/90" />
                      <span>{ls.activeModes.includes('video') ? 'ভিডিও কল ধরুন' : 'কল ধরুন'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenLiveRoom?.(
                          ls.id,
                          ls.assignedOfficerId === currentUser.id ? 'officer' : 'monitor'
                        )
                      }
                      className="hb-btn-anim inline-flex h-8 items-center rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 whitespace-nowrap shrink-0"
                    >
                      {ls.assignedOfficerId === currentUser.id ? 'রুমে যান' : 'দেখুন'}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenLiveRoom?.(ls.id, 'monitor')}
                    className="hb-btn-anim inline-flex h-8 items-center rounded-lg border border-sky-200 bg-sky-50/90 px-3 text-xs font-medium text-sky-700 hover:bg-sky-100 whitespace-nowrap shrink-0 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                  >
                    দেখুন
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Clean Single Filter + Search Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-900/40">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'active', label: `চলমান (${counts.totalOpen})` },
              { id: 'urgent', label: `জরুরি (${counts.urgent})` },
              { id: 'waiting_screenshot', label: `স্ক্রিনশট (${counts.waitingScreenshot})` },
              { id: 'low', label: `কম জরুরি (${counts.low})` },
              { id: 'resolved', label: `সমাধান (${counts.resolved})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`hb-btn-anim h-8 rounded-lg border px-2.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                filter === f.id
                  ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:bg-teal-50/70 dark:bg-slate-800/80 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSearchSubmit} className="w-full sm:w-64">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (!(e.target.value ?? '').trim()) setSearchQuery('');
              }}
              placeholder="ছাত্র বা সমস্যা খুঁজুন…"
              className="h-8 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </form>
      </div>

      {/* Read-Only Banner for Viewer role */}
      {isReadOnly && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
          আপনি <strong>Read-Only Viewer</strong> হিসেবে যুক্ত আছেন। শুধু অনুরোধ দেখতে পারবেন, উত্তর বা পরিবর্তন করতে পারবেন না।
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Queue List */}
        <div className="lg:col-span-4 space-y-2 max-h-[65vh] overflow-y-auto pr-1">
          {loadingQueue && tickets.length === 0 ? (
            <div className="rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              সহায়তা তালিকা লোড হচ্ছে…
            </div>
          ) : tickets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              এই বিভাগে কোনো অনুরোধ নেই।
            </div>
          ) : (
            tickets.map((t) => {
              const selected = t.conversationId === selectedConversationId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setSelectedConversationId(t.conversationId);
                    setTicketSubTab('reply');
                  }}
                  className={`w-full rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-teal-600 bg-teal-50/70 dark:border-teal-500 dark:bg-teal-950/30'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/40 dark:hover:bg-slate-900/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {t.studentLabel}
                      </span>
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${PRIORITY_STYLES[t.priority]}`}
                      >
                        {t.priority === 'urgent' ? 'জরুরি' : t.priority === 'normal' ? 'সাধারণ' : 'কম'}
                      </span>
                      {t.unreadStudentMessages > 0 && (
                        <span className="inline-flex items-center rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          {t.unreadStudentMessages} নতুন
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 text-[10px] text-slate-500 dark:text-slate-400">
                      {formatRelativeTime(t.lastStudentMessageAt || t.updatedAt)}
                    </span>
                  </div>

                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                    {t.latestStudentMessage || t.summaryProblemBn}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {QUEUE_STATUS_LABELS[t.queueStatus]}
                      </span>
                      {t.queueStatus !== 'resolved' && (
                        <span className="tabular-nums text-amber-700 dark:text-amber-400">
                          {formatWaitingDuration(t.escalatedAt)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {t.hasScreenshot && (
                        <ImageIcon className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                      )}
                      {t.assignedOfficerName && (
                        <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400 truncate max-w-[110px]">
                          <UserCheck className="h-3 w-3 shrink-0" />
                          <span className="truncate">{t.assignedOfficerName}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Detail Workspace (Clean 3-Tab Structure) */}
        <div className="lg:col-span-8">
          {!selectedConversationId || !selectedTicket ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              {loadingDetail
                ? 'ছাত্রের তথ্য লোড হচ্ছে…'
                : 'বাম পাশ থেকে যেকোনো একটি ছাত্রের অনুরোধে ক্লিক করুন।'}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900/40">
              {/* Compact Ticket Header + Only 2 Primary Actions */}
              <div className="border-b border-slate-200 px-4 py-3 space-y-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {selectedTicket.studentLabel}
                      </h3>
                      <span
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${PRIORITY_STYLES[selectedTicket.priority]}`}
                      >
                        {PRIORITY_LABELS[selectedTicket.priority]}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {selectedTicket.supportState === 'WAITING_FOR_HUMAN'
                          ? 'উত্তরের অপেক্ষায়'
                          : selectedTicket.supportState === 'HUMAN_ACTIVE'
                            ? 'অফিসার সক্রিয়'
                            : selectedTicket.supportState === 'AI_RESUMED'
                              ? 'AI চালু'
                              : selectedTicket.supportState === 'RESOLVED'
                                ? 'সমাধান হয়েছে'
                                : 'AI চালু'}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                      {selectedTicket.conversationTitle} · মাধ্যম:{' '}
                      {selectedTicket.channel === 'voice' ? 'ভয়েস কল' : 'চ্যাট'}
                      {selectedTicket.assignedOfficerName
                        ? ` · দায়িত্বে: ${selectedTicket.assignedOfficerName}`
                        : ''}
                    </p>
                  </div>

                  {!isReadOnly && (
                    <div className="flex items-center gap-2 shrink-0">
                      {selectedTicket.queueStatus !== 'resolved' && onOpenLiveRoom && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleStartLiveFromTicket()}
                          className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/90 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap dark:border-indigo-700/70 dark:bg-indigo-950/50 dark:text-indigo-200"
                        >
                          <Headphones className="h-3.5 w-3.5" />
                          <span>লাইভ কল</span>
                        </button>
                      )}
                      {selectedTicket.queueStatus !== 'resolved' && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleMetaUpdate({ markResolved: true })}
                          className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 text-xs font-semibold text-white shadow-sm hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>সমাধান হয়েছে</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Clean 3 Sub-Tabs Inside Selected Ticket */}
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setTicketSubTab('reply')}
                    className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                      ticketSubTab === 'reply'
                        ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                        : 'border-slate-200 bg-slate-100/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>১. চ্যাট ও উত্তর দিন</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTicketSubTab('details')}
                    className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                      ticketSubTab === 'details'
                        ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                        : 'border-slate-200 bg-slate-100/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>২. সমস্যার বিবরণ ও দায়িত্ব</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTicketSubTab('notes')}
                    className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                      ticketSubTab === 'notes'
                        ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                        : 'border-slate-200 bg-slate-100/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    <span>৩. স্টাফ নোট ও AI সাহায্য</span>
                    {internalNotes.length > 0 && (
                      <span
                        className={`rounded px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                          ticketSubTab === 'notes'
                            ? 'bg-white/20 text-white'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                        }`}
                      >
                        {internalNotes.length}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* Sub-Tab 1: Chat History + Screenshots + Reply Composer */}
              {ticketSubTab === 'reply' && (
                <div className="p-4 space-y-3.5">
                  {/* Quick 1-line Problem Highlight */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200/80 bg-teal-50/50 px-3 py-2 text-xs dark:border-teal-900/50 dark:bg-teal-950/20">
                    <div className="min-w-0 flex-1 text-slate-700 dark:text-slate-200">
                      <span className="font-semibold text-teal-900 dark:text-teal-300">মূল সমস্যা: </span>
                      <span>{selectedTicket.summaryProblemBn}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTicketSubTab('details')}
                      className="hb-btn-anim shrink-0 rounded-md border border-teal-200 bg-teal-50/90 px-2 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300"
                    >
                      বিস্তারিত দেখুন →
                    </button>
                  </div>

                  {/* Screenshot Thumbnails */}
                  {allScreenshots.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        <ImageIcon className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>ছাত্রের পাঠানো স্ক্রিনশট ({allScreenshots.length}) — ক্লিক করে বড় দেখুন</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {allScreenshots.map((src, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setZoomedImageUrl(src)}
                            className="overflow-hidden rounded-lg border border-slate-200 transition-transform hover:scale-[1.02] dark:border-slate-700"
                          >
                            <img
                              src={src}
                              alt={`Student screenshot ${idx + 1}`}
                              className="h-20 w-auto max-w-[160px] object-contain bg-white dark:bg-slate-950"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Conversation History */}
                  <div>
                    <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                      <span>কথোপকথন ({messages.length})</span>
                      {loadingDetail && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-normal text-slate-500">
                          <Loader2 className="h-3 w-3 animate-spin" /> আপডেট হচ্ছে…
                        </span>
                      )}
                    </div>

                    <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/50 p-2.5 dark:border-slate-800 dark:bg-slate-950/40">
                      {messages.map((m) => {
                        const sender = m.senderType || (m.role === 'user' ? 'student' : 'ai');
                        if (sender === 'system') {
                          return (
                            <div
                              key={m.id}
                              className="rounded-md bg-slate-100 px-2.5 py-1 text-center text-[11px] text-slate-600 dark:bg-slate-800/80 dark:text-slate-400"
                            >
                              {m.content} · {formatMessageTime(m.createdAt)}
                            </div>
                          );
                        }
                        const isStudent = sender === 'student';
                        const isOfficer = sender === 'officer';
                        return (
                          <div
                            key={m.id}
                            className={`rounded-lg border p-2.5 text-xs ${
                              isStudent
                                ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                                : isOfficer
                                  ? 'border-emerald-300 bg-emerald-50/70 dark:border-emerald-800/70 dark:bg-emerald-950/30'
                                  : 'border-teal-200 bg-teal-50/40 dark:border-teal-900/50 dark:bg-teal-950/20'
                            }`}
                          >
                            <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {isStudent
                                  ? selectedTicket.studentLabel
                                  : isOfficer
                                    ? `অফিসার (${m.officerName || 'সাপোর্ট'})`
                                    : 'AI সহকারী'}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                {formatMessageTime(m.createdAt)}
                              </span>
                            </div>
                            {(m.attachments ?? [])
                              .filter((att) => att.kind === 'audio')
                              .map((att, idx) => (
                                <div key={`sd-aud-${idx}`} className="mb-1.5">
                                  <audio controls preload="metadata" src={att.dataUrl} className="h-8 w-full max-w-[260px]" />
                                </div>
                              ))}
                            {m.content && (
                              <p className="whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-300">
                                {m.content}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Suggested Reply + Reply Composer */}
                  {!isReadOnly && (
                    <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                      {selectedTicket.suggestedReply && (
                        <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-2.5 space-y-1.5 dark:border-teal-900/50 dark:bg-teal-950/20">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-900 dark:text-teal-200">
                              <Sparkles className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                              AI-এর প্রস্তাবিত উত্তর
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleUseSuggestedReply(false)}
                                className="hb-btn-anim rounded-md border border-sky-200 bg-sky-50/90 px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
                              >
                                বক্সে আনুন
                              </button>
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => handleUseSuggestedReply(true)}
                                className="hb-btn-anim inline-flex items-center gap-1 rounded-md bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 py-0.5 text-[11px] font-medium text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                              >
                                <Send className="h-3 w-3" />
                                <span>সরাসরি পাঠান</span>
                              </button>
                            </div>
                          </div>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                            {selectedTicket.suggestedReply}
                          </p>
                        </div>
                      )}

                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            আপনার উত্তর লিখুন
                          </label>
                          {selectedTicket.draftReply && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                              <Clock className="h-3 w-3" />
                              ড্রাফট সেভ করা আছে
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={3}
                          value={replyText}
                          onChange={(e) => {
                            setReplyText(e.target.value);
                            if (replyMode === 'suggested') setReplyMode('edited');
                          }}
                          placeholder="ছাত্রের জন্য সহজ ভাষায় আপনার উত্তর লিখুন…"
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs leading-relaxed text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={voiceDraftTranscribing || busyAction !== null}
                            onClick={toggleVoiceDraft}
                            className={`hb-btn-anim inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all disabled:opacity-50 ${
                              voiceDraftActive
                                ? 'border-rose-500 bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-sm'
                                : 'border-cyan-200 bg-cyan-50/90 text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800/70 dark:bg-cyan-950/50 dark:text-cyan-200 dark:hover:bg-cyan-900/60'
                            }`}
                          >
                            {voiceDraftTranscribing ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-current" />
                            ) : (
                              <Mic
                                className={`h-3.5 w-3.5 ${
                                  voiceDraftActive
                                    ? 'animate-pulse text-white'
                                    : 'text-cyan-600 dark:text-cyan-400'
                                }`}
                              />
                            )}
                            <span>
                              {voiceDraftTranscribing
                                ? 'লেখা হচ্ছে…'
                                : voiceDraftActive
                                  ? 'থামান'
                                  : `ভয়েস (${voiceDraftLang === 'bn' ? 'বাংলা' : 'EN'})`}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setVoiceDraftLang((prev) => (prev === 'bn' ? 'en' : 'bn'))}
                            disabled={voiceDraftActive || voiceDraftTranscribing}
                            className="hb-btn-anim rounded-lg border border-indigo-200 bg-indigo-50/90 px-2 py-1.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300"
                            title="ভয়েস ভাষা পরিবর্তন"
                          >
                            {voiceDraftLang === 'bn' ? 'BN' : 'EN'}
                          </button>

                          <button
                            type="button"
                            disabled={
                              busyAction !== null ||
                              (!(replyText ?? '').trim() && !(selectedTicket.suggestedReply ?? '').trim())
                            }
                            onClick={() => void handleSimplifyReply()}
                            className="hb-btn-anim inline-flex items-center gap-1 rounded-lg border border-purple-200 bg-purple-50/90 px-2.5 py-1.5 text-xs font-medium text-purple-800 hover:bg-purple-100 disabled:opacity-50 dark:border-purple-800/70 dark:bg-purple-950/50 dark:text-purple-300 dark:hover:bg-purple-900/60"
                          >
                            <Wand2 className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                            <span>{busyAction === 'simplify' ? 'সাজানো হচ্ছে…' : 'সহজ বাংলায় সাজান'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleSaveDraft()}
                            className="hb-btn-anim rounded-lg border border-amber-200 bg-amber-50/90 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/60"
                          >
                            {busyAction === 'draft' ? 'সেভ হচ্ছে…' : 'ড্রাফট রাখুন'}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {canResumeAi &&
                            (selectedTicket.supportState === 'WAITING_FOR_HUMAN' ||
                              selectedTicket.supportState === 'HUMAN_ACTIVE') && (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => void handleResumeAi(false)}
                                className="hb-btn-anim inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                              >
                                <Bot className="h-3.5 w-3.5" />
                                <span>{busyAction === 'resume' ? 'চালু হচ্ছে…' : 'AI চালু করুন'}</span>
                              </button>
                            )}

                          <button
                            type="button"
                            disabled={busyAction !== null || !(replyText ?? '').trim()}
                            onClick={() =>
                              setPendingSend({
                                text: (replyText ?? '').trim(),
                                mode: replyMode,
                              })
                            }
                            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>উত্তর পাঠান</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Sub-Tab 2: Summary & Assignment Controls */}
              {ticketSubTab === 'details' && (
                <div className="p-4 space-y-4">
                  {/* 4-Part Simple Bengali Summary */}
                  <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5 space-y-2.5 dark:border-teal-900/60 dark:bg-teal-950/20">
                    <div className="flex items-center gap-2 text-xs font-semibold text-teal-900 dark:text-teal-200">
                      <FileText className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                      <span>সহজ বাংলা সারসংক্ষেপ</span>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
                      <div className="rounded-lg bg-white p-2.5 border border-teal-100 dark:bg-slate-900/70 dark:border-slate-800">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          ১. ছাত্রের সমস্যা
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">
                          {selectedTicket.summaryProblemBn}
                        </p>
                      </div>

                      <div className="rounded-lg bg-white p-2.5 border border-teal-100 dark:bg-slate-900/70 dark:border-slate-800">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          ২. AI আগে যা চেষ্টা করেছে
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">
                          {selectedTicket.summaryAiTriedBn}
                        </p>
                      </div>

                      <div className="rounded-lg bg-white p-2.5 border border-teal-100 dark:bg-slate-900/70 dark:border-slate-800">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          ৩. এখন যা দরকার
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">
                          {selectedTicket.summaryNeededBn}
                        </p>
                      </div>

                      <div className="rounded-lg bg-white p-2.5 border border-teal-100 dark:bg-slate-900/70 dark:border-slate-800">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          ৪. অফিসারের করণীয়
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">
                          {selectedTicket.summaryNextStepBn}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Quick Ticket Controls */}
                  {!isReadOnly && (
                    <div className="flex flex-wrap gap-2">
                      {(selectedTicket.assignedOfficerId !== currentUser.id ||
                        selectedTicket.queueStatus === 'new') &&
                        selectedTicket.queueStatus !== 'resolved' && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void handleMetaUpdate({
                                assignedOfficerId: currentUser.id,
                                queueStatus: 'in_progress',
                                actionType: 'take_request',
                              })
                            }
                            className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>নিজে দায়িত্ব নিন</span>
                          </button>
                        )}

                      {selectedTicket.queueStatus !== 'waiting_reply' &&
                        selectedTicket.queueStatus !== 'resolved' && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void handleMetaUpdate({
                                queueStatus: 'waiting_reply',
                                actionType: 'mark_waiting_student',
                              })
                            }
                            className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300"
                          >
                            <Clock className="h-3.5 w-3.5" />
                            <span>ছাত্রের উত্তরের অপেক্ষায় রাখুন</span>
                          </button>
                        )}

                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void handleMetaUpdate({
                            needsScreenshot: !selectedTicket.needsScreenshot,
                            queueStatus: !selectedTicket.needsScreenshot
                              ? 'waiting_screenshot'
                              : 'waiting_reply',
                          })
                        }
                        className={`hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-all ${
                          selectedTicket.needsScreenshot
                            ? 'border-indigo-500 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm'
                            : 'border-indigo-200 bg-indigo-50/80 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-200 dark:hover:bg-indigo-900/60'
                        }`}
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        <span>
                          {selectedTicket.needsScreenshot ? 'স্ক্রিনশট চাওয়া হয়েছে' : 'স্ক্রিনশট দরকার'}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Priority & Officer Assignment */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        গুরুত্ব (Priority)
                      </label>
                      <select
                        disabled={isReadOnly || busyAction !== null}
                        value={selectedTicket.priority}
                        onChange={(e) =>
                          void handleMetaUpdate({ priority: e.target.value as SupportPriority })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="urgent">জরুরি (Urgent)</option>
                        <option value="normal">সাধারণ (Normal)</option>
                        <option value="low">কম জরুরি (Low)</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        মূল দায়িত্বপ্রাপ্ত কর্মকর্তা
                      </label>
                      <select
                        disabled={isReadOnly || busyAction !== null}
                        value={selectedTicket.assignedOfficerId || ''}
                        onChange={(e) =>
                          void handleMetaUpdate({
                            assignedOfficerId: e.target.value ? e.target.value : null,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="">কেউ নির্ধারিত নেই</option>
                        {staff.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} —{' '}
                            {s.designation ||
                              (s.supportRole === 'super_admin'
                                ? 'Super Admin'
                                : s.supportRole === 'admin'
                                  ? 'Admin'
                                  : 'Support Officer')}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Supporting Officers */}
                  {staff.length > 0 && (
                    <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                      <div className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                        সহায়তাকারী কর্মকর্তা (Supporting Officers)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {staff
                          .filter((s) => s.id !== selectedTicket.assignedOfficerId)
                          .map((s) => {
                            const isSupporting = (selectedTicket.supportingOfficers || []).some(
                              (o) => o.id === s.id
                            );
                            return (
                              <button
                                key={s.id}
                                type="button"
                                disabled={isReadOnly || busyAction !== null}
                                onClick={() => handleToggleSupportingOfficer(s.id)}
                                className={`hb-btn-anim rounded-md border px-2.5 py-1 text-xs font-medium transition-all whitespace-nowrap disabled:opacity-50 ${
                                  isSupporting
                                    ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                                    : 'border-slate-200 bg-slate-100/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                                }`}
                              >
                                {isSupporting ? '✓ ' : '+ '}
                                {s.name}
                                {s.designation ? ` (${s.designation})` : ''}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Sub-Tab 3: Internal Staff Notes & Private Admin AI Helper */}
              {ticketSubTab === 'notes' && (
                <div className="p-4 space-y-4">
                  {/* Staff-Only Internal Notes */}
                  <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-2.5 dark:border-amber-900/50 dark:bg-amber-950/15">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                      <span>সহকর্মীদের নোট (ছাত্র দেখবে না)</span>
                      <span className="font-mono text-[11px] font-normal tabular-nums text-amber-700 dark:text-amber-300">
                        {internalNotes.length}
                      </span>
                    </div>

                    {internalNotes.length === 0 ? (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        এখনো কোনো নোট যোগ করা হয়নি।
                      </p>
                    ) : (
                      <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                        {internalNotes.map((note) => (
                          <div
                            key={note.id}
                            className="rounded-lg border border-amber-200/80 bg-white p-2.5 text-xs dark:border-amber-900/40 dark:bg-slate-900/80"
                          >
                            <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {note.authorName}
                                {note.authorDesignation ? ` · ${note.authorDesignation}` : ''}
                              </span>
                              <span className="text-slate-500 tabular-nums dark:text-slate-400">
                                {formatMessageTime(note.createdAt)}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-300">
                              {note.content}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {!isReadOnly && (
                      <div className="flex gap-2 pt-0.5">
                        <input
                          type="text"
                          value={noteInput}
                          onChange={(e) => setNoteInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleAddInternalNote();
                            }
                          }}
                          placeholder="সহকর্মীদের জন্য গোপন নোট লিখুন…"
                          className="flex-1 rounded-lg border border-amber-300/80 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-amber-600 focus:outline-none dark:border-amber-800/70 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={busyAction !== null || !(noteInput ?? '').trim()}
                          onClick={() => void handleAddInternalNote()}
                          className="hb-btn-anim rounded-lg border border-amber-300 bg-amber-100/80 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-200/80 disabled:opacity-50 whitespace-nowrap dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-900/60"
                        >
                          {busyAction === 'note' ? 'সেভ হচ্ছে…' : 'নোট যোগ করুন'}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Private Admin AI Helper */}
                  {!isReadOnly && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5 dark:border-indigo-900/60 dark:bg-indigo-950/20">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                          <HelpCircle className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                          <span>অ্যাডমিন AI সহায়তা (শুধু আপনার জন্য)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAssistantOpen((prev) => !prev)}
                          className="hb-btn-anim rounded-md border border-indigo-200 bg-indigo-50/90 px-2 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300"
                        >
                          {assistantOpen ? 'সংক্ষিপ্ত করুন' : 'খুলুন'}
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_ASSISTANT_PROMPTS.slice(0, assistantOpen ? undefined : 3).map((q) => (
                          <button
                            key={q}
                            type="button"
                            disabled={assistantLoading}
                            onClick={() => void handleAskPrivateAssistant(q)}
                            className="hb-btn-anim rounded-lg border border-indigo-200 bg-indigo-50/80 px-2.5 py-1 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-200 dark:hover:bg-indigo-900/60"
                          >
                            {q}
                          </button>
                        ))}
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={assistantPrompt}
                          onChange={(e) => setAssistantPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleAskPrivateAssistant();
                            }
                          }}
                          placeholder="AI-কে গোপনে এই সমস্যা সম্পর্কে জিজ্ঞাসা করুন…"
                          className="flex-1 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-indigo-800/70 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={assistantLoading || !(assistantPrompt ?? '').trim()}
                          onClick={() => void handleAskPrivateAssistant()}
                          className="hb-btn-anim rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
                        >
                          {assistantLoading ? 'ভাবছে…' : 'জিজ্ঞাসা করুন'}
                        </button>
                      </div>

                      {assistantAnswer && (
                        <div className="rounded-lg border border-indigo-200 bg-white p-3 space-y-2 dark:border-indigo-800/60 dark:bg-slate-900">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-indigo-800 dark:text-indigo-300">
                              AI-এর পরামর্শ
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setReplyText(assistantAnswer);
                                setReplyMode('edited');
                                setTicketSubTab('reply');
                                onNotice('উত্তরটি চ্যাট বক্সে বসানো হয়েছে।');
                              }}
                              className="hb-btn-anim rounded-md border border-teal-200 bg-teal-50/90 px-2 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300"
                            >
                              চ্যাট বক্সে বসান →
                            </button>
                          </div>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                            {assistantAnswer}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal for Sending Reply */}
      {pendingSend && selectedTicket && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start gap-2.5">
              <Send className="mt-0.5 h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  ছাত্রের কাছে উত্তর পাঠাতে চান?
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  উত্তরটি সরাসরি <strong>{selectedTicket.studentLabel}</strong>-এর চ্যাটে{' '}
                  <strong>
                    {currentUser.name} —{' '}
                    {currentUser.designation?.trim() || 'Student Support Officer'}
                  </strong>{' '}
                  হিসেবে যাবে এবং এই কথোপকথনে AI সাময়িকভাবে বন্ধ থাকবে।
                </p>
              </div>
            </div>

            <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs whitespace-pre-wrap text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {pendingSend.text}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setPendingSend(null)}
                className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleSaveDraft(pendingSend.text)}
                className="hb-btn-anim rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                Draft হিসেবে রাখুন
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleConfirmSendReply(false)}
                className="hb-btn-anim rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
              >
                {busyAction === 'send' ? 'পাঠানো হচ্ছে…' : 'Reply পাঠান ও AI বন্ধ রাখুন'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Conflict Guard Modal when Another Officer Replied Concurrently */}
      {pendingConflictSend && selectedTicket && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-amber-300 bg-white p-5 space-y-4 shadow-xl dark:border-amber-800 dark:bg-slate-900">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  আরেকজন কর্মকর্তা ইতিমধ্যে উত্তর দিয়েছেন
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  আপনি উত্তর লেখার সময় অন্য একজন কর্মকর্তা এই টিকেটে নতুন reply পাঠিয়েছেন। আগে
                  সর্বশেষ বার্তাটি দেখে নিশ্চিত হয়ে নিন, তারপর পাঠান বা Draft হিসেবে সংরক্ষণ করুন।
                </p>
              </div>
            </div>

            <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs whitespace-pre-wrap text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {pendingConflictSend.text}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setPendingConflictSend(null)}
                className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                Review Timeline
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={async () => {
                  const textToSave = pendingConflictSend.text;
                  setPendingConflictSend(null);
                  await handleSaveDraft(textToSave);
                }}
                className="hb-btn-anim rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                Save as Draft
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleConfirmSendReply(true)}
                className="hb-btn-anim rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
              >
                {busyAction === 'send' ? 'পাঠানো হচ্ছে…' : 'Confirm & Send Anyway'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Resuming AI when Unread Messages or Draft exist */}
      {pendingResumeWarning && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-amber-300 bg-white p-5 space-y-4 shadow-xl dark:border-amber-800 dark:bg-slate-900">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  AI আবার চালু করার আগে নিশ্চিত করুন
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {pendingResumeWarning.reason}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setPendingResumeWarning(null)}
                className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleResumeAi(true)}
                className="hb-btn-anim rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50"
              >
                {busyAction === 'resume' ? 'চালু হচ্ছে…' : 'হ্যাঁ, AI আবার চালু করুন'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screenshot Lightbox Modal */}
      {zoomedImageUrl && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomedImageUrl(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-auto rounded-xl border border-slate-700 bg-slate-900 p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomedImageUrl(null)}
              className="hb-btn-anim absolute right-3 top-3 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 p-1.5 text-white shadow-md hover:from-rose-500 hover:to-red-500"
              aria-label="Close image preview"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={zoomedImageUrl}
              alt="Zoomed student screenshot"
              className="max-h-[84vh] w-auto rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
