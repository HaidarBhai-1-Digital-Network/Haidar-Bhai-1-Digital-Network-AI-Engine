import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  toBengaliDigits,
  type VisualScreenItem,
  type VisualScreenSpec,
} from '../lib/screenshotMarkers';

interface StepEntry {
  step: number;
  label: string;
  detail?: string;
}

interface ArrowSegment {
  fromStep: number;
  toStep: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function collectOrderedSteps(spec: VisualScreenSpec): StepEntry[] {
  const map = new Map<number, StepEntry>();
  const register = (step?: number, label?: string, detail?: string) => {
    if (!step || !label) return;
    if (!map.has(step)) {
      map.set(step, { step, label, detail });
    }
  };

  spec.sidebarItems?.forEach((it) => register(it.step, it.label, it.detail));
  spec.toolbarButtons?.forEach((it) => register(it.step, it.label, it.detail));
  spec.panels.forEach((p) => {
    register(p.step, p.title, p.detail);
    p.items.forEach((it) => register(it.step, it.label, it.detail));
  });

  return Array.from(map.values()).sort((a, b) => a.step - b.step);
}

function StepPin({
  step,
  active,
}: {
  step: number;
  active: boolean;
}) {
  return (
    <span
      className={`absolute -top-2.5 -left-2.5 z-30 inline-flex h-5.5 min-w-[22px] items-center justify-center rounded-full border-2 border-white px-1 text-[11px] font-bold leading-none text-white shadow-md tabular-nums transition-transform ${
        active ? 'scale-110 bg-red-500 ring-2 ring-amber-300' : 'bg-red-600'
      }`}
    >
      {toBengaliDigits(step)}
    </span>
  );
}

function VisualItemRow({
  item,
  showOverlay,
  activeStep,
  onSelectStep,
  registerRef,
}: {
  item: VisualScreenItem;
  showOverlay: boolean;
  activeStep: number | null;
  onSelectStep: (step: number | null) => void;
  registerRef: (step: number, el: HTMLElement | null) => void;
}) {
  const step = item.step;
  const isMarked = Boolean(step && showOverlay);
  const isActive = Boolean(step && activeStep === step);
  const isDimmed = Boolean(step && activeStep !== null && !isActive);

  const setRef = useCallback(
    (el: HTMLElement | null) => {
      if (step) registerRef(step, el);
    },
    [registerRef, step]
  );

  const highlightCls = isMarked
    ? isActive
      ? 'border-2 border-red-400 bg-red-500/20 shadow-[0_0_0_2px_rgba(255,255,255,0.9),0_0_16px_rgba(239,68,68,0.75)] cursor-pointer'
      : isDimmed
        ? 'border-2 border-red-500/35 bg-red-500/5 opacity-50 hover:opacity-95 cursor-pointer'
        : 'border-2 border-red-500 bg-red-500/12 shadow-[0_0_12px_rgba(239,68,68,0.4)] hover:border-red-400 hover:bg-red-500/20 cursor-pointer'
    : 'border border-slate-800 bg-slate-900/60';

  const handleClick = () => {
    if (!step) return;
    onSelectStep(isActive ? null : step);
  };

  if (item.kind === 'button') {
    return (
      <button
        ref={setRef}
        type="button"
        onClick={handleClick}
        className={`relative inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all text-left ${
          isMarked
            ? `${highlightCls} text-white`
            : 'border border-teal-500/40 bg-teal-600/25 text-teal-200'
        }`}
      >
        {isMarked && step && <StepPin step={step} active={isActive} />}
        <span>{item.label}</span>
        {item.value && (
          <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {item.value}
          </span>
        )}
      </button>
    );
  }

  return (
    <div
      ref={setRef}
      onClick={step ? handleClick : undefined}
      role={step ? 'button' : undefined}
      tabIndex={step ? 0 : undefined}
      onKeyDown={
        step
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleClick();
              }
            }
          : undefined
      }
      className={`relative flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-all ${highlightCls}`}
    >
      {isMarked && step && <StepPin step={step} active={isActive} />}
      <span className={`font-medium ${isMarked ? 'text-white' : 'text-slate-300'}`}>
        {item.label}
      </span>
      {item.kind === 'toggle' ? (
        <span className="inline-flex items-center gap-1.5 shrink-0">
          {item.value && <span className="text-[11px] text-emerald-300">{item.value}</span>}
          <span className="inline-flex h-4 w-7 items-center justify-end rounded-full bg-emerald-500 p-0.5">
            <span className="h-3 w-3 rounded-full bg-white" />
          </span>
        </span>
      ) : item.kind === 'dropdown' ? (
        <span className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-200 shrink-0">
          <span>{item.value || 'Select'}</span>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </span>
      ) : item.value ? (
        <span className="rounded border border-slate-700/80 bg-slate-950/90 px-2 py-0.5 font-mono text-[11px] text-teal-200 shrink-0 max-w-[180px] truncate">
          {item.value}
        </span>
      ) : null}
    </div>
  );
}

function VisualScreenCanvas({
  spec,
  showOverlay,
  activeStep,
  onSelectStep,
  orderedSteps,
}: {
  spec: VisualScreenSpec;
  showOverlay: boolean;
  activeStep: number | null;
  onSelectStep: (step: number | null) => void;
  orderedSteps: StepEntry[];
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const stepElementsRef = useRef<Map<number, HTMLElement>>(new Map());
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [arrows, setArrows] = useState<ArrowSegment[]>([]);
  const arrowId = useId().replace(/:/g, '_');

  const registerRef = useCallback((step: number, el: HTMLElement | null) => {
    if (el) {
      stepElementsRef.current.set(step, el);
    } else {
      stepElementsRef.current.delete(step);
    }
  }, []);

  const recomputeArrows = useCallback(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const stageRect = stageEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;
    setStageSize({ w: stageRect.width, h: stageRect.height });

    if (!showOverlay || orderedSteps.length < 2) {
      setArrows([]);
      return;
    }

    const nextArrows: ArrowSegment[] = [];
    for (let i = 0; i < orderedSteps.length - 1; i++) {
      const fromStep = orderedSteps[i].step;
      const toStep = orderedSteps[i + 1].step;
      const fromEl = stepElementsRef.current.get(fromStep);
      const toEl = stepElementsRef.current.get(toStep);
      if (!fromEl || !toEl) continue;

      const r1 = fromEl.getBoundingClientRect();
      const r2 = toEl.getBoundingClientRect();
      const cx1 = r1.left - stageRect.left + r1.width / 2;
      const cy1 = r1.top - stageRect.top + r1.height / 2;
      const cx2 = r2.left - stageRect.left + r2.width / 2;
      const cy2 = r2.top - stageRect.top + r2.height / 2;

      const dx = cx2 - cx1;
      const dy = cy2 - cy1;
      const dist = Math.hypot(dx, dy);
      if (dist < 24) continue;

      const ux = dx / dist;
      const uy = dy / dist;
      const startPad = Math.min(24, dist * 0.2);
      const endPad = Math.min(26, dist * 0.22);

      nextArrows.push({
        fromStep,
        toStep,
        x1: cx1 + ux * startPad,
        y1: cy1 + uy * startPad,
        x2: cx2 - ux * endPad,
        y2: cy2 - uy * endPad,
      });
    }
    setArrows(nextArrows);
  }, [orderedSteps, showOverlay]);

  useEffect(() => {
    const frameId = requestAnimationFrame(recomputeArrows);
    const timer = window.setTimeout(recomputeArrows, 80);
    const stageEl = stageRef.current;
    let ro: ResizeObserver | null = null;
    if (stageEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(recomputeArrows);
      ro.observe(stageEl);
    }
    window.addEventListener('resize', recomputeArrows);
    return () => {
      cancelAnimationFrame(frameId);
      window.clearTimeout(timer);
      ro?.disconnect();
      window.removeEventListener('resize', recomputeArrows);
    };
  }, [recomputeArrows, spec, activeStep]);

  const hasSidebar = Boolean(spec.sidebarItems && spec.sidebarItems.length > 0);

  return (
    <div
      ref={stageRef}
      className="relative rounded-xl border border-slate-700/90 bg-[#121a2b] p-3 shadow-inner"
    >
      {/* Simulated Browser / Software Chrome */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2 text-[11px] text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rose-500/85" />
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400/85" />
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500/85" />
          <span className="ml-2 truncate rounded bg-slate-900 px-2.5 py-0.5 font-mono text-[10.5px] text-slate-300">
            {spec.subtitle || spec.title}
          </span>
        </div>
        <span className="inline-flex items-center gap-1 font-semibold text-teal-300 shrink-0">
          <SlidersHorizontal className="h-3 w-3" />
          <span>{spec.appType === 'desktop' ? 'Software Settings' : 'Web Interface'}</span>
        </span>
      </div>

      {/* Main Window Layout */}
      <div
        className={`grid grid-cols-1 gap-3 ${
          hasSidebar ? 'md:grid-cols-[185px_1fr]' : ''
        }`}
      >
        {hasSidebar && spec.sidebarItems && (
          <div className="rounded-lg border border-slate-800 bg-[#0d1422] p-2.5 space-y-2">
            {spec.sidebarTitle && (
              <div className="px-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {spec.sidebarTitle}
              </div>
            )}
            <div className="space-y-1.5">
              {spec.sidebarItems.map((item, idx) => (
                <VisualItemRow
                  key={`sb-${idx}-${item.label}`}
                  item={{ ...item, kind: item.kind || 'menu' }}
                  showOverlay={showOverlay}
                  activeStep={activeStep}
                  onSelectStep={onSelectStep}
                  registerRef={registerRef}
                />
              ))}
            </div>
          </div>
        )}

        <div className="rounded-lg border border-slate-800 bg-[#0d1422] p-3 space-y-3">
          {(spec.mainTitle || (spec.toolbarButtons && spec.toolbarButtons.length > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
              <div className="text-xs font-bold text-slate-100 sm:text-sm">
                {spec.mainTitle || spec.title}
              </div>
              {spec.toolbarButtons && spec.toolbarButtons.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {spec.toolbarButtons.map((btn, idx) => (
                    <VisualItemRow
                      key={`tb-${idx}-${btn.label}`}
                      item={{ ...btn, kind: 'button' }}
                      showOverlay={showOverlay}
                      activeStep={activeStep}
                      onSelectStep={onSelectStep}
                      registerRef={registerRef}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {spec.panels.length > 0 && (
            <div
              className={`grid grid-cols-1 gap-3 ${
                spec.panels.length > 1 ? 'sm:grid-cols-2' : ''
              }`}
            >
              {spec.panels.map((panel, pIdx) => {
                const pStep = panel.step;
                const pMarked = Boolean(pStep && showOverlay);
                const pActive = Boolean(pStep && activeStep === pStep);
                const pDimmed = Boolean(pStep && activeStep !== null && !pActive);

                return (
                  <div
                    key={`panel-${pIdx}-${panel.title}`}
                    ref={
                      pStep
                        ? (el) => {
                            registerRef(pStep, el);
                          }
                        : undefined
                    }
                    onClick={
                      pStep
                        ? () => onSelectStep(pActive ? null : pStep)
                        : undefined
                    }
                    className={`relative rounded-xl p-2.5 space-y-2 transition-all ${
                      pMarked
                        ? pActive
                          ? 'border-2 border-red-400 bg-red-500/15 shadow-[0_0_0_2px_rgba(255,255,255,0.9),0_0_16px_rgba(239,68,68,0.75)] cursor-pointer'
                          : pDimmed
                            ? 'border-2 border-red-500/35 bg-slate-900/70 opacity-50 hover:opacity-95 cursor-pointer'
                            : 'border-2 border-red-500 bg-slate-900/90 shadow-[0_0_12px_rgba(239,68,68,0.38)] cursor-pointer'
                        : 'border border-slate-800 bg-slate-900/70'
                    }`}
                  >
                    {pMarked && pStep && <StepPin step={pStep} active={pActive} />}
                    <div className="text-[11px] font-bold text-slate-300">{panel.title}</div>
                    <div className="space-y-2">
                      {panel.items.map((item, iIdx) => (
                        <VisualItemRow
                          key={`p-${pIdx}-i-${iIdx}-${item.label}`}
                          item={item}
                          showOverlay={showOverlay}
                          activeStep={activeStep}
                          onSelectStep={onSelectStep}
                          registerRef={registerRef}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Pixel-accurate Red Curved Connecting Arrows matching image_1bf39022.png */}
      {showOverlay && arrows.length > 0 && stageSize.w > 40 && stageSize.h > 40 && (
        <svg
          width={stageSize.w}
          height={stageSize.h}
          viewBox={`0 0 ${stageSize.w} ${stageSize.h}`}
          className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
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
          {arrows.map((seg, i) => {
            const dx = seg.x2 - seg.x1;
            const dy = seg.y2 - seg.y1;
            const dist = Math.hypot(dx, dy);
            const ux = dx / (dist || 1);
            const uy = dy / (dist || 1);
            const curve = Math.min(26, dist * 0.16) * (i % 2 === 0 ? -1 : 1);
            const cx = (seg.x1 + seg.x2) / 2 - uy * curve;
            const cy = (seg.y1 + seg.y2) / 2 + ux * curve;
            const highlighted =
              activeStep === null ||
              activeStep === seg.fromStep ||
              activeStep === seg.toStep;

            return (
              <path
                key={`v-arrow-${seg.fromStep}-${seg.toStep}`}
                d={`M ${seg.x1.toFixed(1)} ${seg.y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${seg.x2.toFixed(1)} ${seg.y2.toFixed(1)}`}
                fill="none"
                stroke={highlighted ? '#ef4444' : 'rgba(239,68,68,0.28)'}
                strokeWidth={highlighted ? 2.25 : 1.5}
                strokeDasharray={highlighted ? undefined : '4 4'}
                markerEnd={`url(#${highlighted ? arrowId : `${arrowId}-dim`})`}
                style={{
                  filter: highlighted ? 'drop-shadow(0 1px 2px rgba(0,0,0,0.7))' : undefined,
                }}
              />
            );
          })}
        </svg>
      )}
    </div>
  );
}

export function VisualSettingsGuideCard({ spec }: { spec: VisualScreenSpec }) {
  const orderedSteps = useMemo(() => collectOrderedSteps(spec), [spec]);
  const [showOverlay, setShowOverlay] = useState(true);
  const [activeStep, setActiveStep] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);

  const stepPrev = () => {
    if (orderedSteps.length === 0) return;
    setShowOverlay(true);
    setActiveStep((prev) => {
      if (prev === null) return orderedSteps[0].step;
      const idx = orderedSteps.findIndex((s) => s.step === prev);
      return idx <= 0 ? orderedSteps[orderedSteps.length - 1].step : orderedSteps[idx - 1].step;
    });
  };

  const stepNext = () => {
    if (orderedSteps.length === 0) return;
    setShowOverlay(true);
    setActiveStep((prev) => {
      if (prev === null) return orderedSteps[0].step;
      const idx = orderedSteps.findIndex((s) => s.step === prev);
      return idx >= orderedSteps.length - 1 ? orderedSteps[0].step : orderedSteps[idx + 1].step;
    });
  };

  const cardBody = (inModal: boolean) => (
    <div className="overflow-hidden rounded-2xl border border-slate-700/85 bg-[#0b1220] text-slate-100 shadow-lg">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#10192b] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-600/20 text-red-400 ring-1 ring-red-500/40">
            <Layers className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-display text-xs font-bold text-white sm:text-sm">
              {spec.title}
            </div>
            <div className="text-[10.5px] text-slate-400">
              {orderedSteps.length > 0
                ? `${toBengaliDigits(orderedSteps.length)}টি সহজ ধাপে ভিজ্যুয়াল সেটিংস গাইড — লাল নম্বর ও তীর চিহ্ন অনুসরণ করুন`
                : 'ভিজ্যুয়াল সেটিংস গাইড'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {orderedSteps.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  setShowOverlay(true);
                  setActiveStep(null);
                }}
                className={`hb-btn-anim rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  activeStep === null && showOverlay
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
          {!inModal ? (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="hb-btn-anim inline-flex h-6.5 items-center gap-1 rounded-md border border-sky-500/40 bg-sky-950/70 px-2 text-[11px] font-medium text-sky-200 hover:bg-sky-900 whitespace-nowrap"
              title="বড় স্ক্রিনে দেখুন"
            >
              <Maximize2 className="h-3 w-3" />
              <span className="hidden sm:inline">বড় করুন</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="hb-btn-anim inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-500/50 bg-rose-950/90 text-rose-200 hover:bg-rose-900"
              aria-label="Close expanded guide"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Visual Annotated UI Diagram */}
      <div className="bg-[#080d18] p-3 sm:p-4">
        <VisualScreenCanvas
          spec={spec}
          showOverlay={showOverlay}
          activeStep={activeStep}
          onSelectStep={setActiveStep}
          orderedSteps={orderedSteps}
        />
      </div>

      {/* Step-by-Step Bengali Callout Cards */}
      {orderedSteps.length > 0 && (
        <div className="grid grid-cols-1 gap-2 border-t border-slate-800/90 bg-[#0d1424] p-3 sm:grid-cols-2">
          {orderedSteps.map((s) => {
            const isSelected = activeStep === s.step;
            return (
              <button
                key={`vs-step-${s.step}`}
                type="button"
                onClick={() => {
                  setShowOverlay(true);
                  setActiveStep(isSelected ? null : s.step);
                }}
                className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all ${
                  isSelected
                    ? 'border-red-400 bg-red-950/55 ring-1 ring-red-400/70'
                    : 'border-slate-800 bg-slate-900/70 hover:border-red-500/50 hover:bg-slate-900'
                }`}
              >
                <span className="mt-0.5 inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full border border-white/80 bg-red-600 px-1 text-xs font-bold text-white shadow-xs tabular-nums">
                  {toBengaliDigits(s.step)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                    <span className="text-red-400">ধাপ {toBengaliDigits(s.step)}:</span>
                    <span className="truncate">{s.label}</span>
                  </div>
                  {s.detail && (
                    <p className="mt-0.5 text-[11.5px] leading-snug text-slate-300">{s.detail}</p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="my-3">
      {cardBody(false)}
      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-3 sm:p-5 backdrop-blur-xs"
          onClick={() => setExpanded(false)}
          role="dialog"
          aria-modal="true"
          aria-label={spec.title}
        >
          <div
            className="max-h-[94dvh] w-full max-w-5xl overflow-y-auto rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {cardBody(true)}
          </div>
        </div>
      )}
    </div>
  );
}
