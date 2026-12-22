import {
  AlertCircle,
  Download,
  Eye,
  FileUp,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  Monitor,
  Paperclip,
  PhoneCall,
  PhoneOff,
  Send,
  Sparkles,
  Square,
  Trash2,
  Video,
  Voicemail,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { playSoftRingPulse } from '../lib/liveCallChime';
import { useLiveSupportSession } from '../lib/useLiveSupportSession';
import { startInstantWelcomePlayback } from '../lib/voiceAudioCache';
import type { LiveSessionFile, LiveSupportMode, User, VoiceLanguagePreference } from '../types';
import { InlineAiVoicePanel } from './InlineAiVoicePanel';
import {
  ChatInlineFileCard,
  LiveFilePreviewModal,
  LiveFileThumbnail,
  LiveFileTypeBadge,
  isImageFileRecord,
  matchLiveFileForMessage,
} from './LiveFilePreviewModal';
import { LiveMediaGrid } from './LiveMediaGrid';

interface StudentSupportBoxProps {
  user: User | null;
  activeConversationId: string | null;
  activeConversationTitle?: string | null;
  voiceEnabled: boolean;
  defaultVoiceLanguage: VoiceLanguagePreference;
  incomingAcceptedCall?: {
    sessionId: string;
    callKind: 'audio_call' | 'video_call' | 'screen_share';
    seq: number;
  } | null;
  onConsumeAcceptedCall?: () => void;
  onConversationSync?: (conversationId: string) => void;
  onRequireAuth?: () => void;
  onSessionStateChange?: (info: {
    connected: boolean;
    sessionCode: string | null;
    status: string | null;
  }) => void;
  focusExpanded?: boolean;
  onToggleFocusExpanded?: () => void;
  onScreenShareActiveChange?: (active: boolean) => void;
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

export function StudentSupportBox({
  user,
  activeConversationId,
  activeConversationTitle,
  voiceEnabled,
  defaultVoiceLanguage,
  incomingAcceptedCall,
  onConsumeAcceptedCall,
  onConversationSync,
  onRequireAuth,
  onSessionStateChange,
  focusExpanded = false,
  onToggleFocusExpanded,
  onScreenShareActiveChange,
}: StudentSupportBoxProps) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [aiVoiceActive, setAiVoiceActive] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  // Dedicated state for Upper 6-button "ভয়েস মেসেজ / Voice Message" (real playable audio clip)
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceSending, setVoiceSending] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  // Dedicated independent state for Bottom Text Bar "ভয়েস টাইপিং" (speech-to-text into chatInput)
  const [voiceTypingActive, setVoiceTypingActive] = useState(false);
  const [voiceTypingTranscribing, setVoiceTypingTranscribing] = useState(false);
  const [voiceTypingSeconds, setVoiceTypingSeconds] = useState(0);
  const [callInitiated, setCallInitiated] = useState(false);
  const [audioCallOn, setAudioCallOn] = useState(false);
  const [videoCallOn, setVideoCallOn] = useState(false);
  const [screenCallOn, setScreenCallOn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [previewFile, setPreviewFile] = useState<LiveSessionFile | null>(null);

  const pendingActionRef = useRef<'mic' | 'video_and_mic' | 'screen' | 'file' | null>(null);
  const capturedScreenRef = useRef<MediaStream | null>(null);
  const prevScreenShareRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollChatRef = useRef(true);
  const callStartedAtRef = useRef<number | null>(null);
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

  const {
    loading,
    error,
    setError,
    mediaPolicyBlocked,
    wsConnected,
    myPeerId,
    connectedPeers,
    livekitRemotePeers,
    session,
    setSession,
    messages,
    files,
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
    captureScreenStream,
    toggleScreenShare,
    sendChatMessage,
    recordUploadedFile,
    stopAllMedia,
    unlockMediaPlayback,
  } = useLiveSupportSession({
    sessionId,
    open: Boolean(sessionId),
  });

  const sessionEnded =
    session?.status === 'ENDED' ||
    session?.status === 'CANCELLED' ||
    session?.status === 'FAILED';

  const remotePartners = useMemo(() => {
    const merged = [...livekitRemotePeers, ...connectedPeers];
    return merged.filter(
      (p) =>
        p.peerId !== myPeerId &&
        p.role !== 'student' &&
        p.role !== 'admin_monitor' &&
        p.role !== 'viewer_monitor'
    );
  }, [connectedPeers, livekitRemotePeers, myPeerId]);

  const hasLocalCallMedia =
    audioCallOn || videoCallOn || screenCallOn || micEnabled || cameraEnabled || screenShareEnabled;
  const sessionHasCallMode = Boolean(
    session?.requestedModes?.some(
      (m) => m === 'audio' || m === 'video' || m === 'screen_share'
    )
  );
  const sessionHasActiveCallMode = Boolean(
    session?.activeModes?.some(
      (m) => m === 'audio' || m === 'video' || m === 'screen_share'
    )
  );
  const isLiveCallActive = Boolean(
    session &&
      !sessionEnded &&
      (callInitiated ||
        hasLocalCallMedia ||
        remoteMediaEntries.length > 0 ||
        sessionHasCallMode ||
        sessionHasActiveCallMode)
  );

  // Hydrate active session on mount (unless incoming call already chose a session)
  useEffect(() => {
    if (incomingAcceptedCall?.sessionId) return;
    let cancelled = false;
    void api
      .getLiveSupportHistory()
      .then((res) => {
        if (!cancelled && res.activeSession) {
          setSessionId((prev) => prev || res.activeSession!.id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [incomingAcceptedCall?.sessionId]);

  const handleEndOrCancelSession = useCallback(
    async (opts?: { preserveError?: boolean }) => {
      if (!session || sessionEnded) return;
      if (!opts?.preserveError) {
        setLocalError(null);
      }
      setCallInitiated(false);
      setAudioCallOn(false);
      setVideoCallOn(false);
      setScreenCallOn(false);
      callStartedAtRef.current = null;
      setElapsedSec(0);
      try {
        const res = await api.endLiveSupportSession(session.id);
        setSession(res.session);
        stopAllMedia();
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'সেশন শেষ করা যায়নি।');
      }
    },
    [session, sessionEnded, setSession, stopAllMedia]
  );

  // Sync Screen Share button state if browser native "Stop sharing" ends the track
  useEffect(() => {
    if (prevScreenShareRef.current && !screenShareEnabled) {
      setScreenCallOn(false);
      if (
        session &&
        !sessionEnded &&
        !audioCallOn &&
        !videoCallOn &&
        !cameraEnabled &&
        !micEnabled
      ) {
        void handleEndOrCancelSession();
      }
    } else if (screenShareEnabled) {
      setScreenCallOn(true);
    }
    prevScreenShareRef.current = screenShareEnabled;
  }, [
    audioCallOn,
    cameraEnabled,
    handleEndOrCancelSession,
    micEnabled,
    screenShareEnabled,
    session,
    sessionEnded,
    videoCallOn,
  ]);

  const hasRemoteScreenShare = remoteMediaEntries.some((e) => e.isScreen);
  const isAnyScreenShareLive = Boolean(localScreenStream || hasRemoteScreenShare);
  const prevAnyScreenLiveRef = useRef(false);

  useEffect(() => {
    if (prevAnyScreenLiveRef.current !== isAnyScreenShareLive) {
      prevAnyScreenLiveRef.current = isAnyScreenShareLive;
      onScreenShareActiveChange?.(isAnyScreenShareLive);
    }
  }, [isAnyScreenShareLive, onScreenShareActiveChange]);

  useEffect(() => {
    return () => {
      if (prevAnyScreenLiveRef.current) {
        prevAnyScreenLiveRef.current = false;
        onScreenShareActiveChange?.(false);
      }
    };
  }, [onScreenShareActiveChange]);

  // Auto-join & auto-enable mic/video when Student answers an incoming Admin/Officer call
  useEffect(() => {
    if (!incomingAcceptedCall?.sessionId) return;
    const { sessionId: targetSid, callKind } = incomingAcceptedCall;
    unlockMediaPlayback();
    setLocalError(null);
    const wantVideo = callKind === 'video_call';

    if (sessionId === targetSid && !loading && wsConnected) {
      pendingActionRef.current = null;
      void enableCallMedia({ audio: true, ...(wantVideo ? { video: true } : {}) }).then(
        ({ audioOk, videoOk }) => {
          if (audioOk || videoOk) {
            setCallInitiated(true);
            if (wantVideo) {
              setVideoCallOn(true);
              setAudioCallOn(false);
              setScreenCallOn(false);
            } else {
              setAudioCallOn(true);
              setVideoCallOn(false);
              setScreenCallOn(false);
            }
            if (wantVideo && audioOk && !videoOk) {
              setLocalError(
                'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে — আপনি কথা বলতে পারবেন।'
              );
            }
          } else {
            setCallInitiated(false);
            setAudioCallOn(false);
            setVideoCallOn(false);
          }
        }
      );
    } else {
      pendingActionRef.current = wantVideo ? 'video_and_mic' : 'mic';
      setSessionId(targetSid);
    }
    onConsumeAcceptedCall?.();
  }, [
    enableCallMedia,
    incomingAcceptedCall,
    loading,
    onConsumeAcceptedCall,
    sessionId,
    unlockMediaPlayback,
    wsConnected,
  ]);

  // Notify parent header pill when session changes
  useEffect(() => {
    onSessionStateChange?.({
      connected: Boolean(isLiveCallActive && wsConnected),
      sessionCode: session && !sessionEnded ? session.sessionCode : null,
      status: session?.status || null,
    });
  }, [isLiveCallActive, onSessionStateChange, session, sessionEnded, wsConnected]);

  // Reset local call flags if session closes
  useEffect(() => {
    if (!session || sessionEnded) {
      setCallInitiated(false);
      setAudioCallOn(false);
      setVideoCallOn(false);
      setScreenCallOn(false);
      callStartedAtRef.current = null;
    }
  }, [session, sessionEnded]);

  // Live call timer (runs ONLY when an actual call is active/requested, never for text or voice messages)
  useEffect(() => {
    if (!session || sessionEnded || !isLiveCallActive) {
      setElapsedSec(0);
      callStartedAtRef.current = null;
      return;
    }
    if (!callStartedAtRef.current) {
      callStartedAtRef.current = session.startedAt
        ? new Date(session.startedAt).getTime()
        : Date.now();
    }
    const anchorMs = session.startedAt
      ? new Date(session.startedAt).getTime()
      : callStartedAtRef.current;
    const calc = () => Math.max(0, Math.floor((Date.now() - anchorMs) / 1000));
    setElapsedSec(calc());
    const timer = window.setInterval(() => setElapsedSec(calc()), 1000);
    return () => window.clearInterval(timer);
  }, [isLiveCallActive, session, sessionEnded]);

  // Execute deferred click action once newly created session is connected
  useEffect(() => {
    if (!sessionId || loading || !wsConnected || !pendingActionRef.current) return;
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    if (action === 'mic') {
      void enableCallMedia({ audio: true }).then(({ audioOk }) => {
        if (audioOk) {
          setAudioCallOn(true);
          setCallInitiated(true);
        } else {
          setAudioCallOn(false);
          if (!videoCallOn && !screenCallOn && !cameraEnabled && !screenShareEnabled) {
            setCallInitiated(false);
            if (
              session &&
              !sessionEnded &&
              messages.length === 0 &&
              files.length === 0 &&
              remotePartners.length === 0
            ) {
              void handleEndOrCancelSession({ preserveError: true });
            }
          }
        }
      });
    } else if (action === 'video_and_mic') {
      void enableCallMedia({ audio: true, video: true }).then(({ audioOk, videoOk }) => {
        if (videoOk || audioOk) {
          setVideoCallOn(true);
          setCallInitiated(true);
          if (audioOk && !videoOk) {
            setLocalError(
              'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে — আপনি কথা বলতে পারবেন।'
            );
          }
        } else {
          setVideoCallOn(false);
          if (!audioCallOn && !screenCallOn && !cameraEnabled && !screenShareEnabled) {
            setCallInitiated(false);
            if (
              session &&
              !sessionEnded &&
              messages.length === 0 &&
              files.length === 0 &&
              remotePartners.length === 0
            ) {
              void handleEndOrCancelSession({ preserveError: true });
            }
          }
        }
      });
    } else if (action === 'screen') {
      const preCaptured = capturedScreenRef.current;
      capturedScreenRef.current = null;
      void toggleScreenShare(preCaptured).then((ok) => {
        if (ok) {
          setScreenCallOn(true);
          setCallInitiated(true);
        } else {
          setScreenCallOn(false);
          if (!audioCallOn && !videoCallOn && !cameraEnabled && !micEnabled) {
            setCallInitiated(false);
            if (
              session &&
              !sessionEnded &&
              messages.length === 0 &&
              files.length === 0 &&
              remotePartners.length === 0
            ) {
              void handleEndOrCancelSession({ preserveError: true });
            }
          }
        }
      });
    } else if (action === 'file') {
      fileInputRef.current?.click();
    }
  }, [
    audioCallOn,
    cameraEnabled,
    enableCallMedia,
    files.length,
    handleEndOrCancelSession,
    loading,
    messages.length,
    micEnabled,
    remotePartners.length,
    screenCallOn,
    screenShareEnabled,
    session,
    sessionEnded,
    sessionId,
    toggleScreenShare,
    videoCallOn,
    wsConnected,
  ]);

  // Auto-scroll chat feed only inside the chat container when user is near the bottom
  useEffect(() => {
    const el = chatListRef.current;
    if (!el || !shouldAutoScrollChatRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, files.length]);

  const handleChatListScroll = useCallback(() => {
    const el = chatListRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollChatRef.current = distanceFromBottom < 80;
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
      if (capturedScreenRef.current) {
        capturedScreenRef.current.getTracks().forEach((t) => t.stop());
        capturedScreenRef.current = null;
      }
    };
  }, [stopVoiceCleanup]);

  const ensureActiveSession = useCallback(
    async (
      modes: LiveSupportMode[] = ['audio', 'video', 'screen_share', 'file_transfer'],
      forceCallUpgrade = false
    ) => {
      const wantsCall = modes.some(
        (m) => m === 'audio' || m === 'video' || m === 'screen_share'
      );
      const alreadyHasCall = Boolean(
        session?.requestedModes?.some(
          (m) => m === 'audio' || m === 'video' || m === 'screen_share'
        )
      );
      if (
        sessionId &&
        session &&
        !sessionEnded &&
        !forceCallUpgrade &&
        (!wantsCall || alreadyHasCall)
      ) {
        return sessionId;
      }
      setCreatingSession(true);
      setLocalError(null);
      try {
        const res = await api.createLiveSupportSession({
          conversationId: activeConversationId,
          requestedModes: modes,
          issueSummary:
            activeConversationTitle && activeConversationTitle !== 'New Chat'
              ? activeConversationTitle
              : 'Live Student Support Request',
        });
        setSessionId(res.session.id);
        setSession(res.session);
        return res.session.id;
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          setLocalError(err.message);
          onRequireAuth?.();
        } else {
          setLocalError(
            err instanceof Error ? err.message : 'লাইভ সাপোর্ট সেশন চালু করা যায়নি।'
          );
        }
        return null;
      } finally {
        setCreatingSession(false);
      }
    },
    [
      activeConversationId,
      activeConversationTitle,
      onRequireAuth,
      session,
      sessionEnded,
      sessionId,
      setSession,
    ]
  );

  const isOutgoingRinging = Boolean(
    session && !sessionEnded && hasLocalCallMedia && remotePartners.length === 0
  );

  useEffect(() => {
    if (!isOutgoingRinging) return;
    playSoftRingPulse('outgoing');
    const timer = window.setInterval(() => playSoftRingPulse('outgoing'), 3500);
    return () => window.clearInterval(timer);
  }, [isOutgoingRinging]);

  const handleCallOfficerClick = async () => {
    unlockMediaPlayback();
    setLocalError(null);
    if (sessionId && session && !sessionEnded && wsConnected && sessionHasCallMode) {
      const { audioOk } = await enableCallMedia({ audio: true });
      if (audioOk) {
        setAudioCallOn(true);
        setCallInitiated(true);
      } else {
        setAudioCallOn(false);
      }
      return;
    }
    pendingActionRef.current = 'mic';
    const sid = await ensureActiveSession(['audio', 'video', 'file_transfer']);
    if (!sid) {
      pendingActionRef.current = null;
    }
  };

  const handleAudioCallClick = async () => {
    unlockMediaPlayback();
    setLocalError(null);
    if (audioCallOn) {
      setAudioCallOn(false);
      if (micEnabled && !videoCallOn) {
        await toggleMicrophone();
      }
      if (!videoCallOn && !screenCallOn && !cameraEnabled && !screenShareEnabled) {
        if (session && !sessionEnded) {
          await handleEndOrCancelSession();
        } else {
          setCallInitiated(false);
        }
      }
      return;
    }
    if (sessionId && session && !sessionEnded && wsConnected && sessionHasCallMode) {
      const { audioOk } = await enableCallMedia({ audio: true });
      if (audioOk) {
        setAudioCallOn(true);
        setCallInitiated(true);
      } else {
        setAudioCallOn(false);
      }
      return;
    }
    pendingActionRef.current = 'mic';
    const sid = await ensureActiveSession(['audio', 'video', 'file_transfer']);
    if (!sid) {
      pendingActionRef.current = null;
    }
  };

  const handleVideoCallClick = async () => {
    unlockMediaPlayback();
    setLocalError(null);
    if (videoCallOn || cameraEnabled) {
      setVideoCallOn(false);
      if (cameraEnabled) {
        await toggleCamera();
      }
      if (micEnabled && !audioCallOn) {
        await toggleMicrophone();
      }
      if (!audioCallOn && !screenCallOn && !screenShareEnabled) {
        if (session && !sessionEnded) {
          await handleEndOrCancelSession();
        } else {
          setCallInitiated(false);
        }
      }
      return;
    }
    if (sessionId && session && !sessionEnded && wsConnected && sessionHasCallMode) {
      const { audioOk, videoOk } = await enableCallMedia({ audio: true, video: true });
      if (videoOk || audioOk) {
        setVideoCallOn(true);
        setCallInitiated(true);
        if (audioOk && !videoOk) {
          setLocalError(
            'ক্যামেরা চালু করা যায়নি (ডিভাইস নেই বা অন্য ট্যাবে ব্যবহৃত হচ্ছে), তবে অডিও কল চালু আছে — আপনি কথা বলতে পারবেন।'
          );
        }
      } else {
        setVideoCallOn(false);
      }
      return;
    }
    pendingActionRef.current = 'video_and_mic';
    const sid = await ensureActiveSession(['video', 'audio', 'file_transfer']);
    if (!sid) {
      pendingActionRef.current = null;
    }
  };

  const handleScreenShareClick = async () => {
    unlockMediaPlayback();
    setLocalError(null);
    if (screenCallOn || screenShareEnabled) {
      setScreenCallOn(false);
      if (capturedScreenRef.current) {
        capturedScreenRef.current.getTracks().forEach((t) => t.stop());
        capturedScreenRef.current = null;
      }
      if (screenShareEnabled) {
        await toggleScreenShare();
      }
      if (!audioCallOn && !videoCallOn && !cameraEnabled) {
        if (session && !sessionEnded) {
          await handleEndOrCancelSession();
        } else {
          setCallInitiated(false);
        }
      }
      return;
    }
    if (sessionId && session && !sessionEnded && wsConnected) {
      const ok = await toggleScreenShare();
      if (ok) {
        setScreenCallOn(true);
        setCallInitiated(true);
        // Ensure Admin Panel always gets an incoming screen_share ring even if session already existed
        void ensureActiveSession(['screen_share', 'audio', 'file_transfer'], true);
      } else {
        setScreenCallOn(false);
      }
      return;
    }
    // Capture display stream synchronously inside click gesture before creating session
    const preCaptured = await captureScreenStream();
    if (!preCaptured) {
      setScreenCallOn(false);
      return;
    }
    capturedScreenRef.current = preCaptured;
    pendingActionRef.current = 'screen';
    const sid = await ensureActiveSession(['screen_share', 'audio', 'file_transfer'], true);
    if (!sid) {
      pendingActionRef.current = null;
      if (capturedScreenRef.current) {
        capturedScreenRef.current.getTracks().forEach((t) => t.stop());
        capturedScreenRef.current = null;
      }
    }
  };

  const handleFileShareClick = () => {
    fileInputRef.current?.click();
  };

  const handleToggleAiVoice = () => {
    if (!voiceEnabled) {
      setLocalError('এআই ভয়েস ব্যবহার করতে অনুগ্রহ করে অন্তত ১টি Gemini API Key যুক্ত করুন।');
      return;
    }
    setLocalError(null);
    if (!aiVoiceActive) {
      startInstantWelcomePlayback();
    }
    setAiVoiceActive((prev) => !prev);
  };

  const handleFileSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    shouldAutoScrollChatRef.current = true;
    setUploadingFile(true);
    setLocalError(null);
    try {
      const targetId = await ensureActiveSession(['file_transfer']);
      if (!targetId) return;
      const res = await api.uploadLiveSupportFile(targetId, file);
      recordUploadedFile(res.file, res.message);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'ফাইল আপলোড করা যায়নি।');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSendChat = async () => {
    if (voiceTypingActive) {
      stopVoiceTyping(true);
    }
    const text = chatInput.trim();
    if (!text || sendingChat) return;
    shouldAutoScrollChatRef.current = true;
    setSendingChat(true);
    setLocalError(null);
    setChatInput('');
    try {
      const targetId = await ensureActiveSession(['file_transfer']);
      if (!targetId) {
        setChatInput(text);
        return;
      }
      if (sessionId === targetId && wsConnected) {
        await sendChatMessage(text);
      } else {
        await api.sendLiveSupportMessage(targetId, text);
      }
    } catch (err) {
      setChatInput(text);
      setLocalError(err instanceof Error ? err.message : 'বার্তা পাঠানো যায়নি।');
    } finally {
      setSendingChat(false);
    }
  };

  // Upper 6-button action: Real playable Audio Voice Message (NO speech-to-text conversion)
  const handleVoiceMessageToggle = async () => {
    if (voiceSending) return;
    if (voiceTypingActive) {
      stopVoiceTyping();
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
      setLocalError('এই ব্রাউজারে ভয়েস মেসেজ রেকর্ডিং সমর্থিত নয়।');
      return;
    }

    setLocalError(null);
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
      voiceStartedAtRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
        }
      };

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
          setLocalError('ভয়েস মেসেজ খুব ছোট ছিল—অন্তত ১ সেকেন্ড কথা বলে থামান।');
          return;
        }

        setVoiceSending(true);
        void (async () => {
          try {
            const targetId = await ensureActiveSession(['file_transfer']);
            if (!targetId) return;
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
            if (sessionId === targetId && wsConnected) {
              await sendChatMessage('', audioPayload);
            } else {
              await api.sendLiveSupportMessage(targetId, { content: '', audio: audioPayload });
            }
          } catch (err) {
            setLocalError(
              err instanceof Error ? err.message : 'ভয়েস মেসেজ পাঠানো যায়নি।'
            );
          } finally {
            setVoiceSending(false);
          }
        })();
      };

      recorder.start(250);
      setVoiceRecording(true);
      setVoiceSeconds(0);
      voiceTimerRef.current = window.setInterval(() => setVoiceSeconds((s) => s + 1), 1000);
    } catch {
      stopVoiceCleanup();
      setLocalError('ভয়েস মেসেজ রেকর্ড করতে মাইক্রোফোনের অনুমতি দিন।');
    }
  };

  // Bottom Text Bar Mic button: Voice Typing ONLY (dictates speech directly into chatInput)
  const appendDictatedLiveText = useCallback((spoken: string) => {
    const cleaned = spoken.trim();
    if (!cleaned) return;
    setChatInput((prev) => {
      const trimmedPrev = prev.trimEnd();
      return trimmedPrev ? `${trimmedPrev} ${cleaned}` : cleaned;
    });
    requestAnimationFrame(() => chatInputRef.current?.focus());
  }, []);

  const startVoiceTypingRecorderFallback = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setLocalError('আপনার ব্রাউজারে ভয়েস টাইপিং সাপোর্ট পাওয়া যায়নি।');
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
              language: defaultVoiceLanguage === 'en' ? 'en' : 'bn',
            });
            if (res.text) {
              appendDictatedLiveText(res.text);
            } else {
              setLocalError('কোনো কথা পরিষ্কার শোনা যায়নি, আবার চেষ্টা করুন।');
            }
          } catch (err) {
            setLocalError(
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
      setLocalError('ভয়েস টাইপিং চালু করতে মাইক্রোফোনের অনুমতি দিন।');
    }
  }, [appendDictatedLiveText, defaultVoiceLanguage]);

  const handleVoiceTypingToggle = () => {
    if (voiceTypingTranscribing) return;
    if (voiceTypingActive) {
      stopVoiceTyping();
      return;
    }
    if (voiceRecording) {
      stopVoiceCleanup();
    }
    setLocalError(null);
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
      recognition.lang = defaultVoiceLanguage === 'en' ? 'en-US' : 'bn-BD';

      vtBaseRef.current = chatInput.trimEnd();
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
        setChatInput(merged);
      };

      recognition.onerror = (event: any) => {
        const code = event?.error;
        if (code === 'aborted' || vtManualStopRef.current) return;
        if (code === 'not-allowed' || code === 'audio-capture') {
          setLocalError('মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে Allow করুন।');
          setVoiceTypingActive(false);
          vtSpeechRecRef.current = null;
          return;
        }
        if (code === 'network' || code === 'service-not-allowed' || code === 'language-not-supported') {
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
          setLocalError('কোনো কথা শোনা যায়নি, আবার চেষ্টা করুন।');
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


  const activeError = localError || error;
  const studentDisplayName = user?.name ? `আপনি (${user.name})` : 'আপনি (Student)';
  const officerDisplayName =
    remotePartners[0]?.displayName ||
    session?.assignedOfficerName ||
    'শিক্ষক / সাপোর্ট অফিসার';

  return (
    <div className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs lg:h-full lg:min-h-0 dark:border-slate-800 dark:bg-[#111827]">
      {/* Box Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              isLiveCallActive
                ? session?.status === 'ACTIVE' || remotePartners.length > 0
                  ? 'bg-emerald-500'
                  : 'bg-amber-500 animate-pulse'
                : 'bg-teal-500'
            }`}
          />
          <h2 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            STUDENT SUPPORT BOX — লাইভ সাপোর্ট রুম
          </h2>
          {session && !sessionEnded && (
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {session.sessionCode}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onToggleFocusExpanded && (
            <button
              type="button"
              onClick={onToggleFocusExpanded}
              className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold whitespace-nowrap ${
                focusExpanded
                  ? 'border-teal-500 bg-teal-50 text-teal-800 hover:bg-teal-100 dark:border-teal-600 dark:bg-teal-950/60 dark:text-teal-200 dark:hover:bg-teal-900/60'
                  : isAnyScreenShareLive
                    ? 'border-teal-400 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-xs'
                    : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
              title={focusExpanded ? 'সাইডবারসহ সাধারণ ভিউ দেখুন' : 'স্ক্রিন বড় করে দেখতে ফোকাস ভিউ চালু করুন'}
            >
              {focusExpanded ? (
                <>
                  <Minimize2 className="h-3 w-3" />
                  <span className="hidden sm:inline">সাইডবার দেখান</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3 w-3" />
                  <span className="hidden sm:inline">বড় ভিউ</span>
                </>
              )}
            </button>
          )}
          {isLiveCallActive && session && !sessionEnded ? (
            <>
              <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {formatDuration(elapsedSec)}
              </span>
              <button
                type="button"
                onClick={() => void handleEndOrCancelSession()}
                className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md bg-gradient-to-r from-rose-600 to-red-600 px-2.5 text-[11px] font-semibold text-white shadow-xs shadow-rose-950/20 hover:from-rose-500 hover:to-red-500 whitespace-nowrap"
              >
                <PhoneOff className="h-3 w-3" />
                <span>{session.status === 'REQUESTED' ? 'Cancel' : 'End Call'}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={creatingSession}
              onClick={() => void handleCallOfficerClick()}
              className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 text-[11px] font-semibold text-white shadow-xs shadow-emerald-950/20 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60 whitespace-nowrap"
            >
              {creatingSession ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <PhoneCall className="h-3 w-3" />
              )}
              <span>অফিসার কল করুন</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Inner Stage + Controls + Chat */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3.5 sm:p-4 lg:overflow-y-auto">
        {activeError && (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{activeError}</span>
            </div>
            {mediaPolicyBlocked && typeof window !== 'undefined' && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="hb-btn-anim rounded bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500"
              >
                নতুন ট্যাবে খুলুন
              </a>
            )}
          </div>
        )}

        {/* Dual Video / Screen Stage */}
        <div className="shrink-0">
          <LiveMediaGrid
            localLabel={studentDisplayName}
            remoteLabel={officerDisplayName}
            localCameraStream={localCameraStream}
            localScreenStream={localScreenStream}
            localScreenSurface={localScreenSurface}
            sameDeviceMirrorRisk={sameDeviceScreenMirrorRisk}
            remoteMediaEntries={remoteMediaEntries}
            micEnabled={micEnabled}
            cameraEnabled={cameraEnabled}
            remoteConnected={remotePartners.length > 0}
            isRinging={isOutgoingRinging}
            onStopScreenShare={
              screenCallOn || screenShareEnabled || localScreenStream
                ? () => void handleScreenShareClick()
                : undefined
            }
          />
        </div>

        {/* 6 Unified Student Action Controls */}
        <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          <button
            type="button"
            disabled={creatingSession || mediaBusy === 'mic'}
            onClick={() => void handleAudioCallClick()}
            className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition-all ${
              audioCallOn
                ? 'border-emerald-500 bg-gradient-to-b from-emerald-500 to-emerald-700 text-white shadow-sm shadow-emerald-950/30'
                : 'border-emerald-200/90 bg-gradient-to-b from-emerald-50/90 to-emerald-100/70 text-emerald-800 hover:from-emerald-100 hover:to-emerald-200/80 dark:border-emerald-800/70 dark:from-emerald-950/60 dark:to-emerald-900/35 dark:text-emerald-200 dark:hover:from-emerald-900/70 dark:hover:to-emerald-800/50'
            }`}
          >
            <Mic className="h-4 w-4" />
            <span className="text-[11px] font-semibold leading-tight">অডিও কল</span>
            <span className="text-[10px] opacity-80">Audio Call</span>
          </button>

          <button
            type="button"
            disabled={creatingSession || mediaBusy === 'camera'}
            onClick={() => void handleVideoCallClick()}
            className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition-all ${
              videoCallOn || cameraEnabled
                ? 'border-blue-500 bg-gradient-to-b from-blue-500 to-indigo-700 text-white shadow-sm shadow-blue-950/30'
                : 'border-blue-200/90 bg-gradient-to-b from-blue-50/90 to-blue-100/70 text-blue-800 hover:from-blue-100 hover:to-blue-200/80 dark:border-blue-800/70 dark:from-blue-950/60 dark:to-blue-900/35 dark:text-blue-200 dark:hover:from-blue-900/70 dark:hover:to-blue-800/50'
            }`}
          >
            <Video className="h-4 w-4" />
            <span className="text-[11px] font-semibold leading-tight">ভিডিও কল</span>
            <span className="text-[10px] opacity-80">Video Call</span>
          </button>

          <button
            type="button"
            disabled={creatingSession || mediaBusy === 'screen'}
            onClick={() => void handleScreenShareClick()}
            className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition-all ${
              screenCallOn || screenShareEnabled
                ? 'border-purple-500 bg-gradient-to-b from-purple-500 to-violet-700 text-white shadow-sm shadow-purple-950/30'
                : 'border-purple-200/90 bg-gradient-to-b from-purple-50/90 to-violet-100/70 text-purple-800 hover:from-purple-100 hover:to-violet-200/80 dark:border-purple-800/70 dark:from-purple-950/60 dark:to-violet-900/35 dark:text-purple-200 dark:hover:from-purple-900/70 dark:hover:to-violet-800/50'
            }`}
          >
            <Monitor className="h-4 w-4" />
            <span className="text-[11px] font-semibold leading-tight">স্ক্রিন শেয়ার</span>
            <span className="text-[10px] opacity-80">Screen Share</span>
          </button>

          {/* Highlighted AI Support (AI Voice) */}
          <button
            type="button"
            onClick={handleToggleAiVoice}
            className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition-all ${
              aiVoiceActive
                ? 'border-indigo-500 bg-gradient-to-b from-indigo-500 to-violet-700 text-white shadow-sm ring-2 ring-indigo-400/50'
                : 'border-indigo-300 bg-gradient-to-b from-indigo-50 to-violet-100/85 text-indigo-800 hover:from-indigo-100 hover:to-violet-200/80 dark:border-indigo-700/80 dark:from-indigo-950/75 dark:to-violet-950/50 dark:text-indigo-200 dark:hover:from-indigo-900/75 dark:hover:to-violet-900/60'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span className="text-[11px] font-semibold leading-tight">এআই সাপোর্ট</span>
            <span className="text-[10px] opacity-85">
              {aiVoiceActive ? 'AI Voice Active' : 'AI Support (Voice)'}
            </span>
          </button>

          <button
            type="button"
            disabled={creatingSession || uploadingFile}
            onClick={() => void handleFileShareClick()}
            className="hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border border-amber-200/90 bg-gradient-to-b from-amber-50/90 to-orange-100/70 px-2.5 py-2.5 text-center text-amber-800 transition-all hover:from-amber-100 hover:to-orange-200/80 disabled:opacity-60 dark:border-amber-800/70 dark:from-amber-950/60 dark:to-orange-950/35 dark:text-amber-200 dark:hover:from-amber-900/70 dark:hover:to-orange-900/50"
          >
            {uploadingFile ? (
              <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
            ) : (
              <FileUp className="h-4 w-4" />
            )}
            <span className="text-[11px] font-semibold leading-tight">ফাইল শেয়ার</span>
            <span className="text-[10px] opacity-80">File Share</span>
          </button>

          <button
            type="button"
            disabled={creatingSession || voiceSending}
            onClick={() => void handleVoiceMessageToggle()}
            className={`hb-btn-anim flex flex-col items-center justify-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition-all ${
              voiceRecording
                ? 'border-rose-500 bg-gradient-to-b from-rose-500 to-red-700 text-white shadow-sm shadow-rose-950/30'
                : 'border-cyan-200/90 bg-gradient-to-b from-cyan-50/90 to-teal-100/70 text-cyan-800 hover:from-cyan-100 hover:to-teal-200/80 dark:border-cyan-800/70 dark:from-cyan-950/60 dark:to-teal-950/35 dark:text-cyan-200 dark:hover:from-cyan-900/70 dark:hover:to-teal-900/50'
            }`}
          >
            {voiceSending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : voiceRecording ? (
              <Square className="h-4 w-4" />
            ) : (
              <Voicemail className="h-4 w-4" />
            )}
            <span className="text-[11px] font-semibold leading-tight">
              {voiceRecording
                ? `পাঠান (${voiceSeconds}s)`
                : voiceSending
                  ? 'পাঠানো হচ্ছে…'
                  : 'ভয়েস মেসেজ'}
            </span>
            <span className="text-[10px] opacity-80">Voice Message</span>
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => void handleFileSelected(e.target.files)}
        />

        {/* Inline AI Voice Panel (replaces old modal popup) */}
        <InlineAiVoicePanel
          active={aiVoiceActive}
          defaultLanguage={defaultVoiceLanguage}
          conversationId={activeConversationId}
          onConversationSync={onConversationSync}
          onClose={() => setAiVoiceActive(false)}
        />

        {/* Shared Files Strip */}
        {files.length > 0 && (
          <div className="shrink-0 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/40">
            <div className="mb-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              শেয়ার করা ফাইল ও ছবি ({files.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {files.map((f) => {
                const isImg = !f.revokedAt && Boolean(session) && isImageFileRecord(f);
                return (
                  <div
                    key={f.id}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-1.5 pr-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                  >
                    {isImg && session ? (
                      <LiveFileThumbnail
                        sessionId={session.id}
                        file={f}
                        sizeClass="h-10 w-10"
                        onClick={() => setPreviewFile(f)}
                      />
                    ) : (
                      <LiveFileTypeBadge filename={f.originalFilename} mimeType={f.mimeType} />
                    )}
                    <div className="min-w-0">
                      <button
                        type="button"
                        disabled={Boolean(f.revokedAt) || !session}
                        onClick={() => setPreviewFile(f)}
                        className="block max-w-[160px] truncate text-left font-medium text-slate-800 hover:text-teal-700 hover:underline disabled:no-underline dark:text-slate-100 dark:hover:text-teal-300"
                        title="ক্লিক করে ভেতরেই দেখুন"
                      >
                        {f.originalFilename}
                      </button>
                      <div className="text-[10px] tabular-nums text-slate-400">
                        {f.revokedAt ? 'মুছে ফেলা হয়েছে' : formatBytes(f.sizeBytes)}
                      </div>
                    </div>
                    {!f.revokedAt && session && (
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
                            void api.downloadLiveSupportFile(session.id, f.id, f.originalFilename)
                          }
                          className="hb-btn-anim rounded bg-sky-50 p-1 text-sky-700 hover:bg-sky-100 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                          title="Download"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    {f.uploaderRole === 'student' && !f.revokedAt && session && (
                      <button
                        type="button"
                        onClick={() => void api.revokeLiveSupportFile(session.id, f.id)}
                        className="hb-btn-anim rounded bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 hover:text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-900/60"
                        title="Revoke"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Live Support Chat History */}
        <div className="flex min-h-[220px] shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/50">
          <div
            ref={chatListRef}
            onScroll={handleChatListScroll}
            className="min-h-[140px] max-h-[260px] flex-1 space-y-2 overflow-y-auto p-3"
          >
            {messages.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                সাপোর্ট অফিসারের সাথে সরাসরি কথা বলতে উপরে অডিও/ভিডিও বাটনে ক্লিক করুন অথবা নিচে
                বার্তা লিখুন। তাৎক্ষণিক সাহায্যের জন্য{' '}
                <strong className="text-indigo-700 dark:text-indigo-300">এআই সাপোর্ট</strong>{' '}
                ব্যবহার করতে পারেন।
              </div>
            ) : (
              messages.map((m) => {
                const isFileNotice =
                  m.messageType === 'file_notice' || m.content.includes('shared file:');
                const matchedFile =
                  isFileNotice && session ? matchLiveFileForMessage(m.content, files) : null;
                const isMine =
                  m.senderRole === 'student' ||
                  (isFileNotice && matchedFile?.uploaderRole === 'student');
                const isSystem = m.senderRole === 'system' && !isFileNotice;
                if (isSystem) {
                  return (
                    <div key={m.id} className="text-center text-[11px] text-slate-500 py-0.5">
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
                    className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                  >
                    <div className="mb-0.5 text-[10px] text-slate-400">
                      {isMine
                        ? 'আপনি'
                        : matchedFile?.uploaderName || (m.senderRole === 'system' ? 'সাপোর্ট অফিসার' : m.senderName)}
                    </div>
                    <div
                      className={`max-w-[85%] space-y-1.5 rounded-xl px-3 py-2 text-xs leading-relaxed ${
                        isMine
                          ? 'bg-teal-700 text-white'
                          : 'border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {m.audio?.dataUrl && (
                        <div className="flex flex-col gap-1">
                          <div
                            className={`flex items-center justify-between gap-3 text-[11px] font-medium ${
                              isMine ? 'text-teal-100' : 'text-teal-700 dark:text-teal-300'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1">
                              <Voicemail className="h-3.5 w-3.5" />
                              <span>ভয়েস মেসেজ</span>
                            </span>
                            {typeof m.audio.durationSec === 'number' && (
                              <span className="font-mono text-[10px] tabular-nums opacity-85">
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
                      {isFileNotice && session ? (
                        <ChatInlineFileCard
                          sessionId={session.id}
                          file={matchedFile}
                          fallbackFilename={fallbackFilename}
                          isMine={isMine}
                          onOpen={(f) => setPreviewFile(f)}
                          onDownload={(f) =>
                            void api.downloadLiveSupportFile(session.id, f.id, f.originalFilename)
                          }
                        />
                      ) : (
                        m.content && <p className="whitespace-pre-wrap break-words">{m.content}</p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat Composer (Bottom Mic = Voice Typing ONLY) */}
          <div className="flex items-center gap-2 border-t border-slate-200 bg-white p-2.5 rounded-b-xl dark:border-slate-800 dark:bg-[#111827]">
            <button
              type="button"
              onClick={() => void handleFileShareClick()}
              className="hb-btn-anim inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-200/80 bg-amber-50/90 text-amber-700 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-900/60"
              title="ফাইল যুক্ত করুন"
              aria-label="Attach file"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={voiceTypingTranscribing}
              onClick={handleVoiceTypingToggle}
              className={`hb-btn-anim inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-all ${
                voiceTypingActive
                  ? 'border-rose-500 bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-sm'
                  : 'border-cyan-200/90 bg-cyan-50/90 text-cyan-700 hover:bg-cyan-100 dark:border-cyan-800/70 dark:bg-cyan-950/50 dark:text-cyan-300 dark:hover:bg-cyan-900/60'
              }`}
              title="ভয়েস টাইপিং (কথা বলে টেক্সট লিখুন)"
              aria-label="ভয়েস টাইপিং"
            >
              {voiceTypingTranscribing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : voiceTypingActive ? (
                <Square className="h-3.5 w-3.5" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
              <span className="hidden sm:inline">
                {voiceTypingTranscribing
                  ? 'লেখা হচ্ছে…'
                  : voiceTypingActive
                    ? voiceTypingSeconds > 0
                      ? `থামান (${voiceTypingSeconds}s)`
                      : 'বন্ধ করুন'
                    : 'ভয়েস টাইপ'}
              </span>
            </button>
            <input
              ref={chatInputRef}
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendChat();
                }
              }}
              placeholder="এখানে বার্তা লিখুন... / Type your message here"
              className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-teal-500 dark:focus:bg-slate-950"
            />
            <button
              type="button"
              disabled={!chatInput.trim() || sendingChat || creatingSession}
              onClick={() => void handleSendChat()}
              className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 text-xs font-semibold text-white shadow-sm shadow-teal-950/20 hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {sendingChat ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">পাঠান</span>
            </button>
          </div>
        </div>
      </div>

      {session && (
        <LiveFilePreviewModal
          file={previewFile}
          sessionId={session.id}
          onClose={() => setPreviewFile(null)}
          onDownload={(f) =>
            void api.downloadLiveSupportFile(session.id, f.id, f.originalFilename)
          }
        />
      )}
    </div>
  );
}
