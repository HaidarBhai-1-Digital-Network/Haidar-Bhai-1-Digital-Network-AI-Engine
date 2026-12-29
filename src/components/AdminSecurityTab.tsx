import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { copyWithToast } from '../lib/toast';
import type { AdminSecurityStatus, EmailDeliveryMode, User } from '../types';
import { CloudBackupCard } from './CloudBackupCard';

interface AdminSecurityTabProps {
  currentUser: User;
  isSuperAdmin: boolean;
  onNotice: (msg: string) => void;
  onError: (msg: string | null) => void;
}

export function AdminSecurityTab({
  currentUser,
  isSuperAdmin,
  onNotice,
  onError,
}: AdminSecurityTabProps) {
  const [status, setStatus] = useState<AdminSecurityStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showChangePasswords, setShowChangePasswords] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  // Gmail / SMTP Email OTP configuration state (Super Admin only)
  const [mailMode, setMailMode] = useState<EmailDeliveryMode>('gmail');
  const [gmailUser, setGmailUser] = useState('');
  const [gmailAppPassword, setGmailAppPassword] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [resendApiKey, setResendApiKey] = useState('');
  const [showMailSecret, setShowMailSecret] = useState(false);
  const [savingEmailSettings, setSavingEmailSettings] = useState(false);
  const [testEmailTarget, setTestEmailTarget] = useState(currentUser.email);
  const [testingEmail, setTestingEmail] = useState(false);

  // Master recovery key state (Super Admin only)
  const [recoveryMode, setRecoveryMode] = useState<'generate' | 'custom'>('generate');
  const [recoveryAdminPassword, setRecoveryAdminPassword] = useState('');
  const [customRecoveryCode, setCustomRecoveryCode] = useState('');
  const [savingRecovery, setSavingRecovery] = useState(false);
  const [generatedCodeOnce, setGeneratedCodeOnce] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const hydrateEmailForm = useCallback((data: AdminSecurityStatus) => {
    const s = data.emailSettings;
    if (!s) return;
    setMailMode(s.mode === 'none' ? 'gmail' : s.mode);
    setGmailUser(s.gmailUser || '');
    setSmtpHost(s.smtpHost || '');
    setSmtpPort(String(s.smtpPort || 587));
    setSmtpSecure(Boolean(s.smtpSecure));
    setSmtpUser(s.smtpUser || '');
    setFromEmail(s.fromEmail || '');
  }, []);

  const loadSecurityStatus = useCallback(async (isManual = false) => {
    if (!isSuperAdmin) return;
    setLoadingStatus(true);
    const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
    try {
      const [data] = await Promise.all([api.getAdminSecurityStatus(), minSpin]);
      setStatus(data);
      hydrateEmailForm(data);
      if (isManual) {
        onNotice('নিরাপত্তা স্ট্যাটাস রিফ্রেশ হয়েছে!');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'নিরাপত্তা তথ্য লোড করা যায়নি।');
    } finally {
      setLoadingStatus(false);
    }
  }, [hydrateEmailForm, isSuperAdmin, onError, onNotice]);

  useEffect(() => {
    void loadSecurityStatus();
  }, [loadSecurityStatus]);

  const minPasswordLen = isSuperAdmin ? 10 : 8;

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    onError(null);
    if (newPassword !== confirmNewPassword) {
      onError('নতুন পাসওয়ার্ড দুটি মেলেনি। অনুগ্রহ করে একই পাসওয়ার্ড দিন।');
      return;
    }
    setChangingPassword(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      onNotice('আপনার অ্যাকাউন্টের পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে।');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'পাসওয়ার্ড পরিবর্তন করা যায়নি।');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSaveEmailSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    onError(null);
    setSavingEmailSettings(true);
    try {
      const res = await api.updateAdminEmailSettings({
        mode: mailMode,
        gmailUser: mailMode === 'gmail' ? gmailUser.trim() : undefined,
        gmailAppPassword:
          mailMode === 'gmail' && gmailAppPassword.trim() ? gmailAppPassword.trim() : undefined,
        smtpHost: mailMode === 'smtp' ? smtpHost.trim() : undefined,
        smtpPort: mailMode === 'smtp' ? Number(smtpPort || 587) : undefined,
        smtpSecure: mailMode === 'smtp' ? smtpSecure : undefined,
        smtpUser: mailMode === 'smtp' ? smtpUser.trim() : undefined,
        smtpPass: mailMode === 'smtp' && smtpPass.trim() ? smtpPass.trim() : undefined,
        fromEmail: fromEmail.trim() || undefined,
        resendApiKey:
          mailMode === 'resend' && resendApiKey.trim() ? resendApiKey.trim() : undefined,
      });
      setGmailAppPassword('');
      setSmtpPass('');
      setResendApiKey('');
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              emailProvider: res.emailProvider,
              emailSettings: res.emailSettings,
            }
          : {
              emailProvider: res.emailProvider,
              emailSettings: res.emailSettings,
              recovery: {
                hasLocalRecoveryKey: false,
                hasEnvRecoveryKey: false,
                updatedAt: null,
                updatedBy: null,
              },
            }
      );
      onNotice(
        mailMode === 'none'
          ? 'ড্যাশবোর্ডের ইমেইল সেটিংস মুছে ফেলা হয়েছে।'
          : 'Gmail / ইমেইল OTP ডেলিভারি সেটিংস নিরাপদভাবে সংরক্ষণ করা হয়েছে! এখন নিচ থেকে একটি টেস্ট ইমেইল পাঠিয়ে যাচাই করুন।'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ইমেইল সেটিংস সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingEmailSettings(false);
    }
  };

  const handleTestEmail = async () => {
    if (!isSuperAdmin) return;
    onError(null);
    setTestingEmail(true);
    try {
      const res = await api.testAdminEmailSettings(testEmailTarget.trim() || currentUser.email);
      onNotice(res.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'টেস্ট ইমেইল পাঠানো যায়নি।');
    } finally {
      setTestingEmail(false);
    }
  };

  const handleSaveRecoveryKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    onError(null);
    setGeneratedCodeOnce(null);
    setCopiedCode(false);
    setSavingRecovery(true);
    try {
      const res = await api.setAdminRecoveryCode({
        currentPassword: recoveryAdminPassword,
        mode: recoveryMode,
        customCode: recoveryMode === 'custom' ? customRecoveryCode.trim() : undefined,
      });
      setRecoveryAdminPassword('');
      setCustomRecoveryCode('');
      if (res.recoveryCode) {
        setGeneratedCodeOnce(res.recoveryCode);
      }
      setStatus((prev) =>
        prev
          ? { ...prev, recovery: res.status }
          : {
              emailProvider: { configured: false, provider: 'none', senderSummary: '' },
              recovery: res.status,
            }
      );
      onNotice(
        recoveryMode === 'generate'
          ? 'নতুন অ্যাডমিন মাস্টার রিকভারি কোড তৈরি হয়েছে। অনুগ্রহ করে নিচে থেকে কোডটি কপি করে নিরাপদ জায়গায় সংরক্ষণ করুন।'
          : 'কাস্টম অ্যাডমিন মাস্টার রিকভারি কী সফলভাবে সংরক্ষণ করা হয়েছে।'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'রিকভারি কী সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingRecovery(false);
    }
  };

  const handleCopyCode = async () => {
    if (!generatedCodeOnce) return;
    const ok = await copyWithToast(generatedCodeOnce, 'রিকভারি কোড কপি হয়েছে!');
    if (ok) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const hasAnyRecoveryKey = Boolean(
    status?.recovery.hasLocalRecoveryKey || status?.recovery.hasEnvRecoveryKey
  );
  const hasSavedSecretForCurrentMode = Boolean(
    status?.emailSettings?.hasSavedSecret && status?.emailSettings?.mode === mailMode
  );

  return (
    <div className="space-y-5">
      {isSuperAdmin && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div
            className={`rounded-xl border p-3.5 ${
              status?.emailProvider.configured
                ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/60 dark:bg-emerald-950/25'
                : 'border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/25'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Mail className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                <span>Gmail / ইমেইল OTP রিসেট</span>
              </span>
              <button
                type="button"
                disabled={loadingStatus}
                onClick={() => void loadSecurityStatus(true)}
                className="text-slate-400 hover:text-slate-700 disabled:opacity-50 dark:hover:text-slate-200"
                title="Refresh security status"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <p className="mt-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
              {status?.emailProvider.configured ? (
                <span className="text-emerald-700 dark:text-emerald-400">
                  সক্রিয় · {status.emailProvider.senderSummary}
                </span>
              ) : (
                <span className="text-amber-800 dark:text-amber-300">
                  এখনো সেট করা হয়নি — নিচে Gmail App Password যুক্ত করুন
                </span>
              )}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
              সক্রিয় থাকলে অ্যাডমিন ও সকল স্টুডেন্ট জিমেইলে ৬-সংখ্যার OTP কোড নিয়ে পাসওয়ার্ড পরিবর্তন করতে পারবেন।
            </p>
          </div>

          <div
            className={`rounded-xl border p-3.5 ${
              hasAnyRecoveryKey
                ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/60 dark:bg-emerald-950/25'
                : 'border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/25'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
              {hasAnyRecoveryKey ? (
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              )}
              <span>অ্যাডমিন মাস্টার রিকভারি কী</span>
            </div>
            <p className="mt-1.5 text-xs font-medium">
              {hasAnyRecoveryKey ? (
                <span className="text-emerald-700 dark:text-emerald-400">
                  সংরক্ষিত ও সক্রিয়
                  {status?.recovery.hasLocalRecoveryKey && status?.recovery.hasEnvRecoveryKey
                    ? ' (ড্যাশবোর্ড + সার্ভার কী)'
                    : status?.recovery.hasLocalRecoveryKey
                      ? ' (ড্যাশবোর্ড ব্যাকআপ কী)'
                      : ' (সার্ভার এনভায়রনমেন্ট কী)'}
                </span>
              ) : (
                <span className="text-amber-800 dark:text-amber-300">
                  এখনো সেট করা হয়নি — লকআউট এড়াতে নিচে সেট করুন!
                </span>
              )}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
              {status?.recovery.updatedAt
                ? `সর্বশেষ আপডেট: ${new Date(status.recovery.updatedAt).toLocaleString()}${
                    status.recovery.updatedBy ? ` (${status.recovery.updatedBy})` : ''
                  }`
                : 'ইমেইল না থাকলেও এই রিকভারি কী দিয়ে সুপার অ্যাডমিন পাসওয়ার্ড রিসেট করা যাবে।'}
            </p>
          </div>
        </div>
      )}

      {isSuperAdmin && (
        <CloudBackupCard onNotice={onNotice} onError={onError} />
      )}

      {/* Super Admin Gmail / Email OTP Configuration Card */}
      {isSuperAdmin && (
        <div className="rounded-xl border border-teal-200/90 bg-teal-50/35 p-4 space-y-4 dark:border-teal-900/60 dark:bg-teal-950/15">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Mail className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>Gmail / ইমেইল OTP পাঠানোর সেটিংস</span>
              </h3>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                এখানে আপনার Gmail ও App Password একবার সেভ করলে ওয়েবসাইটের “পাসওয়ার্ড ভুলে গেছেন?” অপশন থেকে
                সবার জিমেইলে সরাসরি ৬-সংখ্যার OTP কোড যাবে।
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowMailSecret((p) => !p)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              {showMailSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{showMailSecret ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}</span>
            </button>
          </div>

          <form onSubmit={handleSaveEmailSettings} className="space-y-3.5">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'gmail', label: 'Gmail (App Password)' },
                  { id: 'smtp', label: 'Custom SMTP' },
                  { id: 'resend', label: 'Resend API' },
                  { id: 'none', label: 'বন্ধ / মুছুন' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMailMode(item.id)}
                  className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                    mailMode === item.id
                      ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {mailMode === 'gmail' && (
              <>
                <div className="rounded-lg border border-teal-200/80 bg-white/85 p-3 text-[11px] leading-relaxed text-slate-700 dark:border-teal-900/50 dark:bg-slate-900/60 dark:text-slate-300">
                  <strong className="text-teal-800 dark:text-teal-300">
                    Gmail App Password তৈরি করার সহজ নিয়ম (১ মিনিট):
                  </strong>
                  <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                    <li>
                      আপনার Google Account-এর Security সেটিংস থেকে <strong>2-Step Verification</strong> চালু করুন।
                    </li>
                    <li>
                      এরপর{' '}
                      <a
                        href="https://myaccount.google.com/apppasswords"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-teal-700 underline hover:no-underline dark:text-teal-300"
                      >
                        myaccount.google.com/apppasswords
                      </a>{' '}
                      লিঙ্কে গিয়ে যেকোনো নাম (যেমন <code>HB1 OTP</code>) লিখে ১৬-অক্ষরের App Password তৈরি করুন।
                    </li>
                    <li>
                      সেই ১৬-অক্ষরের কোডটি নিচে বসিয়ে <strong>সেটিংস সেভ করুন</strong> এবং <strong>টেস্ট ইমেইল</strong> পাঠিয়ে দেখুন।
                    </li>
                  </ol>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      আপনার Gmail ঠিকানা *
                    </label>
                    <input
                      type="email"
                      required
                      value={gmailUser}
                      onChange={(e) => setGmailUser(e.target.value)}
                      placeholder="example@gmail.com"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Gmail App Password (১৬ অক্ষর){' '}
                      {hasSavedSecretForCurrentMode ? '(সংরক্ষিত আছে)' : '*'}
                    </label>
                    <input
                      type={showMailSecret ? 'text' : 'password'}
                      required={!hasSavedSecretForCurrentMode}
                      value={gmailAppPassword}
                      onChange={(e) => setGmailAppPassword(e.target.value)}
                      placeholder={
                        hasSavedSecretForCurrentMode
                          ? 'পরিবর্তন না করলে খালি রাখুন'
                          : 'abcd efgh ijkl mnop'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </>
            )}

            {mailMode === 'smtp' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Host *
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.gmail.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Port *
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      max={65535}
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(e.target.value)}
                      placeholder="587"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={smtpSecure}
                        onChange={(e) => setSmtpSecure(e.target.checked)}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      />
                      <span>SSL (465)</span>
                    </label>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Username *
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    placeholder="user@domain.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Password {hasSavedSecretForCurrentMode ? '(সংরক্ষিত আছে)' : '*'}
                  </label>
                  <input
                    type={showMailSecret ? 'text' : 'password'}
                    required={!hasSavedSecretForCurrentMode}
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder={
                      hasSavedSecretForCurrentMode ? 'পরিবর্তন না করলে খালি রাখুন' : 'SMTP Password'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    From Email (ঐচ্ছিক)
                  </label>
                  <input
                    type="email"
                    value={fromEmail}
                    onChange={(e) => setFromEmail(e.target.value)}
                    placeholder="noreply@yourdomain.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            )}

            {mailMode === 'resend' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Resend API Key {hasSavedSecretForCurrentMode ? '(সংরক্ষিত আছে)' : '*'}
                  </label>
                  <input
                    type={showMailSecret ? 'text' : 'password'}
                    required={!hasSavedSecretForCurrentMode}
                    value={resendApiKey}
                    onChange={(e) => setResendApiKey(e.target.value)}
                    placeholder={
                      hasSavedSecretForCurrentMode ? 'পরিবর্তন না করলে খালি রাখুন' : 're_xxxxxxxxx'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    From Email (Verified Domain / onboarding@resend.dev)
                  </label>
                  <input
                    type="email"
                    value={fromEmail}
                    onChange={(e) => setFromEmail(e.target.value)}
                    placeholder="support@yourdomain.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={testEmailTarget}
                  onChange={(e) => setTestEmailTarget(e.target.value)}
                  placeholder="টেস্ট ইমেইল রিসিভার"
                  className="w-52 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={testingEmail || !status?.emailProvider.configured}
                  onClick={() => void handleTestEmail()}
                  className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200 dark:hover:bg-sky-900/60"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{testingEmail ? 'পাঠানো হচ্ছে…' : 'টেস্ট ইমেইল পাঠান'}</span>
                </button>
              </div>

              <button
                type="submit"
                disabled={savingEmailSettings}
                className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>
                  {savingEmailSettings
                    ? 'সেভ হচ্ছে…'
                    : mailMode === 'none'
                      ? 'কাস্টম মেইল সেটিংস মুছুন'
                      : 'সেটিংস সেভ করুন'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Change Password Card */}
      <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Lock className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <span>পাসওয়ার্ড পরিবর্তন করুন</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              লগইন থাকা অবস্থায় ({currentUser.email}) সরাসরি বর্তমান পাসওয়ার্ড যাচাই করে নতুন পাসওয়ার্ড
              সেট করুন।
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowChangePasswords((p) => !p)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {showChangePasswords ? (
              <>
                <EyeOff className="h-3.5 w-3.5" />
                <span>লুকান</span>
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" />
                <span>দেখুন</span>
              </>
            )}
          </button>
        </div>

        <form onSubmit={handleChangePassword} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              বর্তমান পাসওয়ার্ড
            </label>
            <input
              type={showChangePasswords ? 'text' : 'password'}
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="বর্তমান পাসওয়ার্ড"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              নতুন পাসওয়ার্ড (কমপক্ষে {minPasswordLen} অক্ষর)
            </label>
            <input
              type={showChangePasswords ? 'text' : 'password'}
              required
              minLength={minPasswordLen}
              maxLength={128}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={`কমপক্ষে ${minPasswordLen} অক্ষর`}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              নতুন পাসওয়ার্ড নিশ্চিত করুন
            </label>
            <input
              type={showChangePasswords ? 'text' : 'password'}
              required
              minLength={minPasswordLen}
              maxLength={128}
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="পুনরায় নতুন পাসওয়ার্ড"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="sm:col-span-3 flex justify-end pt-1">
            <button
              type="submit"
              disabled={changingPassword}
              className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{changingPassword ? 'আপডেট হচ্ছে…' : 'নতুন পাসওয়ার্ড সেভ করুন'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Super Admin Master Recovery Key Section */}
      {isSuperAdmin && (
        <div className="rounded-xl border border-amber-200/90 bg-amber-50/40 p-4 space-y-4 dark:border-amber-900/60 dark:bg-amber-950/15">
          <div>
            <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              <KeyRound className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span>জরুরি অ্যাডমিন মাস্টার রিকভারি কী (Backup Recovery Key)</span>
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              ভবিষ্যতে কখনো অ্যাডমিন পাসওয়ার্ড ভুলে গেলে এবং ইমেইল না পেলেও, এই গোপন মাস্টার রিকভারি
              কী ব্যবহার করে লগইন ফর্মের <strong>“পাসওয়ার্ড ভুলে গেছেন? → অ্যাডমিন রিকভারি কী”</strong>{' '}
              থেকে তাৎক্ষণিক অ্যাডমিন অ্যাকাউন্ট রিকভার করতে পারবেন।
            </p>
          </div>

          {generatedCodeOnce && (
            <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50 p-3.5 dark:border-emerald-700 dark:bg-emerald-950/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  আপনার নতুন মাস্টার রিকভারি কোড (নিরাপদ জায়গায় লিখে রাখুন — এটি আর দেখা যাবে না):
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedCode ? 'কপি হয়েছে' : 'কোড কপি করুন'}</span>
                </button>
              </div>
              <div className="mt-2 select-all rounded-lg border border-emerald-300 bg-white px-3 py-2 font-mono text-sm font-bold tracking-wider text-slate-900 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300">
                {generatedCodeOnce}
              </div>
            </div>
          )}

          <form onSubmit={handleSaveRecoveryKey} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setRecoveryMode('generate')}
                className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  recoveryMode === 'generate'
                    ? 'border-amber-500 bg-amber-600 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                অটো-জেনারেট সিকিউর কোড (সুপারিশকৃত)
              </button>
              <button
                type="button"
                onClick={() => setRecoveryMode('custom')}
                className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  recoveryMode === 'custom'
                    ? 'border-amber-500 bg-amber-600 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                নিজের গোপন রিকভারি কী লিখুন
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  বর্তমান অ্যাডমিন পাসওয়ার্ড (যাচাইয়ের জন্য) *
                </label>
                <input
                  type="password"
                  required
                  value={recoveryAdminPassword}
                  onChange={(e) => setRecoveryAdminPassword(e.target.value)}
                  placeholder="আপনার বর্তমান অ্যাডমিন পাসওয়ার্ড দিন"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              {recoveryMode === 'custom' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    কাস্টম মাস্টার রিকভারি কী (কমপক্ষে ১০ অক্ষর) *
                  </label>
                  <input
                    type="password"
                    required
                    minLength={10}
                    maxLength={128}
                    value={customRecoveryCode}
                    onChange={(e) => setCustomRecoveryCode(e.target.value)}
                    placeholder="কমপক্ষে ১০ অক্ষরের মনে রাখার মতো গোপন কী"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>রিকভারি কী পরিবর্তন করলে আগের ব্যাকআপ কী স্বয়ংক্রিয়ভাবে বাতিল হবে।</span>
              </span>
              <button
                type="submit"
                disabled={savingRecovery}
                className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-600 to-orange-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-amber-500 hover:to-orange-500 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>
                  {savingRecovery
                    ? 'প্রক্রিয়া চলছে…'
                    : recoveryMode === 'generate'
                      ? hasAnyRecoveryKey
                        ? 'নতুন রিকভারি কোড তৈরি করুন'
                        : 'রিকভারি কোড তৈরি করুন'
                      : 'কাস্টম রিকভারি কী সেভ করুন'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

