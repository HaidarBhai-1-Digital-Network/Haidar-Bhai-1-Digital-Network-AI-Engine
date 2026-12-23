import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  Send,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import type { CompanyProfile, PaidVerificationRequest, User } from '../types';
import { CompanyLogoBadge } from './CompanyLogoBadge';

interface PendingPaidApprovalGateProps {
  user: User;
  latestPaidRequest: PaidVerificationRequest | null;
  companyProfile: CompanyProfile | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onRefresh: () => Promise<void>;
  onVerificationUpdated: (user: User, req: PaidVerificationRequest | null) => void;
  onSwitchedToFree: (user: User, req: PaidVerificationRequest | null) => void;
  onLogout: () => Promise<void>;
}

export function PendingPaidApprovalGate({
  user,
  latestPaidRequest,
  companyProfile,
  theme,
  onToggleTheme,
  onRefresh,
  onVerificationUpdated,
  onSwitchedToFree,
  onLogout,
}: PendingPaidApprovalGateProps) {
  const isRejected =
    user.verificationStatus === 'rejected' || latestPaidRequest?.status === 'rejected';
  const rejectionReason =
    user.verificationNote?.trim() || latestPaidRequest?.adminNote?.trim() || '';
  const submittedOrderId =
    user.verifiedOrderId || latestPaidRequest?.orderId || '—';
  const submittedPhone = user.phone || latestPaidRequest?.phone || '';

  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [switchingFree, setSwitchingFree] = useState(false);

  const [resubmitOpen, setResubmitOpen] = useState(isRejected);
  const [orderIdInput, setOrderIdInput] = useState(
    submittedOrderId && submittedOrderId !== '—' ? submittedOrderId : ''
  );
  const [phoneInput, setPhoneInput] = useState(submittedPhone);
  const [submittingResubmit, setSubmittingResubmit] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Automatically check approval status silently every 5s and on tab focus (no manual refresh needed)
  useEffect(() => {
    const runSilentCheck = () => {
      if (document.visibilityState === 'visible') {
        void onRefresh().catch(() => {});
      }
    };
    const timer = window.setInterval(runSilentCheck, 5000);
    window.addEventListener('focus', runSilentCheck);
    document.addEventListener('visibilitychange', runSilentCheck);
    window.addEventListener('hb1:catalog-updated', runSilentCheck);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', runSilentCheck);
      document.removeEventListener('visibilitychange', runSilentCheck);
      window.removeEventListener('hb1:catalog-updated', runSilentCheck);
    };
  }, [onRefresh]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setFeedback(null);
    const minSpin = new Promise((r) => window.setTimeout(r, 420));
    try {
      await Promise.all([onRefresh(), minSpin]);
      toast.info('আপনার ভেরিফিকেশন স্ট্যাটাস যাচাই ও রিফ্রেশ করা হয়েছে।');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'স্ট্যাটাস রিফ্রেশ করা যায়নি।';
      setFeedback({ type: 'error', text: msg });
      toast.error(msg);
    } finally {
      setRefreshing(false);
    }
  };

  const handleResubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedOrder = orderIdInput.trim();
    if (cleanedOrder.length < 4) {
      setFeedback({
        type: 'error',
        text: 'অনুগ্রহ করে সঠিক Order / Transaction ID লিখুন (কমপক্ষে ৪ অক্ষর)।',
      });
      return;
    }

    setSubmittingResubmit(true);
    setFeedback(null);
    try {
      const res = await api.verifyPaid({
        orderId: cleanedOrder,
        phone: phoneInput.trim() || undefined,
      });
      onVerificationUpdated(res.user, res.latestPaidRequest || null);
      setFeedback({
        type: 'success',
        text:
          res.message ||
          (res.pendingApproval
            ? 'আপনার নতুন Transaction ID অ্যাডমিন যাচাইয়ের জন্য পাঠানো হয়েছে।'
            : 'আপনার Paid অ্যাকাউন্ট ভেরিফাই সম্পন্ন হয়েছে!'),
      });
      if (res.user.verificationStatus === 'verified') {
        await onRefresh();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Transaction ID জমা দেওয়া যায়নি।',
      });
    } finally {
      setSubmittingResubmit(false);
    }
  };

  const handleSwitchToFree = async () => {
    setSwitchingFree(true);
    setFeedback(null);
    try {
      const res = await api.switchToFree();
      onSwitchedToFree(res.user, res.latestPaidRequest || null);
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Free প্ল্যানে পরিবর্তন করা যায়নি।',
      });
    } finally {
      setSwitchingFree(false);
    }
  };

  const handleSignOut = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const brandName = companyProfile?.companyName || 'Haidar Bhai 1 Digital Network';

  return (
    <div className="flex min-h-dvh w-full flex-col bg-[#F4F6F9] text-[#101828] dark:bg-[#070B12] dark:text-[#F3F4F6]">
      {/* Minimal Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 shadow-2xs sm:px-6 dark:border-slate-800 dark:bg-[#0D131F]">
        <div className="flex min-w-0 items-center gap-2.5">
          <CompanyLogoBadge
            logoUrl={companyProfile?.logoUrl}
            companyName={brandName}
            className="h-9 w-9 shrink-0 rounded-xl"
          />
          <div className="min-w-0">
            <div className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              {brandName}
            </div>
            <div className="truncate text-[11px] font-medium text-teal-700 dark:text-teal-400">
              Paid Student Verification Gate
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-amber-300 dark:hover:bg-slate-700"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={loggingOut}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{loggingOut ? 'লগআউট হচ্ছে...' : 'সাইন আউট'}</span>
          </button>
        </div>
      </header>

      {/* Main Gate Content */}
      <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-2xl space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-800 dark:bg-[#0F172A]">
            {/* Status Banner */}
            {isRejected ? (
              <div className="flex items-start gap-3.5 rounded-xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-900/60 dark:bg-rose-950/35">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-display text-base font-bold text-rose-950 sm:text-lg dark:text-rose-100">
                      আপনার Paid Student আবেদন অনুমোদিত হয়নি
                    </h1>
                    <span className="rounded-md bg-rose-200/80 px-2 py-0.5 text-[11px] font-bold text-rose-900 dark:bg-rose-900/70 dark:text-rose-200">
                      Rejected
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-rose-800 dark:text-rose-200/90">
                    আপনার দেওয়া Order / Transaction ID যাচাই করে অ্যাডমিন অনুমোদন দেননি। সঠিক Transaction ID পুনরায় জমা দিন অথবা Free Student প্ল্যানে গিয়ে নিজস্ব API Key ব্যবহার করুন।
                  </p>
                  {rejectionReason && (
                    <div className="mt-2.5 rounded-lg border border-rose-300/70 bg-white/80 px-3 py-2 text-xs text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-100">
                      <strong>অ্যাডমিনের নোট:</strong> {rejectionReason}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3.5 rounded-xl border border-amber-200 bg-amber-50/90 p-4 dark:border-amber-800/60 dark:bg-amber-950/30">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white">
                  <Clock className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-display text-base font-bold text-amber-950 sm:text-lg dark:text-amber-100">
                      অ্যাডমিন অনুমোদনের অপেক্ষায় রয়েছে
                    </h1>
                    <span className="rounded-md bg-amber-200/90 px-2 py-0.5 text-[11px] font-bold text-amber-950 dark:bg-amber-900/70 dark:text-amber-200">
                      Pending Approval
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                    নিরাপত্তার স্বার্থে কেবল Transaction ID দিয়েই Paid ড্যাশবোর্ড আনলক হয় না। অ্যাডমিন আপনার ক্রয় ও Transaction ID যাচাই করে অনুমোদন দিলেই AI চ্যাট, লাইভ সাপোর্ট ও সকল কোর্স সুবিধা চালু হবে।
                  </p>
                </div>
              </div>
            )}

            {/* Submitted Info Grid */}
            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>জমাকৃত আবেদনের তথ্য</span>
              </div>
              <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">শিক্ষার্থীর নাম</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                    {user.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">ইমেইল</dt>
                  <dd className="mt-0.5 truncate font-semibold text-slate-900 dark:text-slate-100">
                    {user.email}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                    Order / Transaction ID
                  </dt>
                  <dd className="mt-0.5 font-mono font-bold text-teal-700 dark:text-teal-400">
                    {submittedOrderId}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">মোবাইল নম্বর</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                    {submittedPhone || 'দেওয়া হয়নি'}
                  </dd>
                </div>
              </dl>
            </div>

            {feedback && (
              <div
                className={`mt-4 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                  feedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                    : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-teal-700 disabled:opacity-60 sm:flex-none"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'চেক করা হচ্ছে...' : 'স্ট্যাটাস রিফ্রেশ করুন'}</span>
              </button>

              <button
                type="button"
                onClick={() => setResubmitOpen((prev) => !prev)}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <Send className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <span>{resubmitOpen ? 'ফর্ম লুকান' : 'সঠিক Transaction ID পুনরায় দিন'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSwitchToFree()}
                disabled={switchingFree}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>
                  {switchingFree
                    ? 'পরিবর্তন হচ্ছে...'
                    : 'Free Student প্ল্যানে যান (নিজস্ব API Key)'}
                </span>
              </button>
            </div>

            {/* Inline Resubmit Transaction ID Form */}
            {resubmitOpen && (
              <form
                onSubmit={(e) => void handleResubmit(e)}
                className="mt-5 space-y-3 rounded-xl border border-sky-200 bg-sky-50/60 p-4 dark:border-sky-800/60 dark:bg-sky-950/20"
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  সঠিক Order / Transaction ID পুনরায় জমা দিন
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="resubmit-order-id"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                    >
                      Order / Transaction ID *
                    </label>
                    <input
                      id="resubmit-order-id"
                      type="text"
                      required
                      minLength={4}
                      value={orderIdInput}
                      onChange={(e) => setOrderIdInput(e.target.value)}
                      placeholder="উদাহরণ: BKS9X4K2M1 বা ORD-1042"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="resubmit-phone"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                    >
                      ফোন নম্বর (ঐচ্ছিক)
                    </label>
                    <input
                      id="resubmit-phone"
                      type="text"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingResubmit}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-4 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{submittingResubmit ? 'জমা হচ্ছে...' : 'পুনরায় যাচাইয়ের জন্য পাঠান'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Official Contact Footer Note */}
            {(companyProfile?.contactPhone || companyProfile?.contactEmail) && (
              <div className="mt-5 border-t border-slate-200 pt-3 text-center text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                জরুরি প্রয়োজনে যোগাযোগ করুন:{' '}
                {companyProfile.contactPhone && (
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {companyProfile.contactPhone}
                  </span>
                )}
                {companyProfile.contactPhone && companyProfile.contactEmail && ' · '}
                {companyProfile.contactEmail && (
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {companyProfile.contactEmail}
                  </span>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
