import {
  AlertCircle,
  CheckCircle2,
  Hand,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { buildVoiceWebSocketUrl } from '../lib/api';
import {
  cancelActiveWelcomePlayback,
  claimActiveWelcomePlayback,
  getSharedVoiceOutputContext,
  startInstantWelcomePlayback,
  VOICE_WELCOME_MESSAGE_BN,
  type ActiveWelcomeHandle,
} from '../lib/voiceAudioCache';
import type { VoiceLanguagePreference } from '../types';

export type VoiceStatus =
  | 'connecting'
  | 'greeting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'escalated'
  | 'error';

export interface VoiceTranscriptState {
  studentText: string;
  aiText: string;
  status: VoiceStatus;
  active: boolean;
}

interface InlineAiVoicePanelProps {
  active: boolean;
  compact?: boolean;
  defaultLanguage?: VoiceLanguagePreference;
  conversationId?: string | null;
  onConversationSync?: (conversationId: string) => void | Promise<void>;
  onTranscriptChange?: (state: VoiceTranscriptState) => void;
  onClose: () => void;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function InlineAiVoicePanel({
  active,
  compact = false,
  defaultLanguage = 'bn',
  conversationId = null,
  onConversationSync,
  onTranscriptChange,
  onClose,
}: InlineAiVoicePanelProps) {
  const [voiceLang, setVoiceLang] = useState<VoiceLanguagePreference>(defaultLanguage);
  const [status, setStatus] = useState<VoiceStatus>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [escalationMessage, setEscalationMessage] = useState<string | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [inputCaption, setInputCaption] = useState('');
  const [outputCaption, setOutputCaption] = useState('');
  const [audioLevel, setAudioLevel] = useState(0);
  const [loadedHistoryCount, setLoadedHistoryCount] = useState(0);

  useEffect(() => {
    setVoiceLang(defaultLanguage);
  }, [defaultLanguage]);

  const activeConversationIdRef = useRef<string | null>(conversationId);
  useEffect(() => {
    activeConversationIdRef.current = conversationId;
  }, [conversationId]);

  const onConversationSyncRef = useRef(onConversationSync);
  useEffect(() => {
    onConversationSyncRef.current = onConversationSync;
  }, [onConversationSync]);

  const onTranscriptChangeRef = useRef(onTranscriptChange);
  useEffect(() => {
    onTranscriptChangeRef.current = onTranscriptChange;
  }, [onTranscriptChange]);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const micMutedRef = useRef(false);
  const speakerMutedRef = useRef(false);
  const statusRef = useRef<VoiceStatus>('connecting');
  const closingRef = useRef(false);
  const ignoreTurnAudioRef = useRef(false);
  const wsReadyRef = useRef(false);
  const greetingPlayingRef = useRef(false);
  const welcomePlayedForOpenRef = useRef(false);
  const greetingEchoGuardTimerRef = useRef<number | null>(null);
  const welcomeHandleRef = useRef<ActiveWelcomeHandle | null>(null);
  const welcomeFinishedUnsubRef = useRef<(() => void) | null>(null);
  const serverHaltedRef = useRef(false);
  const turnGenRef = useRef(0);
  const turnCompleteRef = useRef(false);
  const isWelcomeCaptionRef = useRef(false);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);

  const updateStatus = (next: VoiceStatus) => {
    statusRef.current = next;
    setStatus(next);
  };

  const stopAllPlayback = useCallback(() => {
    const sources = activeSourcesRef.current;
    activeSourcesRef.current = [];
    for (const src of sources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    nextStartTimeRef.current = 0;
  }, []);

  const stopWelcomeGreeting = useCallback(() => {
    if (welcomeFinishedUnsubRef.current) {
      welcomeFinishedUnsubRef.current();
      welcomeFinishedUnsubRef.current = null;
    }
    if (welcomeHandleRef.current) {
      welcomeHandleRef.current.stop();
      welcomeHandleRef.current = null;
    }
    cancelActiveWelcomePlayback();
  }, []);

  const cleanupSession = useCallback(() => {
    closingRef.current = true;
    wsReadyRef.current = false;
    greetingPlayingRef.current = false;
    if (greetingEchoGuardTimerRef.current !== null) {
      window.clearTimeout(greetingEchoGuardTimerRef.current);
      greetingEchoGuardTimerRef.current = null;
    }
    stopWelcomeGreeting();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis errors
      }
    }
    stopAllPlayback();

    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'end' }));
        }
        ws.close();
      } catch {
        // Ignore
      }
    }

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }

    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    outputCtxRef.current = null;
    setAudioLevel(0);
  }, [stopAllPlayback, stopWelcomeGreeting]);

  const playPcmChunk = useCallback((base64Data: string) => {
    if (speakerMutedRef.current) return;
    const outputCtx = outputCtxRef.current ?? getSharedVoiceOutputContext();
    if (!outputCtx) return;
    outputCtxRef.current = outputCtx;

    if (outputCtx.state === 'suspended') {
      void outputCtx.resume();
    }

    const samples = base64Pcm16ToFloat32(base64Data);
    if (samples.length === 0) return;

    const buffer = outputCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const source = outputCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(outputCtx.destination);

    const now = outputCtx.currentTime;
    const startTime = Math.max(now + 0.008, nextStartTimeRef.current);
    nextStartTimeRef.current = startTime + buffer.duration;

    activeSourcesRef.current.push(source);
    updateStatus('speaking');

    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (
        activeSourcesRef.current.length === 0 &&
        !closingRef.current &&
        statusRef.current === 'speaking'
      ) {
        updateStatus('listening');
      }
    };

    source.start(startTime);
  }, []);

  const finishGreetingSequence = useCallback(() => {
    if (closingRef.current) return;
    if (greetingEchoGuardTimerRef.current !== null) {
      window.clearTimeout(greetingEchoGuardTimerRef.current);
    }
    greetingEchoGuardTimerRef.current = window.setTimeout(() => {
      greetingEchoGuardTimerRef.current = null;
      greetingPlayingRef.current = false;
      if (!closingRef.current && statusRef.current === 'greeting') {
        updateStatus(wsReadyRef.current ? 'listening' : 'connecting');
      }
    }, 60);
  }, []);

  const startSession = useCallback(async () => {
    const preStartedWelcome = !welcomePlayedForOpenRef.current
      ? claimActiveWelcomePlayback()
      : null;
    welcomeHandleRef.current = null;
    if (welcomeFinishedUnsubRef.current) {
      welcomeFinishedUnsubRef.current();
      welcomeFinishedUnsubRef.current = null;
    }

    closingRef.current = true;
    wsReadyRef.current = false;
    greetingPlayingRef.current = false;
    if (greetingEchoGuardTimerRef.current !== null) {
      window.clearTimeout(greetingEchoGuardTimerRef.current);
      greetingEchoGuardTimerRef.current = null;
    }
    stopAllPlayback();

    const prevWs = wsRef.current;
    wsRef.current = null;
    if (prevWs) {
      try {
        if (prevWs.readyState === WebSocket.OPEN) {
          prevWs.send(JSON.stringify({ type: 'end' }));
        }
        prevWs.close();
      } catch {
        // Ignore
      }
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }

    closingRef.current = false;
    serverHaltedRef.current = false;
    ignoreTurnAudioRef.current = false;
    wsReadyRef.current = false;
    turnGenRef.current += 1;
    turnCompleteRef.current = false;
    isWelcomeCaptionRef.current = false;
    setErrorMessage(null);
    setInputCaption('');
    setOutputCaption('');
    setMicMuted(false);
    setSpeakerMuted(false);
    setAudioLevel(0);
    updateStatus('connecting');

    outputCtxRef.current = getSharedVoiceOutputContext();
    if (outputCtxRef.current && outputCtxRef.current.state === 'suspended') {
      void outputCtxRef.current.resume();
    }

    if (!welcomePlayedForOpenRef.current) {
      welcomePlayedForOpenRef.current = true;
      const handle =
        preStartedWelcome ?? startInstantWelcomePlayback({ muted: speakerMutedRef.current });
      welcomeHandleRef.current = handle;
      if (handle.isPlaying) {
        greetingPlayingRef.current = true;
        isWelcomeCaptionRef.current = true;
        setOutputCaption(VOICE_WELCOME_MESSAGE_BN);
        updateStatus('greeting');
        welcomeFinishedUnsubRef.current = handle.onFinished(() => {
          finishGreetingSequence();
        });
      }
    } else if (preStartedWelcome) {
      preStartedWelcome.stop();
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      cleanupSession();
      setErrorMessage('Microphone access is not supported in this browser environment.');
      updateStatus('error');
      return;
    }

    const ws = new WebSocket(buildVoiceWebSocketUrl(voiceLang, activeConversationIdRef.current));
    wsRef.current = ws;

    let micReadyStream: MediaStream | null = null;
    let wsOpened = false;
    let processorAttached = false;

    const maybeAttachMicProcessor = async () => {
      if (processorAttached || closingRef.current || !micReadyStream || !wsOpened) return;
      processorAttached = true;

      let inputCtx: AudioContext;
      try {
        inputCtx = new AudioContext({ sampleRate: 16000 });
      } catch {
        inputCtx = new AudioContext();
      }
      inputCtxRef.current = inputCtx;
      if (inputCtx.state === 'suspended') {
        await inputCtx.resume();
      }
      if (closingRef.current || wsRef.current !== ws) return;

      const source = inputCtx.createMediaStreamSource(micReadyStream);
      const processor = inputCtx.createScriptProcessor(1024, 1, 1);
      processorRef.current = processor;

      let lastMeterUpdate = 0;
      processor.onaudioprocess = (event) => {
        if (closingRef.current || micMutedRef.current || greetingPlayingRef.current) {
          if (Date.now() - lastMeterUpdate > 120) {
            setAudioLevel(0);
            lastMeterUpdate = Date.now();
          }
          return;
        }
        const channel = event.inputBuffer.getChannelData(0);

        const now = Date.now();
        if (now - lastMeterUpdate > 80) {
          let sum = 0;
          for (let i = 0; i < channel.length; i += 8) {
            sum += channel[i] * channel[i];
          }
          const rms = Math.sqrt(sum / (channel.length / 8));
          setAudioLevel(Math.min(1, rms * 6));
          lastMeterUpdate = now;
        }

        if (
          ws.readyState === WebSocket.OPEN &&
          wsReadyRef.current &&
          !greetingPlayingRef.current &&
          statusRef.current !== 'connecting' &&
          statusRef.current !== 'greeting'
        ) {
          const base64 = float32ToPcm16Base64(channel);
          ws.send(JSON.stringify({ type: 'audio', data: base64 }));
        }
      };

      source.connect(processor);
      processor.connect(inputCtx.destination);
    };

    ws.onopen = () => {
      wsOpened = true;
      void maybeAttachMicProcessor();
    };

    ws.onmessage = (event) => {
      if (closingRef.current) return;
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        wsReadyRef.current = true;
        if (typeof msg.conversationId === 'string' && msg.conversationId) {
          activeConversationIdRef.current = msg.conversationId;
        }
        if (typeof msg.loadedHistoryCount === 'number') {
          setLoadedHistoryCount(msg.loadedHistoryCount);
        }
        if (!greetingPlayingRef.current) {
          updateStatus('listening');
        }
      } else if (msg.type === 'conversationSync' && typeof msg.conversationId === 'string') {
        activeConversationIdRef.current = msg.conversationId;
        const genAtSync = turnGenRef.current;
        void Promise.resolve(onConversationSyncRef.current?.(msg.conversationId)).finally(() => {
          if (!closingRef.current && turnGenRef.current === genAtSync) {
            setInputCaption('');
            setOutputCaption('');
            isWelcomeCaptionRef.current = false;
          }
        });
      } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
        if (greetingPlayingRef.current) return;
        ignoreTurnAudioRef.current = false;
        if (turnCompleteRef.current || isWelcomeCaptionRef.current) {
          turnCompleteRef.current = false;
          turnGenRef.current += 1;
          setInputCaption('');
          setOutputCaption('');
          isWelcomeCaptionRef.current = false;
        }
        setInputCaption((prev) => {
          const next =
            !prev || /^\s/.test(msg.text) || /\s$/.test(prev) ? prev + msg.text : `${prev} ${msg.text}`;
          return next.slice(-240);
        });
        if (activeSourcesRef.current.length === 0) {
          updateStatus('thinking');
        }
      } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
        if (!ignoreTurnAudioRef.current) {
          if (isWelcomeCaptionRef.current || turnCompleteRef.current) {
            isWelcomeCaptionRef.current = false;
            if (turnCompleteRef.current) {
              turnCompleteRef.current = false;
              turnGenRef.current += 1;
              setInputCaption('');
            }
            setOutputCaption(msg.text.trimStart().slice(-340));
          } else {
            setOutputCaption((prev) => {
              const next =
                !prev || /^\s/.test(msg.text) || /\s$/.test(prev) ? prev + msg.text : `${prev} ${msg.text}`;
              return next.slice(-340);
            });
          }
        }
      } else if (msg.type === 'audio' && typeof msg.data === 'string') {
        if (!ignoreTurnAudioRef.current && !greetingPlayingRef.current) {
          playPcmChunk(msg.data);
        }
      } else if (msg.type === 'interrupted') {
        ignoreTurnAudioRef.current = false;
        stopAllPlayback();
        if (!greetingPlayingRef.current) {
          updateStatus('listening');
        }
      } else if (msg.type === 'turnComplete') {
        ignoreTurnAudioRef.current = false;
        turnCompleteRef.current = true;
        if (activeSourcesRef.current.length === 0 && !greetingPlayingRef.current) {
          updateStatus('listening');
        }
      } else if (msg.type === 'escalated' || msg.type === 'paused') {
        serverHaltedRef.current = true;
        cleanupSession();
        if (typeof msg.conversationId === 'string' && msg.conversationId) {
          activeConversationIdRef.current = msg.conversationId;
          onConversationSyncRef.current?.(msg.conversationId);
        }
        const confMsg =
          typeof msg.message === 'string' && msg.message.trim()
            ? msg.message.trim()
            : 'আপনার অনুরোধটি আমাদের সাপোর্ট অফিসারদের কাছে পৌঁছে গেছে। অফিসাররা খুব দ্রুত আপনার সাথে যোগাযোগ করবেন—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন।';
        setErrorMessage(null);
        setEscalationMessage(confMsg);
        setOutputCaption(confMsg);
        updateStatus('escalated');
      } else if (msg.type === 'escalationError') {
        serverHaltedRef.current = true;
        greetingPlayingRef.current = false;
        ignoreTurnAudioRef.current = true;
        stopAllPlayback();
        setEscalationMessage(null);
        setErrorMessage(msg.message || 'Officer request পাঠানো যাচ্ছে না।');
        updateStatus('error');
      } else if (msg.type === 'error') {
        greetingPlayingRef.current = false;
        stopAllPlayback();
        setEscalationMessage(null);
        setErrorMessage(msg.error || 'Voice session error occurred.');
        updateStatus('error');
      } else if (msg.type === 'closed') {
        if (!closingRef.current && !serverHaltedRef.current && statusRef.current !== 'error') {
          greetingPlayingRef.current = false;
          setErrorMessage('Voice session ended by server.');
          updateStatus('error');
        }
      }
    };

    ws.onerror = () => {
      if (!closingRef.current && !serverHaltedRef.current) {
        stopAllPlayback();
        setErrorMessage('Unable to connect to the real-time AI Voice service.');
        updateStatus('error');
      }
    };

    ws.onclose = () => {
      if (!closingRef.current && !serverHaltedRef.current && statusRef.current !== 'error') {
        stopAllPlayback();
        setErrorMessage(
          statusRef.current === 'connecting'
            ? 'Voice connection closed before session initialized.'
            : 'Voice connection closed unexpectedly.'
        );
        updateStatus('error');
      }
    };

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (closingRef.current || wsRef.current !== ws) {
        for (const track of micStream.getTracks()) track.stop();
        return;
      }
      streamRef.current = micStream;
      micReadyStream = micStream;
      void maybeAttachMicProcessor();
    } catch (err) {
      if (closingRef.current || wsRef.current !== ws) return;
      cleanupSession();
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorMessage('মাইক্রোফোন অনুমতি দেওয়া হয়নি। অনুগ্রহ করে ব্রাউজারে মাইক্রোফোন Allow করুন।');
      } else if (name === 'NotFoundError') {
        setErrorMessage('কোনো মাইক্রোফোন পাওয়া যায়নি।');
      } else {
        setErrorMessage('মাইক্রোফোন অ্যাক্সেস করা যাচ্ছে না।');
      }
      updateStatus('error');
    }
  }, [cleanupSession, finishGreetingSequence, playPcmChunk, stopAllPlayback, voiceLang]);

  useEffect(() => {
    if (!active) {
      welcomePlayedForOpenRef.current = false;
      setLoadedHistoryCount(0);
    }
  }, [active]);

  useEffect(() => {
    if (active) {
      void startSession();
    } else {
      cleanupSession();
      setInputCaption('');
      setOutputCaption('');
      isWelcomeCaptionRef.current = false;
    }
    return () => {
      cleanupSession();
    };
  }, [active, voiceLang, startSession, cleanupSession]);

  useEffect(() => {
    onTranscriptChangeRef.current?.({
      studentText: active ? inputCaption : '',
      aiText: active ? outputCaption : '',
      status,
      active,
    });
  }, [active, inputCaption, outputCaption, status]);

  useEffect(() => {
    if (!active || status !== 'escalated') return;
    const timer = window.setTimeout(() => {
      onClose();
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [active, status, onClose]);

  if (!active) return null;

  const handleCloseVoice = () => {
    const convIdToSync = activeConversationIdRef.current;
    cleanupSession();
    if (convIdToSync) {
      onConversationSyncRef.current?.(convIdToSync);
    }
    onClose();
  };

  const handleInterrupt = () => {
    ignoreTurnAudioRef.current = true;
    greetingPlayingRef.current = false;
    if (greetingEchoGuardTimerRef.current !== null) {
      window.clearTimeout(greetingEchoGuardTimerRef.current);
      greetingEchoGuardTimerRef.current = null;
    }
    stopWelcomeGreeting();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    stopAllPlayback();
    updateStatus(wsReadyRef.current ? 'listening' : 'connecting');
  };

  const handleToggleSpeaker = () => {
    setSpeakerMuted((prev) => {
      const next = !prev;
      if (next) {
        greetingPlayingRef.current = false;
        stopWelcomeGreeting();
        stopAllPlayback();
        if (statusRef.current === 'speaking' || statusRef.current === 'greeting') {
          updateStatus(wsReadyRef.current ? 'listening' : 'connecting');
        }
      }
      return next;
    });
  };

  const statusMeta: Record<VoiceStatus, string> = {
    connecting: 'এআই ভয়েস সংযুক্ত হচ্ছে…',
    greeting: 'এআই স্বাগত জানাচ্ছে…',
    listening: micMuted ? 'মাইক্রোফোন মিউট করা আছে' : 'কথা বলুন — বাংলা বা ইংরেজি শুনছি…',
    thinking: 'উত্তর প্রস্তুত হচ্ছে…',
    speaking: 'এআই উত্তর দিচ্ছে (কথা বললেই থামবে)',
    escalated: 'অনুরোধ পৌঁছেছে — অফিসারের উত্তরের অপেক্ষায়',
    error: 'ভয়েস সংযোগ বিচ্ছিন্ন হয়েছে',
  };

  if (compact) {
    return (
      <div
        data-testid="compact-voice-bar"
        className="rounded-xl border border-indigo-200/80 bg-indigo-50/60 px-3 py-2 shadow-2xs dark:border-indigo-900/60 dark:bg-[#111827]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <div
              style={{
                transform: `scale(${status === 'speaking' || status === 'greeting' ? 1.08 : 1 + audioLevel * 0.12})`,
              }}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-transform ${
                status === 'error'
                  ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                  : status === 'escalated'
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'bg-indigo-600 text-white'
              }`}
            >
              {status === 'error' ? (
                <AlertCircle className="h-3.5 w-3.5" />
              ) : status === 'escalated' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
            </div>
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="font-semibold text-indigo-950 dark:text-indigo-100 whitespace-nowrap">
                AI Voice
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                {statusMeta[status]}
              </span>
              {loadedHistoryCount > 0 && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline text-slate-400">
                    ·
                  </span>
                  <span className="hidden sm:inline text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {loadedHistoryCount} স্মৃতি
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {status !== 'escalated' && (
              <select
                value={voiceLang}
                onChange={(e) => setVoiceLang(e.target.value as VoiceLanguagePreference)}
                aria-label="AI Voice language"
                className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="bn">বাংলা</option>
                <option value="en">English</option>
                <option value="auto">Auto</option>
              </select>
            )}

            {status === 'error' ? (
              <button
                type="button"
                onClick={() => void startSession()}
                className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500 whitespace-nowrap"
              >
                <RotateCcw className="h-3 w-3" />
                <span>আবার কানেক্ট</span>
              </button>
            ) : status === 'escalated' ? null : (
              <>
                <button
                  type="button"
                  onClick={() => setMicMuted((prev) => !prev)}
                  className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-all whitespace-nowrap ${
                    micMuted
                      ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                      : 'border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-50 dark:border-indigo-800/70 dark:bg-slate-800 dark:text-indigo-200 dark:hover:bg-indigo-950/50'
                  }`}
                >
                  {micMuted ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                  <span>{micMuted ? 'Unmute' : 'Mute Mic'}</span>
                </button>

                {(status === 'speaking' || status === 'greeting') && (
                  <button
                    type="button"
                    onClick={handleInterrupt}
                    className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md bg-gradient-to-r from-amber-500 to-orange-500 px-2 text-[11px] font-semibold text-white shadow-xs hover:from-amber-400 hover:to-orange-400 whitespace-nowrap"
                  >
                    <Hand className="h-3 w-3" />
                    <span>Interrupt</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleToggleSpeaker}
                  className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-all whitespace-nowrap ${
                    speakerMuted
                      ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300'
                      : 'border-cyan-200 bg-white text-cyan-800 hover:bg-cyan-50 dark:border-cyan-800/70 dark:bg-slate-800 dark:text-cyan-200 dark:hover:bg-cyan-950/50'
                  }`}
                >
                  {speakerMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                  <span>{speakerMuted ? 'Audio Off' : 'Audio On'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleCloseVoice}
              className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-semibold text-white shadow-xs whitespace-nowrap ${
                status === 'escalated'
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500'
                  : 'bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500'
              }`}
            >
              {status === 'escalated' ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <PhoneOff className="h-3 w-3" />
              )}
              <span>{status === 'escalated' ? 'ঠিক আছে, বন্ধ করুন' : 'বন্ধ করুন'}</span>
            </button>
          </div>
        </div>

        {(escalationMessage || errorMessage) && (
          <div
            className={`mt-1.5 rounded-md px-2.5 py-1 text-[11px] ${
              errorMessage
                ? 'bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                : 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
            }`}
          >
            {errorMessage || escalationMessage}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="shrink-0 rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50/90 via-white to-teal-50/70 p-3.5 shadow-xs dark:border-indigo-900/60 dark:from-indigo-950/40 dark:via-[#111827] dark:to-teal-950/30">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-indigo-100 dark:border-indigo-900/40">
        <div className="flex items-center gap-2 min-w-0">
          <div
            style={{
              transform: `scale(${status === 'speaking' || status === 'greeting' ? 1.08 : 1 + audioLevel * 0.12})`,
            }}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform ${
              status === 'error'
                ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                : status === 'escalated'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-indigo-600 text-white'
            }`}
          >
            {status === 'error' ? (
              <AlertCircle className="h-4 w-4" />
            ) : status === 'escalated' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-indigo-950 dark:text-indigo-200">
                AI Voice Assistant (২৪/৭ এআই সাপোর্ট)
              </span>
              {loadedHistoryCount > 0 && (
                <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200">
                  {loadedHistoryCount} স্মৃতি
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-slate-600 dark:text-slate-400">
              {statusMeta[status]}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            value={voiceLang}
            onChange={(e) => setVoiceLang(e.target.value as VoiceLanguagePreference)}
            aria-label="AI Voice language"
            className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="bn">বাংলা</option>
            <option value="en">English</option>
            <option value="auto">Auto</option>
          </select>
          <button
            type="button"
            onClick={handleCloseVoice}
            className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md bg-gradient-to-r from-rose-600 to-red-600 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:from-rose-500 hover:to-red-500 whitespace-nowrap"
          >
            <PhoneOff className="h-3 w-3" />
            <span>বন্ধ করুন</span>
          </button>
        </div>
      </div>

      {escalationMessage && (
        <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          {escalationMessage}
        </div>
      )}

      {errorMessage && (
        <div className="mt-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {errorMessage}
        </div>
      )}

      {(inputCaption || outputCaption) && (
        <div className="mt-2.5 max-h-28 overflow-y-auto rounded-lg border border-slate-200/80 bg-white/90 px-3 py-2 text-xs space-y-1 dark:border-slate-800 dark:bg-slate-900/80">
          {inputCaption && (
            <div>
              <span className="font-semibold text-slate-500">আপনি: </span>
              <span className="text-slate-800 dark:text-slate-200">{inputCaption}</span>
            </div>
          )}
          {outputCaption && (
            <div>
              <span className="font-semibold text-teal-700 dark:text-teal-400">এআই: </span>
              <span className="text-slate-900 dark:text-slate-100">{outputCaption}</span>
            </div>
          )}
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {status === 'error' ? (
          <button
            type="button"
            onClick={() => void startSession()}
            className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>আবার কানেক্ট করুন</span>
          </button>
        ) : status === 'escalated' ? null : (
          <>
            <button
              type="button"
              onClick={() => setMicMuted((prev) => !prev)}
              className={`hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all whitespace-nowrap ${
                micMuted
                  ? 'border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50 text-amber-800 hover:from-amber-100 hover:to-orange-100 dark:border-amber-700 dark:from-amber-950/60 dark:to-orange-950/40 dark:text-amber-300'
                  : 'border-indigo-200 bg-indigo-50/90 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-200 dark:hover:bg-indigo-900/60'
              }`}
            >
              {micMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              <span>{micMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
            </button>

            {(status === 'speaking' || status === 'greeting') && (
              <button
                type="button"
                onClick={handleInterrupt}
                className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-2.5 text-xs font-semibold text-white shadow-xs hover:from-amber-400 hover:to-orange-400 whitespace-nowrap"
              >
                <Hand className="h-3.5 w-3.5" />
                <span>Interrupt</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleSpeaker}
              className={`hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all whitespace-nowrap ${
                speakerMuted
                  ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300'
                  : 'border-cyan-200 bg-cyan-50/90 text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800/70 dark:bg-cyan-950/50 dark:text-cyan-200 dark:hover:bg-cyan-900/60'
              }`}
            >
              {speakerMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>{speakerMuted ? 'Audio Off' : 'Audio On'}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
