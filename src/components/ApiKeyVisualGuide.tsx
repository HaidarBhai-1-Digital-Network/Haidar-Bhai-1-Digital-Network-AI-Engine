import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  ExternalLink,
  KeyRound,
  Layers,
  Sparkles,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { toBengaliDigits } from '../lib/screenshotMarkers';
import type { ApiKeyPoolSummary } from '../types';

type GuideTab = 'google' | 'groq' | 'slots';

interface ApiKeyVisualGuideProps {
  keyPoolSummary?: ApiKeyPoolSummary | null;
  onOpenApiKeys?: () => void;
  onClose?: () => void;
  compact?: boolean;
  initialTab?: GuideTab;
}

const GOOGLE_STEPS = [
  {
    step: 1,
    title: "বাম মেনু থেকে 'Get API key'",
    desc: "Google AI Studio (aistudio.google.com/app/apikey) ওপেন করে বাম পাশের মেনু থেকে 'Get API key' অপশনে ক্লিক করুন।",
  },
  {
    step: 2,
    title: "'Create API key' বোতাম",
    desc: "উপরের ডান কোনায় থাকা নীল/সবুজ 'Create API key' বোতামে ক্লিক করুন।",
  },
  {
    step: 3,
    title: 'নতুন বা বিদ্যমান প্রজেক্ট নির্বাচন',
    desc: "'Create API key in new project' অথবা একটি Google Cloud Project সিলেক্ট করে কী তৈরি করুন।",
  },
  {
    step: 4,
    title: "'Copy' আইকনে ক্লিক করুন",
    desc: "তৈরি হওয়া AIza... কী-এর পাশে থাকা 'Copy' বাটনে ক্লিক করে API Key কপি করুন (এভাবে ৫টি কী তৈরি করা যাবে)।",
  },
];

const GROQ_STEPS = [
  {
    step: 1,
    title: 'Groq Console ওপেন করুন',
    desc: 'console.groq.com/keys লিংকে গিয়ে Google বা Email অ্যাকাউন্ট দিয়ে দ্রুত লগইন করুন।',
  },
  {
    step: 2,
    title: "বাম মেনু থেকে 'API Keys'",
    desc: "ড্যাশবোর্ডের বাম পাশের মেনুতে 'API Keys' অপশনে ক্লিক করুন।",
  },
  {
    step: 3,
    title: "'Create API Key' ও নাম দিন",
    desc: "ডান পাশের 'Create API Key' বাটনে ক্লিক করে যেকোনো নাম (যেমন: HB1-Key-1) দিয়ে Submit করুন।",
  },
  {
    step: 4,
    title: 'gsk_... Key কপি করুন',
    desc: "স্ক্রিনে আসা gsk_... কী-টি 'Copy' বাটনে ক্লিক করে কপি করে রাখুন।",
  },
];

const SLOT_STEPS = [
  {
    step: 1,
    title: "'API Keys (5 + 5)' বাটন খুলুন",
    desc: "উপরের ড্যাশবোর্ড বার থেকে কমলা রঙের 'API Keys (5 + 5)' বাটনে ক্লিক করুন।",
  },
  {
    step: 2,
    title: 'Gemini / Groq ট্যাব বাছাই',
    desc: "'Gemini Keys' ট্যাবে #1–#5 এবং 'Groq Keys' ট্যাবে #1–#5 — মোট ১০টি স্লট পাবেন।",
  },
  {
    step: 3,
    title: 'খালি স্লটে Key পেস্ট করুন',
    desc: "প্রতিটি খালি স্লটের প্রথম বক্সে কপি করা AIza... বা gsk_... কী পেস্ট করুন (চাইলে ডানে লেবেল দিন)।",
  },
  {
    step: 4,
    title: "সবুজ 'সেভ করুন' বাটনে ক্লিক",
    desc: "ডানের 'সেভ করুন' বাটনে ক্লিক করলেই ব্যাজ 'Active' হবে। ১০টিই পূরণ হলে সতর্কবার্তা বন্ধ হয়ে যাবে!",
  },
];

export function ApiKeyVisualGuide({
  keyPoolSummary,
  onOpenApiKeys,
  onClose,
  compact = false,
  initialTab = 'google',
}: ApiKeyVisualGuideProps) {
  const [activeTab, setActiveTab] = useState<GuideTab>(initialTab);

  const geminiFilled = keyPoolSummary?.studentGeminiConfigured ?? 0;
  const groqFilled = keyPoolSummary?.studentGroqConfigured ?? 0;
  const emptyCount = keyPoolSummary?.studentEmptySlotsCount ?? 10;
  const allFilled = Boolean(keyPoolSummary?.studentAllSlotsFilled);

  const steps =
    activeTab === 'google' ? GOOGLE_STEPS : activeTab === 'groq' ? GROQ_STEPS : SLOT_STEPS;

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0b1220] text-slate-100 shadow-xl">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 bg-gradient-to-r from-[#0e172a] via-[#131c31] to-[#1a152e] px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40">
              <KeyRound className="h-3.5 w-3.5" />
            </span>
            <h3 className="font-display text-sm font-bold text-white sm:text-base">
              Google AI Studio ও Groq API Key সংগ্রহ ও সেভ করার সহজ নিয়ম
            </h3>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-300">
            শিক্ষার্থীদের জন্য ৪টি সহজ ধাপে ভিজ্যুয়াল গাইড — Haidar Bhai 1 Digital Network
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!allFilled ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 tabular-nums">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              <span>
                খালি: {toBengaliDigits(emptyCount)}/১০ (Gemini {toBengaliDigits(geminiFilled)}/৫ · Groq{' '}
                {toBengaliDigits(groqFilled)}/৫)
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              <span>সব ১০টি স্লট সম্পূর্ণ!</span>
            </span>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="hb-btn-anim inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white"
              aria-label="Close guide"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0e1525] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('google')}
            className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
              activeTab === 'google'
                ? 'border-teal-400 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>১. Google AI Studio (Gemini)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('groq')}
            className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
              activeTab === 'groq'
                ? 'border-indigo-400 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm'
                : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>২. Groq Console (Groq API)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('slots')}
            className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
              activeTab === 'slots'
                ? 'border-amber-400 bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-sm'
                : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>৩. স্লটে বসানো ও সেভ করা</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'google' && (
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-teal-400/50 bg-teal-950/60 px-2.5 py-1 text-[11px] font-semibold text-teal-200 hover:bg-teal-900/70"
            >
              <span>aistudio.google.com খুলুন</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {activeTab === 'groq' && (
            <a
              href="https://console.groq.com/keys"
              target="_blank"
              rel="noopener noreferrer"
              className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/50 bg-indigo-950/60 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-900/70"
            >
              <span>console.groq.com খুলুন</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {onOpenApiKeys && (
            <button
              type="button"
              onClick={onOpenApiKeys}
              className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-1 text-[11px] font-bold text-white shadow-xs hover:from-amber-600 hover:to-orange-600"
            >
              <KeyRound className="h-3 w-3" />
              <span>API Keys (5 + 5)-এ যান</span>
            </button>
          )}
        </div>
      </div>

      {/* Annotated Interactive Diagram Mockup (Styled cleanly after reference image_1bf39022.png) */}
      <div className={compact ? 'p-3 space-y-3' : 'p-4 space-y-4'}>
        {activeTab === 'google' && (
          <div className="rounded-xl border border-slate-700/80 bg-[#121a2b] p-3 shadow-inner">
            {/* Fake Browser Chrome */}
            <div className="mb-2.5 flex items-center justify-between border-b border-slate-800 pb-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                <span className="ml-2 rounded bg-slate-900 px-2.5 py-0.5 font-mono text-[10.5px] text-slate-300">
                  aistudio.google.com/app/apikey
                </span>
              </div>
              <span className="font-semibold text-teal-300">Google AI Studio</span>
            </div>

            {/* Interactive Annotated UI Diagram */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[175px_1fr]">
              {/* Left Sidebar Mock */}
              <div className="rounded-lg border border-slate-800 bg-[#0d1422] p-2 space-y-1.5 text-[11px]">
                <div className="px-2 py-1 text-slate-500">Dashboard</div>
                <div className="relative rounded-md border-2 border-red-500 bg-red-500/15 px-2.5 py-1.5 font-semibold text-white shadow-[0_0_12px_rgba(239,68,68,0.4)]">
                  <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                    ১
                  </span>
                  <span className="flex items-center gap-1.5">
                    <KeyRound className="h-3 w-3 text-teal-300" />
                    <span>Get API key</span>
                  </span>
                </div>
                <div className="px-2 py-1 text-slate-500">Settings</div>
              </div>

              {/* Right Content Mock */}
              <div className="space-y-3 rounded-lg border border-slate-800 bg-[#0d1422] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">API Keys</span>
                  <div className="relative inline-flex items-center rounded-md border-2 border-red-500 bg-teal-500/20 px-3 py-1 text-xs font-bold text-teal-200 shadow-[0_0_12px_rgba(239,68,68,0.45)]">
                    <span className="absolute -top-2.5 -left-2.5 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                      ২
                    </span>
                    + Create API key
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                  {/* Step 3 Box */}
                  <div className="relative rounded-lg border-2 border-red-500 bg-slate-900/90 p-2.5 shadow-[0_0_12px_rgba(239,68,68,0.35)]">
                    <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                      ৩
                    </span>
                    <div className="text-[10px] text-slate-400">Select a Project</div>
                    <div className="mt-1 rounded border border-teal-500/50 bg-teal-950/40 px-2 py-1 text-[11px] font-medium text-teal-200">
                      + Create API key in new project
                    </div>
                  </div>

                  <div className="hidden justify-center text-red-400 sm:flex">
                    <ArrowRight className="h-5 w-5" />
                  </div>

                  {/* Step 4 Box */}
                  <div className="relative rounded-lg border-2 border-red-500 bg-slate-900/90 p-2.5 shadow-[0_0_12px_rgba(239,68,68,0.35)]">
                    <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                      ৪
                    </span>
                    <div className="text-[10px] text-slate-400">Your API Key</div>
                    <div className="mt-1 flex items-center justify-between gap-2 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200">
                      <span className="truncate">AIzaSyD4...key</span>
                      <span className="rounded bg-blue-600 px-1.5 py-0.5 font-sans text-[10px] font-bold text-white">
                        Copy
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'groq' && (
          <div className="rounded-xl border border-slate-700/80 bg-[#121a2b] p-3 shadow-inner">
            <div className="mb-2.5 flex items-center justify-between border-b border-slate-800 pb-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                <span className="ml-2 rounded bg-slate-900 px-2.5 py-0.5 font-mono text-[10.5px] text-slate-300">
                  console.groq.com/keys
                </span>
              </div>
              <span className="font-semibold text-indigo-300">GroqCloud Console</span>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-[175px_1fr]">
              <div className="rounded-lg border border-slate-800 bg-[#0d1422] p-2 space-y-1.5 text-[11px]">
                <div className="relative rounded-md border-2 border-red-500 bg-red-500/15 px-2.5 py-1.5 font-semibold text-white">
                  <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                    ১
                  </span>
                  Sign In (Google/Email)
                </div>
                <div className="relative rounded-md border-2 border-red-500 bg-indigo-500/20 px-2.5 py-1.5 font-semibold text-indigo-200">
                  <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                    ২
                  </span>
                  API Keys
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-slate-800 bg-[#0d1422] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">Groq API Keys</span>
                  <div className="relative inline-flex items-center rounded-md border-2 border-red-500 bg-indigo-600/30 px-3 py-1 text-xs font-bold text-indigo-200">
                    <span className="absolute -top-2.5 -left-2.5 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                      ৩
                    </span>
                    Create API Key
                  </div>
                </div>
                <div className="relative rounded-lg border-2 border-red-500 bg-slate-900/90 p-2.5">
                  <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                    ৪
                  </span>
                  <div className="flex items-center justify-between gap-2 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-200">
                    <span>gsk_xxxxxxxxxxxxxx</span>
                    <span className="rounded bg-indigo-600 px-2 py-0.5 font-sans text-[10px] font-bold text-white">
                      Copy
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'slots' && (
          <div className="rounded-xl border border-slate-700/80 bg-[#121a2b] p-3 shadow-inner space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div className="relative inline-flex items-center gap-1.5 rounded-lg border-2 border-red-500 bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-1 text-xs font-bold text-white">
                <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                  ১
                </span>
                <KeyRound className="h-3.5 w-3.5" />
                <span>API Keys (5 + 5)</span>
              </div>

              <div className="relative flex items-center gap-1.5 rounded-lg border-2 border-red-500 p-1">
                <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                  ২
                </span>
                <span className="rounded bg-teal-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                  Gemini Keys ({toBengaliDigits(geminiFilled)}/৫)
                </span>
                <span className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                  Groq Keys ({toBengaliDigits(groqFilled)}/৫)
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0d1422] p-3 space-y-2.5">
              <div className="text-[11px] font-semibold text-slate-300">
                Gemini #1 / Groq #1 স্লট উদাহরণ:
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px] rounded-lg border-2 border-red-500 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
                  <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                    ৩
                  </span>
                  AIza... অথবা gsk_... পেস্ট করুন
                </div>
                <div className="relative inline-flex items-center rounded-lg border-2 border-red-500 bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">
                  <span className="absolute -top-2.5 -left-2 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 text-[10px] font-bold text-white">
                    ৪
                  </span>
                  সেভ করুন
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4-Step Callouts */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {steps.map((s) => (
            <div
              key={`${activeTab}-step-${s.step}`}
              className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-900/75 p-2.5"
            >
              <span className="mt-0.5 inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full border border-white/80 bg-red-600 px-1 text-xs font-bold text-white">
                {toBengaliDigits(s.step)}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">
                  <span className="text-red-400">ধাপ {toBengaliDigits(s.step)}:</span> {s.title}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">{s.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
