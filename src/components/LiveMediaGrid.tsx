import {
  Eye,
  EyeOff,
  Maximize2,
  Mic,
  Minimize2,
  Monitor,
  MonitorOff,
  PhoneCall,
  ShieldAlert,
  UserRound,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RemoteMediaStreamEntry } from '../lib/useLiveSupportSession';

function RemoteAudioElement({
  stream,
  onAutoplayBlocked,
}: {
  stream: MediaStream;
  onAutoplayBlocked?: (blocked: boolean) => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = false;
    el.volume = 1;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }

    let retryActive = false;
    const tryPlay = () => {
      const target = audioRef.current;
      if (!target) return;
      void target
        .play()
        .then(() => {
          onAutoplayBlocked?.(false);
          if (retryActive) {
            retryActive = false;
            window.removeEventListener('pointerdown', tryPlay);
            window.removeEventListener('keydown', tryPlay);
          }
        })
        .catch(() => {
          onAutoplayBlocked?.(true);
          if (!retryActive) {
            retryActive = true;
            window.addEventListener('pointerdown', tryPlay, { passive: true });
            window.addEventListener('keydown', tryPlay, { passive: true });
          }
        });
    };

    tryPlay();
    stream.addEventListener('addtrack', tryPlay);
    return () => {
      stream.removeEventListener('addtrack', tryPlay);
      if (retryActive) {
        window.removeEventListener('pointerdown', tryPlay);
        window.removeEventListener('keydown', tryPlay);
      }
    };
  }, [onAutoplayBlocked, stream]);

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
}

function ScreenShareFullscreenModal({
  stream,
  title,
  onClose,
}: {
  stream: MediaStream;
  title: string;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [nativeFs, setNativeFs] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (el) {
      el.muted = true;
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      void el.play().catch(() => {});
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    const onFsChange = () => {
      setNativeFs(Boolean(document.fullscreenElement));
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, [onClose, stream]);

  const toggleBrowserFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (containerRef.current?.requestFullscreen) {
      void containerRef.current.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[95] flex flex-col bg-slate-950/98 text-white"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded bg-teal-600 px-2 py-0.5 text-[11px] font-semibold text-white">
            <Monitor className="h-3.5 w-3.5" />
            <span>LIVE SCREEN</span>
          </span>
          <h3 className="truncate text-sm font-semibold text-slate-100">{title}</h3>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={toggleBrowserFullscreen}
            className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-500/60 bg-gradient-to-r from-indigo-600 to-blue-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-indigo-500 hover:to-blue-500"
          >
            {nativeFs ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span>{nativeFs ? 'Exit Fullscreen' : 'Full Screen'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-rose-500 hover:to-red-500"
          >
            <X className="h-4 w-4" />
            <span>বন্ধ করুন</span>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center p-2 sm:p-4">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={true}
          className="h-full w-full rounded-lg bg-black object-contain shadow-2xl"
        />
      </div>
    </div>
  );
}

function StreamVideoCard({
  stream,
  label,
  sublabel,
  screenTitle,
  compact,
  isLocal,
  isScreen,
  isRemoteScreen,
  isConnected,
  isRinging,
  micActive,
  onOpenFullscreen,
}: {
  stream: MediaStream | null;
  label: string;
  sublabel: string;
  screenTitle?: string;
  compact?: boolean;
  isLocal?: boolean;
  isScreen?: boolean;
  isRemoteScreen?: boolean;
  isConnected?: boolean;
  isRinging?: boolean;
  micActive?: boolean;
  onOpenFullscreen?: () => void;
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
      const el = videoRef.current;
      if (el && stream && el.paused) {
        void el.play().catch(() => {});
      }
    };
    checkTracks();

    const videoEl = videoRef.current;
    if (videoEl) {
      videoEl.muted = true;
      if (videoEl.srcObject !== (stream || null)) {
        videoEl.srcObject = stream || null;
      }
      if (stream) {
        void videoEl.play().catch(() => {});
      }
    }

    const tracks = stream?.getVideoTracks() || [];
    stream?.addEventListener('addtrack', checkTracks);
    stream?.addEventListener('removetrack', checkTracks);
    tracks.forEach((t) => {
      t.addEventListener('mute', checkTracks);
      t.addEventListener('unmute', checkTracks);
      t.addEventListener('ended', checkTracks);
    });
    return () => {
      stream?.removeEventListener('addtrack', checkTracks);
      stream?.removeEventListener('removetrack', checkTracks);
      tracks.forEach((t) => {
        t.removeEventListener('mute', checkTracks);
        t.removeEventListener('unmute', checkTracks);
        t.removeEventListener('ended', checkTracks);
      });
    };
  }, [stream, checkHasVideo]);

  const showVideo = hasLiveVideo || Boolean(isScreen);

  return (
    <div
      className={`relative flex w-full flex-col items-center justify-center overflow-hidden rounded-xl border bg-slate-950 text-white ${
        isRemoteScreen
          ? 'aspect-video min-h-[260px] sm:min-h-[360px] max-h-[60dvh] border-2 border-teal-500/80 shadow-lg ring-1 ring-teal-500/30'
          : isScreen
            ? 'aspect-video min-h-[220px] sm:min-h-[300px] max-h-[50dvh] border-slate-700 shadow-md'
            : compact
              ? 'h-24 sm:h-28 border-slate-200 bg-slate-900 dark:border-slate-700'
              : 'aspect-video min-h-[156px] border-slate-200 bg-slate-900 dark:border-slate-700'
      }`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={true}
        onDoubleClick={isScreen && onOpenFullscreen ? onOpenFullscreen : undefined}
        className={
          showVideo
            ? `h-full w-full ${isScreen ? 'object-contain bg-black' : 'object-cover'} ${
                isLocal && !isScreen ? '-scale-x-100' : ''
              } ${isScreen && onOpenFullscreen ? 'cursor-zoom-in' : ''}`
            : 'pointer-events-none absolute h-0 w-0 opacity-0'
        }
      />

      {isScreen && stream && (
        <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 via-black/30 to-transparent px-3 pt-2.5 pb-4 pointer-events-none">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold text-white shadow ${
              isRemoteScreen ? 'bg-teal-600/95' : 'bg-slate-800/90 border border-slate-600/80'
            }`}
          >
            {isRemoteScreen && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
            )}
            <Monitor className="h-3.5 w-3.5" />
            <span>
              {screenTitle || (isRemoteScreen ? 'লাইভ শেয়ার করা স্ক্রিন' : 'আপনার স্ক্রিন প্রিভিউ')}
            </span>
          </span>
          {onOpenFullscreen && (
            <button
              type="button"
              onClick={onOpenFullscreen}
              className="hb-btn-anim pointer-events-auto inline-flex items-center gap-1.5 rounded-lg border border-teal-400/50 bg-gradient-to-r from-teal-600 to-emerald-600 px-3 py-1 text-xs font-semibold text-white shadow hover:from-teal-500 hover:to-emerald-500"
              title="বড় করে পরিষ্কার দেখুন (Fullscreen)"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>সম্পূর্ণ স্ক্রিন (Fullscreen)</span>
            </button>
          )}
        </div>
      )}

      {!showVideo && (
        <div className="flex flex-col items-center justify-center px-4 pt-3 pb-10 text-center">
          <div
            className={`relative mb-2 flex h-12 w-12 items-center justify-center rounded-full border ${
              isRinging
                ? 'border-amber-400/50 bg-amber-950/60 text-amber-300'
                : micActive || isConnected
                  ? 'border-emerald-400/50 bg-emerald-950/60 text-emerald-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
            }`}
          >
            {isRinging ? (
              <>
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400/25" />
                <PhoneCall className="h-5 w-5" />
              </>
            ) : micActive ? (
              <Mic className="h-5 w-5" />
            ) : (
              <UserRound className="h-5 w-5" />
            )}
          </div>
          <div className="max-w-full truncate text-xs font-semibold text-slate-100">{label}</div>
          <div className="mt-1 max-w-full text-[11px] leading-snug text-slate-400">{sublabel}</div>
        </div>
      )}

      {/* Bottom Nameplate Overlay */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 px-3 ${
          isScreen
            ? 'bg-slate-950/80 py-1.5 border-t border-slate-800/80'
            : 'bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent py-2'
        }`}
      >
        <span className="truncate text-xs font-medium text-white">{label}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {isScreen && (
            <span className="inline-flex items-center gap-1 rounded bg-teal-600/90 px-2 py-0.5 text-[10px] font-semibold text-white">
              <Monitor className="h-2.5 w-2.5" />
              Screen Share
            </span>
          )}
          {!isScreen && micActive && (
            <span className="inline-flex items-center gap-1 rounded bg-emerald-600/85 px-1.5 py-0.5 text-[10px] font-medium text-white">
              <Mic className="h-2.5 w-2.5" />
              Audio On
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

interface LiveMediaGridProps {
  localLabel: string;
  remoteLabel: string;
  localCameraStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  localScreenSurface?: 'browser' | 'window' | 'monitor' | null;
  sameDeviceMirrorRisk?: boolean;
  remoteMediaEntries: RemoteMediaStreamEntry[];
  micEnabled: boolean;
  cameraEnabled: boolean;
  remoteConnected: boolean;
  isRinging: boolean;
  onStopScreenShare?: () => void;
}

export function LiveMediaGrid({
  localLabel,
  remoteLabel,
  localCameraStream,
  localScreenStream,
  localScreenSurface = null,
  sameDeviceMirrorRisk = false,
  remoteMediaEntries,
  micEnabled,
  cameraEnabled,
  remoteConnected,
  isRinging,
  onStopScreenShare,
}: LiveMediaGridProps) {
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [fullscreenView, setFullscreenView] = useState<{
    stream: MediaStream;
    title: string;
  } | null>(null);
  const [localPreviewVisible, setLocalPreviewVisible] = useState(false);
  const [allowMirrorBypass, setAllowMirrorBypass] = useState(false);

  const screenEntries = remoteMediaEntries.filter((e) => e.isScreen);
  const cameraEntries = remoteMediaEntries.filter((e) => !e.isScreen);
  const primaryRemote = cameraEntries[0] || null;
  const remoteMicActive = Boolean(
    primaryRemote?.stream?.getAudioTracks().some((t) => t.readyState === 'live' && !t.muted)
  );
  const remoteCameraLive = Boolean(
    primaryRemote?.stream
      ?.getVideoTracks()
      .some((t) => t.readyState === 'live' && t.enabled !== false && !t.muted)
  );
  const localCameraLive = Boolean(
    cameraEnabled &&
      localCameraStream
        ?.getVideoTracks()
        .some((t) => t.readyState === 'live' && t.enabled !== false)
  );
  const hasActiveScreenShare = screenEntries.length > 0 || Boolean(localScreenStream);

  useEffect(() => {
    if (!localScreenStream) {
      setLocalPreviewVisible(false);
    }
  }, [localScreenStream]);

  useEffect(() => {
    if (!sameDeviceMirrorRisk || screenEntries.length === 0) {
      setAllowMirrorBypass(false);
    }
  }, [sameDeviceMirrorRisk, screenEntries.length]);

  useEffect(() => {
    if (!fullscreenView) return;
    const allLiveStreams = new Set<MediaStream>();
    if (localScreenStream) allLiveStreams.add(localScreenStream);
    for (const e of screenEntries) allLiveStreams.add(e.stream);
    if (!allLiveStreams.has(fullscreenView.stream)) {
      setFullscreenView(null);
    }
  }, [fullscreenView, localScreenStream, screenEntries]);

  return (
    <div className="space-y-2.5">
      {fullscreenView && (
        <ScreenShareFullscreenModal
          stream={fullscreenView.stream}
          title={fullscreenView.title}
          onClose={() => setFullscreenView(null)}
        />
      )}

      {/* Hidden dedicated audio sinks so remote voices always play smoothly */}
      {remoteMediaEntries.map((entry) => (
        <RemoteAudioElement
          key={`audio-${entry.peerId}-${entry.isScreen ? 's' : 'c'}`}
          stream={entry.stream}
          onAutoplayBlocked={setAudioBlocked}
        />
      ))}

      {audioBlocked && remoteMediaEntries.length > 0 && (
        <button
          type="button"
          onClick={() => {
            document.querySelectorAll('audio').forEach((el) => {
              void el.play().catch(() => {});
            });
            setAudioBlocked(false);
          }}
          className="hb-btn-anim flex w-full items-center justify-center gap-2 rounded-lg border border-amber-300 bg-gradient-to-r from-amber-100 to-orange-100 px-3 py-2 text-xs font-semibold text-amber-900 hover:from-amber-200 hover:to-orange-200 dark:border-amber-700 dark:from-amber-950/75 dark:to-orange-950/65 dark:text-amber-200"
        >
          <Volume2 className="h-4 w-4" />
          <span>অপর পাশের কথা শুনতে এখানে ক্লিক করুন / Click to Hear Audio</span>
        </button>
      )}

      {/* Spotlight Screen Share Tile(s): Remote Screen FIRST for instant clarity */}
      {(screenEntries.length > 0 || localScreenStream) && (
        <div className="grid grid-cols-1 gap-2.5">
          {screenEntries.length > 0 && sameDeviceMirrorRisk && !allowMirrorBypass ? (
            <div className="flex min-h-[250px] flex-col items-center justify-center gap-3 rounded-xl border-2 border-amber-400/60 bg-gradient-to-br from-slate-900 via-slate-950 to-amber-950/35 p-5 text-center text-white shadow-lg">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <div className="max-w-lg space-y-1.5">
                <h3 className="font-display text-sm font-bold text-amber-200 sm:text-base">
                  আয়নার মতো প্রতিফলন (Mirror Loop) স্বয়ংক্রিয়ভাবে রোধ করা হয়েছে
                </h3>
                <p className="text-xs leading-relaxed text-slate-300">
                  আপনি একই ডিভাইস/ব্রাউজারের অন্য ট্যাব থেকে পুরো স্ক্রিন বা এই ব্রাউজার উইন্ডোটি শেয়ার করেছেন। এই ট্যাবে সরাসরি ভিডিও দেখালে স্ক্রিনের ভেতর স্ক্রিন (আয়নার প্রতিফলন) তৈরি হয়।
                </p>
                <div className="rounded-lg border border-slate-700/80 bg-slate-900/85 px-3 py-2 text-left text-[11px] leading-relaxed text-slate-200">
                  <div className="font-semibold text-teal-300">পরিষ্কার স্ক্রিন দেখার সহজ উপায়:</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-300">
                    <li>শেয়ার করার সময় পুরো উইন্ডোর বদলে আলাদা একটি <strong>Chrome/Edge Tab</strong> অথবা অন্য সফটওয়্যার (যেমন Photoshop/Illustrator/PDF) সিলেক্ট করুন।</li>
                    <li>অথবা দুটি ভিন্ন ডিভাইস (একটি থেকে স্টুডেন্ট, অন্যটি থেকে অ্যাডমিন) থেকে লাইভ সাপোর্টে যুক্ত হোন।</li>
                  </ul>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAllowMirrorBypass(true)}
                className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-teal-400/50 bg-teal-600/80 px-3 text-xs font-semibold text-white hover:bg-teal-500"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>অন্য মনিটর/অ্যাপ শেয়ার করেছি — লাইভ স্ক্রিন দেখান</span>
              </button>
            </div>
          ) : (
            screenEntries.map((entry) => (
              <StreamVideoCard
                key={`${entry.peerId}-screen`}
                stream={entry.stream}
                label={`${entry.displayName} — শেয়ার করা স্ক্রিন`}
                sublabel="লাইভ স্ক্রিন শেয়ার"
                screenTitle={`${entry.displayName} — লাইভ স্ক্রিন`}
                isScreen
                isRemoteScreen
                isConnected
                onOpenFullscreen={() =>
                  setFullscreenView({
                    stream: entry.stream,
                    title: `${entry.displayName} — লাইভ স্ক্রিন শেয়ার`,
                  })
                }
              />
            ))
          )}

          {localScreenStream &&
            (!localPreviewVisible ? (
              <div className="flex flex-col gap-2.5 rounded-xl border border-teal-500/40 bg-gradient-to-r from-teal-950/90 via-slate-900 to-emerald-950/90 p-3.5 text-white shadow-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5 min-w-0 sm:items-center">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/40">
                    <Monitor className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 animate-pulse" />
                      <span className="truncate text-xs font-bold text-white sm:text-sm">
                        আপনার স্ক্রিন লাইভ শেয়ার হচ্ছে
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
                      {localScreenSurface === 'browser'
                        ? 'আপনি আলাদা একটি ব্রাউজার ট্যাব শেয়ার করেছেন — অপর প্রান্ত তা পরিষ্কারভাবে দেখতে পাচ্ছেন।'
                        : 'আপনি যে সফটওয়্যার বা উইন্ডো দেখাতে চান সেটি ওপেন করুন — অপর প্রান্ত পরিষ্কারভাবে দেখতে পাচ্ছেন। (আয়নার প্রতিফলন এড়াতে এখানে লাইভ প্রিভিউ বন্ধ রাখা হয়েছে)'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {localScreenSurface === 'browser' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setLocalPreviewVisible(true)}
                        className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/20 px-2.5 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/35"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>প্রিভিউ দেখুন</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFullscreenView({
                            stream: localScreenStream,
                            title: 'আপনার শেয়ার করা স্ক্রিন (You)',
                          })
                        }
                        className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500"
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                        <span>বড় করে দেখুন</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setLocalPreviewVisible(true)}
                      className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800/80 px-2.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                      title="শুধুমাত্র আলাদা মনিটর বা আলাদা অ্যাপ শেয়ার করলে প্রিভিউ দেখুন"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>২য় মনিটর প্রিভিউ</span>
                    </button>
                  )}
                  {onStopScreenShare && (
                    <button
                      type="button"
                      onClick={onStopScreenShare}
                      className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:from-rose-500 hover:to-red-500"
                    >
                      <MonitorOff className="h-3.5 w-3.5" />
                      <span>শেয়ার বন্ধ করুন</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>আপনার স্ক্রিন শেয়ারিং চলছে (লাইভ প্রিভিউ)</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setLocalPreviewVisible(false)}
                      className="hb-btn-anim inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 font-medium text-teal-700 hover:bg-teal-100 dark:border-teal-800/70 dark:bg-teal-950/40 dark:text-teal-300 dark:hover:bg-teal-900/60"
                    >
                      <EyeOff className="h-3 w-3" />
                      <span>প্রিভিউ লুকান</span>
                    </button>
                    {onStopScreenShare && (
                      <button
                        type="button"
                        onClick={onStopScreenShare}
                        className="hb-btn-anim inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 font-semibold text-white hover:bg-rose-500"
                      >
                        <MonitorOff className="h-3 w-3" />
                        <span>বন্ধ করুন</span>
                      </button>
                    )}
                  </div>
                </div>
                <StreamVideoCard
                  stream={localScreenStream}
                  label="আপনার শেয়ার করা স্ক্রিন (You)"
                  sublabel="স্ক্রিন শেয়ারিং চলছে"
                  screenTitle="আপনার স্ক্রিন প্রিভিউ"
                  isLocal
                  isScreen
                  isConnected
                  onOpenFullscreen={() =>
                    setFullscreenView({
                      stream: localScreenStream,
                      title: 'আপনার শেয়ার করা স্ক্রিন (You)',
                    })
                  }
                />
              </div>
            ))}
        </div>
      )}

      {/* Dual Participant Video / Audio Stage (compacted cleanly when Screen Share is active) */}
      {hasActiveScreenShare && !localCameraLive && !remoteCameraLive ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/75">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  micEnabled
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {micEnabled ? <Mic className="h-3.5 w-3.5" /> : <UserRound className="h-3.5 w-3.5" />}
              </span>
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                  {localLabel}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {micEnabled ? 'অডিও চালু আছে' : 'স্ক্রিন শেয়ার সক্রিয়'}
                </div>
              </div>
            </div>
            {micEnabled && (
              <span className="shrink-0 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                Audio On
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/75">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  remoteMicActive || remoteConnected || Boolean(primaryRemote)
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : isRinging
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                      : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {isRinging && !remoteConnected ? (
                  <PhoneCall className="h-3.5 w-3.5" />
                ) : remoteMicActive ? (
                  <Mic className="h-3.5 w-3.5" />
                ) : (
                  <UserRound className="h-3.5 w-3.5" />
                )}
              </span>
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                  {primaryRemote?.displayName || remoteLabel}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {remoteMicActive
                    ? 'কথা বলছেন · লাইভ যুক্ত'
                    : remoteConnected || Boolean(primaryRemote)
                      ? 'রুমে যুক্ত আছেন'
                      : isRinging
                        ? 'কল যাচ্ছে…'
                        : 'সংযোগের অপেক্ষায়'}
                </div>
              </div>
            </div>
            {remoteMicActive && (
              <span className="shrink-0 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                Audio On
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <StreamVideoCard
            stream={localCameraStream}
            label={localLabel}
            sublabel={
              cameraEnabled
                ? micEnabled
                  ? 'ভিডিও ও অডিও চালু'
                  : 'ক্যামেরা চালু · মাইক বন্ধ'
                : micEnabled
                  ? 'অডিও চালু আছে · ক্যামেরা বন্ধ'
                  : 'কল/অডিও শুরু করতে নিচের বাটনে ক্লিক করুন'
            }
            compact={hasActiveScreenShare}
            isLocal
            isConnected={cameraEnabled || micEnabled}
            micActive={micEnabled}
          />

          <StreamVideoCard
            stream={primaryRemote?.stream ?? null}
            label={primaryRemote?.displayName || remoteLabel}
            sublabel={
              remoteMicActive
                ? 'কথা বলছেন · লাইভ যুক্ত'
                : primaryRemote
                  ? 'লাইভ যুক্ত আছেন'
                  : isRinging
                    ? 'কল যাচ্ছে · রিসিভ করার অপেক্ষায়…'
                    : remoteConnected
                      ? 'রুমে সংযুক্ত · অডিও/ক্যামেরা চালুর অপেক্ষায়'
                      : 'সংযোগের অপেক্ষায়'
            }
            compact={hasActiveScreenShare}
            isConnected={remoteConnected || Boolean(primaryRemote)}
            isRinging={isRinging && !primaryRemote && !remoteConnected}
            micActive={remoteMicActive}
          />
        </div>
      )}
    </div>
  );
}
