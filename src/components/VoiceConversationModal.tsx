import {
  AlertCircle,
  CheckCircle2,
  Hand,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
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

interface VoiceConversationModalProps {
  open: boolean;
  defaultLanguage?: VoiceLanguagePreference;
  conversationId?: string | null;
  onConversationSync?: (conversationId: string) => void;
  onClose: () => void;
}

type VoiceStatus =
  | 'connecting'
  | 'greeting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'escalated'
  | 'error';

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

export function VoiceConversationModal({
  open,
  defaultLanguage = 'bn',
  conversationId = null,
  onConversationSync,
  onClose,
}: VoiceConversationModalProps) {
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
        // Ignore speechSynthesis cancel errors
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
        // Ignore close errors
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
      if (activeSourcesRef.current.length === 0 && !closingRef.current && statusRef.current === 'speaking') {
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
    // Capture any greeting playback already started synchronously on button click BEFORE cleanup
    const preStartedWelcome = !welcomePlayedForOpenRef.current ? claimActiveWelcomePlayback() : null;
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
        // Ignore close errors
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

    // Play or adopt the instant welcome greeting IMMEDIATELY without waiting for getUserMedia
    if (!welcomePlayedForOpenRef.current) {
      welcomePlayedForOpenRef.current = true;
      const handle = preStartedWelcome ?? startInstantWelcomePlayback({ muted: speakerMutedRef.current });
      welcomeHandleRef.current = handle;
      if (handle.isPlaying) {
        greetingPlayingRef.current = true;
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

    // Start WebSocket + Gemini Live handshake IMMEDIATELY in parallel with microphone capture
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
        onConversationSyncRef.current?.(msg.conversationId);
      } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
        if (greetingPlayingRef.current) return;
        ignoreTurnAudioRef.current = false;
        setInputCaption((prev) => {
          const next = !prev || /^\s/.test(msg.text) || /\s$/.test(prev)
            ? prev + msg.text
            : `${prev} ${msg.text}`;
          return next.slice(-320);
        });
        if (activeSourcesRef.current.length === 0) {
          updateStatus('thinking');
        }
      } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
        if (!ignoreTurnAudioRef.current) {
          setOutputCaption((prev) => {
            const next = !prev || /^\s/.test(msg.text) || /\s$/.test(prev)
              ? prev + msg.text
              : `${prev} ${msg.text}`;
            return next.slice(-420);
          });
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
        if (activeSourcesRef.current.length === 0 && !greetingPlayingRef.current) {
          updateStatus('listening');
        }
      } else if (msg.type === 'escalated') {
        serverHaltedRef.current = true;
        greetingPlayingRef.current = false;
        ignoreTurnAudioRef.current = true;
        stopAllPlayback();
        if (typeof msg.conversationId === 'string' && msg.conversationId) {
          activeConversationIdRef.current = msg.conversationId;
          onConversationSyncRef.current?.(msg.conversationId);
        }
        const confMsg =
          typeof msg.message === 'string' && msg.message.trim()
            ? msg.message.trim()
            : 'আপনার অনুরোধটি সফলভাবে আমাদের অফিসিয়াল সাপোর্ট টিমের কাছে পৌঁছেছে। অ্যাডমিন প্যানেলে অফিসাররা অন্যান্য শিক্ষার্থীদের সহায়তায় ব্যস্ত থাকায় উত্তর দিতে কিছুটা সময় লাগতে পারে। অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন—একজন অফিসার খুব দ্রুত আপনার সাথে যোগাযোগ করবেন।';
        setErrorMessage(null);
        setEscalationMessage(confMsg);
        setOutputCaption(confMsg);
        updateStatus('escalated');
        if (
          !speakerMutedRef.current &&
          typeof window !== 'undefined' &&
          'speechSynthesis' in window
        ) {
          try {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(
              voiceLang === 'en'
                ? 'Your request has reached our support officers. Please wait patiently—an officer will reply very soon.'
                : 'আপনার অনুরোধটি আমাদের সাপোর্ট অফিসারদের কাছে পৌঁছেছে। অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন—একজন অফিসার খুব দ্রুত আপনার সাথে যোগাযোগ করবেন।'
            );
            utter.lang = voiceLang === 'en' ? 'en-US' : 'bn-BD';
            utter.rate = 0.96;
            window.speechSynthesis.speak(utter);
          } catch {
            // Ignore browser TTS error
          }
        }
      } else if (msg.type === 'escalationError') {
        serverHaltedRef.current = true;
        greetingPlayingRef.current = false;
        ignoreTurnAudioRef.current = true;
        stopAllPlayback();
        setEscalationMessage(null);
        setErrorMessage(
          msg.message ||
            'দুঃখিত, এই মুহূর্তে সাপোর্ট অনুরোধ পাঠানো যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
        );
        updateStatus('error');
      } else if (msg.type === 'paused') {
        serverHaltedRef.current = true;
        greetingPlayingRef.current = false;
        ignoreTurnAudioRef.current = true;
        stopAllPlayback();
        if (typeof msg.conversationId === 'string' && msg.conversationId) {
          activeConversationIdRef.current = msg.conversationId;
          onConversationSyncRef.current?.(msg.conversationId);
        }
        setOutputCaption(msg.message || '');
        setEscalationMessage(
          msg.message ||
            'এই কথোপকথনটি আমাদের Student Support Team-এর কাছে আছে। সাপোর্ট টিম উত্তর দিলে বা AI আবার চালু করলে ভয়েস সহায়তা চালু হবে।'
        );
        setErrorMessage(null);
        updateStatus('escalated');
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
        setErrorMessage('Unable to connect to the real-time voice service.');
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
        setErrorMessage(
          'Microphone permission was denied. Please allow microphone access in your browser and try again.'
        );
      } else if (name === 'NotFoundError') {
        setErrorMessage('No microphone device was found on your system.');
      } else {
        setErrorMessage('Unable to access your microphone. Please check device permissions.');
      }
      updateStatus('error');
    }
  }, [cleanupSession, finishGreetingSequence, playPcmChunk, stopAllPlayback, voiceLang]);

  useEffect(() => {
    if (!open) {
      welcomePlayedForOpenRef.current = false;
      setLoadedHistoryCount(0);
    }
  }, [open]);

  const handleCloseVoice = () => {
    const convIdToSync = activeConversationIdRef.current;
    cleanupSession();
    if (convIdToSync) {
      onConversationSyncRef.current?.(convIdToSync);
    }
    onClose();
  };

  useEffect(() => {
    if (open) {
      void startSession();
    } else {
      cleanupSession();
    }
    return () => {
      cleanupSession();
    };
  }, [open, voiceLang, startSession, cleanupSession]);

  if (!open) return null;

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
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
          } catch {
            // Ignore
          }
        }
        stopAllPlayback();
        if (statusRef.current === 'speaking' || statusRef.current === 'greeting') {
          updateStatus(wsReadyRef.current ? 'listening' : 'connecting');
        }
      }
      return next;
    });
  };

  const statusMeta: Record<VoiceStatus, { label: string; sublabel: string }> = {
    connecting: {
      label: 'Connecting Voice Engine…',
      sublabel: 'ভয়েস কানেকশন চালু হচ্ছে…',
    },
    greeting: {
      label: 'Speaking…',
      sublabel: 'এখনই কথা বলতে চাইলে গোল চিহ্নে বা Interrupt-এ ট্যাপ করুন',
    },
    listening: {
      label: micMuted ? 'Microphone Muted' : 'Listening…',
      sublabel: micMuted
        ? 'মাইক্রোফোন মিউট করা আছে'
        : 'বাংলা বা ইংরেজিতে কথা বলুন — Speak naturally',
    },
    thinking: {
      label: 'Thinking…',
      sublabel: 'উত্তর প্রস্তুত হচ্ছে…',
    },
    speaking: {
      label: 'Assistant Speaking',
      sublabel: 'কথা বললেই বা Interrupt চাপলে থামবে',
    },
    escalated: {
      label: 'অনুরোধ পৌঁছেছে',
      sublabel: 'অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন — একজন অফিসার শীঘ্রই উত্তর দেবেন',
    },
    error: {
      label: 'Connection Interrupted',
      sublabel: 'ভয়েস সংযোগে সমস্যা হয়েছে',
    },
  };

  const ringScale =
    status === 'speaking' || status === 'greeting'
      ? 1.12
      : status === 'listening' && !micMuted
        ? 1 + audioLevel * 0.18
        : 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-2 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Haidar Bhai 1 Digital Network Real-Time Voice"
    >
      <div className="flex h-full max-h-[min(640px,calc(100dvh-1rem))] sm:max-h-[min(660px,calc(100dvh-2rem))] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-[#FAFAFB] text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-100">
        {/* Pinned Header */}
        <header className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 sm:px-5 dark:border-slate-800 dark:bg-[#111827]">
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-sm font-semibold">
              Haidar Bhai 1 Digital Network · Voice
            </div>
            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {loadedHistoryCount > 0
                ? `আগের চ্যাটের ${loadedHistoryCount}টি বার্তা স্মৃতিতে যুক্ত আছে`
                : 'Live Bengali & English Voice Assistant'}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <label className="sr-only" htmlFor="voice-lang-select">
              Voice Language
            </label>
            <select
              id="voice-lang-select"
              value={voiceLang}
              onChange={(e) => setVoiceLang(e.target.value as VoiceLanguagePreference)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="bn">বাংলা</option>
              <option value="en">English</option>
              <option value="auto">Auto</option>
            </select>

            <button
              type="button"
              onClick={handleCloseVoice}
              title="লাইন কাটুন / Back to Text Chat"
              className="hb-btn-anim inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 px-2.5 text-xs font-semibold text-rose-700 transition-all hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60 whitespace-nowrap"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              <span>লাইন কাটুন</span>
            </button>

            <button
              type="button"
              onClick={handleCloseVoice}
              aria-label="Close voice window"
              className="hb-btn-anim inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Center Voice Experience */}
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          <div className="mx-auto flex min-h-full w-full max-w-xl flex-col items-center justify-center gap-3.5">
            <div className="relative flex h-28 w-28 shrink-0 items-center justify-center sm:h-32 sm:w-32">
              {/* Animated outer halo */}
              <div
                style={{ transform: `scale(${ringScale})` }}
                className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                  status === 'error'
                    ? 'bg-red-500/10 border border-red-500/30'
                    : status === 'speaking' || status === 'greeting'
                      ? 'bg-teal-500/15 border border-teal-500/40'
                      : status === 'thinking'
                        ? 'bg-amber-500/12 border border-amber-500/35'
                        : 'bg-teal-600/10 border border-teal-600/25'
                }`}
              />

              {/* Core orb */}
              <button
                type="button"
                onClick={status === 'greeting' || status === 'speaking' ? handleInterrupt : undefined}
                disabled={status !== 'greeting' && status !== 'speaking'}
                aria-label={status === 'greeting' || status === 'speaking' ? 'Interrupt and speak now' : undefined}
                className={`relative flex h-20 w-20 items-center justify-center rounded-full border shadow-sm transition-colors sm:h-24 sm:w-24 ${
                  status === 'error'
                    ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
                    : status === 'escalated'
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : status === 'speaking' || status === 'greeting'
                        ? 'cursor-pointer border-teal-500 bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500'
                        : status === 'thinking'
                          ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'border-slate-200 bg-white text-teal-700 dark:border-slate-700 dark:bg-[#111827] dark:text-teal-400'
                }`}
              >
                {status === 'error' ? (
                  <AlertCircle className="h-8 w-8 sm:h-9 sm:w-9" />
                ) : status === 'escalated' ? (
                  <CheckCircle2 className="h-8 w-8 sm:h-9 sm:w-9" />
                ) : status === 'speaking' || status === 'greeting' ? (
                  <Volume2 className="h-8 w-8 sm:h-9 sm:w-9" />
                ) : micMuted ? (
                  <MicOff className="h-8 w-8 text-slate-400 sm:h-9 sm:w-9" />
                ) : (
                  <Mic className="h-8 w-8 sm:h-9 sm:w-9" />
                )}
              </button>
            </div>

            <div className="space-y-0.5 text-center">
              <h2 className="font-display text-lg font-semibold text-slate-900 sm:text-xl dark:text-slate-100">
                {statusMeta[status].label}
              </h2>
              <p className="text-xs text-slate-600 sm:text-sm dark:text-slate-400">
                {statusMeta[status].sublabel}
              </p>
            </div>

            {escalationMessage && (
              <div
                role="status"
                className="w-full max-w-md rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-center text-xs leading-relaxed text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
              >
                {escalationMessage}
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="w-full max-w-md rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-center text-xs leading-relaxed text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                {errorMessage}
              </div>
            )}

            {/* Bounded Scrollable Live Transcripts */}
            {(inputCaption || outputCaption) && (
              <div className="max-h-36 w-full space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3.5 text-xs sm:max-h-44 sm:text-sm dark:border-slate-800 dark:bg-[#111827]">
                {inputCaption && (
                  <div>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      You:{' '}
                    </span>
                    <span className="text-slate-800 dark:text-slate-200">{inputCaption}</span>
                  </div>
                )}
                {outputCaption && (
                  <div>
                    <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
                      Assistant:{' '}
                    </span>
                    <span className="text-slate-900 dark:text-slate-100">{outputCaption}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>

        {/* Pinned Bottom Controls */}
        <footer className="shrink-0 border-t border-slate-200 bg-white px-3 py-3 sm:px-4 sm:py-4 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mx-auto flex flex-wrap items-center justify-center gap-2 sm:gap-2.5">
            {status === 'escalated' ? (
              <button
                type="button"
                onClick={handleCloseVoice}
                className="hb-btn-anim inline-flex h-10 items-center gap-2 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 sm:text-sm whitespace-nowrap"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>চ্যাটে ফিরে যান · Back to Chat</span>
              </button>
            ) : status === 'error' ? (
              <button
                type="button"
                onClick={() => void startSession()}
                className="hb-btn-anim inline-flex h-10 items-center gap-2 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 px-4 text-xs font-medium text-white shadow-sm hover:from-indigo-500 hover:to-violet-500 sm:text-sm whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Reconnect Voice</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setMicMuted((prev) => !prev)}
                  className={`hb-btn-anim inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-all sm:text-sm whitespace-nowrap ${
                    micMuted
                      ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      : 'border-cyan-200 bg-cyan-50/90 text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800/70 dark:bg-cyan-950/50 dark:text-cyan-200 dark:hover:bg-cyan-900/60'
                  }`}
                >
                  {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  <span>{micMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
                </button>

                {(status === 'speaking' || status === 'greeting') && (
                  <button
                    type="button"
                    onClick={handleInterrupt}
                    className="hb-btn-anim inline-flex h-10 items-center gap-1.5 rounded-lg bg-gradient-to-r from-purple-600 to-violet-600 px-3.5 text-xs font-medium text-white shadow-sm hover:from-purple-500 hover:to-violet-500 sm:text-sm whitespace-nowrap"
                  >
                    <Hand className="h-4 w-4" />
                    <span>Interrupt</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleToggleSpeaker}
                  className={`hb-btn-anim inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-all sm:text-sm whitespace-nowrap ${
                    speakerMuted
                      ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      : 'border-sky-200 bg-sky-50/90 text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-200 dark:hover:bg-sky-900/60'
                  }`}
                  aria-label={speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                >
                  {speakerMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  <span>{speakerMuted ? 'Audio Off' : 'Audio On'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleCloseVoice}
              className="hb-btn-anim inline-flex h-10 items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-4 text-xs font-semibold text-white shadow-sm transition-all hover:from-rose-500 hover:to-red-500 sm:text-sm whitespace-nowrap"
            >
              <PhoneOff className="h-4 w-4" />
              <span>লাইন কাটুন · End</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
