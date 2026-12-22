// Dual-engine PCM WAV <audio> + Web Audio API notification tunes & continuous call ringtones
// (zero external asset dependencies; looping <audio> continues ringing smoothly across tabs)

import type { AdminStudentActivityKind, LiveCallKind } from '../types';

let sharedAudioCtx: AudioContext | null = null;
let unlockListenersInstalled = false;

let activeRingTimer: number | null = null;
let activeRingTimeout: number | null = null;
let activeRingSessionKey: string | null = null;
let activeRingCallKind: LiveCallKind | null = null;
let activeRingCallback: (() => void) | null = null;
let activeRingAudioEl: HTMLAudioElement | null = null;

let activeRequestAlarmTimer: number | null = null;
let activeRequestAlarmTimeout: number | null = null;
let activeRequestAlarmKey: string | null = null;
let activeRequestAlarmKind: AdminStudentActivityKind | null = null;
let activeRequestAlarmCallback: (() => void) | null = null;

let outgoingRingTimer: number | null = null;
let outgoingRingKey: string | null = null;
let outgoingRingAudioEl: HTMLAudioElement | null = null;

interface ToneStep {
  freqA: number;
  freqB?: number;
  startOffset: number;
  duration: number;
  peakGain: number;
  type?: OscillatorType;
}

const WAV_SAMPLE_RATE = 16000;
const wavBlobUrlCache = new Map<string, string>();

function buildWavBlobUrl(cacheKey: string, totalDurationSec: number, steps: ToneStep[]): string {
  const existing = wavBlobUrlCache.get(cacheKey);
  if (existing) return existing;

  const numSamples = Math.max(1, Math.floor(totalDurationSec * WAV_SAMPLE_RATE));
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, WAV_SAMPLE_RATE, true);
  view.setUint32(28, WAV_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  const pcm = new Float32Array(numSamples);
  for (const step of steps) {
    const startIdx = Math.max(0, Math.floor(step.startOffset * WAV_SAMPLE_RATE));
    const endIdx = Math.min(numSamples, Math.floor((step.startOffset + step.duration) * WAV_SAMPLE_RATE));
    const len = Math.max(1, endIdx - startIdx);
    const attackSamples = Math.min(len * 0.25, 0.025 * WAV_SAMPLE_RATE);
    const releaseSamples = Math.min(len * 0.45, 0.06 * WAV_SAMPLE_RATE);

    for (let i = startIdx; i < endIdx; i++) {
      const local = i - startIdx;
      const t = i / WAV_SAMPLE_RATE;
      let env = 1;
      if (local < attackSamples) {
        env = local / Math.max(1, attackSamples);
      } else if (endIdx - i < releaseSamples) {
        env = Math.max(0, (endIdx - i) / Math.max(1, releaseSamples));
      }
      let sample = Math.sin(2 * Math.PI * step.freqA * t);
      if (step.freqB && step.freqB > 0) {
        sample = (sample + Math.sin(2 * Math.PI * step.freqB * t)) * 0.5;
      }
      if (step.type === 'triangle') {
        sample = sample * 0.85 + Math.sin(4 * Math.PI * step.freqA * t) * 0.15;
      }
      pcm[i] += sample * Math.min(0.45, step.peakGain * 2.2) * env;
    }
  }

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-0.98, Math.min(0.98, pcm[i]));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  wavBlobUrlCache.set(cacheKey, url);
  return url;
}

function getToneStepsForKind(kind: AdminStudentActivityKind): { loopDuration: number; steps: ToneStep[] } {
  switch (kind) {
    case 'text_message':
      return {
        loopDuration: 0.55,
        steps: [
          { freqA: 587.33, freqB: 880, startOffset: 0, duration: 0.14, peakGain: 0.09, type: 'triangle' },
          { freqA: 783.99, freqB: 1046.5, startOffset: 0.13, duration: 0.26, peakGain: 0.095, type: 'sine' },
        ],
      };

    case 'voice_message':
      return {
        loopDuration: 0.75,
        steps: [
          { freqA: 523.25, freqB: 659.25, startOffset: 0, duration: 0.16, peakGain: 0.09, type: 'triangle' },
          { freqA: 659.25, freqB: 783.99, startOffset: 0.16, duration: 0.16, peakGain: 0.095, type: 'triangle' },
          { freqA: 783.99, freqB: 1046.5, startOffset: 0.32, duration: 0.28, peakGain: 0.1, type: 'sine' },
        ],
      };

    case 'file_share':
      return {
        loopDuration: 2.2,
        steps: [
          { freqA: 659.25, freqB: 987.77, startOffset: 0, duration: 0.18, peakGain: 0.12, type: 'triangle' },
          { freqA: 987.77, freqB: 1318.51, startOffset: 0.18, duration: 0.26, peakGain: 0.13, type: 'sine' },
          { freqA: 659.25, freqB: 987.77, startOffset: 0.56, duration: 0.18, peakGain: 0.12, type: 'triangle' },
          { freqA: 987.77, freqB: 1318.51, startOffset: 0.74, duration: 0.28, peakGain: 0.13, type: 'sine' },
        ],
      };

    case 'screen_share':
      return {
        loopDuration: 2.3,
        steps: [
          { freqA: 587.33, freqB: 880, startOffset: 0, duration: 0.18, peakGain: 0.14, type: 'triangle' },
          { freqA: 783.99, freqB: 1174.66, startOffset: 0.19, duration: 0.2, peakGain: 0.145, type: 'triangle' },
          { freqA: 987.77, freqB: 1318.51, startOffset: 0.4, duration: 0.24, peakGain: 0.15, type: 'sine' },
          { freqA: 783.99, freqB: 1174.66, startOffset: 0.76, duration: 0.22, peakGain: 0.145, type: 'triangle' },
          { freqA: 987.77, freqB: 1318.51, startOffset: 0.99, duration: 0.28, peakGain: 0.15, type: 'sine' },
        ],
      };

    case 'support_ticket':
      return {
        loopDuration: 1.6,
        steps: [
          { freqA: 523.25, freqB: 659.25, startOffset: 0, duration: 0.18, peakGain: 0.13, type: 'triangle' },
          { freqA: 659.25, freqB: 783.99, startOffset: 0.19, duration: 0.28, peakGain: 0.14, type: 'sine' },
          { freqA: 523.25, freqB: 659.25, startOffset: 0.62, duration: 0.18, peakGain: 0.13, type: 'triangle' },
          { freqA: 659.25, freqB: 783.99, startOffset: 0.81, duration: 0.32, peakGain: 0.14, type: 'sine' },
        ],
      };

    case 'device_lock_alert':
      return {
        loopDuration: 1.4,
        steps: [
          { freqA: 880, freqB: 1174.66, startOffset: 0, duration: 0.14, peakGain: 0.16, type: 'sawtooth' },
          { freqA: 659.25, freqB: 880, startOffset: 0.18, duration: 0.14, peakGain: 0.16, type: 'sawtooth' },
          { freqA: 880, freqB: 1174.66, startOffset: 0.36, duration: 0.22, peakGain: 0.17, type: 'triangle' },
        ],
      };

    case 'paid_verification_request':
      return {
        loopDuration: 2.1,
        steps: [
          { freqA: 587.33, freqB: 880, startOffset: 0, duration: 0.16, peakGain: 0.15, type: 'triangle' },
          { freqA: 783.99, freqB: 1174.66, startOffset: 0.17, duration: 0.18, peakGain: 0.16, type: 'triangle' },
          { freqA: 1046.5, freqB: 1318.51, startOffset: 0.36, duration: 0.3, peakGain: 0.16, type: 'sine' },
          { freqA: 587.33, freqB: 880, startOffset: 0.86, duration: 0.16, peakGain: 0.15, type: 'triangle' },
          { freqA: 783.99, freqB: 1174.66, startOffset: 1.03, duration: 0.18, peakGain: 0.16, type: 'triangle' },
          { freqA: 1046.5, freqB: 1318.51, startOffset: 1.22, duration: 0.34, peakGain: 0.16, type: 'sine' },
        ],
      };

    case 'software_store_order':
      return {
        loopDuration: 2.0,
        steps: [
          { freqA: 659.25, freqB: 987.77, startOffset: 0, duration: 0.16, peakGain: 0.15, type: 'triangle' },
          { freqA: 880, freqB: 1318.51, startOffset: 0.17, duration: 0.24, peakGain: 0.16, type: 'sine' },
          { freqA: 659.25, freqB: 987.77, startOffset: 0.56, duration: 0.16, peakGain: 0.15, type: 'triangle' },
          { freqA: 880, freqB: 1318.51, startOffset: 0.73, duration: 0.24, peakGain: 0.16, type: 'sine' },
          { freqA: 1046.5, freqB: 1567.98, startOffset: 1.12, duration: 0.36, peakGain: 0.16, type: 'sine' },
        ],
      };

    case 'video_call':
      return {
        loopDuration: 2.3,
        steps: [
          { freqA: 587.33, freqB: 783.99, startOffset: 0, duration: 0.2, peakGain: 0.145, type: 'triangle' },
          { freqA: 783.99, freqB: 987.77, startOffset: 0.21, duration: 0.2, peakGain: 0.155, type: 'triangle' },
          { freqA: 987.77, freqB: 1174.66, startOffset: 0.42, duration: 0.24, peakGain: 0.155, type: 'sine' },
          { freqA: 587.33, freqB: 783.99, startOffset: 0.8, duration: 0.2, peakGain: 0.145, type: 'triangle' },
          { freqA: 783.99, freqB: 987.77, startOffset: 1.01, duration: 0.28, peakGain: 0.155, type: 'sine' },
        ],
      };

    case 'audio_call':
    default:
      return {
        loopDuration: 2.3,
        steps: [
          { freqA: 523.25, freqB: 659.25, startOffset: 0, duration: 0.2, peakGain: 0.14, type: 'sine' },
          { freqA: 659.25, freqB: 783.99, startOffset: 0.21, duration: 0.22, peakGain: 0.15, type: 'sine' },
          { freqA: 783.99, freqB: 1046.5, startOffset: 0.44, duration: 0.24, peakGain: 0.15, type: 'sine' },
          { freqA: 523.25, freqB: 659.25, startOffset: 0.82, duration: 0.2, peakGain: 0.14, type: 'sine' },
          { freqA: 659.25, freqB: 783.99, startOffset: 1.03, duration: 0.28, peakGain: 0.15, type: 'sine' },
        ],
      };
  }
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockAdminAudio(): boolean {
  const ctx = getOrCreateAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  if (activeRingAudioEl && activeRingAudioEl.paused && activeRingSessionKey) {
    void activeRingAudioEl.play().catch(() => {});
  }
  if (outgoingRingAudioEl && outgoingRingAudioEl.paused && outgoingRingKey) {
    void outgoingRingAudioEl.play().catch(() => {});
  }
  return Boolean(ctx && ctx.state === 'running');
}

export function installAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || unlockListenersInstalled) return;
  unlockListenersInstalled = true;
  const unlock = () => {
    unlockAdminAudio();
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('mousedown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function playToneSequence(steps: ToneStep[]): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const run = () => {
    try {
      const now = ctx.currentTime + 0.01;
      for (const step of steps) {
        const oscA = ctx.createOscillator();
        const gain = ctx.createGain();
        oscA.type = step.type || 'sine';
        oscA.frequency.setValueAtTime(step.freqA, now + step.startOffset);

        gain.gain.setValueAtTime(0.0001, now + step.startOffset);
        gain.gain.exponentialRampToValueAtTime(
          Math.max(0.001, step.peakGain),
          now + step.startOffset + 0.025
        );
        gain.gain.exponentialRampToValueAtTime(0.0001, now + step.startOffset + step.duration);

        oscA.connect(gain);

        let oscB: OscillatorNode | null = null;
        if (step.freqB && step.freqB > 0) {
          oscB = ctx.createOscillator();
          oscB.type = step.type || 'sine';
          oscB.frequency.setValueAtTime(step.freqB, now + step.startOffset);
          oscB.connect(gain);
        }

        gain.connect(ctx.destination);

        oscA.start(now + step.startOffset);
        oscA.stop(now + step.startOffset + step.duration + 0.03);
        if (oscB) {
          oscB.start(now + step.startOffset);
          oscB.stop(now + step.startOffset + step.duration + 0.03);
        }
      }
    } catch {
      // Ignore audio hardware or autoplay errors
    }
  };

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(run)
      .catch(() => {});
  } else {
    run();
  }
}

function playWavOneShot(cacheKey: string, durationSec: number, steps: ToneStep[]): boolean {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return false;
  try {
    const url = buildWavBlobUrl(cacheKey, durationSec, steps);
    const audio = new Audio(url);
    audio.volume = 0.95;
    void audio.play().catch(() => {
      // Fallback to Web Audio if HTMLAudioElement is blocked
      playToneSequence(steps);
    });
    return true;
  } catch {
    return false;
  }
}

export function playSoftRingPulse(kind: 'outgoing' | 'incoming'): void {
  if (kind === 'outgoing') {
    const steps: ToneStep[] = [
      { freqA: 440, freqB: 480, startOffset: 0, duration: 0.4, peakGain: 0.055 },
      { freqA: 440, freqB: 480, startOffset: 0.52, duration: 0.4, peakGain: 0.055 },
    ];
    if (!playWavOneShot('soft-outgoing', 1.2, steps)) {
      playToneSequence(steps);
    }
  } else {
    const steps: ToneStep[] = [
      { freqA: 523.25, freqB: 659.25, startOffset: 0, duration: 0.22, peakGain: 0.12 },
      { freqA: 659.25, freqB: 783.99, startOffset: 0.24, duration: 0.3, peakGain: 0.12 },
    ];
    if (!playWavOneShot('soft-incoming', 0.8, steps)) {
      playToneSequence(steps);
    }
  }
}

export function playAdminAlertTune(kind: AdminStudentActivityKind): void {
  const { loopDuration, steps } = getToneStepsForKind(kind);
  if (!playWavOneShot(`tune:${kind}`, loopDuration, steps)) {
    playToneSequence(steps);
  }
}

export function stopRequestAlarm(alarmKey?: string): void {
  if (alarmKey && activeRequestAlarmKey && activeRequestAlarmKey !== alarmKey) {
    return;
  }
  if (activeRequestAlarmTimer !== null) {
    window.clearInterval(activeRequestAlarmTimer);
    activeRequestAlarmTimer = null;
  }
  if (activeRequestAlarmTimeout !== null) {
    window.clearTimeout(activeRequestAlarmTimeout);
    activeRequestAlarmTimeout = null;
  }
  activeRequestAlarmKey = null;
  activeRequestAlarmKind = null;
  activeRequestAlarmCallback = null;
}

export function startRequestAlarm(
  alarmKey: string,
  kind: AdminStudentActivityKind,
  onAutoStop?: () => void
): void {
  if (typeof window === 'undefined') return;
  if (
    activeRequestAlarmKey === alarmKey &&
    activeRequestAlarmKind === kind &&
    activeRequestAlarmTimer !== null
  ) {
    return;
  }
  stopRequestAlarm();
  activeRequestAlarmKey = alarmKey;
  activeRequestAlarmKind = kind;
  activeRequestAlarmCallback = onAutoStop || null;

  playAdminAlertTune(kind);
  activeRequestAlarmTimer = window.setInterval(() => {
    playAdminAlertTune(kind);
  }, 4500);

  activeRequestAlarmTimeout = window.setTimeout(() => {
    const cb = activeRequestAlarmCallback;
    stopRequestAlarm(alarmKey);
    cb?.();
  }, 36000);
}

export function stopCallRingtone(sessionKey?: string): void {
  if (sessionKey && activeRingSessionKey && activeRingSessionKey !== sessionKey) {
    return;
  }
  if (activeRingAudioEl) {
    try {
      activeRingAudioEl.pause();
      activeRingAudioEl.currentTime = 0;
      activeRingAudioEl.src = '';
    } catch {
      // Ignore cleanup error
    }
    activeRingAudioEl = null;
  }
  if (activeRingTimer !== null) {
    window.clearInterval(activeRingTimer);
    activeRingTimer = null;
  }
  if (activeRingTimeout !== null) {
    window.clearTimeout(activeRingTimeout);
    activeRingTimeout = null;
  }
  activeRingSessionKey = null;
  activeRingCallKind = null;
  activeRingCallback = null;
}

export function startCallRingtone(
  sessionKey: string,
  callKind: LiveCallKind,
  onAutoStop?: () => void
): void {
  if (typeof window === 'undefined') return;
  if (
    activeRingSessionKey === sessionKey &&
    activeRingCallKind === callKind &&
    (activeRingTimer !== null || activeRingAudioEl !== null)
  ) {
    return;
  }
  stopCallRingtone();
  activeRingSessionKey = sessionKey;
  activeRingCallKind = callKind;
  activeRingCallback = onAutoStop || null;

  const { loopDuration, steps } = getToneStepsForKind(callKind);
  let startedHtmlAudio = false;
  if (typeof Audio !== 'undefined') {
    try {
      const url = buildWavBlobUrl(`ring:${callKind}`, loopDuration, steps);
      const audio = new Audio(url);
      audio.loop = true;
      audio.volume = 1;
      activeRingAudioEl = audio;
      startedHtmlAudio = true;
      void audio.play().catch(() => {
        // If blocked until first gesture, timer + Web Audio fallback below also retry cleanly
        playToneSequence(steps);
      });
    } catch {
      startedHtmlAudio = false;
    }
  }

  if (!startedHtmlAudio) {
    playToneSequence(steps);
    activeRingTimer = window.setInterval(() => {
      playToneSequence(steps);
    }, 2400);
  } else {
    // Also retry audio.play() periodically in case browser unlocks audio slightly later
    activeRingTimer = window.setInterval(() => {
      if (activeRingAudioEl && activeRingAudioEl.paused) {
        void activeRingAudioEl.play().catch(() => {});
      }
    }, 2200);
  }

  // Safety cap so ringtone stops after 60 seconds if unanswered
  activeRingTimeout = window.setTimeout(() => {
    const cb = activeRingCallback;
    stopCallRingtone(sessionKey);
    cb?.();
  }, 60000);
}

export function isCallRingtoneActive(): boolean {
  return activeRingTimer !== null || activeRingAudioEl !== null;
}

export function stopOutgoingRingback(sessionKey?: string): void {
  if (sessionKey && outgoingRingKey && outgoingRingKey !== sessionKey) {
    return;
  }
  if (outgoingRingAudioEl) {
    try {
      outgoingRingAudioEl.pause();
      outgoingRingAudioEl.currentTime = 0;
      outgoingRingAudioEl.src = '';
    } catch {
      // Ignore cleanup error
    }
    outgoingRingAudioEl = null;
  }
  if (outgoingRingTimer !== null) {
    window.clearInterval(outgoingRingTimer);
    outgoingRingTimer = null;
  }
  outgoingRingKey = null;
}

export function startOutgoingRingback(sessionKey: string): void {
  if (typeof window === 'undefined') return;
  if (
    outgoingRingKey === sessionKey &&
    (outgoingRingTimer !== null || outgoingRingAudioEl !== null)
  ) {
    return;
  }
  stopOutgoingRingback();
  outgoingRingKey = sessionKey;

  const steps: ToneStep[] = [
    { freqA: 440, freqB: 480, startOffset: 0, duration: 0.4, peakGain: 0.055 },
    { freqA: 440, freqB: 480, startOffset: 0.52, duration: 0.4, peakGain: 0.055 },
  ];

  if (typeof Audio !== 'undefined') {
    try {
      const url = buildWavBlobUrl('ringback:outgoing', 3.2, steps);
      const audio = new Audio(url);
      audio.loop = true;
      audio.volume = 0.75;
      outgoingRingAudioEl = audio;
      void audio.play().catch(() => {});
    } catch {
      // Fallback to interval below
    }
  }

  if (!outgoingRingAudioEl) {
    playSoftRingPulse('outgoing');
    outgoingRingTimer = window.setInterval(() => {
      playSoftRingPulse('outgoing');
    }, 3400);
  }
}
