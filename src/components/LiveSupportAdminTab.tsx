import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Monitor,
  PhoneOff,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import type { LiveSupportSession, OfficerAvailability, User } from '../types';

interface LiveSupportAdminTabProps {
  currentUser: User;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onOpenLiveRoom?: (sessionId: string, asRole: 'officer' | 'monitor') => void;
}

function formatSessionStatus(status: LiveSupportSession['status']): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  switch (status) {
    case 'ACTIVE':
      return {
        label: 'Live Active',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'ASSIGNED':
    case 'CONNECTING':
      return {
        label: status === 'ASSIGNED' ? 'Officer Assigned' : 'Connecting',
        dotClass: 'bg-teal-500',
        textClass: 'text-teal-700 dark:text-teal-400',
      };
    case 'REQUESTED':
      return {
        label: 'Waiting in Queue',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'CANCELLED':
      return {
        label: 'Cancelled',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
      };
    case 'FAILED':
      return {
        label: 'Failed',
        dotClass: 'bg-red-500',
        textClass: 'text-red-700 dark:text-red-400',
      };
    default:
      return {
        label: 'Ended',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
      };
  }
}

function formatOfficerStatus(status: OfficerAvailability['status']): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  switch (status) {
    case 'ONLINE':
      return {
        label: 'Online',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'BUSY':
      return {
        label: 'Busy',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'AWAY':
      return {
        label: 'Away',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
      };
    default:
      return {
        label: 'Offline',
        dotClass: 'bg-slate-400/70',
        textClass: 'text-slate-500 dark:text-slate-400',
      };
  }
}

function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function LiveSupportAdminTab({
  currentUser,
  onNotice,
  onError,
  onOpenLiveRoom,
}: LiveSupportAdminTabProps) {
  const isSuperAdmin =
    currentUser.role === 'admin' || currentUser.supportRole === 'super_admin';
  const canForceEnd = isSuperAdmin || currentUser.supportRole === 'admin';
  const canMonitor =
    canForceEnd ||
    currentUser.supportRole === 'support_officer' ||
    currentUser.supportRole === 'viewer';

  const [filter, setFilter] = useState<'active' | 'history' | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sessions, setSessions] = useState<LiveSupportSession[]>([]);
  const [officers, setOfficers] = useState<OfficerAvailability[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Force-End confirmation modal state
  const [confirmForceEndSession, setConfirmForceEndSession] = useState<LiveSupportSession | null>(
    null
  );
  const [forceEndReason, setForceEndReason] = useState('');
  const [forceEnding, setForceEnding] = useState(false);

  // Admin policy settings (persisted on server)
  const [maxFileSizeMb, setMaxFileSizeMb] = useState(25);
  const [allowGuestLiveSupport, setAllowGuestLiveSupport] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  // Track dirty state so 6-second polling never overwrites edits in progress
  const [settingsDirty, setSettingsDirty] = useState(false);
  const settingsDirtyRef = useRef(false);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);
  const lastFetchedSettingsRef = useRef<{
    maxFileSizeMb: number;
    allowGuestLiveSupport: boolean;
  } | null>(null);

  const markSettingsDirty = () => {
    settingsDirtyRef.current = true;
    setSettingsDirty(true);
  };

  const hydratePolicyFields = useCallback(
    (s: {
      maxFileSizeMb?: number;
      allowGuestLiveSupport?: boolean;
    }) => {
      const normalized = {
        maxFileSizeMb: s.maxFileSizeMb || 25,
        allowGuestLiveSupport: s.allowGuestLiveSupport !== false,
      };
      lastFetchedSettingsRef.current = normalized;
      setMaxFileSizeMb(normalized.maxFileSizeMb);
      setAllowGuestLiveSupport(normalized.allowGuestLiveSupport);
      settingsDirtyRef.current = false;
      setSettingsDirty(false);
    },
    []
  );

  const loadAll = useCallback(
    async (silent = false, isManual = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
      try {
        const [sessRes, setRes] = await Promise.all([
          api.getAdminLiveSupportSessions(filter, 80),
          isSuperAdmin ? api.getAdminLiveSupportSettings() : Promise.resolve(null),
          minSpin,
        ]);
        setSessions(sessRes.sessions);
        setOfficers(sessRes.officers);
        if (setRes?.settings && !settingsDirtyRef.current) {
          hydratePolicyFields(setRes.settings);
        }
        if (isManual) {
          toast.success(
            `লাইভ সাপোর্ট রিফ্রেশ হয়েছে (${sessRes.sessions.length}টি সেশন, ${sessRes.officers.length} জন অফিসার)।`
          );
        }
      } catch (err) {
        if (!silent || isManual) {
          onErrorRef.current(err instanceof Error ? err.message : 'Failed to load live support overview.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filter, hydratePolicyFields, isSuperAdmin]
  );

  useEffect(() => {
    void loadAll(false);
    const timer = window.setInterval(() => {
      void loadAll(true);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  const handleConfirmForceEnd = async () => {
    if (!confirmForceEndSession) return;
    setForceEnding(true);
    try {
      const trimmedReason = forceEndReason.trim();
      await api.forceEndAdminLiveSession(
        confirmForceEndSession.id,
        trimmedReason || 'Force ended by administrator.'
      );
      const code = confirmForceEndSession.sessionCode;
      setConfirmForceEndSession(null);
      setForceEndReason('');
      onNotice(`Session ${code} has been terminated.`);
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to force end session.');
    } finally {
      setForceEnding(false);
    }
  };

  const handleSaveSettings = async () => {
    const clampedFileMb = Math.min(50, Math.max(1, Number(maxFileSizeMb) || 25));
    setSavingSettings(true);
    try {
      const res = await api.updateAdminLiveSupportSettings({
        maxFileSizeMb: clampedFileMb,
        allowGuestLiveSupport,
      });
      hydratePolicyFields(res.settings);
      onNotice('Live Support policy saved.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save Live Support settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleResetUnsavedSettings = () => {
    if (lastFetchedSettingsRef.current) {
      hydratePolicyFields(lastFetchedSettingsRef.current);
      onNotice('Unsaved policy changes reverted.');
    }
  };

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.sessionCode.toLowerCase().includes(q) ||
        s.studentLabel.toLowerCase().includes(q) ||
        (s.assignedOfficerName || '').toLowerCase().includes(q) ||
        (s.issueSummary || '').toLowerCase().includes(q)
    );
  }, [searchQuery, sessions]);

  const metrics = useMemo(() => {
    const activeCount = sessions.filter(
      (s) => s.status === 'ACTIVE' || s.status === 'ASSIGNED' || s.status === 'CONNECTING'
    ).length;
    const waitingCount = sessions.filter((s) => s.status === 'REQUESTED').length;
    const onlineOfficers = officers.filter((o) => o.status === 'ONLINE').length;
    return { activeCount, waitingCount, onlineOfficers };
  }, [officers, sessions]);

  return (
    <div className="space-y-6">
      {/* Compact Operations Strip */}
      <div className="grid grid-cols-1 divide-y sm:grid-cols-3 sm:divide-y-0 sm:divide-x divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/70 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900/40">
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Officers Online
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.onlineOfficers}
            <span className="ml-1 text-xs font-normal text-slate-400">
              / {officers.length}
            </span>
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Active Live Calls
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {metrics.activeCount}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Waiting in Queue
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-400">
            {metrics.waitingCount}
          </div>
        </div>
      </div>

      {/* Officer Availability Board */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/50">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Officer Live Availability
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void loadAll(true, true)}
            disabled={refreshing}
            className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/90 px-2.5 text-xs font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-60 whitespace-nowrap shrink-0 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        </div>

        {officers.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No support officers have updated their live availability yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {officers.map((off) => {
              const st = formatOfficerStatus(off.status);
              return (
                <div
                  key={off.userId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${st.dotClass}`} />
                      <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {off.userName || off.userId}
                      </span>
                      {off.designation && (
                        <span className="hidden sm:inline text-[11px] text-slate-400">
                          ({off.designation})
                        </span>
                      )}
                      <span className={`font-medium ${st.textClass}`}>{st.label}</span>
                    </div>
                    <div className="mt-0.5 pl-4 text-[11px] text-slate-500 dark:text-slate-400">
                      {off.acceptsVideo ? 'Video, Audio & Screen Share On' : 'Audio & Chat On'}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                    {off.activeSessionsCount} / {off.maxConcurrentSessions} calls
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Sessions Monitoring & Force End */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/50">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live Support Sessions
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search code, student, officer..."
                aria-label="Search live support sessions"
                className="h-8.5 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
              {(['active', 'history', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`hb-btn-anim h-7 rounded-md px-2.5 text-xs font-medium capitalize transition-all whitespace-nowrap shrink-0 ${
                    filter === f
                      ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white/80 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading && sessions.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">
            Loading live sessions...
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            {searchQuery.trim()
              ? 'No live support sessions match your search.'
              : 'No live support sessions found in this view.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredSessions.map((sess) => {
              const isOpen =
                sess.status === 'ACTIVE' ||
                sess.status === 'ASSIGNED' ||
                sess.status === 'CONNECTING' ||
                sess.status === 'REQUESTED';
              const statusInfo = formatSessionStatus(sess.status);

              return (
                <div
                  key={sess.id}
                  className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {sess.sessionCode}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className={`h-1.5 w-1.5 rounded-full ${statusInfo.dotClass}`} />
                        <span className={statusInfo.textClass}>{statusInfo.label}</span>
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {formatTimestamp(sess.requestedAt)}
                      </span>
                    </div>

                    <div className="truncate text-xs text-slate-700 dark:text-slate-300">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {sess.studentLabel}
                      </span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span>
                        Officer: {sess.assignedOfficerName || 'Unassigned'}
                      </span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {sess.requestedModes.join(', ')}
                      </span>
                    </div>

                    {sess.issueSummary && (
                      <p className="line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                        {sess.issueSummary}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canMonitor && onOpenLiveRoom && (
                      <button
                        type="button"
                        onClick={() => onOpenLiveRoom(sess.id, 'monitor')}
                        className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/90 px-3 text-xs font-medium text-sky-700 hover:bg-sky-100 whitespace-nowrap shrink-0 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{isOpen ? 'Monitor Live' : 'View Log'}</span>
                      </button>
                    )}

                    {canForceEnd && isOpen && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmForceEndSession(sess);
                          setForceEndReason('');
                        }}
                        className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 whitespace-nowrap shrink-0 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                      >
                        <PhoneOff className="h-3.5 w-3.5" />
                        <span>Force End</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Super Admin Policy & File Transfer Configuration */}
      {isSuperAdmin && (
        <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-4 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Live Support &amp; File Transfer Policy
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Configure in-browser video, audio, screen sharing, and secure file transfer limits.
                </p>
              </div>
            </div>
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ls-max-file-mb"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Max Live File Size (MB, 1–50)
              </label>
              <input
                id="ls-max-file-mb"
                type="number"
                min={1}
                max={50}
                value={maxFileSizeMb}
                onChange={(e) => {
                  markSettingsDirty();
                  setMaxFileSizeMb(Number(e.target.value) || 25);
                }}
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={allowGuestLiveSupport}
              onChange={(e) => {
                markSettingsDirty();
                setAllowGuestLiveSupport(e.target.checked);
              }}
              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Allow Guest (unauthenticated) students to request Live Support sessions</span>
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {settingsDirty && (
              <button
                type="button"
                onClick={handleResetUnsavedSettings}
                className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/90 px-3.5 text-xs font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Revert Changes</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSaveSettings()}
              disabled={savingSettings}
              className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingSettings ? 'Saving...' : 'Save Live Support Policy'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Force End Confirmation Modal */}
      {confirmForceEndSession && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[1px]">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="force-end-dialog-title"
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-[#111827]"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h4
                  id="force-end-dialog-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  Force End Live Session {confirmForceEndSession.sessionCode}?
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  This will immediately disconnect audio, video, and screen share for{' '}
                  <strong className="font-medium text-slate-900 dark:text-slate-200">
                    {confirmForceEndSession.studentLabel}
                  </strong>
                  .
                </p>
              </div>
            </div>

            <div className="mt-4">
              <label
                htmlFor="force-end-reason-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Reason for Audit Log (optional)
              </label>
              <input
                id="force-end-reason-input"
                type="text"
                value={forceEndReason}
                onChange={(e) => setForceEndReason(e.target.value)}
                placeholder="e.g., Issue resolved or safety override"
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmForceEndSession(null);
                  setForceEndReason('');
                }}
                disabled={forceEnding}
                className="hb-btn-anim inline-flex h-9 items-center rounded-lg border border-slate-200 bg-slate-100/90 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 disabled:opacity-60 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmForceEnd()}
                disabled={forceEnding}
                className="hb-btn-anim inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 px-4 text-xs font-semibold text-white shadow-sm hover:from-rose-500 hover:to-red-500 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                <span>{forceEnding ? 'Ending...' : 'Confirm Force End'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmForceEndSession(null);
                  setForceEndReason('');
                }}
                className="sr-only"
                aria-label="Close confirmation dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
