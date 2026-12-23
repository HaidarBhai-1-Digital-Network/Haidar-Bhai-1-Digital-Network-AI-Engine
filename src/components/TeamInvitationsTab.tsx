import {
  AlertTriangle,
  Ban,
  Check,
  Copy,
  KeyRound,
  Mail,
  Pencil,
  RefreshCw,
  RotateCcw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError, api } from '../lib/api';
import { copyWithToast, toast } from '../lib/toast';
import type {
  EmailProviderStatus,
  InvitationStatus,
  StaffInvitation,
  SupportStaffRole,
  User,
} from '../types';

interface TeamInvitationsTabProps {
  currentUser: User;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onTeamChanged?: () => void;
}

const ROLE_LABELS: Record<Exclude<SupportStaffRole, 'none'>, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  support_officer: 'Support Officer',
  viewer: 'Supervisor / Viewer',
};

const INVITATION_STATUS_STYLES: Record<InvitationStatus, string> = {
  PENDING: 'text-amber-700 dark:text-amber-300',
  ACCEPTED: 'text-emerald-700 dark:text-emerald-400',
  EXPIRED: 'text-slate-500 dark:text-slate-400',
  CANCELLED: 'text-slate-500 dark:text-slate-400',
  RESEND_REQUIRED: 'text-red-700 dark:text-red-400',
  DEACTIVATED: 'text-red-700 dark:text-red-400',
};

function formatDateCompact(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TeamInvitationsTab({
  currentUser,
  onNotice,
  onError,
  onTeamChanged,
}: TeamInvitationsTabProps) {
  const isSuperAdmin = currentUser.role === 'admin' || currentUser.supportRole === 'super_admin';

  const [loading, setLoading] = useState(true);
  const [invitations, setInvitations] = useState<StaffInvitation[]>([]);
  const [staffUsers, setStaffUsers] = useState<User[]>([]);
  const [emailStatus, setEmailStatus] = useState<EmailProviderStatus>({
    configured: false,
    provider: 'none',
    senderSummary: 'Not configured',
  });
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add Admin / Support Officer modal state
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [designation, setDesignation] = useState('');
  const [assignedRole, setAssignedRole] =
    useState<Exclude<SupportStaffRole, 'none'>>('support_officer');
  const [department, setDepartment] = useState('');
  const [shortNote, setShortNote] = useState('');
  const [expiryHours, setExpiryHours] = useState(48);
  const [canResumeAi, setCanResumeAi] = useState(true);
  const [canManageInvitations, setCanManageInvitations] = useState(true);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    type: 'user' | 'invitation';
    message: string;
    existingUser?: User;
  } | null>(null);

  // One-time manual link reveal modal (Super Admin only)
  const [manualLinkInfo, setManualLinkInfo] = useState<{
    email: string;
    fullName: string;
    url: string;
  } | null>(null);
  const [copiedManualLink, setCopiedManualLink] = useState(false);

  // Edit member modal state
  const [editingMember, setEditingMember] = useState<User | null>(null);
  const [editDesignation, setEditDesignation] = useState('');
  const [editDepartment, setEditDepartment] = useState('');
  const [editSupportRole, setEditSupportRole] = useState<SupportStaffRole>('support_officer');
  const [editCanResumeAi, setEditCanResumeAi] = useState(true);
  const [editCanManageInvitations, setEditCanManageInvitations] = useState(false);

  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const loadData = useCallback(async (isManual = false) => {
    setLoading(true);
    const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
    try {
      const [res] = await Promise.all([api.listInvitations(), minSpin]);
      setInvitations(res.invitations);
      setStaffUsers(res.staffUsers);
      setEmailStatus(res.emailProviderStatus);
      if (isManual) {
        toast.success(
          `টিম তালিকা রিফ্রেশ হয়েছে (${res.staffUsers.length} জন সদস্য, ${res.invitations.length}টি ইনভাইট)।`
        );
      }
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : 'Failed to load team and invitations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const counts = useMemo(() => {
    const activeMembers = staffUsers.filter((u) => u.isActive).length;
    const pendingInvites = invitations.filter((i) => i.status === 'PENDING').length;
    const resendRequired = invitations.filter((i) => i.status === 'RESEND_REQUIRED').length;
    const deactivated = staffUsers.filter((u) => !u.isActive).length;
    return { activeMembers, pendingInvites, resendRequired, deactivated };
  }, [invitations, staffUsers]);

  const resetInviteForm = () => {
    setFullName('');
    setEmail('');
    setDesignation('');
    setAssignedRole('support_officer');
    setDepartment('');
    setShortNote('');
    setExpiryHours(48);
    setCanResumeAi(true);
    setCanManageInvitations(true);
    setDuplicatePrompt(null);
  };

  const submitInvitation = async (options?: {
    overrideExisting?: boolean;
    confirmExistingUserReonboard?: boolean;
  }) => {
    setSendingInvite(true);
    setDuplicatePrompt(null);
    try {
      const res = await api.createInvitation({
        fullName: fullName.trim(),
        email: email.trim(),
        designation: designation.trim(),
        assignedRole,
        department: department.trim() || undefined,
        shortNote: shortNote.trim() || undefined,
        expiryHours,
        canResumeAi: assignedRole === 'viewer' ? false : canResumeAi,
        canManageInvitations: assignedRole === 'admin' ? canManageInvitations : false,
        overrideExisting: options?.overrideExisting,
        confirmExistingUserReonboard: options?.confirmExistingUserReonboard,
      });

      setInviteModalOpen(false);
      resetInviteForm();
      await loadData();
      onTeamChanged?.();

      if (res.emailSent) {
        onNotice(`Invitation email sent to ${res.invitation.email}.`);
      } else {
        onNotice(
          `Invitation saved for ${res.invitation.email} as RESEND_REQUIRED (mail provider unavailable).`
        );
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (err.data?.duplicateUser) {
          setDuplicatePrompt({
            type: 'user',
            message: err.message,
            existingUser: err.data.existingUser,
          });
          return;
        }
        if (err.data?.duplicateInvitation) {
          setDuplicatePrompt({
            type: 'invitation',
            message: err.message,
          });
          return;
        }
      }
      onError(err instanceof Error ? err.message : 'Failed to create invitation.');
    } finally {
      setSendingInvite(false);
    }
  };

  const handleInviteFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitInvitation();
  };

  const handleResend = async (inv: StaffInvitation) => {
    setBusyId(inv.id);
    try {
      const res = await api.resendInvitation(inv.id);
      await loadData();
      if (res.emailSent) {
        onNotice(`Fresh invitation email sent to ${inv.email} (previous link invalidated).`);
      } else {
        onNotice(
          `Previous link invalidated. Delivery still unavailable — status remains RESEND_REQUIRED.`
        );
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to resend invitation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateManualLink = async (inv: StaffInvitation) => {
    setBusyId(inv.id);
    setCopiedManualLink(false);
    try {
      const res = await api.generateManualInviteLink(inv.id);
      setManualLinkInfo({
        email: inv.email,
        fullName: inv.fullName,
        url: res.oneTimeInviteUrl,
      });
      await loadData();
      onNotice(`Generated fresh one-time onboarding link for ${inv.email}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to generate manual link.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (inv: StaffInvitation) => {
    setBusyId(inv.id);
    try {
      await api.cancelInvitation(inv.id);
      await loadData();
      onNotice(`Cancelled invitation for ${inv.email}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to cancel invitation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteInvitation = async (inv: StaffInvitation) => {
    setBusyId(inv.id);
    try {
      await api.deleteInvitation(inv.id);
      await loadData();
      onTeamChanged?.();
      onNotice(`Removed invitation record for ${inv.email}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to remove invitation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveStaffAccess = async (u: User) => {
    setBusyId(u.id);
    try {
      await api.updateStaffMember(u.id, {
        supportRole: 'none',
        canManageInvitations: false,
      });
      await loadData();
      onTeamChanged?.();
      onNotice(`Removed ${u.name} from support & admin team.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to remove team member.');
    } finally {
      setBusyId(null);
    }
  };

  const openEditMember = (u: User) => {
    setEditingMember(u);
    setEditDesignation(u.designation || '');
    setEditDepartment(u.department || '');
    setEditSupportRole(u.supportRole || 'support_officer');
    setEditCanResumeAi(u.canResumeAi !== false);
    setEditCanManageInvitations(Boolean(u.canManageInvitations));
  };

  const handleSaveMemberEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    setBusyId(editingMember.id);
    try {
      if (isSuperAdmin && editSupportRole === 'super_admin') {
        await api.updateUser(editingMember.id, {
          role: 'admin',
          designation: editDesignation.trim(),
          department: editDepartment.trim(),
          canResumeAi: true,
          canManageInvitations: true,
        });
      } else {
        await api.updateStaffMember(editingMember.id, {
          supportRole: editSupportRole,
          designation: editDesignation.trim(),
          department: editDepartment.trim(),
          canResumeAi: editSupportRole === 'viewer' ? false : editCanResumeAi,
          canManageInvitations:
            editSupportRole === 'admin' ? editCanManageInvitations : false,
        });
      }
      setEditingMember(null);
      await loadData();
      onTeamChanged?.();
      onNotice(`Updated team member profile for ${editingMember.name}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update team member.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleMemberActive = async (u: User) => {
    setBusyId(u.id);
    try {
      await api.updateStaffMember(u.id, { isActive: !u.isActive });
      await loadData();
      onTeamChanged?.();
      onNotice(
        u.isActive
          ? `${u.name} deactivated and active sessions revoked.`
          : `${u.name} reactivated.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update member status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header & KPI Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Team Members &amp; Role-Based Onboarding Invitations
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Invite admins and student support officers with designation tracking, expiry controls,
            and single-use secret links.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData(true)}
            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/90 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetInviteForm();
              setInviteModalOpen(true);
            }}
            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 whitespace-nowrap"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Add Admin / Support Officer</span>
          </button>
        </div>
      </div>

      {/* Compact Metric Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Active Team Members', val: counts.activeMembers },
          { label: 'Pending Invitations', val: counts.pendingInvites },
          { label: 'Resend Required', val: counts.resendRequired },
          { label: 'Deactivated Members', val: counts.deactivated },
        ].map((item, idx) => (
          <div
            key={item.label}
            className={`hb-card-anim hb-stagger-${Math.min(idx + 1, 8)} rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900/40`}
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {item.label}
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {item.val}
            </div>
          </div>
        ))}
      </div>

      {/* Email Provider Status Notice */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
          emailStatus.configured
            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
            : 'border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200'
        }`}
      >
        <div className="flex items-center gap-2">
          <Mail className="h-4 w-4 shrink-0" />
          <span>
            {emailStatus.configured
              ? `Transactional email active (${emailStatus.provider.toUpperCase()}) · Sender: ${emailStatus.senderSummary}`
              : 'SMTP / Resend email provider is not configured in server environment. Failed email deliveries stay marked RESEND_REQUIRED; Super Admin can issue a one-time onboarding link manually.'}
          </span>
        </div>
      </div>

      {/* Invitations History & Status Table */}
      <div className="space-y-2">
        <h4 className="font-display text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Invitation Lifecycle ({invitations.length})
        </h4>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Invitee</th>
                <th className="px-4 py-2.5 font-medium">Designation &amp; Role</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Invited By</th>
                <th className="px-4 py-2.5 font-medium">Timestamps</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {invitations.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                  >
                    {loading ? 'Loading invitations…' : 'No invitations sent yet.'}
                  </td>
                </tr>
              ) : (
                invitations.map((inv) => {
                  const canMutateThis =
                    isSuperAdmin ||
                    (inv.assignedRole !== 'super_admin' && inv.assignedRole !== 'admin');
                  const canResendOrCancel =
                    canMutateThis &&
                    inv.status !== 'ACCEPTED' &&
                    inv.status !== 'DEACTIVATED' &&
                    inv.status !== 'CANCELLED';

                  return (
                    <tr key={inv.id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {inv.fullName}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">{inv.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {inv.designation}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {ROLE_LABELS[inv.assignedRole]}
                          {inv.department ? ` · ${inv.department}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className={`font-semibold ${INVITATION_STATUS_STYLES[inv.status]}`}>
                          {inv.status}
                        </div>
                        {inv.deliveryError && inv.status === 'RESEND_REQUIRED' && (
                          <div className="mt-0.5 max-w-[210px] text-[11px] text-slate-500 dark:text-slate-400">
                            {inv.deliveryError}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        <div>{inv.invitedByName}</div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500">
                          {inv.invitedByEmail}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-500 tabular-nums dark:text-slate-400 space-y-0.5">
                        <div>Sent: {formatDateCompact(inv.createdAt)}</div>
                        <div>Expires: {formatDateCompact(inv.expiresAt)}</div>
                        {inv.acceptedAt && <div>Accepted: {formatDateCompact(inv.acceptedAt)}</div>}
                        {inv.acceptedUserLastActiveAt && (
                          <div>Active: {formatDateCompact(inv.acceptedUserLastActiveAt)}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {canResendOrCancel && (
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => void handleResend(inv)}
                              className="hb-btn-anim inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50/90 px-2 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/60 whitespace-nowrap"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Resend</span>
                            </button>
                          )}
                          {isSuperAdmin &&
                            inv.status !== 'ACCEPTED' &&
                            inv.status !== 'DEACTIVATED' &&
                            inv.status !== 'CANCELLED' && (
                              <button
                                type="button"
                                disabled={busyId === inv.id}
                                onClick={() => void handleGenerateManualLink(inv)}
                                className="hb-btn-anim inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50/90 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 whitespace-nowrap"
                                title="Generate a fresh single-use link (Super Admin only)"
                              >
                                <KeyRound className="h-3 w-3" />
                                <span>One-Time Link</span>
                              </button>
                            )}
                          {canResendOrCancel && (
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => void handleCancel(inv)}
                              className="hb-btn-anim inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50/90 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60 whitespace-nowrap"
                            >
                              <Ban className="h-3 w-3" />
                              <span>Cancel</span>
                            </button>
                          )}
                          {canMutateThis && (
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => void handleDeleteInvitation(inv)}
                              className="hb-btn-anim inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50/90 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60 whitespace-nowrap"
                              title="Remove invitation"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Active & Deactivated Staff Directory */}
      <div className="space-y-2">
        <h4 className="font-display text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Support &amp; Admin Team Directory ({staffUsers.length})
        </h4>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Member</th>
                <th className="px-4 py-2.5 font-medium">Designation &amp; Department</th>
                <th className="px-4 py-2.5 font-medium">Role &amp; Permissions</th>
                <th className="px-4 py-2.5 font-medium">Status &amp; Last Active</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {staffUsers.map((u) => {
                const effectiveRole = (
                  u.role === 'admin' ? 'super_admin' : u.supportRole || 'none'
                ) as SupportStaffRole;
                const canManageTarget =
                  isSuperAdmin ||
                  (effectiveRole !== 'super_admin' && effectiveRole !== 'admin');

                return (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {u.name}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {u.designation || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {u.department || 'General Support'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {effectiveRole === 'none'
                          ? 'Removed from Support'
                          : ROLE_LABELS[effectiveRole]}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {effectiveRole === 'viewer'
                          ? 'Read-only'
                          : `Resume AI: ${u.canResumeAi !== false ? 'Yes' : 'No'}`}
                        {effectiveRole === 'admin'
                          ? ` · Invites: ${u.canManageInvitations ? 'Yes' : 'No'}`
                          : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div
                        className={`font-semibold ${
                          u.isActive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {u.isActive ? 'ACTIVE' : 'DEACTIVATED'}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        Last active: {formatDateCompact(u.lastActiveAt)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canManageTarget && (
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={() => openEditMember(u)}
                            className="hb-btn-anim inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50/90 px-2.5 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60 whitespace-nowrap"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>Edit</span>
                          </button>
                        )}
                        {canManageTarget && u.id !== currentUser.id && (
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={() => void handleToggleMemberActive(u)}
                            className={`hb-btn-anim rounded border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 whitespace-nowrap ${
                              u.isActive
                                ? 'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300'
                                : 'border-emerald-200 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                            }`}
                          >
                            {u.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                        {canManageTarget && u.id !== currentUser.id && effectiveRole !== 'none' && (
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={() => void handleRemoveStaffAccess(u)}
                            className="hb-btn-anim inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50/90 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60 whitespace-nowrap"
                            title="Remove from support team"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Admin / Support Officer Modal */}
      {inviteModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Add Admin / Support Officer
              </h4>
              <button
                type="button"
                onClick={() => setInviteModalOpen(false)}
                className="hb-btn-anim rounded-lg border border-rose-200/80 bg-rose-50/90 p-1 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleInviteFormSubmit}
              className="max-h-[80vh] overflow-y-auto p-5 space-y-3.5 text-xs"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Rahim Ahmed"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    Official Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="officer@domain.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    Designation (পদবী) *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    placeholder="e.g. Student Support Officer"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    Access Role *
                  </label>
                  <select
                    value={assignedRole}
                    onChange={(e) =>
                      setAssignedRole(e.target.value as Exclude<SupportStaffRole, 'none'>)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="support_officer">Support Officer</option>
                    <option value="viewer">Supervisor / Viewer (Read-Only)</option>
                    {isSuperAdmin && <option value="admin">Admin (Authorized Manager)</option>}
                    {isSuperAdmin && <option value="super_admin">Super Admin (Full Control)</option>}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    Department / Support Area (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g. Graphic Design & Tools"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    Invitation Expiry
                  </label>
                  <select
                    value={expiryHours}
                    onChange={(e) => setExpiryHours(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value={24}>24 Hours</option>
                    <option value={48}>48 Hours (Recommended)</option>
                    <option value={72}>72 Hours</option>
                    <option value={168}>7 Days</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  Short Note for Invitation Email (Optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={shortNote}
                  onChange={(e) => setShortNote(e.target.value)}
                  placeholder="Welcome to our Student Support Desk team…"
                  className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {assignedRole !== 'viewer' && assignedRole !== 'super_admin' && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={canResumeAi}
                      onChange={(e) => setCanResumeAi(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-teal-600"
                    />
                    <span>Allow resuming AI after human intervention</span>
                  </label>
                  {assignedRole === 'admin' && isSuperAdmin && (
                    <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={canManageInvitations}
                        onChange={(e) => setCanManageInvitations(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-600"
                      />
                      <span>Allow inviting &amp; managing Support Officers and Viewers</span>
                    </label>
                  )}
                </div>
              )}

              {duplicatePrompt && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>{duplicatePrompt.message}</p>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    {duplicatePrompt.type === 'user' ? (
                      <button
                        type="button"
                        disabled={sendingInvite}
                        onClick={() =>
                          void submitInvitation({
                            confirmExistingUserReonboard: true,
                            overrideExisting: true,
                          })
                        }
                        className="hb-btn-anim rounded-md bg-gradient-to-r from-amber-600 to-orange-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:from-amber-500 hover:to-orange-500"
                      >
                        Confirm Controlled Re-Onboarding Invite
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={sendingInvite}
                        onClick={() => void submitInvitation({ overrideExisting: true })}
                        className="hb-btn-anim rounded-md bg-gradient-to-r from-amber-600 to-orange-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:from-amber-500 hover:to-orange-500"
                      >
                        Override &amp; Send Fresh Invitation
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInviteModalOpen(false)}
                  className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingInvite}
                  className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>{sendingInvite ? 'Creating & Sending…' : 'Send Invitation'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual One-Time Link Reveal Modal (Super Admin Only) */}
      {manualLinkInfo && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  One-Time Onboarding Link Ready
                </h4>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Issued for {manualLinkInfo.fullName} ({manualLinkInfo.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualLinkInfo(null)}
                className="hb-btn-anim rounded border border-rose-200/80 bg-rose-50/90 p-1 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              This private link is displayed only once and is not stored in plaintext. Share it
              securely with <strong>{manualLinkInfo.email}</strong>.
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] break-all text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
              {manualLinkInfo.url}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualLinkInfo(null)}
                className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                Close
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyWithToast(
                    manualLinkInfo.url,
                    'ওয়ান-টাইম ইনভাইট লিংক কপি হয়েছে!'
                  );
                  if (ok) {
                    setCopiedManualLink(true);
                    window.setTimeout(() => setCopiedManualLink(false), 2000);
                  }
                }}
                className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500"
              >
                {copiedManualLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedManualLink ? 'Copied' : 'Copy One-Time Link'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Team Member Modal */}
      {editingMember && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Edit Team Member · {editingMember.name}
              </h4>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="hb-btn-anim rounded-lg border border-rose-200/80 bg-rose-50/90 p-1 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveMemberEdit(e)} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  Designation (পদবী)
                </label>
                <input
                  type="text"
                  required
                  value={editDesignation}
                  onChange={(e) => setEditDesignation(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  Department / Support Area
                </label>
                <input
                  type="text"
                  value={editDepartment}
                  onChange={(e) => setEditDepartment(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {editingMember.role !== 'admin' && (
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    Access Role
                  </label>
                  <select
                    value={editSupportRole}
                    onChange={(e) => setEditSupportRole(e.target.value as SupportStaffRole)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="support_officer">Support Officer</option>
                    <option value="viewer">Supervisor / Viewer (Read-Only)</option>
                    {isSuperAdmin && <option value="admin">Admin</option>}
                    {isSuperAdmin && <option value="super_admin">Promote to Super Admin</option>}
                    <option value="none">Remove Support Access (Student Only)</option>
                  </select>
                </div>
              )}

              {editSupportRole !== 'viewer' && editingMember.role !== 'admin' && (
                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={editCanResumeAi}
                      onChange={(e) => setEditCanResumeAi(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-teal-600"
                    />
                    <span>Can Resume AI after human support</span>
                  </label>
                  {isSuperAdmin && editSupportRole === 'admin' && (
                    <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={editCanManageInvitations}
                        onChange={(e) => setEditCanManageInvitations(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-600"
                      />
                      <span>Can manage invitations &amp; Support Officers</span>
                    </label>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === editingMember.id}
                  className="hb-btn-anim rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                >
                  {busyId === editingMember.id ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
