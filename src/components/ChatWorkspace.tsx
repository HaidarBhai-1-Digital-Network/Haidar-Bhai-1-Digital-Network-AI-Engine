import {
  AlertCircle,
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Headphones,
  ImagePlus,
  Loader2,
  Mic,
  MonitorOff,
  MonitorUp,
  Moon,
  PanelLeft,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
  UserCheck,
  Voicemail,
  Wand2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import { api } from '../lib/api';
import {
  prefetchWelcomeVoiceAudio,
  warmDecodeWelcomeAudio,
} from '../lib/voiceAudioCache';
import { copyWithToast } from '../lib/toast';
import {
  parseScreenshotMarkers,
  stripScreenshotMarkers,
  type ScreenshotMarker,
  type VisualGuideTab,
  type VisualScreenSpec,
} from '../lib/screenshotMarkers';
import type {
  AIModelDescriptor,
  ApiKeyPoolSummary,
  Conversation,
  GeneratedImageResult,
  ImageQuotaStatus,
  Message,
  MessageAttachment,
  User,
  VoiceLanguagePreference,
} from '../types';
import { AnnotatedScreenshot } from './AnnotatedScreenshot';
import { ApiKeyVisualGuide } from './ApiKeyVisualGuide';
import { MarkdownRenderer } from './MarkdownRenderer';
import { VisualSettingsGuideCard } from './VisualSettingsGuideCard';

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

interface ChatWorkspaceProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  models: AIModelDescriptor[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  conversation: Conversation | null;
  messages: Message[];
  streamingText: string;
  isStreaming: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  onSendMessage: (content: string, attachments?: MessageAttachment[]) => Promise<void>;
  onStopGeneration: () => void;
  onRegenerate: () => Promise<void>;
  onClearConversation: () => Promise<void>;
  onOpenAuth: () => void;
  voiceEnabled: boolean;
  imageUnderstandingEnabled: boolean;
  imageQuota?: ImageQuotaStatus | null;
  onImageQuotaChange?: (quota: ImageQuotaStatus) => void;
  defaultVoiceLanguage?: VoiceLanguagePreference;
  onOpenVoice: () => void;
  onOpenLiveSupport: () => void;
  liveSupportUnlocked?: boolean;
  liveSupportLoading?: boolean;
  liveOfficersOnlineCount?: number;
  user: User | null;
  embedded?: boolean;
  voiceActive?: boolean;
  voiceStudentCaption?: string;
  voiceAiCaption?: string;
  voiceFooterNode?: ReactNode;
  keyPoolSummary?: ApiKeyPoolSummary | null;
  onOpenApiKeys?: () => void;
  isFreeStudentLocked?: boolean;
  onOpenPaidUpgrade?: () => void;
}

async function compressImageFile(file: File): Promise<MessageAttachment> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const rawMime = (file.type || '').toLowerCase();
  const normalizedFallbackMime =
    rawMime === 'image/jpg'
      ? 'image/jpeg'
      : /^image\/(png|jpeg|webp|gif|heic|heif|avif)$/.test(rawMime)
        ? rawMime
        : 'image/jpeg';

  return await new Promise<MessageAttachment>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ kind: 'image', mimeType: normalizedFallbackMime, dataUrl, name: file.name });
        return;
      }
      // Always paint a white backdrop so transparent PNGs convert cleanly to JPEG
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const isSmallPng = rawMime === 'image/png' && dataUrl.length < 1_100_000;
      const outputMime = isSmallPng ? 'image/png' : 'image/jpeg';
      const compressed = canvas.toDataURL(outputMime, 0.84);
      const useCompressed =
        ! /^image\/(png|jpeg|webp|gif)$/.test(rawMime) ||
        compressed.length < dataUrl.length ||
        dataUrl.length > 2_000_000;
      resolve({
        kind: 'image',
        mimeType: useCompressed ? outputMime : normalizedFallbackMime,
        dataUrl: useCompressed ? compressed : dataUrl,
        name: file.name,
      });
    };
    img.onerror = () => {
      resolve({ kind: 'image', mimeType: normalizedFallbackMime, dataUrl, name: file.name });
    };
    img.src = dataUrl;
  });
}

function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function assistantAskedForScreenshot(content: string): boolean {
  const clean = stripScreenshotMarkers(content);
  return /(screenshot\s*(upload|দিন|দাও|পাঠান|শেয়ার|share|attach|লাগবে|প্রয়োজন|দিতে)|স্ক্রিনশট\s*(আপলোড|দিন|দাও|পাঠান|শেয়ার|লাগবে|প্রয়োজন|দিতে)|upload\s+(a\s+)?screenshot|share\s+(a\s+)?screenshot|attach\s+(a\s+)?screenshot|close-up\s+screenshot)/i.test(
    clean
  );
}

export function ChatWorkspace({
  sidebarOpen,
  onToggleSidebar,
  theme,
  onToggleTheme,
  models,
  selectedModel,
  onSelectModel,
  conversation,
  messages,
  streamingText,
  isStreaming,
  errorMessage,
  onDismissError,
  onSendMessage,
  onStopGeneration,
  onRegenerate,
  onClearConversation,
  onOpenAuth,
  voiceEnabled,
  imageUnderstandingEnabled,
  imageQuota = null,
  onImageQuotaChange,
  defaultVoiceLanguage = 'bn',
  onOpenVoice,
  onOpenLiveSupport,
  liveSupportUnlocked = false,
  liveSupportLoading = false,
  liveOfficersOnlineCount = 0,
  user,
  embedded = false,
  voiceActive = false,
  voiceStudentCaption = '',
  voiceAiCaption = '',
  voiceFooterNode = null,
  keyPoolSummary = null,
  onOpenApiKeys,
  isFreeStudentLocked = false,
  onOpenPaidUpgrade,
}: ChatWorkspaceProps) {
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<MessageAttachment[]>([]);
  const [isComposing, setIsComposing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  // Inline AI Image Generation Studio state
  const [imageStudioOpen, setImageStudioOpen] = useState(false);
  const [imgPrompt, setImgPrompt] = useState('');
  const [imgAspectRatio, setImgAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:4'>('1:1');
  const [imgQuality, setImgQuality] = useState<'standard' | 'hd'>('standard');
  const [imgGenerating, setImgGenerating] = useState(false);
  const [imgError, setImgError] = useState<string | null>(null);
  const [generatedImage, setGeneratedImage] = useState<GeneratedImageResult | null>(null);

  const [voiceTypingActive, setVoiceTypingActive] = useState(false);
  const [voiceTypingMode, setVoiceTypingMode] = useState<'speech' | 'recorder' | null>(null);
  const [voiceTypingLang, setVoiceTypingLang] = useState<'bn' | 'en'>(
    defaultVoiceLanguage === 'en' ? 'en' : 'bn'
  );
  const [voiceTypingTranscribing, setVoiceTypingTranscribing] = useState(false);
  const [voiceTypingError, setVoiceTypingError] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const [voiceMsgRecording, setVoiceMsgRecording] = useState(false);
  const [voiceMsgTranscribing, setVoiceMsgTranscribing] = useState(false);
  const [voiceMsgSeconds, setVoiceMsgSeconds] = useState(0);
  const [voiceMsgError, setVoiceMsgError] = useState<string | null>(null);

  const [screenShareActive, setScreenShareActive] = useState(false);
  const [screenShareStarting, setScreenShareStarting] = useState(false);
  const [screenShareError, setScreenShareError] = useState<string | null>(null);
  const [screenCapturing, setScreenCapturing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoSendNextUploadRef = useRef(false);
  const autoAnalyzeScreenShareRef = useRef(false);
  const latestInputRef = useRef(input);
  const latestIsStreamingRef = useRef(isStreaming);
  const latestOnSendMessageRef = useRef(onSendMessage);
  latestInputRef.current = input;
  latestIsStreamingRef.current = isStreaming;
  latestOnSendMessageRef.current = onSendMessage;
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);

  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recorderTimerRef = useRef<number | null>(null);
  const dictationBaseRef = useRef('');
  const dictationFinalRef = useRef('');
  const voiceTypingManualStopRef = useRef(false);
  const voiceTypingDiscardRef = useRef(false);

  const voiceMsgRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceMsgStreamRef = useRef<MediaStream | null>(null);
  const voiceMsgChunksRef = useRef<Blob[]>([]);
  const voiceMsgTimerRef = useRef<number | null>(null);
  const voiceMsgCancelRef = useRef(false);
  const voiceMsgStartedAtRef = useRef<number>(0);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    shouldAutoScrollRef.current = true;
  }, [conversation?.id]);

  const handleMainScroll = useCallback(() => {
    const el = mainScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 120;
  }, []);

  useEffect(() => {
    const el = mainScrollRef.current;
    if (!el || !shouldAutoScrollRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, streamingText, isStreaming, voiceActive, voiceStudentCaption, voiceAiCaption]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const stopVoiceTyping = useCallback((discard = false) => {
    voiceTypingManualStopRef.current = true;
    voiceTypingDiscardRef.current = discard;
    if (discard) {
      dictationBaseRef.current = '';
      dictationFinalRef.current = '';
    }
    if (speechRecRef.current) {
      try {
        if (discard) {
          speechRecRef.current.abort();
        } else {
          speechRecRef.current.stop();
        }
      } catch {
        // Ignore stop errors
      }
      speechRecRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    if (recorderTimerRef.current !== null) {
      window.clearInterval(recorderTimerRef.current);
      recorderTimerRef.current = null;
    }
    setVoiceTypingActive(false);
    setVoiceTypingMode(null);
  }, []);

  const stopVoiceMessage = useCallback((cancel = false) => {
    voiceMsgCancelRef.current = cancel;
    if (voiceMsgRecorderRef.current && voiceMsgRecorderRef.current.state !== 'inactive') {
      try {
        voiceMsgRecorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    if (voiceMsgTimerRef.current !== null) {
      window.clearInterval(voiceMsgTimerRef.current);
      voiceMsgTimerRef.current = null;
    }
    if (cancel) {
      setVoiceMsgRecording(false);
      setVoiceMsgSeconds(0);
    }
  }, []);

  useEffect(() => {
    return () => {
      voiceTypingManualStopRef.current = true;
      voiceMsgCancelRef.current = true;
      try {
        speechRecRef.current?.abort();
      } catch {
        // Ignore cleanup errors
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore cleanup errors
        }
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (recorderTimerRef.current !== null) {
        window.clearInterval(recorderTimerRef.current);
      }
      if (voiceMsgRecorderRef.current && voiceMsgRecorderRef.current.state !== 'inactive') {
        try {
          voiceMsgRecorderRef.current.stop();
        } catch {
          // Ignore cleanup errors
        }
      }
      voiceMsgStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (voiceMsgTimerRef.current !== null) {
        window.clearInterval(voiceMsgTimerRef.current);
      }
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    };
  }, []);

  const stopScreenShare = useCallback(() => {
    autoAnalyzeScreenShareRef.current = false;
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    setScreenShareActive(false);
  }, []);

  const captureScreenShareFrame = useCallback(async (): Promise<MessageAttachment | null> => {
    const stream = screenStreamRef.current;
    const videoEl = screenVideoRef.current;
    if (!stream || !videoEl) return null;

    if (videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const timer = window.setTimeout(done, 1200);
        videoEl.addEventListener(
          'loadeddata',
          () => {
            window.clearTimeout(timer);
            done();
          },
          { once: true }
        );
      });
    }

    const srcW = videoEl.videoWidth;
    const srcH = videoEl.videoHeight;
    if (!srcW || !srcH) return null;

    const maxDim = 1440;
    const scale = srcW > maxDim || srcH > maxDim ? Math.min(maxDim / srcW, maxDim / srcH) : 1;
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(videoEl, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    return {
      kind: 'image',
      mimeType: 'image/jpeg',
      dataUrl,
      name: `screen-share-${Date.now()}.jpg`,
    };
  }, []);

  useEffect(() => {
    if (!screenShareActive) return;
    let cancelled = false;
    let settleTimer: number | null = null;
    const videoEl = screenVideoRef.current;
    const stream = screenStreamRef.current;
    if (videoEl && stream) {
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => {
        // Autoplay fallback handled when stream frames arrive
      });

      if (autoAnalyzeScreenShareRef.current) {
        settleTimer = window.setTimeout(async () => {
          if (cancelled || !autoAnalyzeScreenShareRef.current) return;
          autoAnalyzeScreenShareRef.current = false;
          if (latestIsStreamingRef.current) return;
          setScreenCapturing(true);
          try {
            const frame = await captureScreenShareFrame();
            if (!cancelled && frame && !latestIsStreamingRef.current) {
              const draftText = latestInputRef.current.trim();
              const promptText =
                draftText ||
                'আমি আমার স্ক্রিন শেয়ার করেছি। অনুগ্রহ করে এই স্ক্রিনের প্রতিটি গুরুত্বপূর্ণ সেটিংস, মেনু ও বাটন লাল মার্ক করে ধাপে ধাপে (১, ২, ৩...) পাই-টু-পাই বুঝিয়ে দিন এবং কোনো সমস্যা থাকলে সমাধানের পুরো প্রক্রিয়া দেখিয়ে দিন।';
              shouldAutoScrollRef.current = true;
              if (draftText) {
                setInput('');
              }
              await latestOnSendMessageRef.current(promptText, [frame]);
            }
          } finally {
            if (!cancelled) {
              setScreenCapturing(false);
            }
          }
        }, 700);
      }
    }
    return () => {
      cancelled = true;
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
    };
  }, [screenShareActive, captureScreenShareFrame]);

  const startScreenShare = useCallback(async () => {
    if (!imageUnderstandingEnabled || isStreaming || screenShareStarting) return;
    if (conversation?.supportState === 'WAITING_FOR_HUMAN' || conversation?.supportState === 'HUMAN_ACTIVE') {
      setScreenShareError(
        'আপনার অনুরোধটি সাপোর্ট অফিসারদের কাছে পাঠানো হয়েছে। অফিসাররা খুব দ্রুত আপনার সাথে যোগাযোগ করবেন—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন।'
      );
      return;
    }
    setScreenShareError(null);

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isInApp = /FBAN|FBAV|Instagram|Messenger|Line\/|Twitter|WhatsApp|Snapchat/i.test(ua);
    const isMobile = isIOS || /Android|Mobile/i.test(ua);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      if (isIOS) {
        setScreenShareError(
          'iPhone/iPad ব্রাউজারে Apple সরাসরি স্ক্রিন শেয়ার অনুমোদন করে না। পাশের Screenshot বাটন চেপে স্ক্রিনশট পাঠান — AI সাথে সাথে দেখে সমাধান দেবে।'
        );
      } else if (isInApp) {
        setScreenShareError(
          'Messenger/Facebook/WhatsApp-এর ভেতরের ব্রাউজারে স্ক্রিন শেয়ার কাজ করে না। ডান উপরের মেনু (⋮) থেকে "Open in Chrome" চাপুন, অথবা পাশের Screenshot বাটন ব্যবহার করুন।'
        );
      } else if (isMobile) {
        setScreenShareError(
          'আপনার মোবাইলের এই ব্রাউজারে সরাসরি স্ক্রিন শেয়ার সাপোর্ট করে না। Google Chrome-এ খুলুন অথবা পাশের Screenshot বাটন দিয়ে স্ক্রিনশট পাঠান।'
        );
      } else {
        setScreenShareError(
          'এই ব্রাউজার বা প্রিভিউ উইন্ডোতে সরাসরি স্ক্রিন শেয়ার অনুমোদিত নয়। অনুগ্রহ করে ডানপাশের "নতুন ট্যাবে খুলুন" চাপুন অথবা পাশের Screenshot বাটন / Ctrl+V ব্যবহার করুন।'
        );
      }
      return;
    }

    setScreenShareStarting(true);
    try {
      let stream: MediaStream;
      try {
        const displayOptions = isMobile
          ? ({
              video: {
                width: { ideal: 1280, max: 1920 },
                height: { ideal: 720, max: 1280 },
                frameRate: { ideal: 15, max: 30 },
              },
              audio: false,
            } as DisplayMediaStreamOptions)
          : ({
              video: {
                displaySurface: 'window',
                width: { ideal: 1920, max: 3840 },
                height: { ideal: 1080, max: 2160 },
                frameRate: { ideal: 15, max: 30 },
              },
              audio: false,
              selfBrowserSurface: 'exclude',
              surfaceSwitching: 'include',
              preferCurrentTab: false,
            } as DisplayMediaStreamOptions);
        stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
      } catch (firstErr) {
        const firstName = firstErr instanceof DOMException ? firstErr.name : '';
        if (
          firstName === 'AbortError' ||
          firstName === 'NotAllowedError' ||
          firstName === 'PermissionDeniedError' ||
          firstName === 'SecurityError'
        ) {
          throw firstErr;
        }
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) {
        stream.getTracks().forEach((t) => t.stop());
        setScreenShareError('স্ক্রিন শেয়ারের ভিডিও স্ট্রিম পাওয়া যায়নি। আবার চেষ্টা করুন।');
        return;
      }

      try {
        videoTrack.contentHint = 'detail';
      } catch {
        // Ignore unsupported contentHint
      }

      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      videoTrack.onended = () => {
        stopScreenShare();
      };

      screenStreamRef.current = stream;
      autoAnalyzeScreenShareRef.current = true;
      setScreenShareActive(true);
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      const errMsg = err instanceof Error ? err.message : '';
      if (errName === 'AbortError') {
        // User dismissed picker
      } else if (/permissions policy|display-capture|disallowed/i.test(errMsg)) {
        setScreenShareError(
          'এমবেডেড প্রিভিউ ফ্রেমে ব্রাউজার স্ক্রিন শেয়ার আটকে দিয়েছে। ডানপাশের "নতুন ট্যাবে খুলুন" বাটনে গিয়ে স্ক্রিন শেয়ার করুন অথবা পাশের Screenshot বাটন / Ctrl+V ব্যবহার করুন।'
        );
      } else if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setScreenShareError(
          isMobile
            ? 'স্ক্রিন শেয়ারের অনুমতি দেওয়া হয়নি। পপ-আপ এলে "Start now / Allow" চাপুন, অথবা পাশের Screenshot বাটন ব্যবহার করুন।'
            : 'স্ক্রিন শেয়ারের অনুমতি দেওয়া হয়নি। ব্রাউজার প্রম্পট থেকে Allow করুন অথবা পাশের Screenshot বাটন ব্যবহার করুন।'
        );
      } else {
        setScreenShareError(
          isMobile
            ? 'মোবাইলে এই ব্রাউজার থেকে স্ক্রিন শেয়ার করা যায়নি। Google Chrome-এ খুলুন অথবা পাশের Screenshot বাটন ব্যবহার করুন।'
            : 'স্ক্রিন শেয়ার শুরু করা যায়নি। পাশের Screenshot বাটন বা Ctrl+V ব্যবহার করতে পারেন।'
        );
      }
      stopScreenShare();
    } finally {
      setScreenShareStarting(false);
    }
  }, [imageUnderstandingEnabled, isStreaming, screenShareStarting, stopScreenShare]);

  const toggleScreenShare = useCallback(() => {
    if (screenShareActive) {
      stopScreenShare();
    } else {
      void startScreenShare();
    }
  }, [screenShareActive, startScreenShare, stopScreenShare]);

  const handleCaptureAndAttachScreen = useCallback(async () => {
    if (!screenShareActive || screenCapturing || pendingAttachments.length >= 3) return;
    setScreenCapturing(true);
    try {
      const frame = await captureScreenShareFrame();
      if (!frame) {
        setScreenShareError('শেয়ার করা স্ক্রিনের ফ্রেম ক্যাপচার করা যায়নি, আবার চেষ্টা করুন।');
        return;
      }
      setPendingAttachments((prev) => [...prev, frame].slice(0, 3));
      requestAnimationFrame(() => textareaRef.current?.focus());
    } finally {
      setScreenCapturing(false);
    }
  }, [captureScreenShareFrame, pendingAttachments.length, screenCapturing, screenShareActive]);

  const handleCaptureAndAskAi = useCallback(async () => {
    if (
      !screenShareActive ||
      isStreaming ||
      screenCapturing ||
      conversation?.supportState === 'WAITING_FOR_HUMAN' ||
      conversation?.supportState === 'HUMAN_ACTIVE'
    ) {
      return;
    }
    setScreenCapturing(true);
    try {
      const frame = await captureScreenShareFrame();
      if (!frame) {
        setScreenShareError('শেয়ার করা স্ক্রিনের ফ্রেম ক্যাপচার করা যায়নি, আবার চেষ্টা করুন।');
        return;
      }
      const nextText =
        input.trim() ||
        'আমার শেয়ার করা স্ক্রিনের প্রতিটি গুরুত্বপূর্ণ সেটিংস ও বাটন লাল মার্ক করে ধাপে ধাপে (১, ২, ৩...) পাই-টু-পাই বুঝিয়ে দিন।';
      const attachmentsToSend = [...pendingAttachments, frame].slice(0, 3);
      shouldAutoScrollRef.current = true;
      setInput('');
      setPendingAttachments([]);
      await onSendMessage(nextText, attachmentsToSend);
    } finally {
      setScreenCapturing(false);
    }
  }, [captureScreenShareFrame, input, isStreaming, onSendMessage, pendingAttachments, screenCapturing, screenShareActive]);

  useEffect(() => {
    setConfirmClear(false);
    setPendingAttachments([]);
    autoSendNextUploadRef.current = false;
    setVoiceTypingError(null);
    setVoiceMsgError(null);
    stopVoiceTyping();
    stopVoiceMessage(true);
  }, [conversation?.id, stopVoiceTyping, stopVoiceMessage]);

  const startVoiceMessage = useCallback(async () => {
    if (isStreaming || voiceMsgTranscribing) return;
    if (voiceTypingActive) {
      stopVoiceTyping();
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setVoiceMsgError('আপনার ব্রাউজারে ভয়েস মেসেজ সাপোর্ট পাওয়া যায়নি।');
      return;
    }

    try {
      setVoiceMsgError(null);
      voiceMsgCancelRef.current = false;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceMsgStreamRef.current = stream;

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      voiceMsgChunksRef.current = [];
      voiceMsgRecorderRef.current = recorder;
      voiceMsgStartedAtRef.current = Date.now();
      setVoiceMsgSeconds(0);
      setVoiceMsgRecording(true);

      voiceMsgTimerRef.current = window.setInterval(() => {
        setVoiceMsgSeconds((s) => s + 1);
      }, 1000);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceMsgChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (voiceMsgTimerRef.current !== null) {
          window.clearInterval(voiceMsgTimerRef.current);
          voiceMsgTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        voiceMsgStreamRef.current = null;
        voiceMsgRecorderRef.current = null;
        setVoiceMsgRecording(false);

        const wasCancelled = voiceMsgCancelRef.current;
        const durationSec = Math.max(1, Math.round((Date.now() - voiceMsgStartedAtRef.current) / 1000));
        const rawMime = recorder.mimeType || 'audio/webm';
        const cleanMime = rawMime.split(';')[0].trim() || 'audio/webm';
        const blob = new Blob(voiceMsgChunksRef.current, { type: cleanMime });
        voiceMsgChunksRef.current = [];

        if (wasCancelled || blob.size < 400) {
          return;
        }

        setVoiceMsgTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Audio read failed'));
            reader.readAsDataURL(blob);
          });
          await onSendMessage('', [
            {
              kind: 'audio',
              mimeType: cleanMime,
              dataUrl: base64,
              name: `voice-message-${Date.now()}.webm`,
              durationSec,
            },
          ]);
        } catch (err) {
          setVoiceMsgError(
            err instanceof Error ? err.message : 'ভয়েস মেসেজ পাঠানো যায়নি। আবার চেষ্টা করুন।'
          );
        } finally {
          setVoiceMsgTranscribing(false);
        }
      };

      recorder.start(250);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/Permission|NotAllowed/i.test(msg)) {
        setVoiceMsgError('মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে Allow করুন।');
      } else {
        setVoiceMsgError('মাইক্রোফোন চালু করা যায়নি। ডিভাইস সেটিংস চেক করুন।');
      }
      setVoiceMsgRecording(false);
    }
  }, [isStreaming, onSendMessage, stopVoiceTyping, voiceMsgTranscribing, voiceTypingActive, voiceTypingLang]);

  const toggleVoiceMessage = () => {
    if (isFreeStudentLocked) {
      setVoiceMsgError(
        'ফ্রি স্টুডেন্ট অ্যাকাউন্টে ভয়েস মেসেজ ব্যবহার করতে উপরে API Keys (5 + 5) থেকে নিজের API Key যুক্ত করুন।'
      );
      onOpenApiKeys?.();
      return;
    }
    if (voiceMsgRecording) {
      stopVoiceMessage(false);
    } else {
      void startVoiceMessage();
    }
  };

  const appendDictatedText = useCallback((spoken: string) => {
    const cleaned = spoken.trim();
    if (!cleaned) return;
    setInput((prev) => {
      const trimmedPrev = prev.trimEnd();
      return trimmedPrev ? `${trimmedPrev} ${cleaned}` : cleaned;
    });
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, []);

  const startRecorderFallback = useCallback(
    async (lang: 'bn' | 'en') => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setVoiceTypingError('আপনার ব্রাউজারে ভয়েস টাইপিং সাপোর্ট পাওয়া যায়নি। অনুগ্রহ করে Chrome বা Edge ব্যবহার করুন।');
        setVoiceTypingActive(false);
        setVoiceTypingMode(null);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : '';
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        audioChunksRef.current = [];
        mediaRecorderRef.current = recorder;
        setRecordingSeconds(0);
        setVoiceTypingMode('recorder');
        setVoiceTypingActive(true);
        setVoiceTypingError(null);

        recorderTimerRef.current = window.setInterval(() => {
          setRecordingSeconds((s) => s + 1);
        }, 1000);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          if (recorderTimerRef.current !== null) {
            window.clearInterval(recorderTimerRef.current);
            recorderTimerRef.current = null;
          }
          stream.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
          mediaRecorderRef.current = null;

          const mimeType = recorder.mimeType || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: mimeType });
          audioChunksRef.current = [];
          const wasDiscarded = voiceTypingDiscardRef.current;
          voiceTypingDiscardRef.current = false;

          if (wasDiscarded || blob.size < 400) {
            setVoiceTypingActive(false);
            setVoiceTypingMode(null);
            return;
          }

          setVoiceTypingTranscribing(true);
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
              conversationId: conversation?.id,
            });
            if (result.text) {
              appendDictatedText(result.text);
            } else {
              setVoiceTypingError('কোনো কথা পরিষ্কার শোনা যায়নি, আবার চেষ্টা করুন।');
            }
          } catch (err) {
            setVoiceTypingError(
              err instanceof Error ? err.message : 'ভয়েস থেকে লেখা তৈরি করা যায়নি। আবার চেষ্টা করুন।'
            );
          } finally {
            setVoiceTypingTranscribing(false);
          }
        };

        recorder.start(250);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/Permission|NotAllowed/i.test(msg)) {
          setVoiceTypingError('মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে মাইক্রোফোন Allow করুন।');
        } else {
          setVoiceTypingError('মাইক্রোফোন চালু করা যায়নি। অনুগ্রহ করে ডিভাইস সেটিংস চেক করুন।');
        }
        setVoiceTypingActive(false);
        setVoiceTypingMode(null);
      }
    },
    [appendDictatedText]
  );

  const startVoiceTyping = useCallback(
    (langOverride?: 'bn' | 'en') => {
      if (isStreaming || voiceTypingTranscribing) return;
      const activeLang = langOverride ?? voiceTypingLang;
      setVoiceTypingError(null);
      voiceTypingManualStopRef.current = false;

      const SpeechRec = getSpeechRecognitionConstructor();
      if (!SpeechRec) {
        void startRecorderFallback(activeLang);
        return;
      }

      try {
        const recognition = new SpeechRec();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = activeLang === 'en' ? 'en-US' : 'bn-BD';

        dictationBaseRef.current = input.trimEnd();
        dictationFinalRef.current = '';
        speechRecRef.current = recognition;
        setVoiceTypingMode('speech');
        setVoiceTypingActive(true);

        recognition.onresult = (event) => {
          let interimText = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const transcript = result[0]?.transcript ?? '';
            if (result.isFinal) {
              dictationFinalRef.current = `${dictationFinalRef.current} ${transcript}`.trim();
            } else {
              interimText += transcript;
            }
          }
          const spokenCombined = [dictationFinalRef.current, interimText.trim()]
            .filter(Boolean)
            .join(' ')
            .trim();
          const merged = [dictationBaseRef.current, spokenCombined]
            .filter(Boolean)
            .join(' ');
          setInput(merged);
        };

        recognition.onerror = (event) => {
          const errCode = event.error;
          if (errCode === 'aborted' || voiceTypingManualStopRef.current) return;
          if (errCode === 'not-allowed' || errCode === 'audio-capture') {
            setVoiceTypingError('মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে মাইক্রোফোন Allow করুন।');
            setVoiceTypingActive(false);
            setVoiceTypingMode(null);
            speechRecRef.current = null;
            return;
          }
          // Network or service-not-allowed in embedded iframes -> seamlessly fall back to MediaRecorder + Gemini transcription
          if (errCode === 'network' || errCode === 'service-not-allowed' || errCode === 'language-not-supported') {
            try {
              recognition.abort();
            } catch {
              // Ignore
            }
            speechRecRef.current = null;
            void startRecorderFallback(activeLang);
            return;
          }
          if (errCode === 'no-speech') {
            setVoiceTypingError('কোনো কথা শোনা যায়নি, আবার চেষ্টা করুন।');
          }
        };

        recognition.onend = () => {
          if (speechRecRef.current === recognition) {
            speechRecRef.current = null;
            setVoiceTypingActive(false);
            setVoiceTypingMode(null);
          }
        };

        recognition.start();
      } catch {
        speechRecRef.current = null;
        void startRecorderFallback(activeLang);
      }
    },
    [input, isStreaming, startRecorderFallback, voiceTypingLang, voiceTypingTranscribing]
  );

  const toggleVoiceTyping = () => {
    if (isHumanHandling) {
      setVoiceTypingError(
        'আপনার অনুরোধটি সাপোর্ট অফিসারদের কাছে পাঠানো হয়েছে। অফিসাররা উত্তর না দেওয়া পর্যন্ত ভয়েস টাইপিং সাময়িকভাবে বন্ধ রাখা হয়েছে—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন।'
      );
      return;
    }
    if (isFreeStudentLocked) {
      setVoiceTypingError(
        'ফ্রি স্টুডেন্ট অ্যাকাউন্টে ভয়েস টাইপিং চালু করতে উপরে API Keys (5 + 5) থেকে নিজের API Key যুক্ত করুন।'
      );
      onOpenApiKeys?.();
      return;
    }
    if (voiceTypingActive) {
      stopVoiceTyping();
    } else {
      startVoiceTyping();
    }
  };

  const handleAddImageFiles = async (files: FileList | File[], autoSend = false) => {
    if (!imageUnderstandingEnabled) return;
    const validFiles = Array.from(files).filter((f) =>
      /^image\/(png|jpeg|jpg|webp|gif)$/i.test(f.type)
    );
    if (validFiles.length === 0) return;

    if (autoSend && !isStreaming) {
      const toProcess = validFiles.slice(0, 3);
      const processed = await Promise.all(toProcess.map(compressImageFile));
      const trimmed = input.trim();
      setInput('');
      setPendingAttachments([]);
      await onSendMessage(
        trimmed || 'এই হলো আমার screen-এর screenshot, অনুগ্রহ করে দেখে পরবর্তী ধাপ বলুন।',
        processed
      );
      return;
    }

    const slotsLeft = Math.max(0, 3 - pendingAttachments.length);
    const toProcess = validFiles.slice(0, slotsLeft);
    const processed = await Promise.all(toProcess.map(compressImageFile));
    setPendingAttachments((prev) => [...prev, ...processed].slice(0, 3));
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!imageUnderstandingEnabled) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleAddImageFiles(imageFiles);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!imageUnderstandingEnabled) return;
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      void handleAddImageFiles(e.dataTransfer.files);
    }
  };

  const handleSubmit = async () => {
    if (isFreeStudentLocked) {
      onOpenApiKeys?.();
      return;
    }
    if (voiceTypingActive) {
      stopVoiceTyping(true);
    }
    const trimmed = input.trim();
    if ((!trimmed && pendingAttachments.length === 0 && !screenShareActive) || isStreaming) return;

    let attachmentsList = [...pendingAttachments];
    if (screenShareActive && attachmentsList.length < 3) {
      const liveFrame = await captureScreenShareFrame();
      if (liveFrame) {
        attachmentsList = [...attachmentsList, liveFrame].slice(0, 3);
      }
    }

    const messageText =
      trimmed ||
      (attachmentsList.length > 0 && screenShareActive
        ? 'আমার শেয়ার করা স্ক্রিনটি দেখে সমস্যাটি সমাধানের ধাপ বলুন।'
        : '');

    if (!messageText && attachmentsList.length === 0) return;

    const attachmentsToSend = attachmentsList.length > 0 ? attachmentsList : undefined;
    shouldAutoScrollRef.current = true;
    setInput('');
    setPendingAttachments([]);
    await onSendMessage(messageText, attachmentsToSend);
  };

  const handleGenerateImage = async () => {
    if (isHumanHandling) {
      setImgError(
        'আপনার অনুরোধটি সাপোর্ট অফিসারদের কাছে পাঠানো হয়েছে। অফিসাররা উত্তর না দেওয়া পর্যন্ত ছবি তৈরি সুবিধাটি সাময়িকভাবে বন্ধ রাখা হয়েছে—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন।'
      );
      return;
    }
    const cleanPrompt = imgPrompt.trim();
    if (cleanPrompt.length < 3 || imgGenerating) {
      setImgError('ছবি তৈরির বর্ণনা (কমপক্ষে ৩ অক্ষর) লিখুন।');
      return;
    }
    setImgError(null);
    setImgGenerating(true);
    try {
      const refImage = pendingAttachments.find((a) => a.kind === 'image')?.dataUrl;
      const result = await api.generateImage({
        prompt: cleanPrompt,
        aspectRatio: imgAspectRatio,
        quality: imgQuality,
        sourceImageDataUrl: refImage,
        conversationId: conversation?.id,
      });
      setGeneratedImage(result);
      if (result.quota && onImageQuotaChange) {
        onImageQuotaChange(result.quota);
      }
    } catch (err) {
      setImgError(
        err instanceof Error ? err.message : 'AI দিয়ে ছবি তৈরি করা যায়নি।'
      );
    } finally {
      setImgGenerating(false);
    }
  };

  const handleAttachGeneratedImage = () => {
    if (!generatedImage) return;
    setPendingAttachments((prev) =>
      [
        ...prev,
        {
          kind: 'image' as const,
          mimeType: generatedImage.mimeType,
          dataUrl: generatedImage.dataUrl,
          name: `ai-generated-${Date.now()}.png`,
        },
      ].slice(0, 3)
    );
    if (!input.trim() && imgPrompt.trim()) {
      setInput(`এই AI-তৈরি ছবিটি সম্পর্কে: ${imgPrompt.trim()}`);
    }
    setImageStudioOpen(false);
  };

  const handleCopy = async (id: string, text: string) => {
    const ok = await copyWithToast(text, 'মেসেজ কপি হয়েছে!');
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const uniqueMessages = useMemo(() => {
    if (messages.length <= 1) return messages;
    const seen = new Set<string>();
    const out: Message[] = [];
    for (const m of messages) {
      if (!m || !m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
    return out;
  }, [messages]);

  const hasMessages = uniqueMessages.length > 0 || isStreaming || Boolean(voiceActive);
  const lastAssistantIndex = [...uniqueMessages]
    .reverse()
    .findIndex((m) => m.role === 'assistant' && m.senderType !== 'officer' && m.senderType !== 'system');
  const latestAssistantId =
    lastAssistantIndex !== -1
      ? uniqueMessages[uniqueMessages.length - 1 - lastAssistantIndex].id
      : null;
  const supportState = conversation?.supportState;
  const isHumanHandling =
    supportState === 'WAITING_FOR_HUMAN' || supportState === 'HUMAN_ACTIVE';

  useEffect(() => {
    if (!isHumanHandling) return;
    setImageStudioOpen(false);
    stopScreenShare();
    stopVoiceTyping(true);
  }, [isHumanHandling, stopScreenShare, stopVoiceTyping]);

  const {
    markersByUserMessageId,
    visualGuideByAssistantMessageId,
    streamingVisualGuide,
    streamingVisualScreens,
    streamingVisualGuideTabs,
    streamingCleanText,
  } = useMemo(() => {
    const map = new Map<string, ScreenshotMarker[]>();
    const guideMap = new Map<
      string,
      { attachments: MessageAttachment[]; markers: ScreenshotMarker[] }
    >();
    let lastUserWithImages: Message | null = null;

    for (const m of uniqueMessages) {
      const imageAtts = m.attachments?.filter((a) => a.kind === 'image') ?? [];
      if (m.role === 'user') {
        if (imageAtts.length > 0) {
          lastUserWithImages = m;
        }
      } else if (
        m.role === 'assistant' &&
        m.senderType !== 'officer' &&
        m.senderType !== 'system' &&
        lastUserWithImages
      ) {
        const prevImageAtts =
          lastUserWithImages.attachments?.filter((a) => a.kind === 'image') ?? [];
        const parsed = parseScreenshotMarkers(m.content, {
          attachmentCount: prevImageAtts.length,
        });
        if (parsed.markers.length > 0) {
          map.set(lastUserWithImages.id, parsed.markers);
          guideMap.set(m.id, {
            attachments: prevImageAtts,
            markers: parsed.markers,
          });
        }
      }
    }

    let cleanStream = '';
    let streamGuide: { attachments: MessageAttachment[]; markers: ScreenshotMarker[] } | null = null;
    let streamScreens: VisualScreenSpec[] = [];
    let streamTabs: VisualGuideTab[] = [];
    if (isStreaming && streamingText) {
      const latestMsg = uniqueMessages[uniqueMessages.length - 1];
      const latestImages =
        latestMsg?.role === 'user' ? latestMsg.attachments?.filter((a) => a.kind === 'image') ?? [] : [];
      const latestHasImages = latestImages.length > 0;
      const parsedStream = parseScreenshotMarkers(streamingText, {
        attachmentCount: latestHasImages ? latestImages.length : 0,
        streaming: true,
      });
      cleanStream = parsedStream.cleanText;
      streamScreens = parsedStream.visualScreens;
      streamTabs = parsedStream.visualGuideTabs;
      if (latestHasImages && latestMsg && parsedStream.markers.length > 0) {
        map.set(latestMsg.id, parsedStream.markers);
        streamGuide = {
          attachments: latestImages,
          markers: parsedStream.markers,
        };
      }
    }

    return {
      markersByUserMessageId: map,
      visualGuideByAssistantMessageId: guideMap,
      streamingVisualGuide: streamGuide,
      streamingVisualScreens: streamScreens,
      streamingVisualGuideTabs: streamTabs,
      streamingCleanText: cleanStream,
    };
  }, [uniqueMessages, isStreaming, streamingText]);

  const handleSingleScreenshotAction = (autoSendOnPick: boolean) => {
    if (isStreaming || !imageUnderstandingEnabled) return;
    if (pendingAttachments.length > 0) {
      const nextText =
        input.trim() || 'এই হলো আমার screen-এর screenshot, অনুগ্রহ করে দেখে সহজভাবে সমাধান বলুন।';
      const attachmentsToSend = [...pendingAttachments];
      setInput('');
      setPendingAttachments([]);
      void onSendMessage(nextText, attachmentsToSend);
      return;
    }
    autoSendNextUploadRef.current = autoSendOnPick;
    fileInputRef.current?.click();
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#FAFAFB] dark:bg-[#0B0F17]">
      {/* Top Bar */}
      <header className="flex min-h-13 shrink-0 items-center justify-between gap-2 border-b border-teal-200/80 bg-gradient-to-r from-teal-50/95 via-sky-50/90 to-indigo-50/95 px-3 py-1.5 backdrop-blur-sm sm:h-14 sm:gap-4 sm:px-4 dark:border-teal-500/25 dark:bg-gradient-to-r dark:from-[#0d2428] dark:via-[#111c33] dark:to-[#1a1635]">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            className="hb-btn-anim inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-lg border border-teal-300/80 bg-white/80 text-teal-800 hover:border-teal-500 hover:bg-teal-50 sm:h-9 sm:w-9 dark:border-teal-500/35 dark:bg-slate-900/60 dark:text-teal-200 dark:hover:border-teal-400/60 dark:hover:bg-teal-950/60"
            aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
            title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          >
            <PanelLeft className="hb-btn-icon h-4 w-4" />
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="hidden h-2 w-2 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)] sm:inline-block"
            />
            <h1 className="truncate font-display text-xs font-semibold tracking-tight text-teal-950 sm:text-sm dark:text-teal-50">
              {conversation ? conversation.title : 'Haidar Bhai 1 Digital Network'}
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {conversation && messages.length > 0 && !isStreaming && (
            confirmClear ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={async () => {
                    setConfirmClear(false);
                    await onClearConversation();
                  }}
                  className="hb-btn-anim h-9 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-rose-700 hover:to-red-700 whitespace-nowrap shrink-0"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="hb-btn-anim h-9 rounded-lg border border-slate-200 bg-slate-100 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200/80 bg-rose-50/80 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/60 whitespace-nowrap shrink-0"
                title="Clear conversation messages"
              >
                <Eraser className="hb-btn-icon h-3.5 w-3.5" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            )
          )}

          {liveSupportUnlocked && (
            <button
              type="button"
              onClick={onOpenLiveSupport}
              disabled={liveSupportLoading}
              aria-label="Live Support"
              aria-busy={liveSupportLoading}
              className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-400/70 bg-gradient-to-r from-emerald-600 to-teal-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-emerald-700 hover:to-teal-700 disabled:cursor-wait disabled:opacity-70 whitespace-nowrap shrink-0"
              title="Live Video, Audio, Screen Share & File Transfer"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  liveOfficersOnlineCount > 0 ? 'bg-emerald-200' : 'bg-white/60'
                }`}
              />
              {liveSupportLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Headphones className="hb-btn-icon h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Live Support</span>
            </button>
          )}

          {!embedded && (
            <>
              <label className="sr-only" htmlFor="model-selector">
                AI Model
              </label>
              <select
                id="model-selector"
                value={selectedModel}
                onChange={(e) => onSelectModel(e.target.value)}
                disabled={isStreaming}
                className="hb-btn-anim h-8.5 max-w-[150px] truncate rounded-lg border border-sky-300/80 bg-gradient-to-b from-sky-50 to-indigo-50 px-2 text-[11px] font-semibold text-sky-900 shadow-xs focus:border-sky-500 focus:outline-none disabled:opacity-60 sm:h-9 sm:max-w-[220px] sm:px-2.5 sm:text-xs dark:border-sky-700/70 dark:from-sky-950/80 dark:to-indigo-950/80 dark:text-sky-100"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                    {m.label}
                  </option>
                ))}
              </select>
            </>
          )}

          {!embedded && (
            <>
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {!user && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="hidden sm:inline-flex h-9 items-center rounded-lg bg-slate-900 px-3.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap shrink-0"
                >
                  Sign In
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {/* Main Message Area */}
      <main
        ref={mainScrollRef}
        onScroll={handleMainScroll}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-6"
      >
        {!hasMessages ? (
          <div
            className={`mx-auto flex min-h-full max-w-4xl flex-col items-center justify-center px-3 text-center transition-all ${
              imageStudioOpen ? 'py-2 sm:py-3' : 'py-8'
            }`}
          >
            <h2
              className={`font-display font-bold leading-snug tracking-tight text-slate-900 dark:text-slate-100 text-balance ${
                imageStudioOpen
                  ? 'text-lg sm:text-2xl lg:text-3xl'
                  : 'text-2xl sm:text-4xl lg:text-[2.6rem]'
              }`}
            >
              Haidar Bhai 1 Digital Network এ আপনাকে স্বাগতম।
            </h2>
            <p
              className={`font-display font-medium text-teal-700 dark:text-teal-400 ${
                imageStudioOpen
                  ? 'mt-1 text-xs sm:text-sm lg:text-base'
                  : 'mt-3 text-base sm:text-xl lg:text-2xl'
              }`}
            >
              প্রিয় শিক্ষার্থী, কিভাবে আপনাকে সাহায্য করতে পারি?
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6 pb-4">
            {uniqueMessages.map((msg) => {
              const isUser = msg.role === 'user';
              const isLatestAssistant = msg.id === latestAssistantId;

              if (isUser) {
                const matchedMarkers = markersByUserMessageId.get(msg.id) ?? [];
                const imageAttachments =
                  msg.attachments?.filter((a) => a.kind === 'image') ?? [];
                const audioAttachments =
                  msg.attachments?.filter((a) => a.kind === 'audio') ?? [];
                return (
                  <div key={msg.id} className="flex flex-col items-end">
                    <div className="max-w-[85%] space-y-2 rounded-2xl bg-slate-900 px-4 py-3 text-[15px] leading-relaxed text-white dark:bg-slate-800 dark:text-slate-100">
                      {imageAttachments.length > 0 && (
                        <div className="flex flex-col gap-3">
                          {imageAttachments.map((att, idx) => (
                            <AnnotatedScreenshot
                              key={`${msg.id}-img-${idx}`}
                              attachment={att}
                              attachmentIndex={idx}
                              markers={matchedMarkers}
                              variant="thumbnail"
                            />
                          ))}
                        </div>
                      )}
                      {audioAttachments.length > 0 && (
                        <div className="flex flex-col gap-2">
                          {audioAttachments.map((att, idx) => (
                            <div
                              key={`${msg.id}-aud-${idx}`}
                              className="flex flex-col gap-1.5 rounded-xl bg-slate-800/80 px-3 py-2 dark:bg-slate-900/70"
                            >
                              <div className="flex items-center justify-between gap-3 text-xs font-medium text-teal-300">
                                <span className="inline-flex items-center gap-1.5">
                                  <Voicemail className="h-3.5 w-3.5" />
                                  <span>ভয়েস মেসেজ</span>
                                </span>
                                {typeof att.durationSec === 'number' && (
                                  <span className="font-mono text-[11px] tabular-nums text-slate-300">
                                    {String(Math.floor(att.durationSec / 60)).padStart(2, '0')}:
                                    {String(att.durationSec % 60).padStart(2, '0')}
                                  </span>
                                )}
                              </div>
                              <audio
                                controls
                                preload="metadata"
                                src={att.dataUrl}
                                className="h-9 w-64 max-w-full"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      {msg.content && (
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      <span>You</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTimestamp(msg.createdAt)}</span>
                    </div>
                  </div>
                );
              }

              const parsedAssistant = parseScreenshotMarkers(msg.content);
              const cleanAssistantText = parsedAssistant.cleanText;
              const assistantVisualScreens = parsedAssistant.visualScreens;
              const assistantVisualGuideTabs = parsedAssistant.visualGuideTabs;
              const copyableText = stripScreenshotMarkers(msg.content);
              const isOfficerMsg = msg.senderType === 'officer';
              const isSystemNotice = msg.senderType === 'system';

              if (isSystemNotice) {
                return (
                  <div
                    key={msg.id}
                    className="mx-auto max-w-2xl rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
                  >
                    <div className="flex items-start gap-2.5">
                      <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="whitespace-pre-wrap">{cleanAssistantText}</p>
                        <div className="text-[11px] opacity-75 tabular-nums">
                          অফিসিয়াল সাপোর্ট সিস্টেম · {formatTimestamp(msg.createdAt)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex items-start gap-3.5">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border font-display text-xs font-semibold ${
                      isOfficerMsg
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-slate-200 bg-white text-teal-700 dark:border-slate-800 dark:bg-slate-900 dark:text-teal-400'
                    }`}
                    aria-hidden="true"
                  >
                    {isOfficerMsg ? <UserCheck className="h-4 w-4" /> : 'HB1'}
                  </div>
                  <div
                    className={`min-w-0 flex-1 ${
                      isOfficerMsg
                        ? 'rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/20'
                        : ''
                    }`}
                  >
                    {isOfficerMsg && (
                      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-emerald-600">
                          {msg.officerName
                            ? `${msg.officerName}${msg.officerRole ? ` — ${msg.officerRole}` : ''}`
                            : msg.officerRole || 'Official Student Support Officer'}
                        </span>
                      </div>
                    )}
                    {msg.attachments
                      ?.filter((a) => a.kind === 'audio')
                      .map((att, idx) => (
                        <div
                          key={`${msg.id}-off-aud-${idx}`}
                          className="mb-2 flex max-w-xs flex-col gap-1.5 rounded-xl border border-emerald-200 bg-white/80 px-3 py-2 dark:border-emerald-800/70 dark:bg-slate-900/70"
                        >
                          <div className="flex items-center justify-between gap-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                            <span className="inline-flex items-center gap-1.5">
                              <Voicemail className="h-3.5 w-3.5" />
                              <span>ভয়েস মেসেজ</span>
                            </span>
                            {typeof att.durationSec === 'number' && (
                              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                {String(Math.floor(att.durationSec / 60)).padStart(2, '0')}:
                                {String(att.durationSec % 60).padStart(2, '0')}
                              </span>
                            )}
                          </div>
                          <audio
                            controls
                            preload="metadata"
                            src={att.dataUrl}
                            className="h-9 w-64 max-w-full"
                          />
                        </div>
                      ))}
                    {!isOfficerMsg &&
                      !isSystemNotice &&
                      (() => {
                        const visualGuide = visualGuideByAssistantMessageId.get(msg.id);
                        if (!visualGuide) return null;
                        return (
                          <div className="mb-3 space-y-3">
                            {visualGuide.attachments.map((att, idx) => {
                              const hasForIdx = visualGuide.markers.some((mk) => mk.image === idx);
                              if (!hasForIdx && idx > 0) return null;
                              return (
                                <AnnotatedScreenshot
                                  key={`${msg.id}-guide-${idx}`}
                                  attachment={att}
                                  attachmentIndex={idx}
                                  markers={visualGuide.markers}
                                  variant="guide"
                                />
                              );
                            })}
                          </div>
                        );
                      })()}
                    {!isOfficerMsg &&
                      !isSystemNotice &&
                      assistantVisualScreens.map((spec) => (
                        <VisualSettingsGuideCard key={`${msg.id}-${spec.id}`} spec={spec} />
                      ))}
                    {!isOfficerMsg &&
                      !isSystemNotice &&
                      assistantVisualGuideTabs.length > 0 && (
                        <div className="my-3 space-y-3">
                          {assistantVisualGuideTabs.map((tab) => (
                            <ApiKeyVisualGuide
                              key={`${msg.id}-vguide-${tab}`}
                              initialTab={tab}
                              keyPoolSummary={keyPoolSummary}
                              onOpenApiKeys={onOpenApiKeys}
                              compact={true}
                            />
                          ))}
                        </div>
                      )}
                    {cleanAssistantText && <MarkdownRenderer content={cleanAssistantText} />}

                    {isLatestAssistant &&
                      !isStreaming &&
                      imageUnderstandingEnabled &&
                      assistantAskedForScreenshot(msg.content) && (
                        <div className="mt-3 flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => handleSingleScreenshotAction(true)}
                            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            <span>Screenshot দিয়ে সমস্যা সমাধান করুন</span>
                          </button>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            password, OTP বা ব্যক্তিগত তথ্য থাকলে আগে ঢেকে দিন।
                          </span>
                        </div>
                      )}

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/50">
                        <div className="mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Verified Web Sources
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {msg.sources.map((src, idx) => (
                            <a
                              key={`${msg.id}-src-${idx}`}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex max-w-[260px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-teal-700 transition-colors hover:border-teal-600/50 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-300 dark:hover:border-teal-500/50"
                            >
                              <span className="truncate">{src.title || src.uri}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      <span className="tabular-nums">{formatTimestamp(msg.createdAt)}</span>
                      {msg.model && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px]">{msg.model}</span>
                        </>
                      )}
                      {msg.status === 'stopped' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 dark:text-amber-400">Stopped</span>
                        </>
                      )}

                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg.id, copyableText)}
                          className="hb-btn-anim inline-flex items-center gap-1 rounded-md border border-slate-200/80 bg-slate-100/90 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-teal-400 hover:bg-teal-50 hover:text-teal-800 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-300 dark:hover:border-teal-500/60 dark:hover:bg-teal-950/50 dark:hover:text-teal-200 whitespace-nowrap shrink-0"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="hb-btn-icon h-3.5 w-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        {isLatestAssistant && !isStreaming && !isHumanHandling && (
                          <button
                            type="button"
                            onClick={() => void onRegenerate()}
                            className="hb-btn-anim inline-flex items-center gap-1 rounded-md border border-indigo-200/80 bg-indigo-50/90 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/60 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="hb-btn-icon h-3.5 w-3.5" />
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {isStreaming && (
              <div className="flex items-start gap-3.5">
                <div
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-teal-600/30 bg-teal-50 font-display text-xs font-semibold text-teal-700 dark:border-teal-500/30 dark:bg-teal-950/40 dark:text-teal-400"
                  aria-hidden="true"
                >
                  HB1
                </div>
                <div className="min-w-0 flex-1">
                  {streamingVisualGuide && (
                    <div className="mb-3 space-y-3">
                      {streamingVisualGuide.attachments.map((att, idx) => {
                        const hasForIdx = streamingVisualGuide.markers.some((mk) => mk.image === idx);
                        if (!hasForIdx && idx > 0) return null;
                        return (
                          <AnnotatedScreenshot
                            key={`stream-guide-${idx}`}
                            attachment={att}
                            attachmentIndex={idx}
                            markers={streamingVisualGuide.markers}
                            variant="guide"
                          />
                        );
                      })}
                    </div>
                  )}
                  {streamingVisualScreens.map((spec) => (
                    <VisualSettingsGuideCard key={`stream-${spec.id}`} spec={spec} />
                  ))}
                  {streamingVisualGuideTabs.length > 0 && (
                    <div className="my-3 space-y-3">
                      {streamingVisualGuideTabs.map((tab) => (
                        <ApiKeyVisualGuide
                          key={`stream-vguide-${tab}`}
                          initialTab={tab}
                          keyPoolSummary={keyPoolSummary}
                          onOpenApiKeys={onOpenApiKeys}
                          compact={true}
                        />
                      ))}
                    </div>
                  )}
                  {streamingCleanText ? (
                    <MarkdownRenderer content={streamingCleanText} />
                  ) : (
                    <div className="py-2 text-sm text-slate-500 dark:text-slate-400">
                      Thinking…
                    </div>
                  )}
                </div>
              </div>
            )}

            {voiceActive &&
              uniqueMessages.length === 0 &&
              !isStreaming &&
              !voiceStudentCaption &&
              !voiceAiCaption && (
                <div
                  data-testid="voice-empty-cue"
                  className="py-12 text-center text-sm text-slate-500 dark:text-slate-400"
                >
                  কথা বলুন — আপনার এবং এআই-এর কথোপকথন এখানে দুই পাশে সরাসরি দেখা যাবে
                </div>
              )}

            {voiceActive && voiceStudentCaption && (
              <div data-testid="voice-live-student" className="flex flex-col items-end">
                <div className="max-w-[85%] rounded-2xl bg-slate-900 px-4 py-3 text-[15px] leading-relaxed text-white dark:bg-slate-800 dark:text-slate-100">
                  <p className="whitespace-pre-wrap break-words">{voiceStudentCaption}</p>
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>আপনি</span>
                  <span aria-hidden="true">·</span>
                  <span>Live</span>
                </div>
              </div>
            )}

            {voiceActive && voiceAiCaption && (
              <div data-testid="voice-live-ai" className="flex items-start gap-3.5">
                <div
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-teal-600/30 bg-teal-50 font-display text-xs font-semibold text-teal-700 dark:border-teal-500/30 dark:bg-teal-950/40 dark:text-teal-400"
                  aria-hidden="true"
                >
                  HB1
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] leading-relaxed text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words">
                    {voiceAiCaption}
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>AI Voice</span>
                    <span aria-hidden="true">·</span>
                    <span>Live</span>
                  </div>
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        )}
      </main>

      {/* Bottom Composer */}
      <footer className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-slate-800 dark:bg-[#0B0F17]">
        <div
          className="mx-auto max-w-3xl"
          onDragOver={(e) => {
            if (imageUnderstandingEnabled) e.preventDefault();
          }}
          onDrop={handleDrop}
        >
          {errorMessage && (
            <div
              role="alert"
              className="mb-2.5 flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {liveSupportUnlocked && (
                  <button
                    type="button"
                    onClick={onOpenLiveSupport}
                    className="hb-btn-anim inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:from-emerald-700 hover:to-teal-700"
                  >
                    <Headphones className="h-3 w-3" />
                    <span>Live Support</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDismissError}
                  className="shrink-0 text-[11px] font-medium underline hover:no-underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          {isHumanHandling && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                <span className="leading-relaxed">
                  {supportState === 'HUMAN_ACTIVE'
                    ? 'আমাদের অফিসিয়াল সাপোর্ট অফিসার বর্তমানে আপনার বিষয়টি সরাসরি দেখছেন ও উত্তর দিচ্ছেন। অনুগ্রহ করে ধৈর্য ধরে অফিসারের সাথেই কথা চালিয়ে যান; প্রয়োজনে নিচে অতিরিক্ত তথ্য বা ছবি পাঠাতে পারেন।'
                    : 'আপনার অনুরোধটি আমাদের সাপোর্ট অফিসারদের কাছে পৌঁছে গেছে। আমাদের অফিসাররা অন্যান্য শিক্ষার্থীদের সহায়তায় ব্যস্ত থাকায় উত্তর দিতে কিছুটা সময় লাগতে পারে—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন, আমাদের টিম খুব দ্রুত আপনার সাথে যোগাযোগ করবেন। এই সময়ে ভয়েস ও এআই সুবিধাগুলো সাময়িকভাবে বন্ধ রাখা হয়েছে; চাইলে নিচে প্রয়োজনীয় তথ্য বা ছবি পাঠাতে পারেন।'}
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenLiveSupport}
                disabled={liveSupportLoading}
                aria-busy={liveSupportLoading}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:cursor-wait disabled:opacity-70 dark:bg-teal-600"
              >
                {liveSupportLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Headphones className="h-3 w-3" />
                )}
                <span>লাইভ সাপোর্টে যোগ দিন</span>
              </button>
            </div>
          )}
          {isFreeStudentLocked && (
            <div
              data-testid="free-student-lock-banner"
              className="mb-2.5 flex flex-col gap-2.5 rounded-xl border border-amber-300 bg-amber-50/90 px-3.5 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-100"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold">
                    ফ্রি স্টুডেন্ট অ্যাকাউন্ট — AI চালু করতে নিজের API Key যুক্ত করুন
                  </div>
                  <p className="text-[11px] leading-snug opacity-90">
                    ফ্রি অ্যাকাউন্টে AI চ্যাট, ভয়েস বা ছবি ব্যবহার করতে আপনার নিজস্ব
                    Gemini বা Groq Key যুক্ত করুন অথবা Order ID দিয়ে Paid Student ভেরিফাই করুন।
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {onOpenApiKeys && (
                  <button
                    type="button"
                    onClick={onOpenApiKeys}
                    className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-3 text-[11px] font-bold text-white shadow-xs hover:from-amber-600 hover:to-orange-600 whitespace-nowrap"
                  >
                    <span>API Keys (5 + 5) যুক্ত করুন</span>
                  </button>
                )}
                {onOpenPaidUpgrade && (
                  <button
                    type="button"
                    onClick={onOpenPaidUpgrade}
                    className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-600/70 bg-emerald-600 px-3 text-[11px] font-semibold text-white shadow-xs hover:bg-emerald-500 whitespace-nowrap"
                  >
                    <span>Paid Student ভেরিফাই করুন</span>
                  </button>
                )}
              </div>
            </div>
          )}
          {pendingAttachments.length > 0 && (
            <div className="mb-2 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/80 p-2 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex flex-wrap gap-2">
                {pendingAttachments.map((att, idx) => (
                  <div
                    key={`pending-att-${idx}`}
                    className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <img
                      src={att.dataUrl}
                      alt={att.name || `Screenshot ${idx + 1}`}
                      className="h-16 w-24 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute top-1 right-1 rounded-full bg-slate-900/80 p-0.5 text-white hover:bg-slate-950"
                      aria-label="Remove screenshot"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Screenshot-এ password, OTP, API key, login token বা ব্যক্তিগত তথ্য থাকলে আগে ঢেকে দিন।
                </span>
              </p>
            </div>
          )}

          {imageUnderstandingEnabled && (
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  const shouldAutoSend = autoSendNextUploadRef.current;
                  autoSendNextUploadRef.current = false;
                  void handleAddImageFiles(e.target.files, shouldAutoSend);
                  e.target.value = '';
                } else {
                  autoSendNextUploadRef.current = false;
                }
              }}
            />
          )}

          {(voiceTypingActive || voiceTypingTranscribing || voiceTypingError) && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900/70">
              {voiceTypingError ? (
                <div className="flex w-full items-center justify-between gap-2 text-red-700 dark:text-red-300">
                  <span className="flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{voiceTypingError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setVoiceTypingError(null)}
                    className="text-[11px] font-medium underline hover:no-underline"
                  >
                    বন্ধ করুন
                  </button>
                </div>
              ) : voiceTypingTranscribing ? (
                <div className="flex items-center gap-2 text-teal-700 dark:text-teal-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>আপনার কথা টেক্সটে রূপান্তর করা হচ্ছে...</span>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-red-700 dark:text-red-300">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />
                    <span>
                      {voiceTypingMode === 'recorder'
                        ? `ভয়েস টাইপিং রেকর্ড হচ্ছে (${String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:${String(recordingSeconds % 60).padStart(2, '0')}) — কথা বলা শেষে "থামান" চাপুন`
                        : `ভয়েস টাইপিং চালু আছে (${voiceTypingLang === 'bn' ? 'বাংলা' : 'English'}) — মুখে বললে এখানে টাইপ হবে`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextLang = voiceTypingLang === 'bn' ? 'en' : 'bn';
                        setVoiceTypingLang(nextLang);
                        stopVoiceTyping();
                        setTimeout(() => startVoiceTyping(nextLang), 60);
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {voiceTypingLang === 'bn' ? 'Switch: EN' : 'Switch: বাংলা'}
                    </button>
                    <button
                      type="button"
                      onClick={() => stopVoiceTyping()}
                      className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-700"
                    >
                      থামান
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {(voiceMsgRecording || voiceMsgTranscribing || voiceMsgError) && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-xs dark:border-teal-900/60 dark:bg-teal-950/35">
              {voiceMsgError ? (
                <div className="flex w-full items-center justify-between gap-2 text-red-700 dark:text-red-300">
                  <span className="flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{voiceMsgError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setVoiceMsgError(null)}
                    className="text-[11px] font-medium underline hover:no-underline"
                  >
                    বন্ধ করুন
                  </button>
                </div>
              ) : voiceMsgTranscribing ? (
                <div className="flex items-center gap-2 text-teal-800 dark:text-teal-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>ভয়েস মেসেজ পাঠানো হচ্ছে...</span>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-red-700 dark:text-red-300">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />
                    <span>
                      ভয়েস মেসেজ রেকর্ড হচ্ছে ({String(Math.floor(voiceMsgSeconds / 60)).padStart(2, '0')}:
                      {String(voiceMsgSeconds % 60).padStart(2, '0')})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => stopVoiceMessage(true)}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      বাতিল
                    </button>
                    <button
                      type="button"
                      onClick={() => stopVoiceMessage(false)}
                      className="rounded bg-teal-700 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-teal-800 dark:bg-teal-600"
                    >
                      থামিয়ে পাঠান
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {imageStudioOpen && (
            <div className="mb-2.5 rounded-xl border border-teal-200 bg-slate-50/90 p-3 text-xs dark:border-teal-900/60 dark:bg-slate-900/80">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Sparkles className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <span>AI Image Studio (Gemini)</span>
                  {imageQuota && (
                    <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      Quota: {imageQuota.remaining}/{imageQuota.limit} left today
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setImageStudioOpen(false)}
                  className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  aria-label="Close AI Image Studio"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {imgError && (
                <div className="mb-2 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{imgError}</span>
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={imgPrompt}
                  onChange={(e) => setImgPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleGenerateImage();
                    }
                  }}
                  placeholder="কী ধরনের ছবি তৈরি করতে চান বর্ণনা করুন (বাংলা বা English)..."
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
                  <select
                    value={imgAspectRatio}
                    onChange={(e) =>
                      setImgAspectRatio(e.target.value as '1:1' | '16:9' | '9:16' | '4:3' | '3:4')
                    }
                    className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800 focus:border-teal-600 focus:outline-none sm:h-8 sm:flex-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    aria-label="Aspect ratio"
                  >
                    <option value="1:1">1:1 Square</option>
                    <option value="16:9">16:9 Wide</option>
                    <option value="9:16">9:16 Portrait</option>
                    <option value="4:3">4:3 Standard</option>
                    <option value="3:4">3:4 Vertical</option>
                  </select>
                  <select
                    value={imgQuality}
                    onChange={(e) => setImgQuality(e.target.value as 'standard' | 'hd')}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800 focus:border-teal-600 focus:outline-none sm:h-8 sm:flex-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    aria-label="Image quality"
                  >
                    <option value="standard">Fast (Standard)</option>
                    <option value="hd">HD (2K Pro)</option>
                  </select>
                  <button
                    type="button"
                    disabled={imgGenerating || !imgPrompt.trim()}
                    onClick={() => void handleGenerateImage()}
                    className="hb-btn-anim inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-purple-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-violet-700 hover:to-purple-700 disabled:opacity-50 sm:h-8 sm:w-auto sm:shrink-0"
                  >
                    {imgGenerating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="hb-btn-icon h-3.5 w-3.5" />
                    )}
                    <span>{imgGenerating ? 'তৈরি হচ্ছে…' : 'ছবি তৈরি করুন'}</span>
                  </button>
                </div>
              </div>

              {pendingAttachments.some((a) => a.kind === 'image') ? (
                <p className="mt-1.5 text-[11px] text-teal-800 dark:text-teal-300">
                  Reference image attached — এটি ভিত্তি করে নতুন/সম্পাদিত ছবি তৈরি হবে।
                </p>
              ) : (
                <p className="mt-1.5 text-[10.5px] leading-snug text-slate-500 dark:text-slate-400">
                  দ্রষ্টব্য: Google-এর নিয়ম অনুযায়ী AI ছবি তৈরির জন্য Billing/Paid-সক্রিয় Gemini API Key প্রয়োজন (ফ্রি Key দিয়ে চ্যাট, ভয়েস ও স্ক্রিনশট বিশ্লেষণ চলবে)।
                </p>
              )}

              {generatedImage && (
                <div className="mt-3 flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-2.5 sm:flex-row sm:items-start dark:border-slate-800 dark:bg-slate-950">
                  <img
                    src={generatedImage.dataUrl}
                    alt={imgPrompt || 'Generated AI image'}
                    className="max-h-56 w-auto rounded-lg border border-slate-200 object-contain dark:border-slate-800"
                  />
                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Model: {generatedImage.model} · Ratio: {generatedImage.aspectRatio}
                      </div>
                      {generatedImage.caption && (
                        <p className="text-xs text-slate-700 dark:text-slate-300">
                          {generatedImage.caption}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={generatedImage.dataUrl}
                        download={`hb1-ai-image-${Date.now()}.png`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download PNG</span>
                      </a>
                      <button
                        type="button"
                        onClick={handleAttachGeneratedImage}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 dark:bg-teal-600"
                      >
                        <ImagePlus className="h-3.5 w-3.5" />
                        <span>Attach to Chat</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {(screenShareActive || screenShareError) && (
            <div className="mb-2.5 rounded-xl border border-blue-200 bg-blue-50/75 p-2.5 text-xs dark:border-blue-800/70 dark:bg-blue-950/35">
              {screenShareError && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-rose-700 dark:text-rose-300">
                  <span className="flex min-w-0 flex-1 items-start gap-1.5">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{screenShareError}</span>
                  </span>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <a
                      href={typeof window !== 'undefined' ? window.location.href : '/'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hb-btn-anim inline-flex items-center gap-1 rounded-md border border-indigo-400/60 bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:bg-indigo-500 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>নতুন ট্যাবে খুলুন</span>
                    </a>
                    {imageUnderstandingEnabled && (
                      <button
                        type="button"
                        onClick={() => {
                          setScreenShareError(null);
                          autoSendNextUploadRef.current = false;
                          fileInputRef.current?.click();
                        }}
                        className="hb-btn-anim inline-flex items-center gap-1 rounded-md bg-gradient-to-r from-sky-600 to-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:from-sky-500 hover:to-blue-500 whitespace-nowrap"
                      >
                        <ImagePlus className="h-3 w-3" />
                        <span>Screenshot আপলোড</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setScreenShareError(null)}
                      className="hb-btn-anim rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      বন্ধ করুন
                    </button>
                  </div>
                </div>
              )}

              {screenShareActive && (
                <div className={`flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between ${screenShareError ? 'mt-2 border-t border-blue-200/70 pt-2 dark:border-blue-800/50' : ''}`}>
                  <div className="flex min-w-0 items-center gap-3">
                    <video
                      ref={screenVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className="h-16 w-28 shrink-0 rounded-lg border border-blue-300/80 bg-slate-950 object-cover dark:border-blue-700/70"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-semibold text-blue-900 dark:text-blue-200">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                        <span>AI-এর সাথে লাইভ স্ক্রিন শেয়ার চালু (পাই-টু-পাই ভিজ্যুয়াল গাইড)</span>
                      </div>
                      <p className="text-[11px] leading-snug text-blue-800/90 dark:text-blue-300/90">
                        অন্য স্ক্রিন বা সেটিংসে গেলে আবার &ldquo;সব সেটিংস মার্ক করে দেখান&rdquo; চাপলেই AI প্রতিটি সেটিংস লাল মার্ক করে ধাপে ধাপে বুঝিয়ে দেবে।
                      </p>
                    </div>
                  </div>
                  <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCaptureAndAttachScreen()}
                      disabled={screenCapturing || pendingAttachments.length >= 3}
                      className="hb-btn-anim inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50 sm:flex-none dark:border-sky-700/70 dark:bg-sky-950/70 dark:text-sky-200 dark:hover:bg-sky-900/80 whitespace-nowrap"
                    >
                      <Camera className="hb-btn-icon h-3.5 w-3.5" />
                      <span>বক্সে সংযুক্ত</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCaptureAndAskAi()}
                      disabled={isStreaming || screenCapturing}
                      className="hb-btn-anim inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 sm:flex-none whitespace-nowrap"
                    >
                      {screenCapturing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <MonitorUp className="hb-btn-icon h-3.5 w-3.5" />
                      )}
                      <span>সব সেটিংস মার্ক করে দেখান</span>
                    </button>
                    <button
                      type="button"
                      onClick={stopScreenShare}
                      className="hb-btn-anim inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:from-rose-500 hover:to-red-500 whitespace-nowrap"
                    >
                      <MonitorOff className="hb-btn-icon h-3.5 w-3.5" />
                      <span>শেয়ার বন্ধ</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {voiceFooterNode && <div className="mb-2">{voiceFooterNode}</div>}

          <div className="flex flex-col gap-2 rounded-xl border border-slate-300 bg-white p-2.5 focus-within:border-teal-600 dark:border-slate-700 dark:bg-[#111827] dark:focus-within:border-teal-500">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={() => setIsComposing(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !isComposing) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Haidar Bhai 1 Digital Network-এ আপনার প্রশ্ন বা মেসেজ লিখুন…"
              aria-label="Message input"
              className="max-h-[180px] min-h-[40px] w-full resize-none bg-transparent px-1.5 py-1 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
            />

            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {imageUnderstandingEnabled && !isStreaming && (
                  <button
                    type="button"
                    onClick={toggleScreenShare}
                    disabled={screenShareStarting || isHumanHandling}
                    data-testid="ai-screen-share-btn"
                    className={
                      screenShareActive
                        ? 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-400 bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 text-xs font-semibold text-white shadow-sm ring-2 ring-emerald-400/40 whitespace-nowrap'
                        : 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-blue-400/80 bg-gradient-to-r from-blue-600 to-sky-600 px-2.5 text-xs font-semibold text-white shadow-xs hover:from-blue-500 hover:to-sky-500 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap'
                    }
                    aria-label={screenShareActive ? 'স্ক্রিন শেয়ার বন্ধ করুন' : 'AI-কে স্ক্রিন শেয়ার করুন'}
                    title={
                      isHumanHandling
                        ? 'সাপোর্ট অফিসারের উত্তরের অপেক্ষায় থাকায় স্ক্রিন শেয়ার সাময়িকভাবে বন্ধ রাখা হয়েছে'
                        : screenShareActive
                          ? 'লাইভ স্ক্রিন শেয়ার চলছে — ক্লিক করে বন্ধ করুন'
                          : 'স্ক্রিন শেয়ার — আপনার স্ক্রিন এআই সহায়তায় দেখিয়ে সমাধান নিন'
                    }
                  >
                    {screenShareStarting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : screenShareActive ? (
                      <MonitorOff className="hb-btn-icon h-4 w-4" />
                    ) : (
                      <MonitorUp className="hb-btn-icon h-4 w-4" />
                    )}
                    <span className="hidden sm:inline">
                      {screenShareActive ? 'শেয়ার চলছে' : 'স্ক্রিন শেয়ার'}
                    </span>
                  </button>
                )}

                {imageUnderstandingEnabled && !isStreaming && (
                  <button
                    type="button"
                    onClick={() => {
                      autoSendNextUploadRef.current = false;
                      fileInputRef.current?.click();
                    }}
                    disabled={pendingAttachments.length >= 3}
                    className="hb-btn-anim inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-400/70 bg-gradient-to-b from-sky-50 to-sky-100/90 text-sky-700 hover:from-sky-500 hover:to-blue-600 hover:text-white disabled:opacity-40 dark:border-sky-700/70 dark:from-sky-950/70 dark:to-sky-900/50 dark:text-sky-300 dark:hover:from-sky-600 dark:hover:to-blue-600 dark:hover:text-white"
                    aria-label="ছবি বা স্ক্রিনশট সংযুক্ত করুন"
                    title={
                      isHumanHandling
                        ? 'সাপোর্ট অফিসারের জন্য স্ক্রিনশট বা ছবি পাঠান (সর্বোচ্চ ৩টি)'
                        : 'Screenshot দিয়ে সমস্যা সমাধান করুন (সর্বোচ্চ ৩টি ছবি বা Ctrl+V paste করুন)'
                    }
                  >
                    <ImagePlus className="hb-btn-icon h-4 w-4" />
                  </button>
                )}

                {!isStreaming && (
                  <button
                    type="button"
                    disabled={isHumanHandling}
                    onClick={() => {
                      if (!isHumanHandling) {
                        setImageStudioOpen((v) => !v);
                      }
                    }}
                    className={
                      imageStudioOpen
                        ? 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-violet-400 bg-gradient-to-r from-violet-600 to-purple-600 px-2.5 text-xs font-semibold text-white shadow-sm ring-2 ring-violet-400/40 whitespace-nowrap'
                        : 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-violet-400/70 bg-gradient-to-r from-violet-600/90 to-purple-600/90 px-2.5 text-xs font-semibold text-white shadow-xs hover:from-violet-600 hover:to-purple-600 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap'
                    }
                    aria-label="AI দিয়ে ছবি তৈরি করুন"
                    title={
                      isHumanHandling
                        ? 'সাপোর্ট অফিসারের উত্তরের অপেক্ষায় থাকায় ছবি তৈরি সাময়িকভাবে বন্ধ রাখা হয়েছে'
                        : 'AI দিয়ে ছবি তৈরি করুন'
                    }
                  >
                    <Wand2 className="hb-btn-icon h-4 w-4" />
                    <span className="hidden sm:inline">AI ছবি</span>
                  </button>
                )}

                {!isStreaming && (
                  <button
                    type="button"
                    onClick={toggleVoiceTyping}
                    disabled={voiceTypingTranscribing || voiceMsgRecording || isHumanHandling}
                    className={
                      voiceTypingActive
                        ? 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-rose-500 bg-gradient-to-r from-rose-600 to-red-600 px-2.5 text-xs font-semibold text-white shadow-sm whitespace-nowrap'
                        : 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-cyan-400/70 bg-gradient-to-b from-cyan-50 to-cyan-100/80 px-2.5 text-xs font-semibold text-cyan-800 hover:from-cyan-600 hover:to-teal-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-45 dark:border-cyan-700/70 dark:from-cyan-950/70 dark:to-teal-950/60 dark:text-cyan-200 dark:hover:from-cyan-600 dark:hover:to-teal-600 dark:hover:text-white whitespace-nowrap'
                    }
                    aria-label={voiceTypingActive ? 'ভয়েস টাইপিং থামান' : 'ভয়েস টাইপিং'}
                    title={
                      isHumanHandling
                        ? 'সাপোর্ট অফিসারের উত্তরের অপেক্ষায় থাকায় ভয়েস টাইপিং সাময়িকভাবে বন্ধ রাখা হয়েছে'
                        : 'ভয়েস টাইপিং — মুখে বলে বাংলা বা ইংরেজিতে লিখুন'
                    }
                  >
                    {voiceTypingTranscribing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : voiceTypingActive ? (
                      <Square className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Mic className="hb-btn-icon h-4 w-4" />
                    )}
                    <span className="hidden sm:inline">
                      {voiceTypingTranscribing
                        ? 'লিখছি…'
                        : voiceTypingActive
                          ? 'থামান'
                          : 'ভয়েস টাইপ'}
                    </span>
                  </button>
                )}

                {!isStreaming && (
                  <button
                    type="button"
                    onClick={toggleVoiceMessage}
                    disabled={voiceMsgTranscribing}
                    className={
                      voiceMsgRecording
                        ? 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-rose-400 bg-gradient-to-r from-rose-600 to-red-600 px-2.5 text-xs font-semibold text-white shadow-sm whitespace-nowrap'
                        : 'hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/70 bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 text-xs font-semibold text-white shadow-xs hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 whitespace-nowrap'
                    }
                    aria-label={voiceMsgRecording ? 'ভয়েস মেসেজ পাঠান' : 'ভয়েস মেসেজ পাঠান'}
                    title={
                      isHumanHandling
                        ? 'ভয়েস মেসেজ — রেকর্ড করে সরাসরি সাপোর্ট অফিসারকে পাঠান'
                        : 'ভয়েস মেসেজ — রেকর্ড করে সরাসরি পাঠান'
                    }
                  >
                    {voiceMsgTranscribing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : voiceMsgRecording ? (
                      <Square className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Voicemail className="hb-btn-icon h-4 w-4" />
                    )}
                    <span className="hidden sm:inline">
                      {voiceMsgTranscribing
                        ? 'পাঠাচ্ছি…'
                        : voiceMsgRecording
                          ? `পাঠান (${voiceMsgSeconds}s)`
                          : 'ভয়েস মেসেজ'}
                    </span>
                  </button>
                )}

                {!isStreaming && (
                  <button
                    type="button"
                    disabled={isHumanHandling && !voiceActive}
                    onClick={onOpenVoice}
                    onMouseEnter={() => {
                      if (!isHumanHandling) void prefetchWelcomeVoiceAudio();
                    }}
                    onFocus={() => {
                      if (!isHumanHandling) void prefetchWelcomeVoiceAudio();
                    }}
                    onPointerDown={() => {
                      if (!isHumanHandling) void warmDecodeWelcomeAudio();
                    }}
                    onTouchStart={() => {
                      if (!isHumanHandling) void warmDecodeWelcomeAudio();
                    }}
                    className="hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-400/70 bg-gradient-to-r from-indigo-600 to-blue-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-indigo-700 hover:to-blue-700 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                    aria-label="Start real-time AI voice conversation"
                    title={
                      isHumanHandling
                        ? 'সাপোর্ট অফিসারের উত্তরের অপেক্ষায় থাকায় AI ভয়েস সাময়িকভাবে বন্ধ রাখা হয়েছে'
                        : voiceEnabled
                          ? 'AI-এর সাথে সরাসরি ভয়েস কথোপকথন শুরু করুন'
                          : 'AI ভয়েস চালু করতে উপরে সেটিংস যাচাই করুন'
                    }
                  >
                    <AudioLines className="hb-btn-icon h-4 w-4" />
                    <span>{isHumanHandling && !voiceActive ? 'অপেক্ষমান' : 'AI Voice'}</span>
                  </button>
                )}
              </div>

              <div className="flex shrink-0 items-center">
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={onStopGeneration}
                    className="hb-btn-anim inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-3.5 text-xs font-semibold text-white shadow-xs hover:from-rose-700 hover:to-red-700 whitespace-nowrap"
                    aria-label="Stop generating"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSubmit()}
                    disabled={!input.trim() && pendingAttachments.length === 0 && !screenShareActive}
                    className="hb-btn-anim inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm hover:from-teal-700 hover:to-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Send message"
                    title="Send message"
                  >
                    <ArrowUp className="hb-btn-icon h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <p className="mt-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
            Haidar Bhai 1 Digital Network
          </p>
        </div>
      </footer>
    </div>
  );
}
