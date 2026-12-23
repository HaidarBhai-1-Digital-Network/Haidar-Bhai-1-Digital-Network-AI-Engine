import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Cpu,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { toBengaliDigits } from '../lib/screenshotMarkers';
import type { ApiKeyPoolSnapshot, ApiKeyProvider, ApiKeyScope, ApiKeySlotPublic } from '../types';
import { ApiKeyVisualGuide } from './ApiKeyVisualGuide';

interface ApiKeySlotsPanelProps {
  scope: ApiKeyScope;
  fullPage?: boolean;
  isPaidOrStaff?: boolean;
  onClose?: () => void;
  onKeysChanged?: (snapshot: ApiKeyPoolSnapshot) => void;
}

function getStatusBadge(slot: ApiKeySlotPublic): {
  label: string;
  classes: string;
  icon: typeof CheckCircle2;
} {
  switch (slot.status) {
    case 'active':
      return {
        label: 'Active',
        classes:
          'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300',
        icon: CheckCircle2,
      };
    case 'cooldown':
      return {
        label: 'Cooldown',
        classes:
          'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300',
        icon: Clock,
      };
    case 'error':
      return {
        label: 'Error',
        classes:
          'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300',
        icon: AlertCircle,
      };
    case 'disabled':
      return {
        label: 'Disabled',
        classes:
          'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400',
        icon: Power,
      };
    default:
      return {
        label: 'Empty',
        classes:
          'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400',
        icon: KeyRound,
      };
  }
}

export function ApiKeySlotsPanel({
  scope,
  fullPage = false,
  isPaidOrStaff = false,
  onClose,
  onKeysChanged,
}: ApiKeySlotsPanelProps) {
  const maxSlots = scope === 'admin' ? 15 : 5;
  const [activeProvider, setActiveProvider] = useState<ApiKeyProvider>('gemini');
  const [snapshot, setSnapshot] = useState<ApiKeyPoolSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busySlotKey, setBusySlotKey] = useState<string | null>(null);
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({});
  const [draftLabels, setDraftLabels] = useState<Record<string, string>>({});
  const [showCollectionGuide, setShowCollectionGuide] = useState(false);

  const loadSnapshot = useCallback(async (isManual = false) => {
    setLoading(true);
    setError(null);
    const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
    try {
      const [data] = await Promise.all([
        scope === 'admin' ? api.getAdminApiKeys() : api.getStudentApiKeys(),
        minSpin,
      ]);
      setSnapshot(data);
      if (isManual) {
        toast.success('API Key তালিকা রিফ্রেশ হয়েছে!');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load API key slots.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const slotKeyId = (provider: ApiKeyProvider, slotIndex: number) => `${provider}:${slotIndex}`;

  const handleSaveSlot = async (slot: ApiKeySlotPublic) => {
    const id = slotKeyId(slot.provider, slot.slotIndex);
    const rawKey = (draftKeys[id] || '').trim();
    const label = (draftLabels[id] ?? slot.label ?? '').trim();

    if (!slot.configured && !rawKey) {
      setError('নতুন স্লট সংরক্ষণ করতে আগে API Key পেস্ট করুন।');
      return;
    }

    setBusySlotKey(id);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        provider: slot.provider,
        slotIndex: slot.slotIndex,
        ...(rawKey ? { apiKey: rawKey } : {}),
        label,
        isEnabled: true,
      };
      const updated =
        scope === 'admin'
          ? await api.saveAdminApiKey(payload)
          : await api.saveStudentApiKey(payload);
      setSnapshot(updated);
      setDraftKeys((prev) => ({ ...prev, [id]: '' }));
      const okMsg = `${slot.provider.toUpperCase()} Slot #${slot.slotIndex} সংরক্ষিত হয়েছে (২৪/৭ Failover-এ সক্রিয়)।`;
      setNotice(okMsg);
      toast.success(okMsg);
      onKeysChanged?.(updated);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unable to save API key slot.';
      setError(errMsg);
      toast.error(errMsg);
    } finally {
      setBusySlotKey(null);
    }
  };

  const handleToggleSlot = async (slot: ApiKeySlotPublic) => {
    if (!slot.configured) return;
    const id = slotKeyId(slot.provider, slot.slotIndex);
    setBusySlotKey(id);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        provider: slot.provider,
        slotIndex: slot.slotIndex,
        isEnabled: !slot.isEnabled,
      };
      const updated =
        scope === 'admin'
          ? await api.saveAdminApiKey(payload)
          : await api.saveStudentApiKey(payload);
      setSnapshot(updated);
      onKeysChanged?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle API key slot.');
    } finally {
      setBusySlotKey(null);
    }
  };

  const handleDeleteSlot = async (slot: ApiKeySlotPublic) => {
    if (!slot.configured) return;
    const id = slotKeyId(slot.provider, slot.slotIndex);
    setBusySlotKey(id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        scope === 'admin'
          ? await api.deleteAdminApiKey(slot.provider, slot.slotIndex)
          : await api.deleteStudentApiKey(slot.provider, slot.slotIndex);
      setSnapshot(updated);
      setDraftKeys((prev) => ({ ...prev, [id]: '' }));
      setDraftLabels((prev) => ({ ...prev, [id]: '' }));
      setNotice(`${slot.provider.toUpperCase()} Slot #${slot.slotIndex} মুছে ফেলা হয়েছে।`);
      onKeysChanged?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete API key slot.');
    } finally {
      setBusySlotKey(null);
    }
  };

  const slots = snapshot
    ? activeProvider === 'gemini'
      ? snapshot.geminiSlots
      : snapshot.groqSlots
    : [];
  const geminiConfigured = snapshot?.geminiSlots.filter((s) => s.configured).length ?? 0;
  const groqConfigured = snapshot?.groqSlots.filter((s) => s.configured).length ?? 0;
  const activeCount =
    (snapshot?.geminiSlots.filter((s) => s.status === 'active').length ?? 0) +
    (snapshot?.groqSlots.filter((s) => s.status === 'active').length ?? 0);

  return (
    <section
      aria-label={scope === 'admin' ? 'Admin API Keys Pool' : 'Student API Keys Pool'}
      className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            <KeyRound className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {scope === 'admin'
                  ? `Admin API Keys (${maxSlots} Gemini + ${maxSlots} Groq)`
                  : `Student API Keys (${maxSlots} Gemini + ${maxSlots} Groq)`}
              </h3>
              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                {activeCount} Active
              </span>
              {scope === 'student' && (snapshot?.summary?.communityIdleOperationalKeys ?? 0) > 0 && (
                <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                  +{toBengaliDigits(snapshot?.summary?.communityIdleOperationalKeys ?? 0)} শেয়ার্ড পুল
                </span>
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {scope === 'admin'
                ? 'এই Key গুলো Admin Panel-এর কেন্দ্রীয় পুল হিসেবে কাজ করে—Verified Paid Student ও Staff-দের ব্যক্তিগত কোটা শেষ হলে স্বয়ংক্রিয়ভাবে এখান থেকে চলবে (Gemini ↔ Groq ফেইলওভারসহ)।'
                : isPaidOrStaff
                  ? 'Paid Student সুবিধা: প্রথমে আপনার নিজস্ব API Key কোটা ব্যবহৃত হবে; তা শেষ বা অনুপস্থিত হলে স্বয়ংক্রিয়ভাবে আমাদের ব্যাকআপ সার্ভার কোটা থেকে চলবে।'
                  : 'Free Student নিয়ম: আপনি আপনার নিজস্ব API Key কোটা অনুযায়ী চ্যাট, ভয়েস ও ডিজাইন/ছবি তৈরি করতে পারবেন। আপনার Key শেষ হলে নতুন Key যুক্ত করে ব্যবহার চালিয়ে যেতে পারবেন।'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadSnapshot(true)}
            disabled={loading}
            className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{loading ? 'রিফ্রেশ হচ্ছে…' : 'রিফ্রেশ'}</span>
          </button>
          {onClose &&
            (fullPage ? (
              <button
                type="button"
                onClick={onClose}
                className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 shadow-2xs hover:border-teal-500 hover:bg-teal-50 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-teal-500/60 dark:hover:bg-teal-950/50"
              >
                <ArrowLeft className="hb-btn-icon h-3.5 w-3.5" />
                <span>ফিরে যান</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close API keys panel"
                className="hb-btn-anim inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
              >
                <X className="h-4 w-4" />
              </button>
            ))}
        </div>
      </div>

      {/* Provider Tabs + Failover Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/40">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveProvider('gemini')}
            className={`hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-all whitespace-nowrap ${
              activeProvider === 'gemini'
                ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                : 'border-teal-200/80 bg-teal-50/70 text-teal-800 hover:bg-teal-100 dark:border-teal-800/50 dark:bg-teal-950/35 dark:text-teal-200 dark:hover:bg-teal-900/50'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Gemini Keys</span>
            <span className="rounded bg-black/15 px-1.5 py-0.5 text-[10px] tabular-nums">
              {geminiConfigured}/{maxSlots}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveProvider('groq')}
            className={`hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-all whitespace-nowrap ${
              activeProvider === 'groq'
                ? 'border-indigo-500 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm'
                : 'border-indigo-200/80 bg-indigo-50/70 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800/50 dark:bg-indigo-950/35 dark:text-indigo-200 dark:hover:bg-indigo-900/50'
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>Groq Keys</span>
            <span className="rounded bg-black/15 px-1.5 py-0.5 text-[10px] tabular-nums">
              {groqConfigured}/{maxSlots}
            </span>
          </button>
        </div>

        <div className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          {scope === 'admin'
            ? 'এনক্রিপ্টেড/মাস্কড অবস্থায় সংরক্ষিত · Paid/Staff ব্যাকআপ পুল'
            : isPaidOrStaff && snapshot?.summary?.hasAdminPoolFallback
              ? 'ব্যক্তিগত কোটা শেষ হলে আমাদের ব্যাকআপ সার্ভার কোটা স্বয়ংক্রিয়ভাবে সক্রিয় থাকবে'
              : (snapshot?.summary?.communityIdleOperationalKeys ?? 0) > 0
                ? `নিজের কী অগ্রাধিকার পাবে · ব্যাকআপ শেয়ার্ড পুলে ${toBengaliDigits(snapshot?.summary?.communityIdleOperationalKeys ?? 0)}টি সক্রিয় কী`
                : 'সংরক্ষিত কীগুলো এনক্রিপ্টেড/মাস্কড অবস্থায় সার্ভারে থাকে'}
        </div>
      </div>

      {/* Transparent 12-Hour Idle Community Sharing Notice */}
      {scope === 'student' && !isPaidOrStaff && (
        <div className="flex items-start gap-2 border-b border-sky-200 bg-sky-50/85 px-4 py-2.5 text-[11px] leading-relaxed text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-100">
          <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          <p className="min-w-0">
            <strong className="font-semibold">স্বচ্ছ কমিউনিটি শেয়ারিং নীতি:</strong> কোনো Free Student যদি যুক্ত করা API Key সহ একটানা{' '}
            <strong className="font-semibold">১২ ঘণ্টা</strong> ওয়েবসাইট ভিজিট না করেন, তবে সেই সময়ে তাঁর অব্যবহৃত কোটা ওয়েবসাইটের সবার জন্য গোপনভাবে (কোনো নাম, ইমেইল বা API Key প্রকাশ না করেই) ব্যাকআপ হিসেবে ব্যবহৃত হতে পারবে। আপনি পুনরায় ভিজিট করলেই সাথে সাথে শেয়ারিং বন্ধ হয়ে আপনার Key আবার শুধু আপনার জন্যই সংরক্ষিত থাকবে।
          </p>
        </div>
      )}

      {/* Feedback Banner */}
      {(error || notice) && (
        <div
          className={`flex items-center justify-between gap-2 border-b px-4 py-2 text-xs ${
            error
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
          }`}
        >
          <span>{error || notice}</span>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
            }}
            className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Student Incomplete Key Pool Warning & Step-by-Step Guide */}
      {scope === 'student' && snapshot && (geminiConfigured < 5 || groqConfigured < 5) && (
        <div className="border-b border-amber-200 bg-amber-50/90 px-4 py-3 text-xs dark:border-amber-900/60 dark:bg-amber-950/35">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2 text-amber-950 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0">
                <div className="font-semibold">
                  এখনো {toBengaliDigits(10 - (geminiConfigured + groqConfigured))}টি API Key স্লট খালি আছে
                  (Gemini: {toBengaliDigits(geminiConfigured)}/৫ · Groq: {toBengaliDigits(groqConfigured)}/৫)
                </div>
                <p className="mt-0.5 text-[11px] text-amber-900/85 dark:text-amber-200/85">
                  Google AI Studio (Gemini) ও Groq Console থেকে সবগুলো Key সংগ্রহ করে নিচের প্রতিটি খালি স্লটে পেস্ট করে “সেভ করুন” চাপুন। সবগুলো যুক্ত না হওয়া পর্যন্ত সতর্কবার্তা চালু থাকবে।
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowCollectionGuide((v) => !v)}
              className="hb-btn-anim inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/70 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 shadow-2xs hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-slate-800"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{showCollectionGuide ? 'গাইড লুকান' : 'কিভাবে সংগ্রহ ও সেভ করবেন?'}</span>
            </button>
          </div>
          {showCollectionGuide && (
            <div className="mt-3">
              <ApiKeyVisualGuide
                keyPoolSummary={snapshot.summary}
                compact={true}
                onClose={() => setShowCollectionGuide(false)}
              />
            </div>
          )}
        </div>
      )}

      {/* Slots Grid */}
      <div className={fullPage ? 'p-3 sm:p-4' : 'max-h-[60dvh] overflow-y-auto p-3 sm:max-h-[440px] sm:p-4'}>
        {loading && !snapshot ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
            <span>API Key স্লট লোড হচ্ছে…</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {slots.map((slot) => {
              const id = slotKeyId(slot.provider, slot.slotIndex);
              const badge = getStatusBadge(slot);
              const BadgeIcon = badge.icon;
              const isBusy = busySlotKey === id;
              const draftKey = draftKeys[id] || '';
              const draftLabel = draftLabels[id] ?? slot.label ?? '';

              return (
                <div
                  key={id}
                  className="hb-card-anim flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                        {slot.provider === 'gemini' ? 'Gemini' : 'Groq'} #{slot.slotIndex}
                      </span>
                      {slot.configured && slot.maskedKey && (
                        <span className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {slot.maskedKey}
                        </span>
                      )}
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badge.classes}`}
                    >
                      <BadgeIcon className="h-3 w-3" />
                      <span>{badge.label}</span>
                    </span>
                  </div>

                  {slot.lastError && slot.status !== 'active' && (
                    <div className="rounded-md border border-amber-200/70 bg-amber-50/80 px-2.5 py-1 text-[11px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
                      {slot.lastError}
                    </div>
                  )}

                  <div className="flex flex-col gap-1.5 sm:flex-row">
                    <input
                      type="password"
                      autoComplete="off"
                      value={draftKey}
                      onChange={(e) =>
                        setDraftKeys((prev) => ({ ...prev, [id]: e.target.value }))
                      }
                      placeholder={
                        slot.configured
                          ? 'নতুন কী দিয়ে পরিবর্তন করুন (ঐচ্ছিক)'
                          : slot.provider === 'gemini'
                            ? 'AIza... Gemini API Key বসান'
                            : 'gsk_... Groq API Key বসান'
                      }
                      aria-label={`${slot.provider} slot ${slot.slotIndex} API key`}
                      className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={draftLabel}
                      onChange={(e) =>
                        setDraftLabels((prev) => ({ ...prev, [id]: e.target.value }))
                      }
                      placeholder="লেবেল (ঐচ্ছিক)"
                      aria-label={`${slot.provider} slot ${slot.slotIndex} label`}
                      className="h-8 w-full sm:w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {slot.configured && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleSlot(slot)}
                          className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-all whitespace-nowrap ${
                            slot.isEnabled
                              ? 'border-emerald-300 bg-gradient-to-r from-emerald-50 to-teal-50 text-emerald-800 hover:from-emerald-100 hover:to-teal-100 dark:border-emerald-700/70 dark:from-emerald-950/60 dark:to-teal-950/50 dark:text-emerald-300'
                              : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                          }`}
                        >
                          <Power className="h-3 w-3" />
                          <span>{slot.isEnabled ? 'চালু' : 'বন্ধ'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteSlot(slot)}
                          className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 text-[11px] font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/60"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>মুছুন</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={isBusy || (!slot.configured && !draftKey.trim())}
                      onClick={() => void handleSaveSlot(slot)}
                      className="hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50 whitespace-nowrap"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Save className="h-3 w-3" />
                      )}
                      <span>{slot.configured ? 'আপডেট' : 'সেভ করুন'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
