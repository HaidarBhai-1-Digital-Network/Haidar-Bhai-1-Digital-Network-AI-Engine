import {
  Activity,
  AlertCircle,
  AudioLines,
  Download,
  Eye,
  FileUp,
  History,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PanelRightClose,
  PanelRightOpen,
  PhoneCall,
  PhoneOff,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  UserRound,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { playSoftRingPulse } from '../lib/liveCallChime';
import { useLiveSupportSession } from '../lib/useLiveSupportSession';
import type { LiveSupportSession } from '../types';

interface LiveSupportRoomModalProps {
  open: boolean;
  sessionId: string | null;
  asRole?: 'officer' | 'monitor';
  onClose: () => void;
  onSessionUpdated?: () => void;
}

type SideTab = 'chat' | 'files' | 'events';

type RoomButtonKey =
  | 'video'
  | 'audio'
  | 'screen_share'
  | 'file_sharing'
  | 'voice_message'
  | 'chat'
  | 'events';

type RoomButtonPrefs = Record<RoomButtonKey, boolean>;

const DEFAULT_BUTTON_PREFS: RoomButtonPrefs = {
  video: true,
  audio: true,
  screen_share: true,
  file_sharing: true,
  voice_message: true,
  chat: true,
  events: true,
};

function getPrefsStorageKey(role: string): string {
  return `hb_live_room_btn_prefs_v1_${role || 'student'}`;
}

function loadRoomButtonPrefs(role: string): RoomButtonPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_BUTTON_PREFS };
  try {
    const raw = window.localStorage.getItem(getPrefsStorageKey(role));
    if (!raw) return { ...DEFAULT_BUTTON_PREFS };
    const parsed = JSON.parse(raw) as Partial<Record<RoomButtonKey, unknown>>;
    return {
      video: typeof parsed.video === 'boolean' ? parsed.video : true,
      audio: typeof parsed.audio === 'boolean' ? parsed.audio : true,
      screen_share: typeof parsed.screen_share === 'boolean' ? parsed.screen_share : true,
      file_sharing: typeof parsed.file_sharing === 'boolean' ? parsed.file_sharing : true,
      voice_message: typeof parsed.voice_message === 'boolean' ? parsed.voice_message : true,
      chat: typeof parsed.chat === 'boolean' ? parsed.chat : true,
      events: typeof parsed.events === 'boolean' ? parsed.events : true,
    };
  } catch {
    return { ...DEFAULT_BUTTON_PREFS };
  }
}

function saveRoomButtonPrefs(role: string, prefs: RoomButtonPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getPrefsStorageKey(role), JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

function VideoStreamTile({
  stream,
  label,
  isLocal,
  isScreen,
  spotlight,
}: {
  stream: MediaStream | null;
  label: string;
  isLocal?: boolean;
  isScreen?: boolean;
  spotlight?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const checkHasVideo = useCallback(
    (s: MediaStream | null) => {
      const tracks = s?.getVideoTracks() || [];
      return tracks.some((t) =>
        isLocal
          ? t.readyState === 'live' && t.enabled !== false
          : t.readyState === 'live' && t.enabled !== false && !t.muted
      );
    },
    [isLocal]
  );

  const [hasLiveVideo, setHasLiveVideo] = useState<boolean>(() => checkHasVideo(stream));

  useEffect(() => {
    const checkTracks = () => {
      setHasLiveVideo(checkHasVideo(stream));
    };
    checkTracks();

    const videoEl = videoRef.current;
    if (videoEl) {
      if (videoEl.srcObject !== (stream || null)) {
        videoEl.srcObject = stream || null;
      }
      if (stream) {
        void videoEl.play().catch(() => {});
      }
    }

    const videoTracks = stream?.getVideoTracks() || [];
    stream?.addEventListener('addtrack', checkTracks);
    stream?.addEventListener('removetrack', checkTracks);
    videoTracks.forEach((t) => {
      t.addEventListener('mute', checkTracks);
      t.addEventListener('unmute', checkTracks);
      t.addEventListener('ended', checkTracks);
    });
    return () => {
      stream?.removeEventListener('addtrack', checkTracks);
      stream?.removeEventListener('removetrack', checkTracks);
      videoTracks.forEach((t) => {
        t.removeEventListener('mute', checkTracks);
        t.removeEventListener('unmute', checkTracks);
        t.removeEventListener('ended', checkTracks);
      });
    };
  }, [stream, checkHasVideo, hasLiveVideo, isScreen]);

  const showVideoElement = hasLiveVideo || Boolean(isScreen);

  return (
    <div
      className={
        showVideoElement
          ? `relative overflow-hidden rounded-xl border border-slate-800 bg-slate-950 ${
              spotlight ? 'aspect-video w-full' : 'aspect-video w-full'
            }`
          : 'relative flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/90 px-4 py-3 text-white'
      }
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={Boolean(isLocal)}
        className={
          showVideoElement
            ? `h-full w-full ${isScreen ? 'object-contain bg-black' : 'object-cover'} ${
                isLocal && !isScreen ? '-scale-x-100' : ''
              }`
            : 'pointer-events-none absolute h-0 w-0 opacity-0'
        }
      />
      {showVideoElement ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent px-3 py-2">
          <span className="truncate text-xs font-medium text-white">{label}</span>
          {isScreen && (
            <span className="rounded bg-teal-600/90 px-2 py-0.5 text-[10px] font-semibold text-white">
              Screen Share
            </span>
          )}
        </div>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-600/25 text-emerald-300 ring-1 ring-emerald-500/40">
              <Mic className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-slate-100">{label}</div>
              <div className="text-[11px] text-emerald-400">অডিও যুক্ত আছে · ক্যামেরা বন্ধ</div>
            </div>
          </div>
          {isLocal && (
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
              You
            </span>
          )}
        </>
      )}
    </div>
  );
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

function formatSessionState(status?: LiveSupportSession['status']): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  switch (status) {
    case 'ACTIVE':
      return {
        label: 'Live Active',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'ASSIGNED':
    case 'CONNECTING':
      return {
        label: status === 'ASSIGNED' ? 'Officer Joined' : 'Connecting',
        dotClass: 'bg-teal-500',
        textClass: 'text-teal-700 dark:text-teal-400',
      };
    case 'REQUESTED':
      return {
        label: 'Waiting for Officer',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'CANCELLED':
      return {
        label: 'Cancelled',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
      };
    case 'FAILED':
      return {
        label: 'Failed',
        dotClass: 'bg-red-500',
        textClass: 'text-red-700 dark:text-red-400',
      };
    default:
      return {
        label: 'Ended',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
      };
  }
}

export function LiveSupportRoomModal({
  open,
  sessionId,
  asRole,
  onClose,
  onSessionUpdated,
}: LiveSupportRoomModalProps) {
  const {
    loading,
    error,
    setError,
    mediaPolicyBlocked,
    wsConnected,
    myPeerId,
    viewerRole,
    isMonitor,
    mediaProvider,
    session,
    setSession,
    connectedPeers,
    livekitRemotePeers,
    messages,
    files,
    events,
    micEnabled,
    cameraEnabled,
    screenShareEnabled,
    mediaBusy,
    localCameraStream,
    localScreenStream,
    remoteMediaEntries,
    toggleMicrophone,
    toggleCamera,
    toggleScreenShare,
    sendChatMessage,
    stopAllMedia,
  } = useLiveSupportSession({ sessionId, open, asRole });

  const [sideTab, setSideTab] = useState<SideTab | null>('chat');
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [buttonControlsOpen, setButtonControlsOpen] = useState(false);
  const [ringMuted, setRingMuted] = useState(false);
  const [buttonPrefs, setButtonPrefs] = useState<RoomButtonPrefs>(() =>
    loadRoomButtonPrefs('student')
  );
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const lastSeenMsgCountRef = useRef(0);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [endReasonInput, setEndReasonInput] = useState('');

  const [elapsedSec, setElapsedSec] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Independent Voice Message recorder state
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const voiceMediaRecRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);

  // Elapsed timer ticker
  useEffect(() => {
    if (!open || !session) return;
    const isEnded = session.status === 'ENDED' || session.status === 'CANCELLED';
    if (isEnded) return;
    const startMs = new Date(
      session.startedAt || session.assignedAt || session.requestedAt
    ).getTime();
    const update = () => {
      const now = Date.now();
      setElapsedSec(Math.max(0, Math.floor((now - startMs) / 1000)));
    };
    update();
    const t = window.setInterval(update, 1000);
    return () => window.clearInterval(t);
  }, [open, session]);

  // Reset modal-only transient states when opening a different session
  useEffect(() => {
    if (!open) return;
    setConfirmEndOpen(false);
    setButtonControlsOpen(false);
    setEndReasonInput('');
    setUnreadChatCount(0);
    lastSeenMsgCountRef.current = messages.length;
  }, [open, sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track unread chat count & auto-scroll chat list
  useEffect(() => {
    const viewingChat = sideTab === 'chat';
    if (messages.length > lastSeenMsgCountRef.current) {
      if (viewingChat) {
        lastSeenMsgCountRef.current = messages.length;
        setUnreadChatCount(0);
      } else {
        setUnreadChatCount((prev) => prev + (messages.length - lastSeenMsgCountRef.current));
        lastSeenMsgCountRef.current = messages.length;
      }
    }
    if (viewingChat) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, sideTab]);

  // Sync saved per-user button preferences when viewerRole resolves
  useEffect(() => {
    const loaded = loadRoomButtonPrefs(viewerRole);
    setButtonPrefs(loaded);
    setSideTab((prev) => {
      if (
        prev &&
        ((prev === 'chat' && loaded.chat) ||
          (prev === 'files' && loaded.file_sharing) ||
          (prev === 'events' && loaded.events))
      ) {
        return prev;
      }
      if (loaded.chat) return 'chat';
      if (loaded.file_sharing) return 'files';
      if (loaded.events) return 'events';
      return null;
    });
  }, [viewerRole]);

  const screenEntries = useMemo(
    () => remoteMediaEntries.filter((e) => e.isScreen),
    [remoteMediaEntries]
  );
  const cameraEntries = useMemo(
    () => remoteMediaEntries.filter((e) => !e.isScreen),
    [remoteMediaEntries]
  );

  const sessionEnded =
    session?.status === 'ENDED' || session?.status === 'CANCELLED' || session?.status === 'FAILED';

  const stopVoiceMessageCleanup = useCallback(() => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceMediaRecRef.current && voiceMediaRecRef.current.state !== 'inactive') {
      try {
        voiceMediaRecRef.current.stop();
      } catch {
        // Ignore stop error
      }
    }
    voiceMediaRecRef.current = null;
    if (voiceStreamRef.current) {
      voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
    }
    voiceChunksRef.current = [];
    setVoiceRecording(false);
    setVoiceSeconds(0);
  }, []);

  useEffect(() => {
    if (!open || sessionEnded) {
      stopVoiceMessageCleanup();
    }
    return () => {
      stopVoiceMessageCleanup();
    };
  }, [open, sessionEnded, stopVoiceMessageCleanup]);

  const getFirstEnabledSideTab = useCallback((prefs: RoomButtonPrefs): SideTab | null => {
    if (prefs.chat) return 'chat';
    if (prefs.file_sharing) return 'files';
    if (prefs.events) return 'events';
    return null;
  }, []);

  const enabledToolbarCount = useMemo(() => {
    const keys: RoomButtonKey[] = [
      'video',
      'audio',
      'screen_share',
      'file_sharing',
      'voice_message',
    ];
    return keys.filter((k) => buttonPrefs[k]).length;
  }, [buttonPrefs]);

  const activeRemotePartners = useMemo(() => {
    const list: Array<{ peerId: string; role: 'student' | 'officer'; displayName: string }> = [];
    const seenRoles = new Set<string>();
    const addPeer = (p: { peerId: string; role: string; displayName: string }) => {
      if (p.role === 'admin_monitor' || p.role === 'viewer_monitor') return;
      if (myPeerId && p.peerId === myPeerId) return;
      if (p.role === viewerRole) return;
      const key = `${p.role}:${p.displayName}`;
      if (seenRoles.has(key)) return;
      seenRoles.add(key);
      list.push({
        peerId: p.peerId,
        role: p.role === 'student' ? 'student' : 'officer',
        displayName: p.displayName,
      });
    };
    for (const p of livekitRemotePeers) addPeer(p);
    for (const p of connectedPeers) addPeer(p);
    return list;
  }, [connectedPeers, livekitRemotePeers, myPeerId, viewerRole]);

  const hasActiveCallMedia = cameraEnabled || micEnabled || screenShareEnabled;
  const isOutgoingRinging = Boolean(
    open &&
      !loading &&
      !sessionEnded &&
      !isMonitor &&
      hasActiveCallMedia &&
      activeRemotePartners.length === 0
  );

  // Soft Web Audio ringback cadence while calling & waiting for remote peer to answer
  useEffect(() => {
    if (!isOutgoingRinging || ringMuted) return;
    playSoftRingPulse('outgoing');
    const timer = window.setInterval(() => {
      playSoftRingPulse('outgoing');
    }, 3200);
    return () => {
      window.clearInterval(timer);
    };
  }, [isOutgoingRinging, ringMuted]);

  if (!open || !sessionId) return null;

  const sessionStateInfo = formatSessionState(session?.status);

  const isSideTabEnabled = (tab: SideTab, prefs: RoomButtonPrefs = buttonPrefs): boolean => {
    if (tab === 'chat') return prefs.chat;
    if (tab === 'files') return prefs.file_sharing;
    return prefs.events;
  };

  const switchSideTab = (next: SideTab) => {
    if (!isSideTabEnabled(next)) return;
    setSideTab(next);
    setMobilePanelOpen(true);
    if (next === 'chat') {
      setUnreadChatCount(0);
      lastSeenMsgCountRef.current = messages.length;
    }
  };

  const toggleToolbarFilesTab = () => {
    if (!buttonPrefs.file_sharing) return;
    if (sideTab === 'files') {
      const fallback = buttonPrefs.chat ? 'chat' : null;
      setSideTab(fallback);
      setMobilePanelOpen(false);
      return;
    }
    switchSideTab('files');
  };

  const handleCloseWindow = () => {
    stopVoiceMessageCleanup();
    stopAllMedia();
    onClose();
  };

  const toggleVoiceMessage = async () => {
    if (isMonitor || sessionEnded || voiceTranscribing) return;

    if (voiceRecording) {
      if (voiceTimerRef.current !== null) {
        window.clearInterval(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      if (voiceMediaRecRef.current && voiceMediaRecRef.current.state !== 'inactive') {
        try {
          voiceMediaRecRef.current.stop();
        } catch {
          stopVoiceMessageCleanup();
        }
      } else {
        stopVoiceMessageCleanup();
      }
      setVoiceRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('এই ব্রাউজারে Voice Message রেকর্ডিং সমর্থিত নয়।');
      return;
    }

    setError(null);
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
      voiceMediaRecRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
        voiceChunksRef.current = [];
        if (voiceStreamRef.current) {
          voiceStreamRef.current.getTracks().forEach((t) => t.stop());
          voiceStreamRef.current = null;
        }
        voiceMediaRecRef.current = null;
        setVoiceSeconds(0);

        if (blob.size < 250) {
          setError('ভয়েস মেসেজ রেকর্ড খুব ছোট ছিল—অনুগ্রহ করে অন্তত ১ সেকেন্ড কথা বলে থামান।');
          return;
        }

        setVoiceTranscribing(true);
        void (async () => {
          try {
            const base64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const res = String(reader.result || '');
                const idx = res.indexOf(',');
                resolve(idx >= 0 ? res.slice(idx + 1) : res);
              };
              reader.onerror = () => reject(new Error('Audio read failed'));
              reader.readAsDataURL(blob);
            });
            const result = await api.transcribeVoiceTyping({
              audioBase64: base64,
              mimeType,
              language: 'bn',
            });
            const spoken = result.text?.trim();
            if (spoken) {
              await sendChatMessage(`🎙️ ${spoken}`);
              switchSideTab('chat');
            } else {
              setError('ভয়েস মেসেজে কোনো কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।');
            }
          } catch (err) {
            setError(
              err instanceof Error ? err.message : 'Voice message পাঠানো যায়নি। আবার চেষ্টা করুন।'
            );
          } finally {
            setVoiceTranscribing(false);
          }
        })();
      };

      recorder.start(250);
      setVoiceRecording(true);
      setVoiceSeconds(0);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((s) => s + 1);
      }, 1000);
    } catch {
      stopVoiceMessageCleanup();
      setError('Voice Message রেকর্ড করতে মাইক্রোফোন অনুমতি দিন।');
    }
  };

  const handleSendChat = async () => {
    const text = chatInput.trim();
    if (!text || isMonitor || sessionEnded || sendingChat) return;
    setSendingChat(true);
    setChatInput('');
    try {
      await sendChatMessage(text);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSendingChat(false);
    }
  };

  const handleFileUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || isMonitor || sessionEnded) return;
    const file = fileList[0];
    setUploadingFile(true);
    setError(null);
    try {
      await api.uploadLiveSupportFile(
        sessionId,
        file,
        viewerRole === 'officer' ? 'officer' : undefined
      );
      setSideTab('files');
      setMobilePanelOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRevokeFile = async (fileId: string) => {
    setError(null);
    try {
      await api.revokeLiveSupportFile(sessionId, fileId, asRole);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke file.');
    }
  };

  const handleConfirmedEndOrForceEnd = async () => {
    setEndingSession(true);
    setError(null);
    try {
      const reason = endReasonInput.trim();
      if (viewerRole === 'admin_monitor') {
        const res = await api.forceEndAdminLiveSession(
          sessionId,
          reason || 'Force ended by administrator.'
        );
        setSession(res.session);
      } else {
        const res = await api.endLiveSupportSession(
          sessionId,
          reason || undefined,
          asRole
        );
        setSession(res.session);
      }
      stopAllMedia();
      setConfirmEndOpen(false);
      setEndReasonInput('');
      onSessionUpdated?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end session.');
    } finally {
      setEndingSession(false);
    }
  };

  const handleToggleButtonPref = (key: RoomButtonKey) => {
    const nextVal = !buttonPrefs[key];
    const nextPrefs: RoomButtonPrefs = { ...buttonPrefs, [key]: nextVal };
    setButtonPrefs(nextPrefs);
    saveRoomButtonPrefs(viewerRole, nextPrefs);

    if (!nextVal) {
      if (key === 'video' && cameraEnabled && mediaBusy !== 'camera') {
        void toggleCamera();
      } else if (key === 'audio' && micEnabled && mediaBusy !== 'mic') {
        void toggleMicrophone();
      } else if (key === 'screen_share' && screenShareEnabled && mediaBusy !== 'screen') {
        void toggleScreenShare();
      } else if (key === 'voice_message' && voiceRecording) {
        stopVoiceMessageCleanup();
      } else if (key === 'file_sharing' && sideTab === 'files') {
        setSideTab(getFirstEnabledSideTab(nextPrefs));
      } else if (key === 'chat' && sideTab === 'chat') {
        setSideTab(getFirstEnabledSideTab(nextPrefs));
      } else if (key === 'events' && sideTab === 'events') {
        setSideTab(getFirstEnabledSideTab(nextPrefs));
      }
    } else if (sideTab === null) {
      if (key === 'chat') setSideTab('chat');
      else if (key === 'file_sharing') setSideTab('files');
      else if (key === 'events') setSideTab('events');
    }
  };

  const handleSetAllButtonPrefs = (enabled: boolean) => {
    const nextPrefs: RoomButtonPrefs = {
      video: enabled,
      audio: enabled,
      screen_share: enabled,
      file_sharing: enabled,
      voice_message: enabled,
      chat: enabled,
      events: enabled,
    };
    setButtonPrefs(nextPrefs);
    saveRoomButtonPrefs(viewerRole, nextPrefs);

    if (!enabled) {
      if (cameraEnabled && mediaBusy !== 'camera') void toggleCamera();
      if (micEnabled && mediaBusy !== 'mic') void toggleMicrophone();
      if (screenShareEnabled && mediaBusy !== 'screen') void toggleScreenShare();
      if (voiceRecording) stopVoiceMessageCleanup();
      setSideTab(null);
    } else if (sideTab === null) {
      setSideTab('chat');
    }
  };

  const hasAnyMediaTiles =
    Boolean(localCameraStream) ||
    Boolean(localScreenStream) ||
    remoteMediaEntries.length > 0 ||
    activeRemotePartners.length > 0 ||
    hasActiveCallMedia;

  const remoteTargetName =
    activeRemotePartners[0]?.displayName ||
    (viewerRole === 'student'
      ? session?.assignedOfficerName || 'Support Officer'
      : session?.studentLabel || 'Student');

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-0 sm:p-3 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="live-room-modal-title"
        className="flex h-[100dvh] sm:h-[92vh] w-full max-w-7xl flex-col overflow-hidden sm:rounded-xl border-0 sm:border sm:border-slate-800 bg-white dark:bg-[#0B0F17]"
      >
        {/* Top Room Header */}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2.5 sm:px-5 sm:py-3 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                sessionEnded
                  ? 'bg-slate-400'
                  : wsConnected
                    ? 'bg-emerald-500'
                    : 'bg-amber-500 animate-pulse'
              }`}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <h2
                  id="live-room-modal-title"
                  className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  {isMonitor
                    ? viewerRole === 'admin_monitor'
                      ? 'Admin Live Monitor'
                      : 'Read-Only Monitor'
                    : 'Live Support Room'}
                </h2>
                {session && (
                  <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                    {session.sessionCode}
                  </span>
                )}
                <span className="hidden sm:inline text-slate-300 dark:text-slate-700">·</span>
                <span className={`hidden sm:inline text-xs font-medium ${sessionStateInfo.textClass}`}>
                  {sessionStateInfo.label}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="truncate max-w-[200px] sm:max-w-xs">
                  {session?.studentLabel || 'Loading...'}
                </span>
                <span>·</span>
                <span>
                  {session?.assignedOfficerName
                    ? `Officer: ${session.assignedOfficerName}`
                    : 'Waiting for officer'}
                </span>
                <span>·</span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {formatDuration(elapsedSec)}
                </span>
                <span className="hidden md:inline">·</span>
                <span className="hidden md:inline">
                  {mediaProvider === 'livekit' ? 'LiveKit SFU' : 'WebRTC P2P'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Mobile Side-Panel Toggle */}
            <button
              type="button"
              onClick={() => setMobilePanelOpen((v) => !v)}
              className="hb-btn-anim relative inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/90 px-2.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 lg:hidden whitespace-nowrap shrink-0 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-200 dark:hover:bg-indigo-900/60"
            >
              {mobilePanelOpen ? (
                <>
                  <PanelRightClose className="h-3.5 w-3.5" />
                  <span>ভিডিও দেখুন</span>
                </>
              ) : (
                <>
                  <PanelRightOpen className="h-3.5 w-3.5" />
                  <span>চ্যাট ও টুলস</span>
                  {unreadChatCount > 0 && (
                    <span className="rounded bg-teal-600 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                      {unreadChatCount}
                    </span>
                  )}
                </>
              )}
            </button>

            {/* Per-Button ON/OFF Control Manager Trigger */}
            <button
              type="button"
              onClick={() => setButtonControlsOpen((v) => !v)}
              aria-expanded={buttonControlsOpen}
              className={`hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                buttonControlsOpen
                  ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                  : 'border-sky-200 bg-sky-50/90 text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-200 dark:hover:bg-sky-900/60'
              }`}
              title="যার যার ইচ্ছামতো প্রতিটি বাটন চালু বা বন্ধ করুন"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">বাটন কন্ট্রোল</span>
              {!isMonitor && (
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${buttonControlsOpen ? 'bg-white/20 text-white' : 'bg-sky-200/80 text-sky-900 dark:bg-sky-900 dark:text-sky-200'}`}>
                  {enabledToolbarCount}/5
                </span>
              )}
            </button>

            {!sessionEnded && viewerRole !== 'viewer_monitor' && (
              <button
                type="button"
                disabled={endingSession}
                onClick={() => {
                  setEndReasonInput('');
                  setConfirmEndOpen(true);
                }}
                className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-3 text-xs font-semibold text-white shadow-sm hover:from-rose-500 hover:to-red-500 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                <span>
                  {viewerRole === 'admin_monitor'
                    ? 'Force End'
                    : session?.status === 'REQUESTED' && viewerRole === 'student'
                      ? 'Cancel Request'
                      : 'End Support'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCloseWindow}
              className="hb-btn-anim inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
              title="Minimize / Close room window"
              aria-label="Close room window"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Per-Button ON/OFF Control Panel */}
        {buttonControlsOpen && (
          <div className="border-b border-slate-200 bg-slate-50/95 px-3.5 py-3 sm:px-5 dark:border-slate-800 dark:bg-slate-900/95">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  বাটন চালু / বন্ধ কন্ট্রোল (যার যার ইচ্ছামতো প্রতিটি বাটন অন/অফ করুন)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSetAllButtonPrefs(true)}
                  className="hb-btn-anim inline-flex h-7 items-center rounded-md border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
                >
                  সব চালু করুন
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAllButtonPrefs(false)}
                  className="hb-btn-anim inline-flex h-7 items-center rounded-md border border-slate-200 bg-slate-100 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  সব বন্ধ করুন
                </button>
                <button
                  type="button"
                  onClick={() => setButtonControlsOpen(false)}
                  aria-label="Close button controls"
                  className="hb-btn-anim inline-flex h-7 w-7 items-center justify-center rounded-md border border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  !isMonitor && {
                    key: 'video' as RoomButtonKey,
                    label: 'Video Call',
                    icon: Video,
                  },
                  !isMonitor && {
                    key: 'audio' as RoomButtonKey,
                    label: 'Audio Call',
                    icon: Mic,
                  },
                  !isMonitor && {
                    key: 'screen_share' as RoomButtonKey,
                    label: 'Screen Share',
                    icon: Monitor,
                  },
                  {
                    key: 'file_sharing' as RoomButtonKey,
                    label: 'File Sharing',
                    icon: FileUp,
                  },
                  !isMonitor && {
                    key: 'voice_message' as RoomButtonKey,
                    label: 'Voice Message',
                    icon: AudioLines,
                  },
                  {
                    key: 'chat' as RoomButtonKey,
                    label: 'Chat',
                    icon: MessageSquare,
                  },
                  {
                    key: 'events' as RoomButtonKey,
                    label: 'Log',
                    icon: History,
                  },
                ].filter(Boolean) as Array<{
                  key: RoomButtonKey;
                  label: string;
                  icon: typeof Video;
                }>
              ).map((item) => {
                const Icon = item.icon;
                const enabled = buttonPrefs[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() => handleToggleButtonPref(item.key)}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                      enabled
                        ? 'border-emerald-300 bg-white text-slate-900 hover:bg-emerald-50/40 dark:border-emerald-800/70 dark:bg-slate-950 dark:text-slate-100'
                        : 'border-slate-200 bg-slate-100/80 text-slate-500 hover:bg-slate-200/70 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 font-medium">
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                        enabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-300 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {enabled ? 'চালু' : 'বন্ধ'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Error / Media Policy Banner */}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {mediaPolicyBlocked && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-teal-700 px-2.5 text-[11px] font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
                >
                  নতুন ট্যাবে খুলুন
                </a>
              )}
              <button
                type="button"
                onClick={() => setError(null)}
                className="rounded p-1 hover:bg-red-100 dark:hover:bg-red-900/40"
                aria-label="Dismiss error"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Main Workspace Split: Stage (Left) + Tools (Right) */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Left: Video / Screen Stage & Media Controls */}
          <div
            className={`${
              mobilePanelOpen ? 'hidden lg:flex' : 'flex'
            } min-h-0 flex-1 flex-col bg-slate-950`}
          >
            <div className="flex-1 overflow-y-auto p-3 sm:p-4">
              {loading ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="h-6 w-6 animate-spin text-teal-400" />
                  <span>Live Support Room কানেক্ট হচ্ছে...</span>
                </div>
              ) : sessionEnded ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center p-6">
                  <PhoneOff className="mb-3 h-10 w-10 text-slate-500" />
                  <h3 className="text-sm font-semibold text-slate-200">
                    এই সেশনটি সমাপ্ত হয়েছে
                  </h3>
                  <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-400">
                    অডিও, ভিডিও ও স্ক্রিন শেয়ার সংযোগ বন্ধ করা হয়েছে। ডান পাশের
                    প্যানেল থেকে চ্যাট, ফাইল এবং অডিট লগ দেখতে পারেন।
                  </p>
                </div>
              ) : !hasAnyMediaTiles ? (
                <div className="flex h-full min-h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/50 p-6 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-teal-400">
                    <Video className="h-6 w-6" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {session?.status === 'REQUESTED'
                      ? 'সাপোর্ট অফিসারের জন্য অপেক্ষা করা হচ্ছে'
                      : 'অডিও, ভিডিও বা স্ক্রিন শেয়ার শুরু করতে প্রস্তুত'}
                  </h3>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                    {isMonitor
                      ? 'অংশগ্রহণকারীরা ভিডিও বা স্ক্রিন শেয়ার চালু করলে এখানে লাইভ দেখা যাবে।'
                      : 'নিচের বাটনগুলো থেকে Microphone, Camera অথবা Share Screen চালু করুন। চ্যাট ও ফাইল শেয়ার ডান পাশের প্যানেলে চালু আছে।'}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-300">
                    <span className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 tabular-nums">
                      রুমের সদস্য: {Math.max(1, connectedPeers.length)}
                    </span>
                    <span className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1">
                      {mediaProvider === 'livekit' ? 'LiveKit SFU Ready' : 'WebRTC P2P Ready'}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Outgoing Call / Ringing Bar */}
                  {!isMonitor && hasActiveCallMedia && activeRemotePartners.length === 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-800/70 bg-teal-950/50 px-3.5 py-2 text-xs text-teal-100">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="relative flex h-2.5 w-2.5 shrink-0">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
                        </span>
                        <span className="truncate font-medium">
                          {remoteTargetName}-কে কল যাচ্ছে (Ringing)... রিসিভ করার অপেক্ষায়
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRingMuted((m) => !m)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-teal-700 bg-slate-900/80 px-2.5 text-[11px] font-medium text-teal-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        {ringMuted ? (
                          <>
                            <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                            <span>রিং মিউট</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                            <span>রিং বাজছে</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {/* Spotlight Screen Share Tiles */}
                  {(localScreenStream || screenEntries.length > 0) && (
                    <div className="grid gap-3 grid-cols-1">
                      {localScreenStream && (
                        <VideoStreamTile
                          stream={localScreenStream}
                          label="আপনার শেয়ার করা স্ক্রিন (You)"
                          isLocal
                          isScreen
                          spotlight
                        />
                      )}
                      {screenEntries.map((entry) => (
                        <VideoStreamTile
                          key={`${entry.peerId}-screen`}
                          stream={entry.stream}
                          label={entry.displayName}
                          isScreen
                          spotlight
                        />
                      ))}
                    </div>
                  )}

                  {/* Two-Sided Video Call Stage: Left = You (Local), Right = Other Side (Remote / Ringing) */}
                  {(localCameraStream ||
                    cameraEntries.length > 0 ||
                    activeRemotePartners.length > 0 ||
                    cameraEnabled ||
                    micEnabled) && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {/* Side 1: Local Participant (You) */}
                      {localCameraStream ? (
                        <VideoStreamTile
                          stream={localCameraStream}
                          label={
                            viewerRole === 'officer'
                              ? 'আপনি (Support Officer)'
                              : viewerRole === 'student'
                                ? 'আপনি (Student)'
                                : 'আপনি'
                          }
                          isLocal
                        />
                      ) : (
                        <div className="relative flex aspect-video w-full flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-center">
                          <div className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-slate-300">
                            <UserRound className="h-6 w-6" />
                          </div>
                          <div className="text-xs font-semibold text-slate-100">
                            {viewerRole === 'officer'
                              ? 'আপনি (Support Officer)'
                              : viewerRole === 'student'
                                ? 'আপনি (Student)'
                                : 'আপনি'}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-400">
                            আপনার ক্যামেরা ও অডিও বন্ধ আছে
                          </div>
                        </div>
                      )}

                      {/* Side 2: Remote Participant(s) or Outgoing Ringing / Waiting Tile */}
                      {cameraEntries.length > 0 ? (
                        cameraEntries.map((entry) => (
                          <VideoStreamTile
                            key={`${entry.peerId}-${entry.isScreen ? 'screen' : 'cam'}`}
                            stream={entry.stream}
                            label={entry.displayName}
                            isScreen={entry.isScreen}
                          />
                        ))
                      ) : (
                        <div className="relative flex aspect-video w-full flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900/85 p-5 text-center">
                          {activeRemotePartners.length === 0 ? (
                            <>
                              <div className="relative mb-3 flex h-14 w-14 items-center justify-center">
                                {hasActiveCallMedia && (
                                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/35" />
                                )}
                                <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-950/70 text-emerald-300">
                                  <PhoneCall className="h-6 w-6" />
                                </div>
                              </div>
                              <span className="mb-1.5 inline-flex items-center gap-1.5 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                                {hasActiveCallMedia ? 'কল যাচ্ছে · Ringing...' : 'অপর পক্ষের অপেক্ষায়'}
                              </span>
                              <div className="text-xs font-semibold text-slate-100">
                                {remoteTargetName}
                              </div>
                              <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-slate-400">
                                {viewerRole === 'student'
                                  ? 'অফিসার কল রিসিভ করে ক্যামেরা চালু করলে এখানেই তাঁকে সরাসরি দেখা যাবে।'
                                  : 'স্টুডেন্ট রুমে যুক্ত হয়ে ক্যামেরা চালু করলে এখানে সরাসরি দেখা যাবে।'}
                              </p>
                            </>
                          ) : (
                            <>
                              <div className="mb-2.5 flex h-13 w-13 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-950/60 text-emerald-300">
                                <UserRound className="h-6 w-6" />
                              </div>
                              <span className="mb-1.5 inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                                রুমে সংযুক্ত আছেন
                              </span>
                              <div className="text-xs font-semibold text-slate-100">
                                {remoteTargetName}
                              </div>
                              <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-slate-400">
                                অপর প্রান্তের ক্যামেরা ও মাইক্রোফোন এখনও বন্ধ আছে — চালু করলেই এখানে
                                সরাসরি দেখা যাবে।
                              </p>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Bottom Control Dock */}
            <div className="border-t border-slate-800 bg-slate-900 px-3 py-2.5 sm:px-4">
              {isMonitor ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                  <div className="flex items-center gap-2">
                    <Eye className="h-4 w-4 text-teal-400" />
                    <span>
                      {viewerRole === 'admin_monitor'
                        ? 'Admin Monitor Mode · আপনি লাইভ স্ট্রিম, চ্যাট ও ফাইল আদান-প্রদান পর্যবেক্ষণ করছেন।'
                        : 'Read-Only Viewer Mode · শুধুমাত্র পর্যবেক্ষণের অনুমতি রয়েছে।'}
                    </span>
                  </div>
                  <span className="text-[11px] tabular-nums text-slate-400">
                    Connected peers: {connectedPeers.length}
                  </span>
                </div>
              ) : (
                <div
                  role="toolbar"
                  aria-label="Live support controls"
                  className="flex snap-x flex-row flex-nowrap items-center justify-start gap-1.5 overflow-x-auto pb-1 xl:justify-between xl:gap-2 xl:pb-0.5"
                >
                  {/* 1. Video Call */}
                  <button
                    type="button"
                    disabled={loading || !buttonPrefs.video || sessionEnded || mediaBusy === 'camera'}
                    aria-pressed={cameraEnabled}
                    title={
                      !buttonPrefs.video
                        ? 'Video Call বন্ধ রাখা হয়েছে (বাটন কন্ট্রোল থেকে চালু করুন)'
                        : cameraEnabled
                          ? 'Video Call বন্ধ করতে ক্লিক করুন'
                          : 'Video Call চালু করতে ক্লিক করুন'
                    }
                    onClick={() => void toggleCamera()}
                    className={`hb-btn-anim inline-flex h-10 snap-start items-center gap-1.5 rounded-lg border px-2 sm:px-2.5 xl:px-3 text-[11px] xl:text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 ${
                      !buttonPrefs.video
                        ? 'border-slate-700 bg-slate-900 text-slate-400'
                        : cameraEnabled
                          ? 'border-blue-400 bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm hover:from-blue-500 hover:to-indigo-500'
                          : 'border-blue-800/70 bg-blue-950/60 text-blue-200 hover:bg-blue-900/70'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        !buttonPrefs.video
                          ? 'bg-slate-600'
                          : cameraEnabled
                            ? 'bg-white'
                            : 'bg-blue-400'
                      }`}
                    />
                    {mediaBusy === 'camera' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : cameraEnabled ? (
                      <Video className="h-4 w-4 shrink-0" />
                    ) : (
                      <VideoOff className="h-4 w-4 shrink-0" />
                    )}
                    <span>Video Call{!buttonPrefs.video ? ' (বন্ধ)' : ''}</span>
                  </button>

                  {/* 2. Audio Call */}
                  <button
                    type="button"
                    disabled={loading || !buttonPrefs.audio || sessionEnded || mediaBusy === 'mic'}
                    aria-pressed={micEnabled}
                    title={
                      !buttonPrefs.audio
                        ? 'Audio Call বন্ধ রাখা হয়েছে (বাটন কন্ট্রোল থেকে চালু করুন)'
                        : micEnabled
                          ? 'Audio Call বন্ধ করতে ক্লিক করুন'
                          : 'Audio Call চালু করতে ক্লিক করুন'
                    }
                    onClick={() => void toggleMicrophone()}
                    className={`hb-btn-anim inline-flex h-10 snap-start items-center gap-1.5 rounded-lg border px-2 sm:px-2.5 xl:px-3 text-[11px] xl:text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 ${
                      !buttonPrefs.audio
                        ? 'border-slate-700 bg-slate-900 text-slate-400'
                        : micEnabled
                          ? 'border-emerald-400 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm hover:from-emerald-500 hover:to-teal-500'
                          : 'border-emerald-800/70 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/70'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        !buttonPrefs.audio
                          ? 'bg-slate-600'
                          : micEnabled
                            ? 'bg-white'
                            : 'bg-emerald-400'
                      }`}
                    />
                    {mediaBusy === 'mic' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : micEnabled ? (
                      <Mic className="h-4 w-4 shrink-0" />
                    ) : (
                      <MicOff className="h-4 w-4 shrink-0" />
                    )}
                    <span>Audio Call{!buttonPrefs.audio ? ' (বন্ধ)' : ''}</span>
                  </button>

                  {/* 3. Screen Share */}
                  <button
                    type="button"
                    disabled={
                      loading || !buttonPrefs.screen_share || sessionEnded || mediaBusy === 'screen'
                    }
                    aria-pressed={screenShareEnabled}
                    title={
                      !buttonPrefs.screen_share
                        ? 'Screen Share বন্ধ রাখা হয়েছে (বাটন কন্ট্রোল থেকে চালু করুন)'
                        : screenShareEnabled
                          ? 'Screen Share বন্ধ করতে ক্লিক করুন'
                          : 'Screen Share চালু করতে ক্লিক করুন'
                    }
                    onClick={() => void toggleScreenShare()}
                    className={`hb-btn-anim inline-flex h-10 snap-start items-center gap-1.5 rounded-lg border px-2 sm:px-2.5 xl:px-3 text-[11px] xl:text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 ${
                      !buttonPrefs.screen_share
                        ? 'border-slate-700 bg-slate-900 text-slate-400'
                        : screenShareEnabled
                          ? 'border-purple-400 bg-gradient-to-r from-purple-600 to-violet-600 text-white shadow-sm hover:from-purple-500 hover:to-violet-500'
                          : 'border-purple-800/70 bg-purple-950/60 text-purple-200 hover:bg-purple-900/70'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        !buttonPrefs.screen_share
                          ? 'bg-slate-600'
                          : screenShareEnabled
                            ? 'bg-white'
                            : 'bg-purple-400'
                      }`}
                    />
                    {mediaBusy === 'screen' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : screenShareEnabled ? (
                      <MonitorOff className="h-4 w-4 shrink-0" />
                    ) : (
                      <Monitor className="h-4 w-4 shrink-0" />
                    )}
                    <span>Screen Share{!buttonPrefs.screen_share ? ' (বন্ধ)' : ''}</span>
                  </button>

                  {/* 4. File Sharing */}
                  <button
                    type="button"
                    disabled={!buttonPrefs.file_sharing}
                    aria-pressed={sideTab === 'files'}
                    title={
                      !buttonPrefs.file_sharing
                        ? 'File Sharing বন্ধ রাখা হয়েছে (বাটন কন্ট্রোল থেকে চালু করুন)'
                        : sideTab === 'files'
                          ? 'File Sharing প্যানেল বন্ধ করতে ক্লিক করুন'
                          : 'File Sharing প্যানেল চালু করতে ক্লিক করুন'
                    }
                    onClick={toggleToolbarFilesTab}
                    className={`hb-btn-anim inline-flex h-10 snap-start items-center gap-1.5 rounded-lg border px-2 sm:px-2.5 xl:px-3 text-[11px] xl:text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 ${
                      !buttonPrefs.file_sharing
                        ? 'border-slate-700 bg-slate-900 text-slate-400'
                        : sideTab === 'files'
                          ? 'border-amber-400 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-sm hover:from-amber-400 hover:to-orange-400'
                          : 'border-amber-800/70 bg-amber-950/60 text-amber-200 hover:bg-amber-900/70'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        !buttonPrefs.file_sharing
                          ? 'bg-slate-600'
                          : sideTab === 'files'
                            ? 'bg-white'
                            : 'bg-amber-400'
                      }`}
                    />
                    <FileUp className="h-4 w-4 shrink-0" />
                    <span>
                      File Sharing
                      {!buttonPrefs.file_sharing
                        ? ' (বন্ধ)'
                        : files.length > 0
                          ? ` (${files.length})`
                          : ''}
                    </span>
                  </button>

                  {/* 5. Voice Message */}
                  <button
                    type="button"
                    disabled={!buttonPrefs.voice_message || sessionEnded || voiceTranscribing}
                    aria-pressed={voiceRecording}
                    title={
                      !buttonPrefs.voice_message
                        ? 'Voice Message বন্ধ রাখা হয়েছে (বাটন কন্ট্রোল থেকে চালু করুন)'
                        : voiceRecording
                          ? 'Voice Message থামিয়ে পাঠাতে ক্লিক করুন'
                          : 'Voice Message রেকর্ড শুরু করতে ক্লিক করুন'
                    }
                    onClick={() => void toggleVoiceMessage()}
                    className={`hb-btn-anim inline-flex h-10 items-center gap-1.5 rounded-lg border px-2.5 xl:px-3 text-[11px] xl:text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 ${
                      !buttonPrefs.voice_message
                        ? 'border-slate-700 bg-slate-900 text-slate-400'
                        : voiceRecording
                          ? 'border-rose-400 bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-sm hover:from-rose-500 hover:to-red-500'
                          : voiceTranscribing
                            ? 'border-amber-400 bg-gradient-to-r from-amber-500 to-orange-500 text-white'
                            : 'border-cyan-800/70 bg-cyan-950/60 text-cyan-200 hover:bg-cyan-900/70'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        !buttonPrefs.voice_message
                          ? 'bg-slate-600'
                          : voiceRecording
                            ? 'bg-white animate-pulse'
                            : 'bg-slate-500'
                      }`}
                    />
                    {voiceTranscribing ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : voiceRecording ? (
                      <Square className="h-3.5 w-3.5 shrink-0 fill-current" />
                    ) : (
                      <AudioLines className="h-4 w-4 shrink-0" />
                    )}
                    <span>
                      {!buttonPrefs.voice_message
                        ? 'Voice Message (বন্ধ)'
                        : voiceTranscribing
                          ? 'Sending Voice...'
                          : voiceRecording
                            ? `Voice ${formatDuration(voiceSeconds)}`
                            : 'Voice Message'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Panel: Chat / Files / Audit Log */}
          <aside
            className={`${
              mobilePanelOpen ? 'flex flex-1' : 'hidden lg:flex'
            } min-h-0 w-full flex-col border-t lg:border-t-0 lg:border-l border-slate-200 bg-white lg:w-[330px] xl:w-[375px] dark:border-slate-800 dark:bg-[#111827]`}
          >
            {/* Sidebar Navigation Tabs */}
            <div
              role="tablist"
              aria-label="Room tools"
              className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800"
            >
              {[
                {
                  id: 'chat' as SideTab,
                  label: 'Chat',
                  icon: MessageSquare,
                  badge: unreadChatCount > 0 ? unreadChatCount : undefined,
                  enabled: buttonPrefs.chat,
                },
                {
                  id: 'files' as SideTab,
                  label: `Files (${files.length})`,
                  icon: FileUp,
                  enabled: buttonPrefs.file_sharing,
                },
                {
                  id: 'events' as SideTab,
                  label: 'Log',
                  icon: History,
                  enabled: buttonPrefs.events,
                },
              ].map((t) => {
                const Icon = t.icon;
                const active = sideTab === t.id && t.enabled;
                return (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={active}
                    disabled={!t.enabled}
                    type="button"
                    onClick={() => switchSideTab(t.id)}
                    className={`flex h-11 items-center justify-center gap-1.5 border-b-2 px-2 text-xs font-medium transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 ${
                      active
                        ? 'border-teal-600 text-teal-700 bg-teal-50/50 dark:border-teal-400 dark:text-teal-300 dark:bg-teal-950/20'
                        : 'border-transparent text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.label}</span>
                    {typeof t.badge === 'number' && t.badge > 0 && t.enabled && (
                      <span className="rounded bg-teal-600 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                        {t.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Tab Content */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
              {sideTab === null && (
                <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 text-center px-4">
                  <SlidersHorizontal className="h-7 w-7 text-slate-400" />
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      টুল প্যানেল বর্তমানে বন্ধ আছে
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      উপরের &ldquo;বাটন কন্ট্রোল&rdquo; থেকে Chat, Files বা Log চালু করুন।
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setButtonControlsOpen(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800 dark:bg-teal-600"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>বাটন কন্ট্রোল খুলুন</span>
                  </button>
                </div>
              )}
              {/* CHAT TAB */}
              {sideTab === 'chat' && (
                <div className="flex h-full flex-col">
                  <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
                    {messages.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                        লাইভ সাপোর্ট কথোপকথন এখানে শুরু হবে।
                      </div>
                    ) : (
                      messages.map((m) => {
                        const isStaff = m.senderRole === 'officer' || m.senderRole === 'admin';
                        return (
                          <div
                            key={m.id}
                            className={`rounded-lg px-3 py-2 text-xs ${
                              isStaff
                                ? 'bg-teal-50 text-slate-900 dark:bg-teal-950/40 dark:text-slate-100'
                                : 'bg-slate-100 text-slate-900 dark:bg-slate-800/80 dark:text-slate-100'
                            }`}
                          >
                            <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="font-semibold text-slate-700 dark:text-slate-300">
                                {m.senderName}
                              </span>
                              <span className="tabular-nums">
                                {new Date(m.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap break-words leading-relaxed">
                              {m.content}
                            </p>
                          </div>
                        );
                      })
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {!isMonitor && !sessionEnded && (
                    <div className="mt-3 flex items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                      <input
                        type="text"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void handleSendChat();
                          }
                        }}
                        placeholder="মেসেজ লিখুন..."
                        aria-label="Live support message"
                        className="h-9 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={!chatInput.trim() || sendingChat}
                        onClick={() => void handleSendChat()}
                        className="hb-btn-anim inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                        aria-label="Send message"
                      >
                        {sendingChat ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Send className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* FILES TAB */}
              {sideTab === 'files' && (
                <div className="space-y-3">
                  {!isMonitor && !sessionEnded && (
                    <div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => void handleFileUpload(e.target.files)}
                      />
                      <button
                        type="button"
                        disabled={uploadingFile}
                        onClick={() => fileInputRef.current?.click()}
                        className="hb-btn-anim flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-amber-400 bg-amber-50/90 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-60 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-900/50"
                      >
                        {uploadingFile ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>ফাইল আপলোড হচ্ছে...</span>
                          </>
                        ) : (
                          <>
                            <FileUp className="h-4 w-4" />
                            <span>নিরাপদ ফাইল পাঠান (PDF, ZIP, Screenshot, Logs)</span>
                          </>
                        )}
                      </button>
                      <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        নিরাপত্তার স্বার্থে .exe/.bat/.ps1 ধরনের এক্সিকিউটেবল ফাইল ব্লক করা থাকে।
                      </p>
                    </div>
                  )}

                  {files.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      এখনও কোনো ফাইল শেয়ার করা হয়নি।
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                      {files.map((f) => (
                        <div key={f.id} className="p-3 text-xs space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                                {f.originalFilename}
                              </div>
                              <div className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                {formatBytes(f.sizeBytes)} · আপলোড: {f.uploaderName}
                              </div>
                            </div>
                          </div>

                          {f.revokedAt ? (
                            <div className="text-[11px] font-medium text-red-600 dark:text-red-400">
                              এই ফাইলটির অ্যাক্সেস প্রত্যাহার (Revoked) করা হয়েছে
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  void api
                                    .downloadLiveSupportFile(
                                      sessionId,
                                      f.id,
                                      f.originalFilename,
                                      asRole
                                    )
                                    .catch((err) => {
                                      setError(
                                        err instanceof Error
                                          ? err.message
                                          : 'ফাইলটি ডাউনলোড করা যায়নি।'
                                      );
                                    })
                                }
                                className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-md border border-teal-200 bg-teal-50/90 px-2.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300 dark:hover:bg-teal-900/60"
                              >
                                <Download className="h-3.5 w-3.5" />
                                <span>Download</span>
                              </button>

                              {!isMonitor && !sessionEnded && (
                                <button
                                  type="button"
                                  onClick={() => void handleRevokeFile(f.id)}
                                  className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-md border border-rose-200 bg-rose-50/90 px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Revoke</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* AUDIT LOG TAB */}
              {sideTab === 'events' && (
                <div className="space-y-2">
                  {events.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      কোনো ইভেন্ট লগ পাওয়া যায়নি।
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                      {events.map((ev) => (
                        <div key={ev.id} className="px-3 py-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                              {ev.eventType}
                            </span>
                            <span className="tabular-nums text-[10px] text-slate-400">
                              {new Date(ev.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </span>
                          </div>
                          {ev.summary && (
                            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                              {ev.summary}
                            </p>
                          )}
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            Actor: {ev.actorName} ({ev.actorRole})
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {/* End / Cancel / Force End Confirmation Modal */}
      {confirmEndOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[1px]">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="end-room-confirm-title"
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-[#111827]"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-400">
                <PhoneOff className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="end-room-confirm-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  {viewerRole === 'admin_monitor'
                    ? `Force End Session ${session?.sessionCode || ''}?`
                    : session?.status === 'REQUESTED' && viewerRole === 'student'
                      ? 'রিকোয়েস্টটি বাতিল করতে চান?'
                      : 'লাইভ সাপোর্ট সেশন শেষ করতে চান?'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  এটি করলে অডিও, ভিডিও এবং স্ক্রিন শেয়ার সংযোগ তাৎক্ষণিকভাবে বন্ধ হয়ে যাবে।
                </p>
              </div>
            </div>

            {viewerRole === 'admin_monitor' && (
              <div className="mt-3.5">
                <label
                  htmlFor="room-force-end-reason"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Audit Reason (optional)
                </label>
                <input
                  id="room-force-end-reason"
                  type="text"
                  value={endReasonInput}
                  onChange={(e) => setEndReasonInput(e.target.value)}
                  placeholder="e.g., Issue resolved or safety override"
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={endingSession}
                onClick={() => setConfirmEndOpen(false)}
                className="hb-btn-anim inline-flex h-9 items-center rounded-lg border border-slate-200 bg-slate-100/90 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 disabled:opacity-60 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                ফিরে যান
              </button>
              <button
                type="button"
                disabled={endingSession}
                onClick={() => void handleConfirmedEndOrForceEnd()}
                className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-4 text-xs font-semibold text-white shadow-sm hover:from-rose-500 hover:to-red-500 disabled:opacity-60 whitespace-nowrap"
              >
                {endingSession && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {viewerRole === 'admin_monitor' ? 'Confirm Force End' : 'হ্যাঁ, শেষ করুন'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
