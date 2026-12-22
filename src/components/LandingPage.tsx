import {
  ArrowRight,
  AudioLines,
  Award,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FolderArchive,
  Headphones,
  MessageSquare,
  Mic,
  MonitorUp,
  Package,
  Plus,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  Voicemail,
  Wand2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { CompanyProfile, CourseRecord, SoftwareResourceRecord } from '../types';
import { CompanyLogoBadge } from './CompanyLogoBadge';

interface LandingPageProps {
  companyProfile: CompanyProfile | null;
  courses: CourseRecord[];
  softwareResources: SoftwareResourceRecord[];
  needsAdminBootstrap: boolean;
  onOpenLogin: () => void;
  onOpenFreeRegister: () => void;
  onOpenPaidRegister: () => void;
  onOpenAdminSetup: () => void;
}

const COURSE_PORTAL_URL = 'https://haidarbhai1digitalnetwork.netlify.app/';

export function LandingPage({
  companyProfile,
  courses,
  softwareResources,
  needsAdminBootstrap,
  onOpenLogin,
  onOpenFreeRegister,
  onOpenPaidRegister,
  onOpenAdminSetup,
}: LandingPageProps) {
  const [coursesModalOpen, setCoursesModalOpen] = useState(false);

  const brandName = companyProfile?.companyName || 'Haidar Bhai 1 Digital Network';

  return (
    <div className="min-h-dvh w-full overflow-x-hidden bg-[#070B12] text-slate-100 selection:bg-emerald-500/30 selection:text-emerald-200">
      {/* Subtle Ambient Background Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-40 right-[-10%] h-[540px] w-[540px] rounded-full bg-emerald-500/12 blur-[130px]" />
        <div className="absolute top-[28%] -left-40 h-[440px] w-[440px] rounded-full bg-cyan-500/10 blur-[120px]" />
        <div className="absolute bottom-[-120px] right-[20%] h-[400px] w-[400px] rounded-full bg-violet-600/10 blur-[130px]" />
      </div>

      {/* Top Navigation Bar (Single Row) */}
      <header className="relative z-20 border-b border-slate-800/80 bg-[#080C14]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <CompanyLogoBadge
              logoUrl={companyProfile?.logoUrl}
              companyName={brandName}
              className="h-9 w-9 sm:h-10 sm:w-10"
            />
            <div className="min-w-0">
              <div className="truncate font-display text-sm font-bold tracking-tight text-white sm:text-base">
                {brandName}
              </div>
              <div className="truncate text-[11px] font-medium text-emerald-400">
                Official Student Support
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {needsAdminBootstrap && (
              <button
                type="button"
                onClick={onOpenAdminSetup}
                className="hb-btn-anim hidden sm:inline-flex h-9 shrink-0 items-center rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 whitespace-nowrap"
              >
                Admin Setup
              </button>
            )}
            <button
              type="button"
              onClick={onOpenLogin}
              className="hb-btn-anim inline-flex h-9 shrink-0 items-center rounded-lg border border-slate-700 bg-slate-900/90 px-3.5 text-xs font-semibold text-slate-200 hover:border-slate-500 hover:bg-slate-800 whitespace-nowrap sm:text-[13px]"
            >
              লগইন
            </button>
            <button
              type="button"
              onClick={onOpenPaidRegister}
              className="hb-btn-anim hidden md:inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-cyan-500/45 bg-cyan-500/10 px-3.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20 whitespace-nowrap sm:text-[13px]"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-300" />
              <span>পেইড স্টুডেন্ট প্রবেশ</span>
            </button>
            <button
              type="button"
              onClick={onOpenFreeRegister}
              className="hb-btn-anim inline-flex h-9 shrink-0 items-center rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 px-3.5 text-xs font-bold text-slate-950 shadow-sm shadow-emerald-500/25 hover:from-emerald-400 hover:to-teal-400 whitespace-nowrap sm:px-4 sm:text-[13px]"
            >
              ফ্রি অ্যাকাউন্ট / ড্যাশবোর্ড
            </button>
          </div>
        </div>
      </header>

      {/* Main Hero & Sections */}
      <main className="relative z-10 mx-auto max-w-7xl px-4 pt-10 pb-16 sm:px-6 lg:px-8 lg:pt-14">
        {/* Hero Split */}
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-10">
          {/* Left Column */}
          <div className="lg:col-span-6 space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/80 px-3.5 py-1.5 text-xs font-medium text-slate-200 shadow-xs">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400 shrink-0" />
              <span>২৪/৭ AI ও লাইভ স্টুডেন্ট সাপোর্ট প্ল্যাটফর্ম</span>
            </div>

            <h1 className="font-display text-3xl font-extrabold leading-[1.18] tracking-tight text-white sm:text-4xl lg:text-[46px]">
              ফ্রিল্যান্সিং ও ডিজিটাল স্কিল{' '}
              <span className="block bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-300 bg-clip-text text-transparent">
                শিখুন স্মার্ট উপায়ে
              </span>
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
              ২৪/৭ বাংলা AI চ্যাট, লাইভ স্ক্রিন শেয়ার এবং প্রিমিয়াম রিসোর্স নিয়ে বাংলাদেশের প্রথম
              ফুল-সাপোর্ট লার্নিং নেটওয়ার্ক। কোর্স শেখা বা সফটওয়্যার সেটআপে আটকে গেলে সাথে সাথে
              সমাধান পান।
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onOpenFreeRegister}
                className="hb-btn-anim inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-6 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 hover:from-emerald-400 hover:to-teal-400 whitespace-nowrap"
              >
                <span>এখনই শেখা শুরু করুন</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setCoursesModalOpen(true)}
                className="hb-btn-anim inline-flex h-11 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-5 text-sm font-semibold text-slate-100 hover:border-slate-500 hover:bg-slate-800 whitespace-nowrap"
              >
                <BookOpen className="h-4 w-4 text-sky-400" />
                <span>কোর্সমূহ দেখুন</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 pt-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1 font-medium text-slate-200">
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                4.9/5 (১৫,০০০+ শিক্ষার্থী)
              </span>
              <span aria-hidden="true">·</span>
              <span>২৪/৭ ইনস্ট্যান্ট AI সমাধান</span>
              <span aria-hidden="true">·</span>
              <span>লাইভ স্ক্রিন শেয়ার</span>
            </div>
          </div>

          {/* Right Column: Dark Framed Student Dashboard Preview */}
          <div className="lg:col-span-6">
            <div className="relative rounded-2xl border border-slate-700/80 bg-[#0B111C]/95 p-2 shadow-2xl shadow-emerald-950/40">
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F17]">
                {/* Preview Top Bar */}
                <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-[#111827] px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <CompanyLogoBadge
                      logoUrl={companyProfile?.logoUrl}
                      companyName={brandName}
                      className="h-6 w-6 rounded-md"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[10.5px] font-bold text-white">
                        {brandName}
                      </div>
                      <div className="truncate text-[9px] text-teal-400">
                        Official Student Support
                      </div>
                    </div>
                  </div>
                  <div className="hidden sm:flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/90 p-0.5 text-[9px] font-semibold">
                    <span className="rounded bg-gradient-to-r from-teal-600 to-emerald-600 px-1.5 py-0.5 text-white">
                      ড্যাশবোর্ড / AI চ্যাট
                    </span>
                    <span className="rounded px-1.5 py-0.5 text-blue-300">কোর্সসমূহ</span>
                    <span className="rounded px-1.5 py-0.5 text-purple-300">রিসোর্স</span>
                    <span className="rounded bg-amber-500/90 px-1.5 py-0.5 text-slate-950">
                      API Keys (5+5)
                    </span>
                  </div>
                </div>

                {/* Preview Body */}
                <div className="grid grid-cols-12 min-h-[265px]">
                  {/* Mini Sidebar */}
                  <div className="hidden sm:flex sm:col-span-4 flex-col justify-between border-r border-slate-800 bg-[#111827] p-2.5">
                    <div className="space-y-2">
                      <div className="flex items-center justify-center gap-1 rounded-md bg-gradient-to-r from-teal-600 to-emerald-600 py-1.5 text-[10px] font-semibold text-white">
                        <Plus className="h-3 w-3" />
                        <span>New Chat</span>
                      </div>
                      <div className="rounded-md border border-slate-800 bg-slate-900/70 px-2 py-1 text-[9px] text-slate-500">
                        Search conversations…
                      </div>
                      <div className="pt-4 text-center text-[9px] leading-relaxed text-slate-500">
                        Your conversation history will appear here.
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-800">
                      <div className="flex items-center gap-1.5 rounded-md bg-gradient-to-r from-sky-700 to-blue-800 px-2 py-1.5 text-[9px] font-semibold text-white">
                        <BookOpen className="h-3 w-3 shrink-0" />
                        <span className="truncate">সকল কোর্স দেখুন ও কিনুন</span>
                      </div>
                      <div className="flex items-center gap-1.5 rounded-md bg-gradient-to-r from-indigo-700 to-violet-800 px-2 py-1.5 text-[9px] font-semibold text-white">
                        <Package className="h-3 w-3 shrink-0" />
                        <span className="truncate">লাইফটাইম এক্সেস সফটওয়্যার</span>
                      </div>
                    </div>
                  </div>

                  {/* Mini Chat Canvas */}
                  <div className="col-span-12 sm:col-span-8 flex flex-col justify-between p-3.5">
                    <div className="my-auto py-5 text-center">
                      <div className="font-display text-sm font-bold text-white sm:text-base">
                        {brandName}-এ আপনাকে স্বাগতম।
                      </div>
                      <p className="mt-1 text-xs font-medium text-teal-400">
                        প্রিয় শিক্ষার্থী, কিভাবে আপনাকে সাহায্য করতে পারি?
                      </p>
                    </div>

                    <div className="rounded-lg border border-slate-700 bg-[#111827] p-2">
                      <div className="px-1 pb-2 text-[10px] text-slate-500">
                        {brandName}-এ আপনার প্রশ্ন বা মেসেজ লিখুন…
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <span className="inline-flex items-center gap-1 rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                          <MonitorUp className="h-2.5 w-2.5" />
                          স্ক্রিন শেয়ার
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-violet-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                          <Wand2 className="h-2.5 w-2.5" />
                          AI ছবি
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-cyan-950 border border-cyan-700/70 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                          <Mic className="h-2.5 w-2.5" />
                          ভয়েস টাইপ
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                          <Voicemail className="h-2.5 w-2.5" />
                          ভয়েস মেসেজ
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-indigo-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                          <AudioLines className="h-2.5 w-2.5" />
                          AI Voice
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Feature Cards Section */}
        <section className="mt-16">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-lg font-bold text-white sm:text-xl">
              আমাদের বিশেষ স্টুডেন্ট সাপোর্ট ফিচারস
            </h2>
            <span className="h-px flex-1 bg-gradient-to-r from-emerald-500/60 via-slate-800 to-transparent" />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-emerald-500/35 bg-gradient-to-b from-emerald-950/35 to-[#0D131F] p-5 transition-colors hover:border-emerald-400/60">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
                <MessageSquare className="h-5 w-5" />
              </div>
              <h3 className="mt-4 font-display text-sm font-bold text-white">
                ২৪/৭ AI চ্যাট ও ভয়েস সাপোর্ট
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                বাংলায় যেকোনো প্রশ্ন বা ভয়েস মেসেজে তাৎক্ষণিক সমাধান ও সরাসরি AI ভয়েস অ্যাসিস্ট্যান্স।
              </p>
            </div>

            <div className="rounded-2xl border border-blue-500/35 bg-gradient-to-b from-blue-950/35 to-[#0D131F] p-5 transition-colors hover:border-blue-400/60">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-blue-500/40 bg-blue-500/15 text-blue-400">
                <Headphones className="h-5 w-5" />
              </div>
              <h3 className="mt-4 font-display text-sm font-bold text-white">
                লাইভ স্ক্রিন শেয়ার সাপোর্ট
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                কাজ করতে গিয়ে আটকে গেলে স্ক্রিনশট বা সরাসরি স্ক্রিন শেয়ার করে ভিজ্যুয়াল ও মেন্টর সমাধান।
              </p>
            </div>

            <div className="rounded-2xl border border-cyan-500/35 bg-gradient-to-b from-cyan-950/35 to-[#0D131F] p-5 transition-colors hover:border-cyan-400/60">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-400">
                <BookOpen className="h-5 w-5" />
              </div>
              <h3 className="mt-4 font-display text-sm font-bold text-white">
                সকল কোর্স ও লার্নিং রিসোর্স
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                ফ্রিল্যান্সিং, অটোমেশন ও ডিজিটাল স্কিলের প্রয়োজনীয় মাস্টারক্লাস এবং আপডেটেড গাইড।
              </p>
            </div>

            <div className="rounded-2xl border border-violet-500/35 bg-gradient-to-b from-violet-950/35 to-[#0D131F] p-5 transition-colors hover:border-violet-400/60">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/40 bg-violet-500/15 text-violet-400">
                <Package className="h-5 w-5" />
              </div>
              <h3 className="mt-4 font-display text-sm font-bold text-white">
                লাইফটাইম প্রিমিয়াম সফটওয়্যার
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                কাজ আরও সহজ করতে প্রয়োজনীয় প্রিমিয়াম সফটওয়্যার, অটোমেশন টুল ও লাইফটাইম এক্সেস।
              </p>
            </div>
          </div>
        </section>

        {/* Company Overview & Student Membership Plans */}
        <section className="mt-16">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-white sm:text-xl">
                {brandName} — আমাদের প্রতিষ্ঠান ও মেম্বারশিপ সুবিধা
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                দক্ষতা উন্নয়ন, আধুনিক ডিজিটাল প্রশিক্ষণ ও সার্বক্ষণিক শিক্ষার্থী সহায়তায় আমাদের প্রতিশ্রুতি
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Free Student / Company Intro Card */}
            <div className="flex flex-col justify-between rounded-2xl border border-amber-500/30 bg-[#0D131F] p-6">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
                    <Users className="h-3.5 w-3.5" />
                    <span>Free Student Membership</span>
                  </span>
                  <span className="font-medium text-slate-400">বিনামূল্যে যুক্ত হোন</span>
                </div>

                <h3 className="mt-4 font-display text-lg font-bold text-white">
                  {brandName} — সবার জন্য উন্মুক্ত লার্নিং পোর্টাল
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {companyProfile?.companyDescription?.trim() ||
                    `${brandName} বাংলাদেশের একটি নির্ভরযোগ্য ডিজিটাল স্কিল ডেভেলপমেন্ট ও ফ্রিল্যান্সিং প্রশিক্ষণ প্রতিষ্ঠান। আধুনিক প্রযুক্তি ও সঠিক গাইডলাইনের মাধ্যমে আমরা শিক্ষার্থীদের দক্ষ ক্যারিয়ার গড়তে সহায়তা করি।`}
                </p>

                <ul className="mt-4 space-y-2.5 text-xs text-slate-300">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      <strong>প্রতিষ্ঠানের সম্পূর্ণ পরিচিতি:</strong> আমাদের সকল চলমান প্রশিক্ষণ কোর্স,
                      কারিকুলাম, সময়কাল ও আপডেটেড ডিজিটাল প্রজেক্ট সম্পর্কে বিস্তারিত জানুন।
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      <strong>স্কিল ও ক্যারিয়ার গাইডলাইন:</strong> ফ্রিল্যান্সিং, ভিডিও এডিটিং, অটোমেশন ও
                      ডিজিটাল মার্কেটিং শেখার সঠিক রোডম্যাপ এবং প্রয়োজনীয় রিসোর্স ডিরেক্টরি।
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      <strong>যেকোনো সময় মেম্বারশিপ আপগ্রেড:</strong> পছন্দের কোর্স বা প্রিমিয়াম টুলস সংগ্রহ
                      করে Order ID দিয়ে সহজেই প্রিমিয়াম স্টুডেন্ট সুবিধা চালু করতে পারবেন।
                    </span>
                  </li>
                </ul>
              </div>

              <div className="mt-6 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={onOpenFreeRegister}
                  className="hb-btn-anim inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-4 text-xs font-bold text-amber-200 hover:bg-amber-500/25 sm:text-sm"
                >
                  <span>ফ্রি অ্যাকাউন্ট তৈরি করুন</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Paid Student / Premium Support Card */}
            <div className="flex flex-col justify-between rounded-2xl border border-emerald-500/45 bg-gradient-to-b from-emerald-950/35 to-[#0D131F] p-6 shadow-lg shadow-emerald-950/30">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                    <Award className="h-3.5 w-3.5" />
                    <span>Paid Student (Verified Member)</span>
                  </span>
                  <span className="font-medium text-emerald-400">সম্পূর্ণ প্রিমিয়াম সুবিধা</span>
                </div>

                <h3 className="mt-4 font-display text-lg font-bold text-white">
                  পেইড স্টুডেন্ট — {brandName}-এর প্রিমিয়াম সাপোর্ট
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  আপনি যদি আমাদের অফিসিয়াল কোর্স বা প্রিমিয়াম সফটওয়্যার সংগ্রহ করে থাকেন, তবে আপনার Order /
                  Transaction ID দিয়ে ভেরিফাই করে প্রতিষ্ঠানের পূর্ণাঙ্গ VIP সাপোর্ট ড্যাশবোর্ডে প্রবেশ করুন।
                </p>

                <ul className="mt-4 space-y-2.5 text-xs text-slate-300">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      <strong>২৪/৭ নিরবচ্ছিন্ন স্মার্ট সহায়তা:</strong> ক্লাসের যেকোনো টপিক বা কাজের সমস্যায়
                      প্রতিষ্ঠানের নিজস্ব AI ও স্মার্ট সাপোর্ট সিস্টেম থেকে তাৎক্ষণিক সমাধান।
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      <strong>লাইভ মেন্টর ও স্ক্রিন শেয়ার সাপোর্ট:</strong> অনুশীলনের সময় আটকে গেলে আমাদের
                      অফিসিয়াল সাপোর্ট অফিসারের সাথে অডিও/ভিডিও কল ও স্ক্রিন শেয়ারে সমাধান।
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      <strong>লাইফটাইম রিসোর্স ও সফটওয়্যার এক্সেস:</strong> প্রতিষ্ঠানের প্রিমিয়াম সফটওয়্যার
                      স্টোর, ক্লাস নোটস এবং নিয়মিত আপডেটেড টুলসের এক্সক্লুসিভ সুবিধা।
                    </span>
                  </li>
                </ul>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={onOpenPaidRegister}
                  className="hb-btn-anim inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-4 text-xs font-bold text-slate-950 hover:from-emerald-400 hover:to-teal-400 sm:text-sm whitespace-nowrap"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Order ID দিয়ে প্রবেশ করুন</span>
                </button>
                <a
                  href={COURSE_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hb-btn-anim inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-semibold text-slate-200 hover:border-slate-500 hover:bg-slate-800 whitespace-nowrap"
                >
                  <span>কোর্স কিনুন</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-slate-800/80 bg-[#06090F] px-4 py-6 text-center text-xs text-slate-500">
        {brandName} · Official Student Support & AI Engine
      </footer>

      {/* Courses & Resources Preview Modal */}
      {coursesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="landing-courses-title"
            className="flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#0D131F] text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <div>
                <h2 id="landing-courses-title" className="font-display text-base font-bold text-white">
                  অফিসিয়াল কোর্স ও রিসোর্স তালিকা
                </h2>
                <p className="text-xs text-slate-400">
                  {brandName}-এর অনুমোদিত কোর্স এবং প্রিমিয়াম সফটওয়্যার
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCoursesModalOpen(false)}
                className="rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white"
                aria-label="Close courses modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
              {courses.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-center text-xs text-slate-400">
                  আমাদের সকল লাইভ কোর্স ও বিস্তারিত সিলেবাস দেখতে নিচের অফিসিয়াল ওয়েবসাইট ভিজিট করুন।
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {courses.map((course) => (
                    <div
                      key={course.id}
                      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4"
                    >
                      <h3 className="font-display text-sm font-bold text-white">{course.name}</h3>
                      {course.introduction && (
                        <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-slate-300">
                          {course.introduction}
                        </p>
                      )}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        {course.duration && course.duration !== 'Not yet configured' && (
                          <span>সময়কাল: {course.duration}</span>
                        )}
                        {course.fee && course.fee !== 'Not yet configured' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-emerald-400">ফি: {course.fee}</span>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {softwareResources.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-violet-300">
                    <FolderArchive className="h-4 w-4" />
                    <span>উপলব্ধ সফটওয়্যার ও রিসোর্স ({softwareResources.length}টি)</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-300">
                    {softwareResources.slice(0, 6).map((res) => (
                      <span
                        key={res.id}
                        className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1"
                      >
                        {res.name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-[#0A0F18] px-5 py-3.5">
              <a
                href={COURSE_PORTAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/15 px-3.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
              >
                <span>ওয়েবসাইট থেকে কোর্স কিনুন</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCoursesModalOpen(false);
                    onOpenPaidRegister();
                  }}
                  className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 px-3.5 text-xs font-bold text-slate-950 hover:from-emerald-400 hover:to-teal-400"
                >
                  <span>Paid স্টুডেন্ট প্রবেশ</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
