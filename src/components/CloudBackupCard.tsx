import {
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  HardDriveDownload,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { api } from '../lib/api';
import type { CloudPersistenceStatus } from '../types';

interface CloudBackupCardProps {
  onNotice: (msg: string) => void;
  onError: (msg: string | null) => void;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CloudBackupCard({ onNotice, onError }: CloudBackupCardProps) {
  const [cloud, setCloud] = useState<CloudPersistenceStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadStatus = useCallback(
    async (isManual = false) => {
      setLoading(true);
      const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
      try {
        const [data] = await Promise.all([api.getCloudStorageStatus(), minSpin]);
        setCloud(data);
        if (isManual) {
          onNotice('ক্লাউড ডাটাবেজ স্ট্যাটাস রিফ্রেশ হয়েছে!');
        }
      } catch (err) {
        if (isManual) {
          onError(err instanceof Error ? err.message : 'ক্লাউড স্ট্যাটাস লোড করা যায়নি।');
        }
      } finally {
        setLoading(false);
      }
    },
    [onError, onNotice]
  );

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus]);

  const handleSyncNow = async () => {
    onError(null);
    setSyncing(true);
    try {
      const res = await api.syncCloudStorageNow();
      setCloud(res.status);
      onNotice('সব ডাটা সফলভাবে ক্লাউড ডাটাবেজে সিঙ্ক ও সেভ করা হয়েছে!');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ক্লাউড সিঙ্ক করা যায়নি।');
    } finally {
      setSyncing(false);
    }
  };

  const handleExportBackup = async () => {
    onError(null);
    setExporting(true);
    try {
      const { filename, blob } = await api.downloadFullBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotice(`সম্পূর্ণ ব্যাকআপ ডাউনলোড হয়েছে (${filename})!`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ব্যাকআপ ডাউনলোড করা যায়নি।');
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    onError(null);
    setImporting(true);
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('ব্যাকআপ ফাইলটি সঠিক JSON ফরম্যাটে নেই।');
      }
      const res = await api.importFullBackup(parsed);
      setCloud(res.cloudStatus);
      const swCount = res.importedCounts.software_store_items ?? 0;
      const orderCount = res.importedCounts.software_store_orders ?? 0;
      const courseCount = res.importedCounts.courses ?? 0;
      onNotice(
        `ব্যাকআপ সফলভাবে রিস্টোর হয়েছে! (মোট ${res.totalRows} রেকর্ড · সফটওয়্যার: ${swCount}, অর্ডার: ${orderCount}, কোর্স: ${courseCount})${
          res.cloudSynced ? ' · ক্লাউডেও সিঙ্ক হয়েছে!' : ''
        }`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ব্যাকআপ রিস্টোর করা যায়নি।');
    } finally {
      setImporting(false);
    }
  };

  const isConnected = Boolean(cloud?.enabled);

  return (
    <div
      className={`hb-card-anim rounded-xl border p-4 space-y-4 ${
        isConnected
          ? 'border-emerald-200/90 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/20'
          : 'border-sky-200/90 bg-sky-50/40 dark:border-sky-900/60 dark:bg-sky-950/20'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isConnected ? (
              <Cloud className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <CloudOff className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            )}
            <span>স্থায়ী ক্লাউড ডাটাবেজ ও ব্যাকআপ / রিস্টোর</span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            Render-এ নতুন করে ডিপ্লয় করলেও আপনার সফটওয়্যার, লিংক, অর্ডার, কোর্স, ইউজার ও সেটিংস যেন কখনো মুছে না যায়।
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadStatus(true)}
          className="hb-btn-anim inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'রিফ্রেশ হচ্ছে…' : 'রিফ্রেশ'}</span>
        </button>
      </div>

      {isConnected ? (
        <div className="rounded-lg border border-emerald-200/80 bg-white/85 p-3 text-xs text-slate-700 dark:border-emerald-900/50 dark:bg-slate-900/60 dark:text-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{cloud?.providerLabel || 'PostgreSQL Cloud'} সংযুক্ত ও সক্রিয়</span>
            </div>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncNow()}
              className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'সিঙ্ক হচ্ছে…' : 'এখনই ক্লাউডে সিঙ্ক করুন'}</span>
            </button>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-1 text-[11px] text-slate-600 sm:grid-cols-3 dark:text-slate-400">
            <span>
              সর্বশেষ সিঙ্ক:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {cloud?.lastSyncedAt ? new Date(cloud.lastSyncedAt).toLocaleString() : 'প্রথম সিঙ্ক অপেক্ষমাণ'}
              </strong>
            </span>
            <span>
              ব্যাকআপ সাইজ:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {formatBytes(cloud?.lastBytes ?? null)}
              </strong>
            </span>
            <span>
              বুট রিস্টোর:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {cloud?.restoredOnBoot ? 'হ্যাঁ (ক্লাউড থেকে লোড হয়েছে)' : 'প্রাথমিক ডাটা'}
              </strong>
            </span>
          </div>
          {cloud?.lastError && (
            <p className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              সর্বশেষ সিঙ্ক সমস্যা: {cloud.lastError}
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-sky-200/80 bg-white/85 p-3 text-[11px] leading-relaxed text-slate-700 dark:border-sky-900/50 dark:bg-slate-900/60 dark:text-slate-300">
          <div className="font-semibold text-sky-900 dark:text-sky-200">
            ফ্রি ক্লাউড ডাটাবেজ যুক্ত করার ৩টি সহজ ধাপ (১ বার করলেই স্থায়ী সমাধান):
          </div>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            <li>
              <a
                href="https://neon.tech"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-sky-700 underline hover:no-underline dark:text-sky-300"
              >
                neon.tech
              </a>{' '}
              (অথবা Supabase)-এ একটি ফ্রি অ্যাকাউন্ট খুলে নতুন প্রজেক্ট তৈরি করুন।
            </li>
            <li>
              সেখান থেকে পাওয়া <strong>Connection String (postgresql://...)</strong> কপি করুন।
            </li>
            <li>
              Render ড্যাশবোর্ডে → আপনার সার্ভিস → <strong>Environment</strong>-এ গিয়ে{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                DATABASE_URL
              </code>{' '}
              নামে সেটি সেভ করুন। ব্যস—এরপর প্রতিবার ডিপ্লয়ে সব ডাটা অটোমেটিক ফিরে আসবে!
            </li>
          </ol>
          {cloud?.lastError && (
            <p className="mt-1.5 text-rose-600 dark:text-rose-400">সমস্যা: {cloud.lastError}</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-200/90 bg-white/80 p-3 dark:border-slate-800 dark:bg-slate-900/50">
        <div className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
          <HardDriveDownload className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              ১-ক্লিক সম্পূর্ণ ব্যাকআপ ও রিস্টোর (.json)
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              সব সফটওয়্যার কার্ড, ডাউনলোড লিংক, অর্ডার, কোর্স, ইউজার ও সেটিংস এক ফাইলে সেভ ও রিস্টোর করুন।
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportBackup()}
            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exporting ? 'তৈরি হচ্ছে…' : 'ব্যাকআপ ডাউনলোড করুন'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{importing ? 'রিস্টোর হচ্ছে…' : 'ব্যাকআপ রিস্টোর করুন'}</span>
          </button>
        </div>
      </div>

      {cloud && (!cloud.hasFixedSessionSecret || !cloud.hasFixedEncryptionSecret) && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          টিপস: Render-এর <strong>Environment</strong> সেকশনে ফিক্সড{' '}
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
            SESSION_SECRET
          </code>{' '}
          ও{' '}
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
            API_KEY_ENCRYPTION_SECRET
          </code>{' '}
          সেট করে রাখলে অতিরিক্ত নিরাপত্তা নিশ্চিত হয়।
        </p>
      )}
    </div>
  );
}
