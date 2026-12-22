import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { PaidVerificationRequest, StudentTier, User } from '../types';

export type AuthModalMode =
  | 'login'
  | 'register-free'
  | 'register-paid'
  | 'bootstrap'
  | 'upgrade-paid'
  | 'forgot';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  needsAdminBootstrap: boolean;
  allowAdminBootstrap?: boolean;
  initialMode?: AuthModalMode;
  currentUser?: User | null;
  onSuccess: (user: User, latestPaidRequest?: PaidVerificationRequest | null) => void;
}

type AuthTab = 'login' | 'register' | 'bootstrap' | 'upgrade' | 'forgot';
type ForgotMethod = 'email' | 'master_key';
type EmailResetStep = 'email' | 'otp' | 'password';

export function AuthModal({
  open,
  onClose,
  needsAdminBootstrap,
  allowAdminBootstrap = false,
  initialMode = 'login',
  currentUser = null,
  onSuccess,
}: AuthModalProps) {
  const canShowAdminBootstrap = allowAdminBootstrap && needsAdminBootstrap;
  const [tab, setTab] = useState<AuthTab>('login');
  const [plan, setPlan] = useState<StudentTier>('free');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [orderId, setOrderId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot Password / Recovery state
  const [forgotMethod, setForgotMethod] = useState<ForgotMethod>('email');
  const [emailResetStep, setEmailResetStep] = useState<EmailResetStep>('email');
  const [resetCode, setResetCode] = useState('');
  const [verifiedResetToken, setVerifiedResetToken] = useState('');
  const [minResetPasswordLen, setMinResetPasswordLen] = useState(8);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldownSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldownSec]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setInfoMessage(null);
    setPassword('');
    setShowPassword(false);
    setEmailResetStep('email');
    setResetCode('');
    setVerifiedResetToken('');
    setMinResetPasswordLen(8);
    setResendCooldownSec(0);
    setResendingOtp(false);
    setRecoveryKey('');
    setNewPassword('');
    setConfirmNewPassword('');
    setForgotMethod('email');

    if (initialMode === 'upgrade-paid' && currentUser) {
      setTab('upgrade');
      return;
    }
    if (initialMode === 'forgot') {
      setTab('forgot');
      return;
    }
    if (canShowAdminBootstrap && initialMode === 'bootstrap') {
      setTab('bootstrap');
      return;
    }
    if (initialMode === 'register-paid') {
      setTab('register');
      setPlan('paid');
      return;
    }
    if (initialMode === 'register-free') {
      setTab('register');
      setPlan('free');
      return;
    }
    if (canShowAdminBootstrap) {
      setTab('bootstrap');
    } else {
      setTab('login');
    }
  }, [open, canShowAdminBootstrap, initialMode, currentUser]);

  if (!open) return null;

  const handleResendOtp = async () => {
    if (!email.trim() || resendCooldownSec > 0 || resendingOtp) return;
    setError(null);
    setInfoMessage(null);
    setResendingOtp(true);
    try {
      const res = await api.forgotPassword(email.trim());
      setResetCode('');
      setResendCooldownSec(45);
      setInfoMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'নতুন OTP কোড পাঠানো যায়নি।');
    } finally {
      setResendingOtp(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (tab === 'forgot') {
      setSubmitting(true);
      try {
        if (forgotMethod === 'email') {
          if (emailResetStep === 'email') {
            const res = await api.forgotPassword(email.trim());
            setEmailResetStep('otp');
            setResendCooldownSec(45);
            setInfoMessage(res.message);
            return;
          }
          if (emailResetStep === 'otp') {
            const res = await api.verifyResetOtp({
              email: email.trim(),
              code: resetCode.trim(),
            });
            setVerifiedResetToken(res.resetToken);
            setMinResetPasswordLen(res.minPasswordLength || 8);
            setEmailResetStep('password');
            setNewPassword('');
            setConfirmNewPassword('');
            setInfoMessage(res.message);
            return;
          }
          if (newPassword !== confirmNewPassword) {
            setError('নতুন পাসওয়ার্ড দুটি মেলেনি। অনুগ্রহ করে একই পাসওয়ার্ড লিখুন।');
            return;
          }
          const res = await api.resetPassword({
            email: email.trim(),
            resetToken: verifiedResetToken || undefined,
            code: !verifiedResetToken ? resetCode.trim() : undefined,
            newPassword,
          });
          onSuccess(res.user);
          onClose();
          return;
        } else {
          if (newPassword !== confirmNewPassword) {
            setError('নতুন পাসওয়ার্ড দুটি মেলেনি। অনুগ্রহ করে একই পাসওয়ার্ড লিখুন।');
            return;
          }
          const res = await api.adminRecoveryReset({
            email: email.trim(),
            recoveryKey: recoveryKey.trim(),
            newPassword,
          });
          onSuccess(res.user);
          onClose();
          return;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'পাসওয়ার্ড রিসেট করা যায়নি।');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      let result: {
        user: User;
        pendingApproval?: boolean;
        latestPaidRequest?: PaidVerificationRequest | null;
        message?: string;
      };
      if (tab === 'upgrade') {
        result = await api.verifyPaid({
          orderId: orderId.trim(),
          phone: phone.trim() || undefined,
        });
      } else if (tab === 'bootstrap' && canShowAdminBootstrap) {
        result = await api.bootstrapAdmin({ name, email, password });
      } else if (tab === 'register') {
        result = await api.register({
          name,
          email,
          password,
          plan,
          orderId: plan === 'paid' ? orderId.trim() || undefined : undefined,
          phone: phone.trim() || undefined,
        });
      } else {
        result = await api.login({ email, password });
      }
      onSuccess(result.user, result.latestPaidRequest ?? null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2
            id="auth-modal-title"
            className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
          >
            {tab === 'upgrade'
              ? 'Paid Student Verification'
              : tab === 'forgot'
                ? 'পাসওয়ার্ড রিসেট ও অ্যাকাউন্ট রিকভারি'
                : 'Account Access'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="hb-btn-anim rounded-lg border border-rose-200/80 bg-rose-50/90 p-1.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[85dvh] overflow-y-auto p-5">
          {tab !== 'upgrade' && tab !== 'forgot' && (
            <div className="mb-5 flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`hb-btn-anim flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap ${
                  tab === 'login'
                    ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                    : 'bg-white/75 text-slate-700 hover:bg-white hover:text-slate-900 dark:bg-slate-800/55 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`hb-btn-anim flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap ${
                  tab === 'register'
                    ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                    : 'bg-white/75 text-slate-700 hover:bg-white hover:text-slate-900 dark:bg-slate-800/55 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                Register
              </button>
              {canShowAdminBootstrap && (
                <button
                  type="button"
                  onClick={() => {
                    setTab('bootstrap');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className={`hb-btn-anim flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap ${
                    tab === 'bootstrap'
                      ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                      : 'bg-white/75 text-slate-700 hover:bg-white hover:text-slate-900 dark:bg-slate-800/55 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  Admin Setup
                </button>
              )}
            </div>
          )}

          {tab === 'forgot' && (
            <div className="mb-4 space-y-3">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError(null);
                  setInfoMessage(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>লগইন পেজে ফিরে যান</span>
              </button>

              <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => {
                    setForgotMethod('email');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className={`hb-btn-anim inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium transition-all ${
                    forgotMethod === 'email'
                      ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>ইমেইল কোড (OTP)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForgotMethod('master_key');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className={`hb-btn-anim inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium transition-all ${
                    forgotMethod === 'master_key'
                      ? 'bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>অ্যাডমিন রিকভারি কী</span>
                </button>
              </div>

              {forgotMethod === 'email' ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-1.5 text-center text-[10.5px] font-semibold">
                    <div
                      className={`rounded-md border px-2 py-1.5 ${
                        emailResetStep === 'email'
                          ? 'border-teal-500 bg-teal-600 text-white'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      }`}
                    >
                      ১. ইমেইল
                    </div>
                    <div
                      className={`rounded-md border px-2 py-1.5 ${
                        emailResetStep === 'otp'
                          ? 'border-teal-500 bg-teal-600 text-white'
                          : emailResetStep === 'password'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      ২. Gmail OTP
                    </div>
                    <div
                      className={`rounded-md border px-2 py-1.5 ${
                        emailResetStep === 'password'
                          ? 'border-teal-500 bg-teal-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      ৩. নতুন পাসওয়ার্ড
                    </div>
                  </div>
                  <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-2.5 text-[11px] leading-relaxed text-teal-950 dark:border-teal-900/60 dark:bg-teal-950/30 dark:text-teal-200">
                    {emailResetStep === 'email'
                      ? 'আপনার নিবন্ধিত Gmail / ইমেইল ঠিকানা লিখুন। ইনবক্সে ৬-সংখ্যার একটি OTP কোড পাঠানো হবে।'
                      : emailResetStep === 'otp'
                        ? 'আপনার জিমেইল ইনবক্স (বা Spam ফোল্ডার) থেকে ৬-সংখ্যার OTP কোডটি নিচে লিখে যাচাই করুন।'
                        : 'OTP সফলভাবে যাচাই হয়েছে! এখন আপনার অ্যাকাউন্টের জন্য নতুন পাসওয়ার্ড সেট করুন।'}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-amber-200 bg-amber-50/75 p-2.5 text-[11px] leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <strong>সুপার অ্যাডমিন জরুরি রিকভারি:</strong> ইমেইল সার্ভিস বন্ধ থাকলেও অ্যাডমিন প্যানেলের{' '}
                  <strong>পাসওয়ার্ড ও নিরাপত্তা</strong> ট্যাবে সেট করা বা সার্ভারের মাস্টার রিকভারি কী দিয়ে
                  নতুন পাসওয়ার্ড সেট করতে পারবেন।
                </div>
              )}
            </div>
          )}

          {tab === 'bootstrap' && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-teal-200 bg-teal-50/70 p-3 text-xs leading-relaxed text-teal-900 dark:border-teal-900/60 dark:bg-teal-950/30 dark:text-teal-200">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
              <span>
                No administrator exists yet. Create the first administrator account with your own
                credentials. This setup closes permanently once created.
              </span>
            </div>
          )}

          {tab === 'upgrade' && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/75 p-3 text-xs leading-relaxed text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <span>
                আপনি বর্তমানে <strong>Free Student</strong> প্ল্যানে আছেন। আপনার সঠিক Order / Transaction ID
                জমা দিলে অ্যাডমিন যাচাই করে অনুমোদন দেওয়ার সাথে সাথে আপনার <strong>Paid Student</strong>{' '}
                সুবিধা ও ২৪/৭ ব্যাকআপ চালু হবে।
              </span>
            </div>
          )}

          {tab === 'register' && (
            <div className="mb-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPlan('free');
                    setError(null);
                  }}
                  className={`hb-btn-anim flex flex-col items-start rounded-xl border p-2.5 text-left transition-all ${
                    plan === 'free'
                      ? 'border-amber-500 bg-amber-50/90 text-amber-950 ring-2 ring-amber-400/35 dark:border-amber-500 dark:bg-amber-950/40 dark:text-amber-100'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                    <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Free Student</span>
                  </span>
                  <span className="mt-0.5 text-[10.5px] leading-snug opacity-80">
                    নাম ও ইমেইল (নিজস্ব API Key লাগবে)
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPlan('paid');
                    setError(null);
                  }}
                  className={`hb-btn-anim flex flex-col items-start rounded-xl border p-2.5 text-left transition-all ${
                    plan === 'paid'
                      ? 'border-emerald-500 bg-emerald-50/90 text-emerald-950 ring-2 ring-emerald-400/35 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-100'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Paid Student</span>
                  </span>
                  <span className="mt-0.5 text-[10.5px] leading-snug opacity-80">
                    কোর্স ক্রেতা (অ্যাডমিন অনুমোদন সাপেক্ষে)
                  </span>
                </button>
              </div>

              {plan === 'free' ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <strong>ফ্রি স্টুডেন্ট নিয়ম:</strong> বিনামূল্যে রেজিস্ট্রেশন করার পর AI চ্যাট, ভয়েস বা ছবি
                  ব্যবহারের আগে ড্যাশবোর্ডের <strong>API Keys (5 + 5)</strong> থেকে নিজের API Key যুক্ত করতে
                  হবে।
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 p-2.5 text-[11px] leading-relaxed text-teal-950 dark:border-teal-900/60 dark:bg-teal-950/30 dark:text-teal-200">
                  <span>
                    <strong>অ্যাডমিন যাচাই ও অনুমোদন নিয়ম:</strong> কোর্স বা সফটওয়্যার কেনার Email ও Order /
                    Transaction ID দিয়ে আবেদন করুন। অ্যাডমিন আপনার Transaction ID যাচাই করে অনুমোদন না দেওয়া
                    পর্যন্ত কোনো পেইড অ্যাক্সেস বা সাপোর্ট চালু হবে না।
                  </span>
                  <a
                    href="https://haidarbhai1digitalnetwork.netlify.app/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-teal-700 underline hover:no-underline dark:text-teal-300"
                  >
                    <span>এখনো কোর্স না কিনলে ওয়েবসাইট থেকে কিনুন</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{infoMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {(tab === 'register' || tab === 'bootstrap') && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {tab !== 'upgrade' && !(tab === 'forgot' && forgotMethod === 'email' && emailResetStep !== 'email') && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {tab === 'forgot' && forgotMethod === 'master_key'
                    ? 'Admin Email Address'
                    : 'Email Address (Gmail / Email)'}
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@gmail.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {tab === 'forgot' && forgotMethod === 'email' && emailResetStep === 'otp' && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/70">
                  <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                    ইমেইল: {email}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailResetStep('email');
                      setResetCode('');
                      setError(null);
                      setInfoMessage(null);
                    }}
                    className="text-[11px] font-semibold text-teal-700 hover:underline dark:text-teal-400"
                  >
                    ইমেইল বদলান
                  </button>
                </div>

                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    ৬-সংখ্যার Gmail OTP কোড
                  </label>
                  <button
                    type="button"
                    disabled={resendCooldownSec > 0 || resendingOtp}
                    onClick={() => void handleResendOtp()}
                    className="text-[11px] font-medium text-teal-700 hover:underline disabled:cursor-not-allowed disabled:opacity-55 dark:text-teal-400"
                  >
                    {resendingOtp
                      ? 'পাঠানো হচ্ছে…'
                      : resendCooldownSec > 0
                        ? `পুনরায় পাঠান (${resendCooldownSec}s)`
                        : 'পুনরায় OTP পাঠান'}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  autoFocus
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center font-mono text-base font-bold tracking-[0.35em] text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {tab === 'forgot' && forgotMethod === 'email' && emailResetStep === 'password' && (
              <>
                <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                  <span className="truncate font-medium">যাচাইকৃত: {email}</span>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      নতুন পাসওয়ার্ড (কমপক্ষে {minResetPasswordLen} অক্ষর)
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400"
                    >
                      {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{showPassword ? 'লুকান' : 'দেখুন'}</span>
                    </button>
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    minLength={minResetPasswordLen}
                    maxLength={128}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={`কমপক্ষে ${minResetPasswordLen} অক্ষরের নতুন পাসওয়ার্ড`}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    নতুন পাসওয়ার্ড নিশ্চিত করুন
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={minResetPasswordLen}
                    maxLength={128}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="পুনরায় নতুন পাসওয়ার্ড লিখুন"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </>
            )}

            {tab === 'forgot' && forgotMethod === 'master_key' && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    অ্যাডমিন মাস্টার রিকভারি কী
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={10}
                      maxLength={200}
                      value={recoveryKey}
                      onChange={(e) => setRecoveryKey(e.target.value)}
                      placeholder="HB1-XXXX-XXXX-XXXX-XXXX অথবা সার্ভার রিকভারি কী"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 pr-9 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 dark:text-slate-400"
                      aria-label={showPassword ? 'Hide recovery key' : 'Show recovery key'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    নতুন অ্যাডমিন পাসওয়ার্ড (কমপক্ষে ১০ অক্ষর)
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    maxLength={128}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="কমপক্ষে ১০ অক্ষরের শক্তিশালী পাসওয়ার্ড"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    নতুন পাসওয়ার্ড নিশ্চিত করুন
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    maxLength={128}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="পুনরায় নতুন পাসওয়ার্ড লিখুন"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </>
            )}

            {((tab === 'register' && plan === 'paid') || tab === 'upgrade') && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Order / Transaction ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={orderId}
                    onChange={(e) => setOrderId(e.target.value)}
                    placeholder="e.g. ORD-1024 / TrxID"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Phone / WhatsApp
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01XXXXXXXXX"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            )}

            {tab !== 'upgrade' && tab !== 'forgot' && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  {tab === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setTab('forgot');
                        setError(null);
                        setInfoMessage(null);
                      }}
                      className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
                    >
                      পাসওয়ার্ড ভুলে গেছেন?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={tab === 'bootstrap' ? 10 : 8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      tab === 'bootstrap'
                        ? 'Minimum 10 characters'
                        : tab === 'register'
                          ? 'Minimum 8 characters'
                          : 'Enter your password'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 pr-9 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 dark:text-slate-400"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="hb-btn-anim mt-2 w-full rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-all hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
            >
              {submitting
                ? 'Please wait…'
                : tab === 'forgot'
                  ? forgotMethod === 'email'
                    ? emailResetStep === 'email'
                      ? 'জিমেইলে ৬-সংখ্যার OTP পাঠান'
                      : emailResetStep === 'otp'
                        ? 'OTP যাচাই করুন'
                        : 'নতুন পাসওয়ার্ড সেভ ও লগইন করুন'
                    : 'রিকভারি কী দিয়ে পাসওয়ার্ড রিসেট করুন'
                  : tab === 'upgrade'
                    ? 'Order ID অ্যাডমিন যাচাইয়ে পাঠান'
                    : tab === 'bootstrap'
                      ? 'Create Administrator Account'
                      : tab === 'register'
                        ? plan === 'paid'
                          ? 'Paid অ্যাকাউন্টের আবেদন জমা দিন'
                          : 'Create Free Student Account'
                        : 'Sign In'}
            </button>

            {tab === 'forgot' && forgotMethod === 'email' && emailResetStep === 'email' && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    if (!email.trim()) {
                      setError('আগে আপনার ইমেইল ঠিকানা লিখুন।');
                      return;
                    }
                    setEmailResetStep('otp');
                    setError(null);
                  }}
                  className="text-[11px] font-medium text-slate-600 hover:text-teal-700 hover:underline dark:text-slate-400 dark:hover:text-teal-300"
                >
                  ইতিমধ্যে ৬-সংখ্যার কোড পেয়েছেন? এখানে ক্লিক করুন
                </button>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
