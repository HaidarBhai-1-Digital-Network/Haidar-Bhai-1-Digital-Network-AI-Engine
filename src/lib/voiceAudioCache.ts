export const VOICE_WELCOME_MESSAGE_BN =
  'হায়দার ভাই ওয়ান ডিজিটাল নেটওয়ার্কে আপনাকে স্বাগত। সম্মানিত শিক্ষার্থী, বলুন আপনাকে কীভাবে সাহায্য করতে পারি।';

const WELCOME_AUDIO_URL = '/api/voice/welcome-audio?v=7';

let sharedOutputCtx: AudioContext | null = null;
let cachedArrayBuffer: ArrayBuffer | null = null;
let cachedAudioBuffer: AudioBuffer | null = null;
let prefetchPromise: Promise<ArrayBuffer | null> | null = null;
let decodePromise: Promise<AudioBuffer | null> | null = null;

export interface ActiveWelcomeHandle {
  isPlaying: boolean;
  stop: () => void;
  onFinished: (cb: () => void) => () => void;
}

interface InternalGreetingSession {
  id: number;
  finished: boolean;
  cancelled: boolean;
  source: AudioBufferSourceNode | null;
  listeners: Set<() => void>;
}

let nextSessionSeq = 1;
let activeSession: InternalGreetingSession | null = null;

export function getSharedVoiceOutputContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedOutputCtx || sharedOutputCtx.state === 'closed') {
    try {
      sharedOutputCtx = new AudioCtx({ sampleRate: 24000 });
    } catch {
      sharedOutputCtx = new AudioCtx();
    }
  }
  return sharedOutputCtx;
}

export function prefetchWelcomeVoiceAudio(): Promise<ArrayBuffer | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (cachedArrayBuffer) return Promise.resolve(cachedArrayBuffer);
  if (prefetchPromise) return prefetchPromise;

  prefetchPromise = fetch(WELCOME_AUDIO_URL, { credentials: 'include' })
    .then(async (res) => {
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 44) {
        cachedArrayBuffer = buf;
        return buf;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      prefetchPromise = null;
    });

  return prefetchPromise;
}

export async function warmDecodeWelcomeAudio(): Promise<AudioBuffer | null> {
  if (cachedAudioBuffer) return cachedAudioBuffer;
  if (decodePromise) return decodePromise;

  const ctx = getSharedVoiceOutputContext();
  if (!ctx) return null;

  decodePromise = (async () => {
    const raw = cachedArrayBuffer ?? (await prefetchWelcomeVoiceAudio());
    if (!raw) return null;
    try {
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      cachedAudioBuffer = decoded;
      return decoded;
    } catch {
      return null;
    } finally {
      decodePromise = null;
    }
  })();

  return decodePromise;
}

function finalizeSession(session: InternalGreetingSession) {
  if (session.finished) return;
  session.finished = true;
  session.source = null;
  if (activeSession?.id === session.id) {
    activeSession = null;
  }
  for (const cb of session.listeners) {
    try {
      cb();
    } catch {
      // Ignore listener callback error
    }
  }
  session.listeners.clear();
}

function cancelSession(session: InternalGreetingSession) {
  if (session.cancelled || session.finished) return;
  session.cancelled = true;
  if (session.source) {
    try {
      session.source.onended = null;
      session.source.stop();
      session.source.disconnect();
    } catch {
      // Ignore stop error
    }
    session.source = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cancel error
    }
  }
  session.listeners.clear();
  if (activeSession?.id === session.id) {
    activeSession = null;
  }
}

function speakWithBrowserTts(session: InternalGreetingSession): boolean {
  if (
    session.cancelled ||
    typeof window === 'undefined' ||
    !('speechSynthesis' in window)
  ) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(VOICE_WELCOME_MESSAGE_BN);
    utterance.lang = 'bn-BD';
    utterance.rate = 0.98;
    const voices = window.speechSynthesis.getVoices();
    const bnVoice =
      voices.find((v) => /bn[-_]?BD/i.test(v.lang) && /female|woman|tanisha|nabanita/i.test(v.name)) ||
      voices.find((v) => /^bn/i.test(v.lang));
    if (bnVoice) {
      utterance.voice = bnVoice;
    }
    utterance.onend = () => finalizeSession(session);
    utterance.onerror = () => finalizeSession(session);
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

function playDecodedBufferImmediately(
  ctx: AudioContext,
  audioBuffer: AudioBuffer,
  session: InternalGreetingSession
) {
  if (session.cancelled) return;
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(ctx.destination);
  session.source = source;
  source.onended = () => finalizeSession(session);
  source.start(0);
}

export function startInstantWelcomePlayback(options?: { muted?: boolean }): ActiveWelcomeHandle {
  if (activeSession) {
    cancelSession(activeSession);
  }

  const session: InternalGreetingSession = {
    id: nextSessionSeq++,
    finished: false,
    cancelled: false,
    source: null,
    listeners: new Set(),
  };
  activeSession = session;

  if (options?.muted) {
    queueMicrotask(() => finalizeSession(session));
  } else {
    const ctx = getSharedVoiceOutputContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }

    if (ctx && cachedAudioBuffer) {
      // Zero-latency path: play synchronously inside click gesture
      playDecodedBufferImmediately(ctx, cachedAudioBuffer, session);
    } else if (ctx) {
      void warmDecodeWelcomeAudio().then((decoded) => {
        if (session.cancelled || session.finished) return;
        if (decoded) {
          playDecodedBufferImmediately(ctx, decoded, session);
          return;
        }
        if (!speakWithBrowserTts(session)) {
          finalizeSession(session);
        }
      });
    } else if (!speakWithBrowserTts(session)) {
      queueMicrotask(() => finalizeSession(session));
    }
  }

  return {
    get isPlaying() {
      return !session.finished && !session.cancelled;
    },
    stop: () => cancelSession(session),
    onFinished: (cb: () => void) => {
      if (session.finished) {
        cb();
        return () => {};
      }
      if (session.cancelled) {
        return () => {};
      }
      session.listeners.add(cb);
      return () => {
        session.listeners.delete(cb);
      };
    },
  };
}

export function claimActiveWelcomePlayback(): ActiveWelcomeHandle | null {
  const session = activeSession;
  if (!session || session.cancelled || session.finished) {
    return null;
  }
  return {
    get isPlaying() {
      return !session.finished && !session.cancelled;
    },
    stop: () => cancelSession(session),
    onFinished: (cb: () => void) => {
      if (session.finished) {
        cb();
        return () => {};
      }
      if (session.cancelled) {
        return () => {};
      }
      session.listeners.add(cb);
      return () => {
        session.listeners.delete(cb);
      };
    },
  };
}

export function cancelActiveWelcomePlayback(): void {
  if (activeSession) {
    cancelSession(activeSession);
  }
}
