import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  KeyRound,
  Lock,
  Package,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent, type SyntheticEvent } from 'react';
import { api } from '../lib/api';
import { copyWithToast, toast } from '../lib/toast';
import type {
  SoftwareStorePaymentSettings,
  SoftwareStorePublicItem,
  User,
} from '../types';

interface CapabilitiesModalProps {
  open: boolean;
  onClose: () => void;
  currentUser?: User | null;
}

function isSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function resolveSafeDownloadHref(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('/api/software-store/download/') &&
    !trimmed.startsWith('//') &&
    !/[\s\\<>]/.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

function isSafeThumbnailSrc(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:')) {
    if (
      trimmed.length <= 1_500_000 &&
      /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)
    ) {
      return trimmed;
    }
    return null;
  }
  return isSafeHttpUrl(trimmed);
}

function pad2(num: number): string {
  return String(Math.max(0, num)).padStart(2, '0');
}

function formatBdt(amount: number): string {
  return `৳ ${Math.max(0, Math.round(amount)).toLocaleString('en-US')}`;
}

function getCountdownParts(endAt: string | null, nowMs: number) {
  if (!endAt) {
    return { mode: 'none' as const, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const endMs = Date.parse(endAt);
  if (!Number.isFinite(endMs)) {
    return { mode: 'none' as const, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const diff = endMs - nowMs;
  if (diff <= 0) {
    return { mode: 'expired' as const, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { mode: 'active' as const, days, hours, minutes, seconds };
}

export function CapabilitiesModal({ open, onClose, currentUser }: CapabilitiesModalProps) {
  const [items, setItems] = useState<SoftwareStorePublicItem[]>([]);
  const [paymentSettings, setPaymentSettings] = useState<SoftwareStorePaymentSettings>({
    bkashNumber: '01738138857',
    bkashAccountType: 'Personal',
    paymentNote:
      'উপরের বিকাশ নম্বরে নির্ধারিত টাকা Send Money করে আপনার নাম, ইমেইল ও bKash Transaction ID সাবমিট করুন। অ্যাডমিন অ্যাপ্রুভ করলেই ডাউনলোড চালু হয়ে যাবে।',
    updatedAt: '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [searchQuery, setSearchQuery] = useState('');
  const [failedThumbnails, setFailedThumbnails] = useState<Record<string, boolean>>({});
  const [thumbFitMode, setThumbFitMode] = useState<
    Record<string, 'landscape' | 'portrait' | 'tall'>
  >({});

  // bKash payment popup state
  const [checkoutItem, setCheckoutItem] = useState<SoftwareStorePublicItem | null>(null);
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [bkashTrxId, setBkashTrxId] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutSuccess, setCheckoutSuccess] = useState<string | null>(null);
  const [copiedBkash, setCopiedBkash] = useState(false);

  // Returning buyer verification state
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyEmail, setVerifyEmail] = useState('');
  const [verifyTrxId, setVerifyTrxId] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{
    type: 'success' | 'pending' | 'error';
    message: string;
    downloadUrl?: string | null;
  } | null>(null);

  // Pre-flight download state
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});
  const [folderFilesByKey, setFolderFilesByKey] = useState<
    Record<string, Array<{ fileName: string; downloadUrl: string }>>
  >({});
  const [startedParts, setStartedParts] = useState<Record<string, boolean>>({});
  const [autoDownloadStatus, setAutoDownloadStatus] = useState<
    Record<string, { started: number; total: number; done: boolean }>
  >({});
  const [expandedPartsByKey, setExpandedPartsByKey] = useState<Record<string, boolean>>({});

  const loadStore = useCallback(async (isManual = false) => {
    setLoading(true);
    setError(null);
    const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
    try {
      const [res] = await Promise.all([api.getSoftwareStoreItems(), minSpin]);
      setItems(res.items || []);
      if (res.paymentSettings) {
        setPaymentSettings(res.paymentSettings);
      }
      if (isManual) {
        toast.success(`তালিকা রিফ্রেশ হয়েছে (${(res.items || []).length}টি সফটওয়্যার)।`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'সফটওয়্যার তালিকা লোড করা যায়নি।';
      setError(msg);
      if (isManual) {
        toast.error(msg);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    void loadStore();
    const handleCatalogUpdate = () => {
      void loadStore();
    };
    window.addEventListener('hb1:catalog-updated', handleCatalogUpdate);
    return () => {
      window.removeEventListener('hb1:catalog-updated', handleCatalogUpdate);
    };
  }, [open, loadStore]);

  // 1-second live countdown ticker while modal is visible
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const handleThumbLoad = (itemId: string, e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return;
    const ratio = w / h;
    const nextMode: 'landscape' | 'portrait' | 'tall' =
      ratio >= 1.1 ? 'landscape' : ratio >= 0.62 ? 'portrait' : 'tall';
    setThumbFitMode((prev) => (prev[itemId] === nextMode ? prev : { ...prev, [itemId]: nextMode }));
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleItems = normalizedQuery
    ? items.filter(
        (it) =>
          it.title.toLowerCase().includes(normalizedQuery) ||
          it.description.toLowerCase().includes(normalizedQuery)
      )
    : items;

  const openCheckout = (item: SoftwareStorePublicItem) => {
    setCheckoutItem(item);
    setBuyerName(currentUser?.name || '');
    setBuyerEmail(currentUser?.email || '');
    setBkashTrxId('');
    setCheckoutError(null);
    setCheckoutSuccess(null);
    setCopiedBkash(false);
  };

  const handleCopyBkash = async () => {
    const ok = await copyWithToast(
      paymentSettings.bkashNumber,
      `bKash নম্বর কপি হয়েছে: ${paymentSettings.bkashNumber}`
    );
    if (ok) {
      setCopiedBkash(true);
      window.setTimeout(() => setCopiedBkash(false), 2000);
    }
  };

  const handleSubmitOrder = async (e: FormEvent) => {
    e.preventDefault();
    if (!checkoutItem) return;
    setCheckoutError(null);
    setCheckoutSuccess(null);

    if (buyerName.trim().length < 2) {
      setCheckoutError('অনুগ্রহ করে আপনার সঠিক নাম লিখুন।');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail.trim())) {
      setCheckoutError('অনুগ্রহ করে একটি সঠিক ইমেইল ঠিকানা লিখুন।');
      return;
    }
    if (!/^[a-zA-Z0-9_-]{4,60}$/.test(bkashTrxId.trim())) {
      setCheckoutError('সঠিক bKash Transaction ID লিখুন (যেমন: BKA8X92K1M)।');
      return;
    }

    setSubmittingOrder(true);
    try {
      await api.submitSoftwareStoreOrder({
        softwareId: checkoutItem.id,
        buyerName: buyerName.trim(),
        buyerEmail: buyerEmail.trim(),
        bkashTrxId: bkashTrxId.trim(),
      });
      setCheckoutSuccess(
        'আপনার পেমেন্ট তথ্য সফলভাবে জমা হয়েছে! আমাদের টিম যাচাই করে অনুমোদন করলেই আপনার ডাউনলোড বাটন চালু হয়ে যাবে।'
      );
      await loadStore();
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'অর্ডার সাবমিট করা যায়নি।');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const triggerBrowserFileDownload = (href: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleStartPartDownload = async (partUrl: string, partName: string, partKey: string) => {
    const safeUrl = resolveSafeDownloadHref(partUrl);
    if (!safeUrl) {
      setDownloadErrors((prev) => ({
        ...prev,
        [partKey]: 'ফাইলটি বর্তমানে প্রস্তুত নয়। কিছুক্ষণ পর আবার চেষ্টা করুন।',
      }));
      return;
    }
    setDownloadingKey(partKey);
    setDownloadErrors((prev) => {
      if (!prev[partKey]) return prev;
      const next = { ...prev };
      delete next[partKey];
      return next;
    });
    try {
      const check = await api.checkSoftwareStoreDownload(safeUrl);
      if (!check.ok) {
        setDownloadErrors((prev) => ({
          ...prev,
          [partKey]:
            check.error || 'ফাইলটি বর্তমানে ডাউনলোড করা যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।',
        }));
        return;
      }
      triggerBrowserFileDownload(safeUrl);
      setStartedParts((prev) => ({ ...prev, [partKey]: true }));
    } catch {
      setDownloadErrors((prev) => ({
        ...prev,
        [partKey]: `ডাউনলোড শুরু করতে সমস্যা হয়েছে (${partName})। কিছুক্ষণ পর আবার চেষ্টা করুন।`,
      }));
    } finally {
      setDownloadingKey((curr) => (curr === partKey ? null : curr));
    }
  };

  const handleStartDownload = async (rawUrl: string, fallbackTitle: string, key: string) => {
    const safeUrl = resolveSafeDownloadHref(rawUrl);
    if (!safeUrl) {
      setDownloadErrors((prev) => ({
        ...prev,
        [key]: 'ডাউনলোড লিংকটি এখনো প্রস্তুত নয়। কিছুক্ষণ পর রিফ্রেশ করে আবার চেষ্টা করুন।',
      }));
      return;
    }
    setDownloadingKey(key);
    setAutoDownloadStatus((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setDownloadErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    try {
      const check = await api.checkSoftwareStoreDownload(safeUrl);
      if (!check.ok) {
        setDownloadErrors((prev) => ({
          ...prev,
          [key]:
            check.error || 'ফাইলটি বর্তমানে ডাউনলোড করা যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।',
        }));
        return;
      }
      if (check.isFolder && check.files && check.files.length > 0) {
        if (check.files.length === 1) {
          const single = check.files[0];
          const singleSafe = resolveSafeDownloadHref(single.downloadUrl);
          if (singleSafe) {
            triggerBrowserFileDownload(singleSafe);
          } else {
            setDownloadErrors((prev) => ({
              ...prev,
              [key]: 'ফাইলটি বর্তমানে প্রস্তুত নয়। কিছুক্ষণ পর আবার চেষ্টা করুন।',
            }));
          }
          return;
        }
        const files = check.files;
        setFolderFilesByKey((prev) => ({ ...prev, [key]: files }));
        let startedCount = 0;
        for (let i = 0; i < files.length; i += 1) {
          const part = files[i];
          const safePartUrl = resolveSafeDownloadHref(part.downloadUrl);
          if (!safePartUrl) continue;
          startedCount += 1;
          setAutoDownloadStatus((prev) => ({
            ...prev,
            [key]: { started: startedCount, total: files.length, done: false },
          }));
          triggerBrowserFileDownload(safePartUrl);
          const partKey = key === 'verify' ? `verify:${i}` : `${key}:part:${i}`;
          setStartedParts((prev) => ({ ...prev, [partKey]: true }));
          if (i < files.length - 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 700));
          }
        }
        if (startedCount === 0) {
          setDownloadErrors((prev) => ({
            ...prev,
            [key]: 'ফাইলগুলো বর্তমানে প্রস্তুত নয়। কিছুক্ষণ পর আবার চেষ্টা করুন।',
          }));
          return;
        }
        setAutoDownloadStatus((prev) => ({
          ...prev,
          [key]: { started: startedCount, total: startedCount, done: true },
        }));
        return;
      }
      const rawName = (check.fileName || fallbackTitle || 'software-download.zip')
        .replace(/[\\/:*?"<>|\r\n\t\0]/g, '_')
        .trim()
        .slice(0, 120);
      const finalHref = rawName ? `${safeUrl}/${encodeURIComponent(rawName)}` : safeUrl;
      triggerBrowserFileDownload(finalHref);
    } catch {
      setDownloadErrors((prev) => ({
        ...prev,
        [key]: 'ডাউনলোড শুরু করতে সমস্যা হয়েছে। ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।',
      }));
    } finally {
      setDownloadingKey((curr) => (curr === key ? null : curr));
    }
  };

  const handleVerifyAccess = async (e: FormEvent) => {
    e.preventDefault();
    setVerifyFeedback(null);
    setFolderFilesByKey((prev) => {
      if (!prev.verify) return prev;
      const next = { ...prev };
      delete next.verify;
      return next;
    });
    setAutoDownloadStatus((prev) => {
      if (!prev.verify) return prev;
      const next = { ...prev };
      delete next.verify;
      return next;
    });
    setExpandedPartsByKey((prev) => {
      if (!prev.verify) return prev;
      const next = { ...prev };
      delete next.verify;
      return next;
    });
    setDownloadErrors((prev) => {
      if (!prev.verify) return prev;
      const next = { ...prev };
      delete next.verify;
      return next;
    });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifyEmail.trim())) {
      setVerifyFeedback({ type: 'error', message: 'সঠিক ইমেইল ঠিকানা দিন।' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{4,60}$/.test(verifyTrxId.trim())) {
      setVerifyFeedback({ type: 'error', message: 'সঠিক bKash Transaction ID দিন।' });
      return;
    }
    setVerifying(true);
    try {
      const { result } = await api.verifySoftwareStoreAccess({
        email: verifyEmail.trim(),
        bkashTrxId: verifyTrxId.trim(),
      });
      if (result.verified) {
        const safeUrl = resolveSafeDownloadHref(result.downloadUrl);
        setVerifyFeedback({
          type: 'success',
          message: `${result.softwareTitle || 'সফটওয়্যারটি'} অ্যাপ্রুভড হয়েছে! এখনই ডাউনলোড করতে পারবেন।`,
          downloadUrl: safeUrl,
        });
        await loadStore();
      } else if (result.status === 'pending') {
        setVerifyFeedback({
          type: 'pending',
          message: `"${result.softwareTitle || 'সফটওয়্যার'}"-এর জন্য আপনার পেমেন্ট এখনও যাচাই ও অনুমোদনের অপেক্ষায় রয়েছে।`,
        });
      } else if (result.status === 'device_locked') {
        setVerifyFeedback({
          type: 'error',
          message:
            result.message ||
            'সতর্কতা: এই সফটওয়্যারটি ইতিমধ্যে অন্য একটি ডিভাইসে লক করা রয়েছে। অন্য ডিভাইস থেকে ডাউনলোডের চেষ্টা করায় অর্ডারটি স্বয়ংক্রিয়ভাবে লক হয়েছে।',
        });
        await loadStore();
      } else if (result.status === 'rejected') {
        setVerifyFeedback({
          type: 'error',
          message: `আপনার পেমেন্টটি বাতিল হয়েছে${result.adminNote ? ` (${result.adminNote})` : ''}। অনুগ্রহ করে সঠিক TrxID দিয়ে পুনরায় জমা দিন।`,
        });
      } else {
        setVerifyFeedback({
          type: 'error',
          message: 'এই ইমেইল ও Transaction ID-তে কোনো অর্ডার পাওয়া যায়নি।',
        });
      }
    } catch (err) {
      setVerifyFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'যাচাই করতে সমস্যা হয়েছে।',
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="software-store-modal-title"
        className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0f172a]"
      >
        {/* Top Modal Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-600/10 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
              <Package className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="software-store-modal-title"
                className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-100"
              >
                সফটওয়্যার কালেকশন ও প্রাইসিং (Software Store)
              </h2>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                পছন্দের সফটওয়্যার বেছে নিন · বিকাশ পেমেন্ট ও অনুমোদনের পর সরাসরি ডাউনলোড করুন
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setVerifyOpen((v) => !v)}
              className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                verifyOpen
                  ? 'border-teal-500 bg-teal-50 text-teal-800 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <KeyRound className="h-3 w-3" />
              <span>আগে কিনেছেন? যাচাই করুন</span>
            </button>

            <button
              type="button"
              onClick={() => void loadStore(true)}
              disabled={loading}
              className="hb-btn-anim inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50/90 px-2.5 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
              title="স্ট্যাটাস রিফ্রেশ করুন"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{loading ? 'রিফ্রেশ হচ্ছে…' : 'রিফ্রেশ'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="hb-btn-anim inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300"
              aria-label="বন্ধ করুন"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Returning Buyer Verification Drawer */}
        {verifyOpen && (
          <div className="shrink-0 border-b border-slate-200 bg-teal-50/50 px-4 py-2.5 dark:border-slate-800 dark:bg-teal-950/20">
            <form
              onSubmit={(e) => void handleVerifyAccess(e)}
              className="flex flex-col gap-2 sm:flex-row sm:items-end"
            >
              <div className="flex-1 min-w-0">
                <label className="mb-1 block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  কেনার সময় দেওয়া ইমেইল
                </label>
                <input
                  type="email"
                  required
                  value={verifyEmail}
                  onChange={(e) => setVerifyEmail(e.target.value)}
                  placeholder="student@email.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex-1 min-w-0">
                <label className="mb-1 block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  bKash Transaction ID
                </label>
                <input
                  type="text"
                  required
                  value={verifyTrxId}
                  onChange={(e) => setVerifyTrxId(e.target.value)}
                  placeholder="যেমন: BKA8X92K1M"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={verifying}
                className="hb-btn-anim inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{verifying ? 'যাচাই হচ্ছে…' : 'অ্যাক্সেস যাচাই করুন'}</span>
              </button>
            </form>

            {verifyFeedback && (
              <div
                className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                  verifyFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : verifyFeedback.type === 'pending'
                      ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300'
                      : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300'
                }`}
              >
                <span>{verifyFeedback.message}</span>
                {verifyFeedback.downloadUrl && (
                  <button
                    type="button"
                    disabled={downloadingKey === 'verify'}
                    onClick={() =>
                      void handleStartDownload(
                        verifyFeedback.downloadUrl!,
                        'software-download.zip',
                        'verify'
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {downloadingKey === 'verify' ? (
                      <>
                        <RefreshCw className="h-3 w-3 animate-spin" />
                        <span>
                          {autoDownloadStatus.verify && !autoDownloadStatus.verify.done
                            ? `শুরু হচ্ছে… (${autoDownloadStatus.verify.started}/${autoDownloadStatus.verify.total})`
                            : 'যাচাই হচ্ছে…'}
                        </span>
                      </>
                    ) : autoDownloadStatus.verify?.done ? (
                      <>
                        <Check className="h-3 w-3" />
                        <span>
                          {autoDownloadStatus.verify.total}টি ফাইল শুরু হয়েছে · আবার ডাউনলোড
                        </span>
                      </>
                    ) : (
                      <>
                        <Download className="h-3 w-3" />
                        <span>ডাউনলোড করুন</span>
                      </>
                    )}
                  </button>
                )}
                {folderFilesByKey.verify && folderFilesByKey.verify.length >= 2 && (
                  <div className="w-full space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] leading-snug text-emerald-800/90 dark:text-emerald-300/90">
                      <span>
                        সবগুলো ফাইল না এলে ব্রাউজারে Multiple Downloads &lsquo;Allow&rsquo; করে আবার ক্লিক করুন।
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPartsByKey((prev) => ({ ...prev, verify: !prev.verify }))
                        }
                        className="shrink-0 font-semibold underline decoration-emerald-500/60 underline-offset-2 hover:text-emerald-950 dark:hover:text-emerald-100"
                      >
                        {expandedPartsByKey.verify
                          ? 'লুকান'
                          : `আলাদা পার্ট দেখুন (${folderFilesByKey.verify.length})`}
                      </button>
                    </div>
                    {expandedPartsByKey.verify && (
                      <div className="w-full space-y-1.5 rounded-lg border border-emerald-200 bg-white/80 p-2 dark:border-emerald-800/50 dark:bg-slate-900/70">
                        {folderFilesByKey.verify.map((part, idx) => {
                          const partKey = `verify:${idx}`;
                          const isStarted = Boolean(startedParts[partKey]);
                          return (
                            <div key={partKey} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/80">
                                <span
                                  title={part.fileName}
                                  className="min-w-0 flex-1 break-words line-clamp-2 text-[11px] font-medium leading-snug text-slate-800 dark:text-slate-100"
                                >
                                  <span className="mr-1 font-bold text-teal-700 dark:text-teal-400">
                                    পার্ট {idx + 1}:
                                  </span>
                                  {part.fileName}
                                </span>
                                <button
                                  type="button"
                                  disabled={downloadingKey === partKey}
                                  onClick={() =>
                                    void handleStartPartDownload(
                                      part.downloadUrl,
                                      part.fileName,
                                      partKey
                                    )
                                  }
                                  className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-60 ${
                                    isStarted
                                      ? 'bg-teal-700 hover:bg-teal-800'
                                      : 'bg-emerald-600 hover:bg-emerald-700'
                                  }`}
                                >
                                  {downloadingKey === partKey ? (
                                    <RefreshCw className="h-3 w-3 animate-spin" />
                                  ) : isStarted ? (
                                    <Check className="h-3 w-3" />
                                  ) : (
                                    <Download className="h-3 w-3" />
                                  )}
                                  <span>{isStarted ? 'শুরু হয়েছে' : 'ডাউনলোড'}</span>
                                </button>
                              </div>
                              {downloadErrors[partKey] && (
                                <div className="rounded bg-rose-50 px-2 py-1 text-[10px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">
                                  {downloadErrors[partKey]}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {downloadErrors.verify && (
                  <div className="w-full rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200">
                    {downloadErrors.verify}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Main Scrollable Card Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-4">
          {error && (
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {items.length > 3 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[210px] max-w-sm">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="সফটওয়্যার খুঁজুন…"
                  aria-label="সফটওয়্যার খুঁজুন"
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
              <span className="text-[11px] font-medium text-slate-500 tabular-nums dark:text-slate-400">
                মোট {visibleItems.length} টি সফটওয়্যার
              </span>
            </div>
          )}

          {loading && items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              সফটওয়্যার ও প্রাইসিং লোড হচ্ছে…
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              বর্তমানে কোনো সফটওয়্যার কার্ড সক্রিয় নেই। কিছুক্ষণ পর আবার দেখুন।
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              &ldquo;{searchQuery}&rdquo; নামে কোনো সফটওয়্যার পাওয়া যায়নি।
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibleItems.map((item, idx) => {
                const countdown = getCountdownParts(item.countdownEndAt, nowMs);
                const safeDownloadUrl = resolveSafeDownloadHref(item.unlockedDownloadUrl);
                const validThumbSrc = isSafeThumbnailSrc(item.thumbnailUrl);
                const fitMode = thumbFitMode[item.id] || 'landscape';
                const hasDiscount =
                  item.regularPriceBdt > item.offerPriceBdt && item.regularPriceBdt > 0;
                const discountPercent = hasDiscount
                  ? Math.round(
                      ((item.regularPriceBdt - item.offerPriceBdt) / item.regularPriceBdt) * 100
                    )
                  : 0;
                const staggerClass = `hb-stagger-${Math.min(idx + 1, 8)}`;

                return (
                  <article
                    key={item.id}
                    className={`hb-card-anim ${staggerClass} flex h-full flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white hover:border-teal-400/70 dark:border-slate-800 dark:bg-[#111827] dark:hover:border-teal-500/60`}
                  >
                    <div>
                      {/* Uniform Height Countdown Header Across All Cards */}
                      <div
                        className={`flex min-h-[58px] flex-col justify-between border-b px-2.5 py-1.5 ${
                          countdown.mode === 'active'
                            ? 'border-amber-200/80 bg-gradient-to-r from-amber-50 to-orange-50/70 dark:border-amber-900/50 dark:from-amber-950/40 dark:to-orange-950/30'
                            : countdown.mode === 'expired'
                              ? 'border-slate-200 bg-slate-100/80 dark:border-slate-800 dark:bg-slate-900/70'
                              : 'border-teal-200/70 bg-teal-50/60 dark:border-teal-900/40 dark:bg-teal-950/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 text-[10px] font-medium">
                          <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 truncate">
                            <Clock className="h-2.5 w-2.5 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span className="truncate">
                              {countdown.mode === 'expired'
                                ? 'অফার সময় শেষ'
                                : item.countdownLabel || 'স্পেশাল অফার শেষ হতে বাকি'}
                            </span>
                          </span>
                          {hasDiscount && discountPercent > 0 && (
                            <span className="shrink-0 font-mono text-[10px] font-bold text-rose-600 tabular-nums dark:text-rose-400">
                              -{discountPercent}% ছাড়
                            </span>
                          )}
                        </div>

                        {countdown.mode === 'active' ? (
                          <div className="mt-1 grid grid-cols-4 gap-1 text-center">
                            {[
                              { val: countdown.days, label: 'দিন' },
                              { val: countdown.hours, label: 'ঘণ্টা' },
                              { val: countdown.minutes, label: 'মিনিট' },
                              { val: countdown.seconds, label: 'সেকেন্ড' },
                            ].map((slot) => (
                              <div
                                key={slot.label}
                                className="rounded border border-amber-200/80 bg-white/95 py-0.5 dark:border-amber-800/50 dark:bg-slate-900/90"
                              >
                                <div className="font-mono text-[11px] font-bold leading-none text-slate-900 tabular-nums dark:text-slate-100">
                                  {pad2(slot.val)}
                                </div>
                                <div className="mt-0.5 text-[8.5px] leading-none text-slate-500 dark:text-slate-400">
                                  {slot.label}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : countdown.mode === 'expired' ? (
                          <div className="mt-1 font-mono text-[10px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                            00 দিন : 00 ঘণ্টা : 00 মিনিট : 00 সেকেন্ড
                          </div>
                        ) : (
                          <div className="mt-1 flex items-center gap-1 text-[10px] font-medium text-teal-700 dark:text-teal-400">
                            <Sparkles className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">যেকোনো সময় অর্ডার ও ডাউনলোড</span>
                          </div>
                        )}
                      </div>

                      {/* Balanced Aspect-16/10 Thumbnail Slot with Smart Edge-to-Edge Framing */}
                      <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-slate-100 bg-gradient-to-br from-slate-100 via-teal-50/50 to-slate-100 dark:border-slate-800/80 dark:from-[#0f172a] dark:via-teal-950/30 dark:to-[#0f172a]">
                        {validThumbSrc && !failedThumbnails[item.id] ? (
                          fitMode === 'tall' ? (
                            <>
                              <img
                                src={validThumbSrc}
                                alt=""
                                aria-hidden="true"
                                referrerPolicy="no-referrer"
                                className="absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-lg"
                              />
                              <img
                                src={validThumbSrc}
                                alt={item.title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onLoad={(e) => handleThumbLoad(item.id, e)}
                                onError={() =>
                                  setFailedThumbnails((prev) => ({ ...prev, [item.id]: true }))
                                }
                                className="relative z-10 h-full w-full object-contain p-1"
                              />
                            </>
                          ) : (
                            <>
                              <img
                                src={validThumbSrc}
                                alt={item.title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onLoad={(e) => handleThumbLoad(item.id, e)}
                                onError={() =>
                                  setFailedThumbnails((prev) => ({ ...prev, [item.id]: true }))
                                }
                                className={`hb-card-img h-full w-full object-cover ${
                                  fitMode === 'portrait' ? 'object-[50%_18%]' : 'object-center'
                                }`}
                              />
                              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-black/20 to-transparent dark:from-[#111827]/45" />
                            </>
                          )
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-slate-500 dark:text-slate-400">
                            <div className="hb-card-icon flex h-9 w-9 items-center justify-center rounded-xl border border-teal-500/20 bg-teal-500/10 text-teal-600 dark:text-teal-400">
                              <Package className="h-4.5 w-4.5" />
                            </div>
                            <span className="line-clamp-1 max-w-[90%] text-[10px] font-medium text-slate-500 dark:text-slate-400">
                              {item.title}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Compact Title, Uniform 2-Line Description & Pricing */}
                      <div className="p-2.5 space-y-1.5">
                        <h3
                          title={item.title}
                          className="font-display text-[13px] font-bold leading-snug text-slate-900 line-clamp-1 dark:text-slate-100"
                        >
                          {item.title}
                        </h3>

                        <p
                          title={item.description}
                          className="min-h-[2rem] whitespace-pre-line text-[11px] leading-snug text-slate-600 line-clamp-2 dark:text-slate-300"
                        >
                          {item.description}
                        </p>

                        {/* Compact Single-Row Pricing Bar */}
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/90 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900/60">
                          <div className="flex items-baseline gap-1.5 min-w-0">
                            <span className="font-mono text-sm font-bold text-teal-700 tabular-nums dark:text-teal-400">
                              {item.offerPriceBdt <= 0 ? 'ফ্রি (৳ ০)' : formatBdt(item.offerPriceBdt)}
                            </span>
                            {hasDiscount && (
                              <span className="font-mono text-[10px] text-slate-400 line-through tabular-nums dark:text-slate-500">
                                {formatBdt(item.regularPriceBdt)}
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 text-[10px] text-slate-500 dark:text-slate-400">
                            বিকাশ · লাইফটাইম
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Compact Card Footer: Download / Approval Status */}
                    <div className="border-t border-slate-100 px-2.5 py-2 space-y-1.5 dark:border-slate-800/80">
                      {item.accessStatus === 'approved' ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>
                              {safeDownloadUrl
                                ? 'অনুমোদিত · ডাউনলোডের জন্য প্রস্তুত'
                                : 'পেমেন্ট অনুমোদিত'}
                            </span>
                          </div>
                          {safeDownloadUrl ? (
                            <>
                              <button
                                type="button"
                                disabled={downloadingKey === item.id}
                                onClick={() =>
                                  void handleStartDownload(safeDownloadUrl, item.title, item.id)
                                }
                                className="hb-btn-anim flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:from-emerald-700 hover:to-teal-700 disabled:opacity-65"
                              >
                                {downloadingKey === item.id ? (
                                  <>
                                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                    <span>
                                      {autoDownloadStatus[item.id] &&
                                      !autoDownloadStatus[item.id].done
                                        ? `শুরু হচ্ছে… (${autoDownloadStatus[item.id].started}/${autoDownloadStatus[item.id].total})`
                                        : 'ফাইল যাচাই হচ্ছে…'}
                                    </span>
                                  </>
                                ) : autoDownloadStatus[item.id]?.done ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" />
                                    <span>
                                      {autoDownloadStatus[item.id].total}টি ফাইল শুরু হয়েছে · আবার ডাউনলোড
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="h-3.5 w-3.5" />
                                    <span>ডাউনলোড করুন</span>
                                  </>
                                )}
                              </button>
                              {folderFilesByKey[item.id] &&
                                folderFilesByKey[item.id].length >= 2 && (
                                  <div className="space-y-1.5">
                                    <div className="text-[10px] leading-snug text-slate-600 dark:text-slate-400">
                                      সবগুলো ফাইল না এলে ব্রাউজারে Multiple Downloads &lsquo;Allow&rsquo; করে আবার ক্লিক করুন।
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedPartsByKey((prev) => ({
                                          ...prev,
                                          [item.id]: !prev[item.id],
                                        }))
                                      }
                                      className="text-[10px] font-semibold text-teal-700 underline decoration-teal-500/50 underline-offset-2 hover:text-teal-900 dark:text-teal-400 dark:hover:text-teal-200"
                                    >
                                      {expandedPartsByKey[item.id]
                                        ? 'লুকান'
                                        : `আলাদা পার্ট দেখুন (${folderFilesByKey[item.id].length})`}
                                    </button>
                                    {expandedPartsByKey[item.id] && (
                                      <div className="space-y-1.5 rounded-lg border border-emerald-200/90 bg-emerald-50/70 p-2 dark:border-emerald-800/50 dark:bg-emerald-950/25">
                                        {folderFilesByKey[item.id].map((part, idx) => {
                                          const partKey = `${item.id}:part:${idx}`;
                                          const isStarted = Boolean(startedParts[partKey]);
                                          return (
                                            <div key={partKey} className="space-y-1">
                                              <div className="flex items-center justify-between gap-1.5 rounded-md border border-slate-200/90 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900">
                                                <span
                                                  title={part.fileName}
                                                  className="min-w-0 flex-1 break-words line-clamp-2 text-[10px] font-medium leading-snug text-slate-800 dark:text-slate-100"
                                                >
                                                  <span className="mr-1 font-bold text-teal-700 dark:text-teal-400">
                                                    পার্ট {idx + 1}:
                                                  </span>
                                                  {part.fileName}
                                                </span>
                                                <button
                                                  type="button"
                                                  disabled={downloadingKey === partKey}
                                                  onClick={() =>
                                                    void handleStartPartDownload(
                                                      part.downloadUrl,
                                                      part.fileName,
                                                      partKey
                                                    )
                                                  }
                                                  className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-60 ${
                                                    isStarted
                                                      ? 'bg-teal-700 hover:bg-teal-800'
                                                      : 'bg-emerald-600 hover:bg-emerald-700'
                                                  }`}
                                                >
                                                  {downloadingKey === partKey ? (
                                                    <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                                                  ) : isStarted ? (
                                                    <Check className="h-2.5 w-2.5" />
                                                  ) : (
                                                    <Download className="h-2.5 w-2.5" />
                                                  )}
                                                  <span>{isStarted ? 'শুরু' : 'ডাউনলোড'}</span>
                                                </button>
                                              </div>
                                              {downloadErrors[partKey] && (
                                                <div className="rounded bg-rose-50 px-2 py-1 text-[10px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">
                                                  {downloadErrors[partKey]}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )}
                              {downloadErrors[item.id] && (
                                <div
                                  role="alert"
                                  className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[10px] leading-relaxed text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200"
                                >
                                  {downloadErrors[item.id]}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-[10px] leading-relaxed text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                              আপনার ফাইলটি প্রস্তুত করা হচ্ছে। কিছুক্ষণ পর রিফ্রেশ করুন অথবা প্রয়োজনে আমাদের সাপোর্টে যোগাযোগ করুন।
                            </div>
                          )}
                        </div>
                      ) : item.accessStatus === 'pending' ? (
                        <div className="space-y-1">
                          <div className="rounded-lg border border-amber-200 bg-amber-50/90 px-2 py-1 text-[10px] text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                            <div className="flex items-center gap-1 font-semibold">
                              <Clock className="h-3 w-3 shrink-0" />
                              <span>পেমেন্ট যাচাই ও অনুমোদনের অপেক্ষায়</span>
                            </div>
                            {item.pendingTrxId && (
                              <div className="mt-0.5 font-mono text-[9.5px] opacity-90 truncate">
                                TrxID: {item.pendingTrxId}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => void loadStore(true)}
                            className="hb-btn-anim flex w-full items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                            <span>{loading ? 'চেক করা হচ্ছে…' : 'স্ট্যাটাস চেক করুন'}</span>
                          </button>
                        </div>
                      ) : item.accessStatus === 'device_locked' ? (
                        <div className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-2 text-[10px] leading-relaxed text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200">
                          <div className="font-semibold">ডিভাইস লক সক্রিয়</div>
                          <p className="mt-0.5">
                            {item.deviceLockMessage ||
                              'অন্য ডিভাইস থেকে ডাউনলোডের চেষ্টা ধরা পড়ায় এই অর্ডারটি স্বয়ংক্রিয়ভাবে লক করা হয়েছে। আনলক করতে আমাদের সাপোর্টে যোগাযোগ করুন।'}
                          </p>
                        </div>
                      ) : item.accessStatus === 'rejected' ? (
                        <div className="space-y-1">
                          <div className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300 truncate">
                            পেমেন্ট বাতিল হয়েছে{item.rejectionReason ? `: ${item.rejectionReason}` : '।'}
                          </div>
                          <button
                            type="button"
                            onClick={() => openCheckout(item)}
                            className="hb-btn-anim flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:from-teal-700 hover:to-emerald-700"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>পুনরায় পেমেন্ট ও ডাউনলোড</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openCheckout(item)}
                          className="hb-btn-anim flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:from-teal-700 hover:to-emerald-700"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>ডাউনলোড করুন ({formatBdt(item.offerPriceBdt)})</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* bKash Payment Popup Modal */}
      {checkoutItem && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="bkash-checkout-title"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#111827]"
          >
            {/* Popup Header */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-[#E2136E]/10 px-5 py-3.5 dark:border-slate-800 dark:bg-[#E2136E]/15">
              <div className="min-w-0">
                <h3
                  id="bkash-checkout-title"
                  className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-100"
                >
                  বিকাশ (bKash) পেমেন্ট সম্পন্ন করুন
                </h3>
                <p className="truncate text-xs text-slate-600 dark:text-slate-300">
                  {checkoutItem.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutItem(null)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                aria-label="পেমেন্ট পপআপ বন্ধ করুন"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* bKash Receiver Details */}
              <div className="rounded-xl border border-[#E2136E]/30 bg-[#E2136E]/5 p-3.5 space-y-2 dark:bg-[#E2136E]/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    পরিশোধযোগ্য মূল্য:
                  </span>
                  <span className="font-mono text-base font-bold text-[#C2105E] tabular-nums dark:text-pink-400">
                    {formatBdt(checkoutItem.offerPriceBdt)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      bKash নম্বর ({paymentSettings.bkashAccountType})
                    </div>
                    <div className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
                      {paymentSettings.bkashNumber}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyBkash()}
                    className="hb-btn-anim inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {copiedBkash ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span>কপি হয়েছে</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>কপি</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  {paymentSettings.paymentNote}
                </p>
              </div>

              {checkoutError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{checkoutError}</span>
                </div>
              )}

              {checkoutSuccess ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs leading-relaxed text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>{checkoutSuccess}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCheckoutItem(null)}
                    className="w-full rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-700"
                  >
                    ঠিক আছে
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => void handleSubmitOrder(e)} className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      আপনার নাম *
                    </label>
                    <input
                      type="text"
                      required
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      placeholder="আপনার পূর্ণ নাম লিখুন"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      আপনার ইমেইল *
                    </label>
                    <input
                      type="email"
                      required
                      value={buyerEmail}
                      onChange={(e) => setBuyerEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      bKash Transaction ID *
                    </label>
                    <input
                      type="text"
                      required
                      value={bkashTrxId}
                      onChange={(e) => setBkashTrxId(e.target.value)}
                      placeholder="যেমন: BKA8X92K1M"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>পেমেন্ট যাচাই ও অনুমোদনের সাথে সাথেই আপনার ডাউনলোড আনলক হবে।</span>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setCheckoutItem(null)}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      বাতিল
                    </button>
                    <button
                      type="submit"
                      disabled={submittingOrder}
                      className="hb-btn-anim rounded-xl bg-gradient-to-r from-[#E2136E] to-[#C2105E] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
                    >
                      {submittingOrder ? 'সাবমিট হচ্ছে…' : 'পেমেন্ট সাবমিট করুন'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
