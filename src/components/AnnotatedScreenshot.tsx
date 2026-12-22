import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toBengaliDigits, type ScreenshotMarker } from '../lib/screenshotMarkers';
import type { MessageAttachment } from '../types';

interface AnnotatedScreenshotProps {
  attachment: MessageAttachment;
  attachmentIndex: number;
  markers: ScreenshotMarker[];
  variant?: 'thumbnail' | 'guide';
}

function getMarkerAnchor(m: ScreenshotMarker): { cx: number; cy: number } {
  return {
    cx: m.x + m.width / 2,
    cy: m.y + m.height / 2,
  };
}

function MarkerOverlayLayer({
  markers,
  showLabels,
  activeStepIndex,
  onSelectStep,
}: {
  markers: ScreenshotMarker[];
  showLabels: boolean;
  activeStepIndex: number | null;
  onSelectStep?: (stepIndex: number | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const arrowId = useId().replace(/:/g, '_');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ w: rect.width, h: rect.height });
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  if (markers.length === 0) return null;

  const canDrawArrows = size.w > 40 && size.h > 40 && markers.length > 1;

  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-0"
      aria-label="Visual guidance markers on screenshot"
    >
      {/* Crisp Pixel-Accurate Connecting Red Flow Arrows */}
      {canDrawArrows && (
        <svg
          width={size.w}
          height={size.h}
          viewBox={`0 0 ${size.w} ${size.h}`}
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <marker
              id={arrowId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" />
            </marker>
            <marker
              id={`${arrowId}-dim`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(239,68,68,0.35)" />
            </marker>
          </defs>

          {markers.slice(0, -1).map((fromM, i) => {
            const toM = markers[i + 1];
            const a = getMarkerAnchor(fromM);
            const b = getMarkerAnchor(toM);
            const x1 = (a.cx / 100) * size.w;
            const y1 = (a.cy / 100) * size.h;
            const x2 = (b.cx / 100) * size.w;
            const y2 = (b.cy / 100) * size.h;

            const dx = x2 - x1;
            const dy = y2 - y1;
            const dist = Math.hypot(dx, dy);
            if (dist < 18) return null;

            // Trim start/end slightly so arrow meets box cleanly without covering pin text
            const ux = dx / dist;
            const uy = dy / dist;
            const sx = x1 + ux * Math.min(18, dist * 0.22);
            const sy = y1 + uy * Math.min(18, dist * 0.22);
            const ex = x2 - ux * Math.min(20, dist * 0.24);
            const ey = y2 - uy * Math.min(20, dist * 0.24);

            // Slight curve perpendicular to segment
            const curveOffset = Math.min(28, dist * 0.16) * (i % 2 === 0 ? -1 : 1);
            const cx = (sx + ex) / 2 - uy * curveOffset;
            const cy = (sy + ey) / 2 + ux * curveOffset;

            const isHighlighted =
              activeStepIndex === null ||
              activeStepIndex === fromM.index ||
              activeStepIndex === toM.index;

            return (
              <path
                key={`arrow-${fromM.id}-${toM.id}`}
                d={`M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`}
                fill="none"
                stroke={isHighlighted ? '#ef4444' : 'rgba(239, 68, 68, 0.28)'}
                strokeWidth={isHighlighted ? 2.25 : 1.5}
                strokeDasharray={isHighlighted ? undefined : '4 4'}
                markerEnd={`url(#${isHighlighted ? arrowId : `${arrowId}-dim`})`}
                style={{
                  filter: isHighlighted ? 'drop-shadow(0 1px 2px rgba(0,0,0,0.65))' : undefined,
                }}
              />
            );
          })}
        </svg>
      )}

      {/* Red Highlight Boxes + Numbered Pins */}
      {markers.map((marker) => {
        const placeLabelBelow = marker.y < 14;
        const alignRight = marker.x > 64;
        const isActive = activeStepIndex === marker.index;
        const isDimmed = activeStepIndex !== null && !isActive;

        return (
          <button
            key={marker.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectStep?.(isActive ? null : marker.index);
            }}
            title={`ধাপ ${toBengaliDigits(marker.index)}: ${marker.label}`}
            style={{
              left: `${marker.x}%`,
              top: `${marker.y}%`,
              width: `${marker.width}%`,
              height: `${marker.height}%`,
            }}
            className={`pointer-events-auto absolute rounded-md border-2 text-left transition-all focus:outline-none ${
              isActive
                ? 'z-20 border-red-400 bg-red-500/20 shadow-[0_0_0_2px_rgba(255,255,255,0.95),0_0_18px_rgba(239,68,68,0.85)]'
                : isDimmed
                  ? 'z-0 border-red-500/35 bg-red-500/5 opacity-45 hover:opacity-90'
                  : 'z-10 border-red-500 bg-red-500/12 shadow-[0_0_0_1px_rgba(255,255,255,0.88),0_2px_8px_rgba(239,68,68,0.4)] hover:border-red-400 hover:bg-red-500/20'
            }`}
          >
            {/* Numbered red pin + concise label */}
            <div
              className={`absolute flex items-center gap-1 ${
                placeLabelBelow ? 'top-full mt-1' : '-top-3'
              } ${alignRight ? 'right-0' : '-left-2'} max-w-[200px]`}
            >
              <span
                className={`inline-flex h-5.5 min-w-[22px] shrink-0 items-center justify-center rounded-full border-2 border-white px-1 text-[11px] font-bold leading-none text-white shadow-md tabular-nums ${
                  isActive ? 'scale-110 bg-red-500 ring-2 ring-amber-300' : 'bg-red-600'
                }`}
              >
                {toBengaliDigits(marker.index)}
              </span>
              {showLabels && (isActive || activeStepIndex === null) && (
                <span className="truncate rounded-md border border-white/85 bg-red-600/95 px-1.5 py-0.5 text-[10px] font-semibold leading-tight text-white shadow-md">
                  {marker.label}
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

export function AnnotatedScreenshot({
  attachment,
  attachmentIndex,
  markers,
  variant = 'thumbnail',
}: AnnotatedScreenshotProps) {
  const [showOverlay, setShowOverlay] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [activeStepIndex, setActiveStepIndex] = useState<number | null>(null);

  const imageMarkers = markers.filter((m) => m.image === attachmentIndex);
  const hasMarkers = imageMarkers.length > 0;

  const activeMarker =
    activeStepIndex !== null
      ? imageMarkers.find((m) => m.index === activeStepIndex) ?? null
      : null;

  const stepPrev = () => {
    if (!hasMarkers) return;
    setShowOverlay(true);
    setActiveStepIndex((prev) => {
      if (prev === null) return imageMarkers[0].index;
      const idx = imageMarkers.findIndex((m) => m.index === prev);
      return idx <= 0 ? imageMarkers[imageMarkers.length - 1].index : imageMarkers[idx - 1].index;
    });
  };

  const stepNext = () => {
    if (!hasMarkers) return;
    setShowOverlay(true);
    setActiveStepIndex((prev) => {
      if (prev === null) return imageMarkers[0].index;
      const idx = imageMarkers.findIndex((m) => m.index === prev);
      return idx >= imageMarkers.length - 1 ? imageMarkers[0].index : imageMarkers[idx + 1].index;
    });
  };

  // Expanded modal shared by both thumbnail and guide variants
  const expandedModal = expanded ? (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 p-3 sm:p-5 backdrop-blur-xs"
      onClick={() => setExpanded(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Expanded screenshot visual guide"
    >
      <div
        className="relative flex max-h-[94dvh] w-full max-w-5xl flex-col items-center gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/80 bg-[#0d1424] px-3.5 py-2 text-xs text-slate-200">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-red-400" />
            <span className="truncate font-semibold">
              {hasMarkers
                ? `AI ভিজ্যুয়াল গাইড — ${toBengaliDigits(imageMarkers.length)}টি সেটিংস চিহ্নিত`
                : attachment.name || `Screenshot ${attachmentIndex + 1}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {hasMarkers && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowOverlay(true);
                    setActiveStepIndex(null);
                  }}
                  className={`hb-btn-anim rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    activeStepIndex === null && showOverlay
                      ? 'bg-red-600 text-white'
                      : 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  সব ধাপ
                </button>
                <button
                  type="button"
                  onClick={stepPrev}
                  className="hb-btn-anim inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                  title="আগের ধাপ"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>আগের</span>
                </button>
                <button
                  type="button"
                  onClick={stepNext}
                  className="hb-btn-anim inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                  title="পরের ধাপ"
                >
                  <span>পরের ধাপ</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowOverlay((prev) => !prev)}
                  className="hb-btn-anim inline-flex items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-950/90 px-2.5 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-900 whitespace-nowrap"
                >
                  {showOverlay ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5 text-rose-300" />
                      <span>চিহ্ন লুকান</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5 text-rose-300" />
                      <span>চিহ্ন দেখান</span>
                    </>
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="hb-btn-anim inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-500/50 bg-rose-950/90 text-rose-200 hover:bg-rose-900"
              aria-label="Close expanded screenshot"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex w-full justify-center overflow-auto rounded-xl border border-slate-700 bg-[#080d18] p-2 sm:p-4 shadow-2xl">
          <div className="relative inline-block max-w-full">
            <img
              src={attachment.dataUrl}
              alt={attachment.name || `Screenshot ${attachmentIndex + 1}`}
              className="block max-h-[68dvh] w-auto max-w-full select-none rounded-lg"
            />
            {hasMarkers && showOverlay && (
              <MarkerOverlayLayer
                markers={imageMarkers}
                showLabels={true}
                activeStepIndex={activeStepIndex}
                onSelectStep={setActiveStepIndex}
              />
            )}
          </div>
        </div>

        {hasMarkers && showOverlay && (
          <div className="grid max-h-[20dvh] w-full grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {imageMarkers.map((m) => {
              const isSelected = activeStepIndex === m.index;
              return (
                <button
                  key={`modal-legend-${m.id}`}
                  type="button"
                  onClick={() => setActiveStepIndex(isSelected ? null : m.index)}
                  className={`flex items-start gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-all ${
                    isSelected
                      ? 'border-red-400 bg-red-950/85 text-white ring-1 ring-red-400'
                      : 'border-slate-700/80 bg-[#0d1424]/95 text-slate-200 hover:border-red-500/60'
                  }`}
                >
                  <span className="mt-0.5 inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white tabular-nums">
                    {toBengaliDigits(m.index)}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-white">
                      ধাপ {toBengaliDigits(m.index)}: {m.label}
                    </div>
                    {m.detail && (
                      <div className="mt-0.5 text-[11px] leading-snug text-slate-300">
                        {m.detail}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  ) : null;

  // Compact thumbnail variant inside user's chat bubble
  if (variant === 'thumbnail') {
    return (
      <div className="space-y-1.5">
        <div className="group relative inline-block max-w-full overflow-hidden rounded-lg border border-slate-700 bg-slate-950/40">
          <img
            src={attachment.dataUrl}
            alt={attachment.name || `Screenshot ${attachmentIndex + 1}`}
            onClick={() => setExpanded(true)}
            className="block h-auto max-h-52 w-auto max-w-full cursor-zoom-in select-none"
          />

          <div className="absolute right-1.5 bottom-1.5 flex items-center gap-1">
            {hasMarkers && (
              <span className="inline-flex items-center gap-1 rounded border border-red-400/50 bg-red-950/90 px-2 py-0.5 text-[10px] font-semibold text-red-100 shadow-sm backdrop-blur-xs">
                <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
                <span>{toBengaliDigits(imageMarkers.length)}টি মার্ক নিচে দেখুন</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="hb-btn-anim inline-flex h-6 w-6 items-center justify-center rounded border border-sky-500/40 bg-sky-950/90 text-sky-200 shadow-sm backdrop-blur-xs hover:bg-sky-900"
              aria-label="Enlarge screenshot"
              title="বড় করে দেখুন"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          </div>
        </div>
        {expandedModal}
      </div>
    );
  }

  // Full Visual Step-by-Step Guide Card (styled after reference design, rendered inside AI's response)
  return (
    <div className="mb-3.5 overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0b1220] text-slate-100 shadow-lg">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#10192b] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-600/20 text-red-400 ring-1 ring-red-500/40">
            <Layers className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-display text-xs font-bold text-white sm:text-[13px]">
              AI ভিজ্যুয়াল সেটিংস গাইড ({toBengaliDigits(imageMarkers.length)}টি সেটিংস চিহ্নিত)
            </div>
            <div className="text-[10.5px] text-slate-400">
              প্রতিটি লাল নম্বর ও তীর চিহ্ন অনুসরণ করুন — যেকোনো ধাপে ক্লিক করলে আলাদা করে দেখাবে
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {hasMarkers && (
            <>
              <button
                type="button"
                onClick={() => {
                  setShowOverlay(true);
                  setActiveStepIndex(null);
                }}
                className={`hb-btn-anim rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  activeStepIndex === null && showOverlay
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                }`}
              >
                সব ধাপ
              </button>
              <button
                type="button"
                onClick={stepPrev}
                className="hb-btn-anim inline-flex h-6.5 w-6.5 items-center justify-center rounded-md border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                title="আগের ধাপ"
                aria-label="Previous step"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={stepNext}
                className="hb-btn-anim inline-flex h-6.5 items-center gap-0.5 rounded-md border border-slate-700 bg-slate-800/80 px-2 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                title="পরের ধাপ"
              >
                <span>ধাপে ধাপে</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowOverlay((prev) => !prev)}
                className="hb-btn-anim inline-flex h-6.5 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-950/70 px-2 text-[11px] font-medium text-rose-100 hover:bg-rose-900 whitespace-nowrap"
              >
                {showOverlay ? (
                  <>
                    <EyeOff className="h-3 w-3 text-rose-300" />
                    <span className="hidden sm:inline">চিহ্ন লুকান</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3 w-3 text-rose-300" />
                    <span className="hidden sm:inline">চিহ্ন দেখান</span>
                  </>
                )}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="hb-btn-anim inline-flex h-6.5 items-center gap-1 rounded-md border border-sky-500/40 bg-sky-950/70 px-2 text-[11px] font-medium text-sky-200 hover:bg-sky-900 whitespace-nowrap"
            title="বড় স্ক্রিনে দেখুন"
          >
            <Maximize2 className="h-3 w-3" />
            <span className="hidden sm:inline">বড় করুন</span>
          </button>
        </div>
      </div>

      {/* Annotated Screenshot Viewport */}
      <div className="flex justify-center bg-[#070b14] p-2.5 sm:p-4">
        <div className="relative inline-block max-w-full overflow-visible rounded-lg border border-slate-800 bg-slate-950 shadow-inner">
          <img
            src={attachment.dataUrl}
            alt={attachment.name || `Marked Screenshot ${attachmentIndex + 1}`}
            onClick={() => setExpanded(true)}
            className="block max-h-[380px] w-auto max-w-full cursor-zoom-in select-none rounded-lg"
          />
          {hasMarkers && showOverlay && (
            <MarkerOverlayLayer
              markers={imageMarkers}
              showLabels={true}
              activeStepIndex={activeStepIndex}
              onSelectStep={setActiveStepIndex}
            />
          )}
        </div>
      </div>

      {/* Active Single-Step Banner when stepping 1-by-1 */}
      {activeMarker && showOverlay && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-red-500/30 bg-red-950/35 px-3.5 py-2 text-xs">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
              {toBengaliDigits(activeMarker.index)}
            </span>
            <div className="min-w-0">
              <span className="font-semibold text-white">
                ধাপ {toBengaliDigits(activeMarker.index)} — {activeMarker.label}:{' '}
              </span>
              <span className="text-red-100">
                {activeMarker.detail || 'স্ক্রিনে লাল বক্স চিহ্নিত এই অপশনটি দেখুন।'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveStepIndex(null)}
            className="shrink-0 rounded border border-red-400/40 px-2 py-0.5 text-[10.5px] font-medium text-red-100 hover:bg-red-900/50"
          >
            সব দেখুন
          </button>
        </div>
      )}

      {/* Step-by-Step Callout Cards matching the Reference Design */}
      {hasMarkers && (
        <div className="grid grid-cols-1 gap-2 border-t border-slate-800/90 bg-[#0d1424] p-3 sm:grid-cols-2">
          {imageMarkers.map((m) => {
            const isSelected = activeStepIndex === m.index;
            return (
              <button
                key={`step-card-${m.id}`}
                type="button"
                onClick={() => {
                  setShowOverlay(true);
                  setActiveStepIndex(isSelected ? null : m.index);
                }}
                className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all ${
                  isSelected
                    ? 'border-red-400 bg-red-950/55 ring-1 ring-red-400/70'
                    : 'border-slate-800 bg-slate-900/70 hover:border-red-500/50 hover:bg-slate-900'
                }`}
              >
                <span className="mt-0.5 inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full border border-white/80 bg-red-600 px-1 text-xs font-bold text-white shadow-xs tabular-nums">
                  {toBengaliDigits(m.index)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                    <span className="text-red-400">ধাপ {toBengaliDigits(m.index)}:</span>
                    <span className="truncate">{m.label}</span>
                  </div>
                  {m.detail && (
                    <p className="mt-0.5 text-[11.5px] leading-snug text-slate-300">{m.detail}</p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {expandedModal}
    </div>
  );
}
