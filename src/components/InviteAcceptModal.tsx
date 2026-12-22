import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { InvitationVerifyResponse, SupportStaffRole, User } from '../types';

interface InviteAcceptModalProps {
  token: string | null;
  onDismiss: () => void;
  onAccepted: (user: User) => Promise<void> | void;
}

function formatRoleDisplay(role: Exclude<SupportStaffRole, 'none'>): string {
  switch (role) {
    case 'super_admin':
      return 'Super Admin';
    case 'admin':
      return 'Admin';
    case 'support_officer':
      return 'Support Officer';
    case 'viewer':
      return 'Supervisor / Viewer (Read-Only)';
  }
}

export function InviteAcceptModal({
  token,
  onDismiss,
  onAccepted,
}: InviteAcceptModalProps) {
  const [loading, setLoading] = useState(true);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [preview, setPreview] = useState<InvitationVerifyResponse | null>(null);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    setVerifyError(null);
    setPreview(null);
    setPassword('');
    setConfirmPassword('');
    setAcceptedPolicy(false);
    setSubmitError(null);

    api
      .verifyInvitation(token)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setVerifyError(
            err instanceof Error ? err.message : 'Unable to verify this invitation link.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  if (!token) return null;

  const minPasswordLen = preview?.invitation.assignedRole === 'super_admin' ? 10 : 8;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!preview || !token) return;
    setSubmitError(null);

    if (password.length < minPasswordLen || password.length > 128) {
      setSubmitError(`Password must be between ${minPasswordLen} and 128 characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setSubmitError('Password and confirm password do not match.');
      return;
    }
    if (!acceptedPolicy) {
      setSubmitError('Please accept the security and confidentiality acknowledgement.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.acceptInvitation({
        token,
        password,
        confirmPassword,
        acceptedPolicy,
      });
      await onAccepted(res.user);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to accept invitation.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-accept-title"
        className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#111827]"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            <div>
              <h2
                id="invite-accept-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Staff &amp; Admin Invitation Onboarding
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {preview?.organization.companyName || 'Haidar Bhai 1 Digital Network'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            className="hb-btn-anim rounded-lg border border-rose-200/80 bg-rose-50/90 p-1.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
            aria-label="Close invitation screen"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[82vh] overflow-y-auto p-5">
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Verifying your one-time invitation link…
            </div>
          ) : verifyError || !preview ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-xs leading-relaxed text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-semibold">Invitation Link Unavailable</div>
                  <p className="mt-1">{verifyError || 'This invitation cannot be used.'}</p>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onDismiss}
                  className="hb-btn-anim rounded-lg bg-gradient-to-r from-slate-700 to-slate-800 px-4 py-2 text-xs font-medium text-white shadow-sm hover:from-slate-600 hover:to-slate-700"
                >
                  Return to Workspace
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {/* Invitation Metadata Summary */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {preview.organization.productName}
                  </span>
                  <span className="font-medium text-teal-700 dark:text-teal-400">
                    {formatRoleDisplay(preview.invitation.assignedRole)}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Full Name</div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {preview.invitation.fullName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Designation (পদবী)
                    </div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {preview.invitation.designation}
                    </div>
                  </div>
                  {preview.invitation.department && (
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Department / Area
                      </div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {preview.invitation.department}
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Invited By · Expires
                    </div>
                    <div className="font-medium text-slate-900 tabular-nums dark:text-slate-100">
                      {preview.invitation.invitedByName} ·{' '}
                      {new Date(preview.invitation.expiresAt).toLocaleString()}
                    </div>
                  </div>
                </div>

                {preview.invitation.shortNote && (
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    <span className="font-medium">Note:</span> {preview.invitation.shortNote}
                  </div>
                )}
              </div>

              {/* Read-Only Locked Email Field */}
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <Lock className="h-3.5 w-3.5 text-slate-400" />
                  <span>Official Email Address (Locked to Invitation)</span>
                </label>
                <input
                  type="email"
                  value={preview.invitation.email}
                  readOnly
                  disabled
                  className="w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300"
                />
              </div>

              {/* Password Fields */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Set Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={minPasswordLen}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={`At least ${minPasswordLen} characters`}
                      className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-9 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="hb-btn-anim absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-slate-200/70 bg-slate-100/90 p-1 text-slate-600 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Confirm Password
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={minPasswordLen}
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Terms / Security Acknowledgement */}
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={acceptedPolicy}
                  onChange={(e) => setAcceptedPolicy(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                />
                <span>
                  I accept the role of <strong>{preview.invitation.designation}</strong> and agree to
                  follow {preview.organization.companyName} security rules—never sharing invitation
                  links, credentials, or private student conversations.
                </span>
              </label>

              {submitError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onDismiss}
                  disabled={submitting}
                  className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/80 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50 whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{submitting ? 'Completing Setup…' : 'Accept Invitation'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
