import {
  AlertCircle,
  Check,
  CheckCircle2,
  ExternalLink,
  FileUp,
  Headphones,
  Loader2,
  Monitor,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import type { LiveSupportMode, LiveSupportSession } from '../types';

interface StudentLiveSupportModalProps {
  open: boolean;
  conversationId: string | null;
  onClose: () => void;
  onOpenSession: (sessionId: string) => void;
}

const MODE_OPTIONS: Array<{
  id: LiveSupportMode;
  label: string;
  desc: string;
  icon: typeof Video;
}> = [
  {
    id: 'video',
    label: 'Video Call',
    desc: 'সরাসরি ক্যামেরা ভিডিও',
    icon: Video,
  },
  {
    id: 'audio',
    label: 'Two-Way Audio',
    desc: 'ভয়েস কথোপকথন',
    icon: Headphones,
  },
  {
    id: 'screen_share',
    label: 'Screen Share',
    desc: 'আপনার স্ক্রিন দেখান',
    icon: Monitor,
  },
  {
    id: 'file_transfer',
    label: 'File Transfer',
    desc: 'ডকুমেন্ট / ছবি শেয়ার',
    icon: FileUp,
  },
];

function formatSessionStatusLabel(status: LiveSupportSession['status']): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  switch (status) {
    case 'ACTIVE':
      return {
        label: 'লাইভ কল চলছে',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'ASSIGNED':
    case 'CONNECTING':
      return {
        label: status === 'ASSIGNED' ? 'অফিসার যুক্ত হয়েছেন' : 'সংযোগ হচ্ছে',
        dotClass: 'bg-teal-500',
        textClass: 'text-teal-700 dark:text-teal-400',
      };
    case 'REQUESTED':
      return {
        label: 'অফিসারের অপেক্ষায়',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'CANCELLED':
      return {
        label: 'বাতিল হয়েছে',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
      };
    case 'FAILED':
      return {
        label: 'সংযোগ ব্যর্থ',
        dotClass: 'bg-red-500',
        textClass: 'text-red-700 dark:text-red-400',
      };
    default:
      return {
        label: 'সম্পন্ন হয়েছে',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
      };
  }
}

export function StudentLiveSupportModal({
  open,
  conversationId,
  onClose,
  onOpenSession,
}: StudentLiveSupportModalProps) {
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancellingActive, setCancellingActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<{
    availableOfficersCount: number;
    acceptsVideo: boolean;
  }>({
    availableOfficersCount: 0,
    acceptsVideo: false,
  });
  const [activeSession, setActiveSession] = useState<LiveSupportSession | null>(null);
  const [recentSessions, setRecentSessions] = useState<LiveSupportSession[]>([]);
  const [selectedModes, setSelectedModes] = useState<LiveSupportMode[]>([
    'video',
    'audio',
    'screen_share',
    'file_transfer',
  ]);
  const [issueSummary, setIssueSummary] = useState('');

  const loadData = useCallback(async (silent = false, isManual = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError(null);
    const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
    try {
      const [avail, hist] = await Promise.all([
        api.getLiveSupportAvailability(),
        api.getLiveSupportHistory(),
        minSpin,
      ]);
      setAvailability({
        availableOfficersCount: avail.availableOfficersCount,
        acceptsVideo: avail.acceptsVideo,
      });
      setActiveSession(hist.activeSession);
      setRecentSessions(hist.sessions.slice(0, 5));
      setConfirmingCancel(false);
      if (isManual) {
        toast.success(
          avail.availableOfficersCount > 0
            ? `রিফ্রেশ হয়েছে (${avail.availableOfficersCount} জন অফিসার অনলাইনে আছেন)।`
            : 'রিফ্রেশ হয়েছে (এই মুহূর্তে কোনো অফিসার অনলাইনে নেই)।'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live support status could not be loaded.';
      setError(msg);
      if (isManual) {
        toast.error(msg);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadData(false);
    }
  }, [open, loadData]);

  if (!open) return null;

  const toggleMode = (mode: LiveSupportMode) => {
    setError(null);
    setSelectedModes((prev) => {
      if (prev.includes(mode)) {
        if (prev.length <= 1) {
          setError('অন্তত একটি সাপোর্ট মোড নির্বাচন করা থাকতে হবে।');
          return prev;
        }
        return prev.filter((m) => m !== mode);
      }
      return [...prev, mode];
    });
  };

  const handleStartLiveRequest = async () => {
    setError(null);
    setStarting(true);
    try {
      const res = await api.createLiveSupportSession({
        conversationId,
        requestedModes: selectedModes,
        issueSummary: issueSummary.trim(),
      });
      onClose();
      onOpenSession(res.session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create live support request.');
    } finally {
      setStarting(false);
    }
  };

  const handleCancelActiveSession = async () => {
    if (!activeSession) return;
    setCancellingActive(true);
    setError(null);
    try {
      await api.endLiveSupportSession(
        activeSession.id,
        activeSession.status === 'REQUESTED'
          ? 'Cancelled by student before officer joined.'
          : 'Ended by student from Live Support box.'
      );
      setConfirmingCancel(false);
      await loadData(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel the live support session.');
    } finally {
      setCancellingActive(false);
    }
  };

  const activeStatusInfo = activeSession ? formatSessionStatusLabel(activeSession.status) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 sm:p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-live-modal-title"
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-[#111827]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
              <Video className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="student-live-modal-title"
                className="truncate font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Live Support — Human Officer
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                সরাসরি ভিডিও, অডিও, স্ক্রিন শেয়ার ও নিরাপদ ফাইল সাপোর্ট
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadData(true, true)}
              disabled={loading || refreshing}
              className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/90 px-2.5 text-xs font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-60 whitespace-nowrap shrink-0 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
              title="অফিসার স্ট্যাটাস রিফ্রেশ করুন"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{refreshing ? 'রিফ্রেশ হচ্ছে…' : 'রিফ্রেশ'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="hb-btn-anim inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
              aria-label="Close live support dialog"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Availability Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
              availability.availableOfficersCount > 0
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center gap-2 font-medium">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  availability.availableOfficersCount > 0
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
                }`}
              />
              {loading ? (
                <span>অফিসার স্ট্যাটাস যাচাই হচ্ছে...</span>
              ) : availability.availableOfficersCount > 0 ? (
                <span>
                  <span className="tabular-nums">{availability.availableOfficersCount}</span> জন
                  অফিসার এখন লাইভ অনলাইনে আছেন
                </span>
              ) : (
                <span>এই মুহূর্তে কোনো অফিসার অনলাইনে নেই — রিকোয়েস্ট পাঠালে কিউতে যুক্ত হবে</span>
              )}
            </div>

            {!loading && availability.availableOfficersCount > 0 && (
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                {availability.acceptsVideo ? 'ভিডিও ও স্ক্রিন চালু' : 'অডিও ও চ্যাট চালু'}
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
                aria-label="Dismiss error"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Active Session Resume / Cancel Box */}
          {activeSession && activeStatusInfo && (
            <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4 space-y-3 dark:border-teal-900/60 dark:bg-teal-950/20">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeSession.sessionCode}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span className={`h-1.5 w-1.5 rounded-full ${activeStatusInfo.dotClass}`} />
                      <span className={activeStatusInfo.textClass}>{activeStatusInfo.label}</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                    {activeSession.assignedOfficerName
                      ? `অফিসার: ${activeSession.assignedOfficerName}`
                      : 'আমাদের সাপোর্ট টিম আপনার রিকোয়েস্ট দেখছে।'}
                  </p>
                  {activeSession.issueSummary && (
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                      {activeSession.issueSummary}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSession(activeSession.id);
                    }}
                    className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>
                      {activeSession.status === 'REQUESTED'
                        ? 'ওয়েটিং রুমে যান'
                        : 'লাইভ রুমে প্রবেশ করুন'}
                    </span>
                  </button>

                  {!confirmingCancel && (
                    <button
                      type="button"
                      onClick={() => setConfirmingCancel(true)}
                      className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap shrink-0 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                    >
                      <PhoneOff className="h-3.5 w-3.5" />
                      <span>
                        {activeSession.status === 'REQUESTED' ? 'রিকোয়েস্ট বাতিল' : 'কল শেষ করুন'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {confirmingCancel && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-teal-200/80 pt-3 text-xs dark:border-teal-900/60">
                  <span className="font-medium text-red-700 dark:text-red-300">
                    আপনি কি নিশ্চিতভাবে সেশন {activeSession.sessionCode} বাতিল/বন্ধ করতে চান?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingCancel(false)}
                      disabled={cancellingActive}
                      className="hb-btn-anim inline-flex h-8 items-center rounded-md border border-slate-200 bg-slate-100/90 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      না, থাকুক
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCancelActiveSession()}
                      disabled={cancellingActive}
                      className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-md bg-gradient-to-r from-rose-600 to-red-600 px-3 text-xs font-semibold text-white shadow-sm hover:from-rose-500 hover:to-red-500 disabled:opacity-60"
                    >
                      {cancellingActive && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>হ্যাঁ, বাতিল করুন</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* New Session Form */}
          {!activeSession && (
            <div className="space-y-4">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    ১. কী ধরনের লাইভ সাপোর্ট প্রয়োজন?
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    একাধিক নির্বাচন করা যাবে
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {MODE_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = selectedModes.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleMode(opt.id)}
                        aria-pressed={active}
                        className={`hb-btn-anim flex items-start gap-2.5 rounded-lg border p-3 text-left transition-all ${
                          active
                            ? 'border-teal-500 bg-gradient-to-br from-teal-50/90 to-emerald-50/80 dark:border-teal-500 dark:from-teal-950/50 dark:to-emerald-950/40'
                            : 'border-slate-200 bg-slate-100/70 hover:border-teal-300 hover:bg-teal-50/50 dark:border-slate-800 dark:bg-slate-900/70 dark:hover:border-slate-700'
                        }`}
                      >
                        <div
                          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                            active
                              ? 'bg-teal-700 text-white dark:bg-teal-600'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                            <span>{opt.label}</span>
                            {active && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {opt.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="student-live-issue-summary"
                    className="text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    ২. আপনার সমস্যার সংক্ষিপ্ত বিবরণ (ঐচ্ছিক)
                  </label>
                  <span className="text-[11px] tabular-nums text-slate-400">
                    {issueSummary.length}/600
                  </span>
                </div>
                <textarea
                  id="student-live-issue-summary"
                  value={issueSummary}
                  onChange={(e) => setIssueSummary(e.target.value.slice(0, 600))}
                  rows={3}
                  placeholder="যেমন: RDP কানেক্ট হচ্ছে না, অ্যাকাউন্ট সেটআপ এরর, বা লাইভ প্রজেক্ট সেটআপে সাহায্য প্রয়োজন..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex items-start gap-2.5 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:bg-slate-900/60 dark:text-slate-300">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                <div className="leading-relaxed">
                  আপনার স্পষ্ট অনুমতি ছাড়া কোনো অফিসার আপনার ক্যামেরা, মাইক্রোফোন বা স্ক্রিন শেয়ার
                  দেখতে পারবেন না। যেকোনো মুহূর্তে আপনি কল বা শেয়ারিং বন্ধ করতে পারবেন।
                </div>
              </div>

              <button
                type="button"
                disabled={starting || loading}
                onClick={() => void handleStartLiveRequest()}
                className="hb-btn-anim flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 text-xs sm:text-sm font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-60 whitespace-nowrap"
              >
                {starting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Live Support Room তৈরি হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <PhoneCall className="h-4 w-4" />
                    <span>Live Support Request পাঠান</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Recent Live Sessions */}
          {recentSessions.length > 0 && (
            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <h3 className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                সাম্প্রতিক Live Support সেশনসমূহ
              </h3>
              <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {recentSessions.map((s) => {
                  const st = formatSessionStatusLabel(s.status);
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {s.sessionCode}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <span className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`} />
                            <span className={st.textClass}>{st.label}</span>
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(s.requestedAt).toLocaleString()}
                          {s.assignedOfficerName ? ` · অফিসার: ${s.assignedOfficerName}` : ''}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSession(s.id);
                        }}
                        className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-md border border-teal-200 bg-teal-50/90 px-2.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap shrink-0 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300 dark:hover:bg-teal-900/60"
                      >
                        <CheckCircle2 className="h-3 w-3 text-teal-600 dark:text-teal-400" />
                        <span>{s.status === 'ENDED' || s.status === 'CANCELLED' ? 'লগ দেখুন' : 'খুলুন'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
