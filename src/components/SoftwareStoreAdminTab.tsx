import {
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  ImageIcon,
  Link2,
  PackagePlus,
  Plus,
  RefreshCw,
  ShoppingBag,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { api } from '../lib/api';
import type {
  SoftwareStoreItemRecord,
  SoftwareStoreOrderRecord,
  SoftwareStoreOrderStatus,
  SoftwareStorePaymentSettings,
} from '../types';

interface SoftwareStoreAdminTabProps {
  onNotice: (msg: string) => void;
  onError: (msg: string | null) => void;
  onPendingCountChange?: (count: number) => void;
  refreshPulse?: number;
}

interface StoreItemDraft {
  title: string;
  description: string;
  thumbnailUrl: string;
  downloadUrl: string;
  regularPriceBdt: string;
  offerPriceBdt: string;
  countdownLocal: string;
  countdownLabel: string;
  sortOrder: string;
  isActive: boolean;
}

const EMPTY_ITEM_DRAFT: StoreItemDraft = {
  title: '',
  description: '',
  thumbnailUrl: '',
  downloadUrl: '',
  regularPriceBdt: '1500',
  offerPriceBdt: '990',
  countdownLocal: '',
  countdownLabel: 'স্পেশাল অফার শেষ হতে বাকি',
  sortOrder: '10',
  isActive: true,
};

function isoToDatetimeLocal(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function datetimeLocalToIso(localVal: string): string | null {
  const trimmed = localVal.trim();
  if (!trimmed) return null;
  const ms = new Date(trimmed).getTime();
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function addHoursDatetimeLocal(hours: number): string {
  return isoToDatetimeLocal(new Date(Date.now() + hours * 3600 * 1000).toISOString());
}

function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeThumbnailSrc(raw: string): string | null {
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
  return isSafeHttpUrl(trimmed) ? trimmed : null;
}

function isFacebookOrDriveThumbnailUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'facebook.com' ||
      host.endsWith('.facebook.com') ||
      host === 'fb.com' ||
      host.endsWith('.fb.com') ||
      host === 'fb.watch' ||
      host.endsWith('.fb.watch') ||
      host === 'fbcdn.net' ||
      host.endsWith('.fbcdn.net') ||
      host === 'fbsbx.com' ||
      host.endsWith('.fbsbx.com') ||
      (host === 'drive.google.com' && !parsed.pathname.startsWith('/thumbnail'))
    );
  } catch {
    return false;
  }
}

async function compressThumbnailFile(file: File): Promise<string> {
  const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
  if (!allowed.includes(file.type.toLowerCase())) {
    throw new Error('শুধুমাত্র PNG, JPG বা WebP ছবি আপলোড করা যাবে।');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('ছবির সাইজ ১০ মেগাবাইটের কম হতে হবে।');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('ছবিটি পড়া যায়নি।'));
      el.src = objectUrl;
    });

    const maxW = 960;
    const maxH = 540;
    const ratio = Math.min(1, maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH));
    const width = Math.max(1, Math.round((img.naturalWidth || maxW) * ratio));
    const height = Math.max(1, Math.round((img.naturalHeight || maxH) * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ছবি প্রসেস করা যায়নি।');
    ctx.drawImage(img, 0, 0, width, height);

    let out = canvas.toDataURL('image/webp', 0.84);
    if (!out.startsWith('data:image/webp')) {
      out = canvas.toDataURL('image/jpeg', 0.85);
    }
    if (out.length > 1_450_000) {
      out = canvas.toDataURL('image/jpeg', 0.72);
    }
    return out;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function SoftwareStoreAdminTab({
  onNotice,
  onError,
  onPendingCountChange,
  refreshPulse = 0,
}: SoftwareStoreAdminTabProps) {
  const [subTab, setSubTab] = useState<'orders' | 'catalog'>('orders');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [items, setItems] = useState<SoftwareStoreItemRecord[]>([]);
  const [orders, setOrders] = useState<SoftwareStoreOrderRecord[]>([]);
  const [orderFilter, setOrderFilter] = useState<'all' | SoftwareStoreOrderStatus>('pending');

  // Payment Settings
  const [bkashNumber, setBkashNumber] = useState('01738138857');
  const [bkashAccountType, setBkashAccountType] =
    useState<SoftwareStorePaymentSettings['bkashAccountType']>('Personal');
  const [paymentNote, setPaymentNote] = useState('');

  // Item Editor
  const [selectedItemId, setSelectedItemId] = useState<string>('new');
  const [draft, setDraft] = useState<StoreItemDraft>({ ...EMPTY_ITEM_DRAFT });
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);

  // Order Rejection/Approval Note per order
  const [noteByOrderId, setNoteByOrderId] = useState<Record<string, string>>({});
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(null);

  const [thumbnailErrorPreview, setThumbnailErrorPreview] = useState(false);
  const [resolvingThumbnail, setResolvingThumbnail] = useState(false);
  const [thumbnailStatus, setThumbnailStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [testingDownloadLink, setTestingDownloadLink] = useState(false);
  const [downloadLinkCheck, setDownloadLinkCheck] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const hydrateDraft = useCallback(
    (item: SoftwareStoreItemRecord | null, existingItems?: SoftwareStoreItemRecord[]) => {
      setThumbnailErrorPreview(false);
      setThumbnailStatus(null);
      setDownloadLinkCheck(null);
      if (!item) {
        const list = existingItems ?? items;
        const nextOrder =
          list.reduce((max, it) => Math.max(max, Number(it.sortOrder) || 0), 0) + 1;
        setSelectedItemId('new');
        setDraft({
          ...EMPTY_ITEM_DRAFT,
          sortOrder: String(nextOrder),
          countdownLocal: addHoursDatetimeLocal(48),
        });
        return;
      }
      setSelectedItemId(item.id);
      setDraft({
        title: item.title,
        description: item.description,
        thumbnailUrl: item.thumbnailUrl || '',
        downloadUrl: item.downloadUrl,
        regularPriceBdt: String(item.regularPriceBdt),
        offerPriceBdt: String(item.offerPriceBdt),
        countdownLocal: isoToDatetimeLocal(item.countdownEndAt),
        countdownLabel: item.countdownLabel || 'স্পেশাল অফার শেষ হতে বাকি',
        sortOrder: String(item.sortOrder),
        isActive: item.isActive,
      });
    },
    [items]
  );

  const loadData = useCallback(
    async (preferredItemId?: string, isManual = false) => {
      setLoading(true);
      onError(null);
      const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
      try {
        const [res] = await Promise.all([api.getAdminSoftwareStore('all'), minSpin]);
        setItems(res.items || []);
        setOrders(res.orders || []);
        onPendingCountChange?.(
          (res.orders || []).filter((o) => o.status === 'pending').length
        );
        if (res.paymentSettings) {
          setBkashNumber(res.paymentSettings.bkashNumber);
          setBkashAccountType(res.paymentSettings.bkashAccountType);
          setPaymentNote(res.paymentSettings.paymentNote);
        }

        if ((res.items || []).length > 0) {
          const target = preferredItemId || selectedItemId;
          const matched =
            target !== 'new' ? res.items.find((it) => it.id === target) : undefined;
          hydrateDraft(matched || res.items[0]);
        } else {
          hydrateDraft(null);
        }
        if (isManual) {
          onNotice(
            `সফটওয়্যার স্টোর রিফ্রেশ হয়েছে (${(res.items || []).length}টি কার্ড, ${(res.orders || []).length}টি অর্ডার)।`
          );
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : 'সফটওয়্যার স্টোর ডাটা লোড করা যায়নি।');
      } finally {
        setLoading(false);
      }
    },
    [hydrateDraft, onError, onNotice, onPendingCountChange, selectedItemId]
  );

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!refreshPulse) return;
    void api
      .getAdminSoftwareStore('all')
      .then((res) => {
        setItems(res.items || []);
        setOrders(res.orders || []);
        onPendingCountChange?.(
          (res.orders || []).filter((o) => o.status === 'pending').length
        );
      })
      .catch(() => {});
  }, [refreshPulse, onPendingCountChange]);

  const handleSavePaymentSettings = async () => {
    onError(null);
    setSaving(true);
    try {
      await api.updateAdminSoftwareStoreSettings({
        bkashNumber: bkashNumber.trim(),
        bkashAccountType,
        paymentNote: paymentNote.trim(),
      });
      onNotice('বিকাশ পেমেন্ট সেটিংস সেভ করা হয়েছে।');
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'পেমেন্ট সেটিংস সেভ করা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  const handleThumbnailUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    onError(null);
    setThumbnailStatus(null);
    try {
      const dataUrl = await compressThumbnailFile(file);
      setThumbnailErrorPreview(false);
      setDraft((prev) => ({ ...prev, thumbnailUrl: dataUrl }));
      const msg = 'থাম্বনেইল ছবি যোগ হয়েছে — নিচে "কার্ড সেভ করুন" ক্লিক করতে ভুলবেন না।';
      setThumbnailStatus({ type: 'success', text: msg });
      onNotice(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'থাম্বনেইল আপলোড করা যায়নি।';
      setThumbnailStatus({ type: 'error', text: msg });
      onError(msg);
    }
  };

  const handleResolveThumbnailLink = async (rawTargetUrl?: string): Promise<string | null> => {
    const targetUrl = (rawTargetUrl ?? draft.thumbnailUrl).trim();
    if (!targetUrl || targetUrl.startsWith('data:')) return targetUrl || null;
    if (!isSafeHttpUrl(targetUrl)) {
      const msg = 'অনুগ্রহ করে বৈধ http:// বা https:// লিংক দিন।';
      setThumbnailStatus({ type: 'error', text: msg });
      onError(msg);
      return null;
    }

    onError(null);
    setThumbnailStatus(null);
    setResolvingThumbnail(true);
    try {
      const resolved = await api.resolveAdminSoftwareStoreThumbnail(targetUrl);
      setThumbnailErrorPreview(false);
      setDraft((prev) => ({ ...prev, thumbnailUrl: resolved.thumbnailUrl }));
      const msg =
        resolved.source === 'google_drive'
          ? 'Google Drive লিংক থেকে থাম্বনেইল প্রস্তুত হয়েছে — নিচে "কার্ড সেভ করুন" ক্লিক করুন।'
          : 'ফেসবুক লিংক থেকে থাম্বনেইল ছবি পাওয়া গেছে — নিচে "কার্ড সেভ করুন" ক্লিক করুন।';
      setThumbnailStatus({ type: 'success', text: msg });
      onNotice(msg);
      return resolved.thumbnailUrl;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'লিংক থেকে থাম্বনেইল ছবি আনা যায়নি।';
      setThumbnailStatus({ type: 'error', text: msg });
      onError(msg);
      return null;
    } finally {
      setResolvingThumbnail(false);
    }
  };

  const handleThumbnailLinkPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text')?.trim();
    if (pasted && isFacebookOrDriveThumbnailUrl(pasted)) {
      setTimeout(() => {
        void handleResolveThumbnailLink(pasted);
      }, 60);
    }
  };

  const handleSaveItem = async () => {
    onError(null);
    const title = draft.title.trim();
    const description = draft.description.trim();
    let thumbnailUrl = draft.thumbnailUrl.trim();
    const downloadUrl = draft.downloadUrl.trim();

    if (!title) {
      onError('সফটওয়্যারের টাইটেল লিখুন।');
      return;
    }
    if (!description) {
      onError('সফটওয়্যারের বর্ণনা লিখুন।');
      return;
    }
    if (thumbnailUrl && !isSafeThumbnailSrc(thumbnailUrl)) {
      onError('থাম্বনেইল অবশ্যই বৈধ PNG/JPG/WebP ছবি অথবা http:// / https:// লিংক হতে হবে।');
      return;
    }
    if (downloadUrl && !isSafeHttpUrl(downloadUrl)) {
      onError('ডাউনলোড লিংক অবশ্যই বৈধ http:// বা https:// লিংক হতে হবে।');
      return;
    }

    const regularPriceBdt = Number(draft.regularPriceBdt || 0);
    const offerPriceBdt = Number(draft.offerPriceBdt || 0);
    const sortOrder = Number(draft.sortOrder || 10);
    const countdownEndAt = datetimeLocalToIso(draft.countdownLocal);

    setSaving(true);
    try {
      if (
        thumbnailUrl &&
        !thumbnailUrl.startsWith('data:') &&
        isFacebookOrDriveThumbnailUrl(thumbnailUrl)
      ) {
        const resolved = await api.resolveAdminSoftwareStoreThumbnail(thumbnailUrl);
        thumbnailUrl = resolved.thumbnailUrl;
        setThumbnailErrorPreview(false);
        setDraft((prev) => ({ ...prev, thumbnailUrl }));
      }

      if (selectedItemId === 'new') {
        const res = await api.createAdminSoftwareStoreItem({
          title,
          description,
          thumbnailUrl,
          downloadUrl,
          regularPriceBdt,
          offerPriceBdt,
          countdownEndAt,
          countdownLabel: draft.countdownLabel.trim() || 'স্পেশাল অফার শেষ হতে বাকি',
          sortOrder: Number.isFinite(sortOrder) ? sortOrder : 10,
          isActive: draft.isActive,
        });
        onNotice(`"${res.item.title}" সফটওয়্যার কার্ড যুক্ত হয়েছে।`);
        await loadData(res.item.id);
      } else {
        const res = await api.updateAdminSoftwareStoreItem(selectedItemId, {
          title,
          description,
          thumbnailUrl,
          downloadUrl,
          regularPriceBdt,
          offerPriceBdt,
          countdownEndAt,
          countdownLabel: draft.countdownLabel.trim() || 'স্পেশাল অফার শেষ হতে বাকি',
          sortOrder: Number.isFinite(sortOrder) ? sortOrder : 10,
          isActive: draft.isActive,
        });
        onNotice(`"${res.item.title}" কার্ডটি আপডেট হয়েছে।`);
        await loadData(res.item.id);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'সফটওয়্যার কার্ড সেভ করা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (id: string) => {
    onError(null);
    setSaving(true);
    try {
      await api.deleteAdminSoftwareStoreItem(id);
      setConfirmDeleteItemId(null);
      onNotice('সফটওয়্যার কার্ডটি মুছে ফেলা হয়েছে।');
      await loadData('new');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'কার্ডটি মুছে ফেলা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewOrder = async (order: SoftwareStoreOrderRecord, action: 'approve' | 'reject') => {
    onError(null);
    setSaving(true);
    const adminNote = (noteByOrderId[order.id] ?? order.adminNote ?? '').trim();
    try {
      if (action === 'approve') {
        await api.approveSoftwareStoreOrder(order.id, adminNote);
        onNotice(`${order.buyerName} (${order.bkashTrxId}) এর অর্ডার অনুমোদিত হয়েছে — ডাউনলোড চালু হয়েছে।`);
      } else {
        await api.rejectSoftwareStoreOrder(order.id, adminNote);
        onNotice(`${order.buyerName} (${order.bkashTrxId}) এর অর্ডার বাতিল করা হয়েছে।`);
      }
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'অর্ডার আপডেট করা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  const handleResetOrderDevice = async (order: SoftwareStoreOrderRecord) => {
    onError(null);
    setSaving(true);
    try {
      await api.resetSoftwareStoreOrderDeviceLock(order.id);
      onNotice(`${order.buyerName} (${order.bkashTrxId})-এর ডিভাইস লক রিসেট ও আনলক করা হয়েছে।`);
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ডিভাইস লক রিসেট করা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    onError(null);
    setSaving(true);
    try {
      await api.deleteSoftwareStoreOrder(orderId);
      setConfirmDeleteOrderId(null);
      onNotice('অর্ডার রেকর্ডটি মুছে ফেলা হয়েছে।');
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'অর্ডারটি মুছে ফেলা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  const pendingCount = orders.filter((o) => o.status === 'pending').length;
  const approvedCount = orders.filter((o) => o.status === 'approved').length;
  const rejectedCount = orders.filter((o) => o.status === 'rejected').length;

  const filteredOrders =
    orderFilter === 'all' ? orders : orders.filter((o) => o.status === orderFilter);

  return (
    <div className="space-y-4">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubTab('orders')}
            className={`hb-btn-anim inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-all ${
              subTab === 'orders'
                ? 'border-rose-400 bg-gradient-to-r from-rose-600 to-pink-600 text-white shadow-sm'
                : 'border-rose-200/90 bg-rose-50/85 text-rose-800 hover:bg-rose-100 dark:border-rose-700/70 dark:bg-rose-950/45 dark:text-rose-200 dark:hover:bg-rose-900/60'
            }`}
          >
            <CreditCard className="h-3.5 w-3.5" />
            <span>বিকাশ অর্ডার অনুমোদন ({pendingCount} অপেক্ষমাণ)</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`hb-btn-anim inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-all ${
              subTab === 'catalog'
                ? 'border-teal-400 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                : 'border-teal-200/90 bg-teal-50/85 text-teal-800 hover:bg-teal-100 dark:border-teal-700/70 dark:bg-teal-950/45 dark:text-teal-200 dark:hover:bg-teal-900/60'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>সফটওয়্যার কার্ড ও বিকাশ সেটিংস ({items.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadData(undefined, true)}
          disabled={loading}
          className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/90 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'রিফ্রেশ হচ্ছে…' : 'রিফ্রেশ'}</span>
        </button>
      </div>

      {/* SUBTAB 1: bKash Orders Review */}
      {subTab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: 'pending',
                  label: `অপেক্ষমাণ (${pendingCount})`,
                  active:
                    'border-amber-400 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs',
                  inactive:
                    'border-amber-200/90 bg-amber-50/85 text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/55',
                },
                {
                  id: 'approved',
                  label: `অনুমোদিত (${approvedCount})`,
                  active:
                    'border-emerald-400 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-xs',
                  inactive:
                    'border-emerald-200/90 bg-emerald-50/85 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/55',
                },
                {
                  id: 'rejected',
                  label: `বাতিল (${rejectedCount})`,
                  active:
                    'border-rose-400 bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-xs',
                  inactive:
                    'border-rose-200/90 bg-rose-50/85 text-rose-800 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200 dark:hover:bg-rose-900/55',
                },
                {
                  id: 'all',
                  label: `সকল অর্ডার (${orders.length})`,
                  active:
                    'border-sky-400 bg-gradient-to-r from-sky-600 to-blue-600 text-white shadow-xs',
                  inactive:
                    'border-sky-200/90 bg-sky-50/85 text-sky-800 hover:bg-sky-100 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-200 dark:hover:bg-sky-900/55',
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setOrderFilter(f.id)}
                className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                  orderFilter === f.id ? f.active : f.inactive
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredOrders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              এই ক্যাটাগরিতে কোনো বিকাশ অর্ডার নেই।
            </div>
          ) : (
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {filteredOrders.map((order) => {
                const noteVal = noteByOrderId[order.id] ?? order.adminNote ?? '';
                const statusColor =
                  order.status === 'approved'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : order.status === 'rejected'
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-amber-700 dark:text-amber-400';
                const statusText =
                  order.status === 'approved'
                    ? 'অনুমোদিত'
                    : order.status === 'rejected'
                      ? 'বাতিল'
                      : 'অপেক্ষমাণ';

                return (
                  <div key={order.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {order.buyerName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-600 dark:text-slate-300">
                            {order.buyerEmail}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={`font-semibold ${statusColor}`}>{statusText}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-medium text-teal-700 dark:text-teal-400">
                            {order.softwareTitle}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold tabular-nums">
                            ৳ {order.amountBdt.toLocaleString('en-US')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            TrxID:{' '}
                            <strong className="font-mono text-slate-900 dark:text-slate-100">
                              {order.bkashTrxId}
                            </strong>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <Clock className="h-3 w-3" />
                          <span>জমা: {new Date(order.createdAt).toLocaleString()}</span>
                          {order.reviewedBy && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>যাচাই: {order.reviewedBy}</span>
                            </>
                          )}
                          {order.deviceCode && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-teal-700 dark:text-teal-300">
                                {order.deviceCode} ({order.deviceLabel || 'Device'})
                              </span>
                            </>
                          )}
                        </div>

                        {order.deviceLockedByViolation && (
                          <div className="mt-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200">
                            সতর্কতা: অন্য ডিভাইস ({order.lastBlockedDeviceLabel || 'Unknown'}) থেকে ডাউনলোড/অর্ডারের চেষ্টা ধরা পড়ায় স্বয়ংক্রিয়ভাবে লক হয়েছে
                            {order.deviceBlockedAttempts ? ` · মোট ব্লক: ${order.deviceBlockedAttempts} বার` : ''}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {(order.deviceCode || order.deviceLockedByViolation) && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleResetOrderDevice(order)}
                            className={`hb-btn-anim inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                              order.deviceLockedByViolation
                                ? 'border-rose-400 bg-rose-600 text-white hover:bg-rose-700'
                                : 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-200'
                            }`}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>
                              {order.deviceLockedByViolation ? 'আনলক ও ডিভাইস রিসেট' : 'ডিভাইস রিসেট'}
                            </span>
                          </button>
                        )}
                        {order.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleReviewOrder(order, 'approve')}
                            className="hb-btn-anim inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>অ্যাপ্রুভ করুন</span>
                          </button>
                        )}
                        {order.status !== 'rejected' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleReviewOrder(order, 'reject')}
                            className="hb-btn-anim inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>বাতিল</span>
                          </button>
                        )}

                        {confirmDeleteOrderId === order.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDeleteOrder(order.id)}
                              className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                            >
                              নিশ্চিত মুছুন
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteOrderId(null)}
                              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                            >
                              না
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteOrderId(order.id)}
                            className="rounded-lg border border-rose-200 bg-rose-50/90 p-1.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                            aria-label="অর্ডার মুছুন"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={noteVal}
                        onChange={(e) =>
                          setNoteByOrderId((prev) => ({ ...prev, [order.id]: e.target.value }))
                        }
                        placeholder="ঐচ্ছিক অ্যাডমিন নোট (যেমন: বাতিল করলে কারণ লিখুন বা অনুমোদন মন্তব্য)…"
                        className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: Catalog & bKash Settings */}
      {subTab === 'catalog' && (
        <div className="space-y-5">
          {/* bKash Receiver Settings Card */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  বিকাশ (bKash) রিসিভার নম্বর ও নির্দেশনা
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  শিক্ষার্থীরা ডাউনলোডে ক্লিক করলে এই বিকাশ নম্বর ও নির্দেশনা পপ-আপে দেখতে পাবে।
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSavePaymentSettings()}
                className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#E2136E] to-[#C2105E] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>সেটিংস সেভ</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  বিকাশ নম্বর
                </label>
                <input
                  type="text"
                  value={bkashNumber}
                  onChange={(e) => setBkashNumber(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  অ্যাকাউন্ট ধরন
                </label>
                <select
                  value={bkashAccountType}
                  onChange={(e) =>
                    setBkashAccountType(
                      e.target.value as SoftwareStorePaymentSettings['bkashAccountType']
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="Personal">Personal (Send Money)</option>
                  <option value="Merchant">Merchant (Payment)</option>
                  <option value="Agent">Agent (Cash Out)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                শিক্ষার্থীদের জন্য পেমেন্ট নির্দেশনা
              </label>
              <textarea
                rows={2}
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Software Items Selector */}
          <div className="flex flex-wrap items-center gap-1.5">
            {items.map((it, idx) => {
              const storePalettes = [
                {
                  active:
                    'border-emerald-400 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm',
                  inactive:
                    'border-emerald-200/90 bg-emerald-50/85 text-emerald-900 hover:border-emerald-400 dark:border-emerald-700/70 dark:bg-emerald-950/45 dark:text-emerald-200',
                },
                {
                  active:
                    'border-sky-400 bg-gradient-to-r from-sky-600 to-blue-600 text-white shadow-sm',
                  inactive:
                    'border-sky-200/90 bg-sky-50/85 text-sky-900 hover:border-sky-400 dark:border-sky-700/70 dark:bg-sky-950/45 dark:text-sky-200',
                },
                {
                  active:
                    'border-violet-400 bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-sm',
                  inactive:
                    'border-violet-200/90 bg-violet-50/85 text-violet-900 hover:border-violet-400 dark:border-violet-700/70 dark:bg-violet-950/45 dark:text-violet-200',
                },
                {
                  active:
                    'border-amber-400 bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm',
                  inactive:
                    'border-amber-200/90 bg-amber-50/85 text-amber-900 hover:border-amber-400 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200',
                },
              ];
              const p = storePalettes[idx % storePalettes.length];
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => hydrateDraft(it)}
                  className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                    selectedItemId === it.id ? p.active : p.inactive
                  }`}
                >
                  {it.title}
                  {!it.isActive ? ' (বন্ধ)' : ''}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => hydrateDraft(null)}
              className={`hb-btn-anim inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                selectedItemId === 'new'
                  ? 'border-indigo-400 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm ring-2 ring-indigo-400/40'
                  : 'border-indigo-500/80 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs hover:from-indigo-500 hover:to-violet-500'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>নতুন সফটওয়্যার কার্ড</span>
            </button>
          </div>

          {/* Software Card Editor */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex items-center gap-2 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                <PackagePlus className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>
                  {selectedItemId === 'new' ? 'নতুন সফটওয়্যার কার্ড যোগ করুন' : 'সফটওয়্যার কার্ড এডিট করুন'}
                </span>
              </h4>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-teal-600"
                />
                <span>স্টোরে দৃশ্যমান (Active)</span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  সফটওয়্যারের টাইটেল *
                </label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  placeholder="যেমন: HB1 Auto Workflow Pro (Tool A)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  সফটওয়্যার ডাউনলোড লিংক (https://...)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    value={draft.downloadUrl}
                    onChange={(e) => {
                      setDownloadLinkCheck(null);
                      setDraft({ ...draft, downloadUrl: e.target.value });
                    }}
                    placeholder="Google Drive, Dropbox, OneDrive, MediaFire, GitHub Releases বা সরাসরি ফাইল লিংক"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  {isSafeHttpUrl(draft.downloadUrl) && (
                    <>
                      <button
                        type="button"
                        disabled={testingDownloadLink}
                        onClick={() => {
                          setTestingDownloadLink(true);
                          setDownloadLinkCheck(null);
                          void api
                            .testAdminSoftwareStoreDownloadLink({
                              downloadUrl: draft.downloadUrl.trim(),
                              title: draft.title.trim() || undefined,
                            })
                            .then((res) => {
                              if (res.isFolder) {
                                const fileList = res.files || [];
                                const previewNames = fileList
                                  .slice(0, 5)
                                  .map((f) => f.name)
                                  .join(', ');
                                const suffix = fileList.length > 5 ? ` … (+${fileList.length - 5}টি আরও)` : '';
                                setDownloadLinkCheck({
                                  type: 'success',
                                  text: `লিংক সক্রিয় আছে (Google Drive Folder) · মোট ${fileList.length}টি ফাইল পাওয়া গেছে: ${previewNames}${suffix}`,
                                });
                                return;
                              }
                              const bytes = res.contentLength ? Number(res.contentLength) : NaN;
                              const sizeLabel =
                                Number.isFinite(bytes) && bytes > 0
                                  ? bytes >= 1024 * 1024
                                    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
                                    : `${Math.max(1, Math.round(bytes / 1024))} KB`
                                  : 'সাইজ অজানা';
                              const providerName =
                                res.provider === 'gdrive'
                                  ? 'Google Drive'
                                  : res.provider === 'dropbox'
                                    ? 'Dropbox'
                                    : res.provider === 'onedrive'
                                      ? 'OneDrive'
                                      : res.provider === 'mediafire'
                                        ? 'MediaFire'
                                        : 'Direct URL';
                              setDownloadLinkCheck({
                                type: 'success',
                                text: `লিংক সক্রিয় আছে (${providerName}) · ফাইল: ${res.fileName} (${sizeLabel})`,
                              });
                            })
                            .catch((err) => {
                              setDownloadLinkCheck({
                                type: 'error',
                                text:
                                  err instanceof Error
                                    ? err.message
                                    : 'লিংকটি যাচাই করা যায়নি। শেয়ারিং পারমিশন পরীক্ষা করুন।',
                              });
                            })
                            .finally(() => setTestingDownloadLink(false));
                        }}
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300"
                        title="সার্ভার থেকে ডাউনলোড লিংকটি কাজ করে কিনা যাচাই করুন"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${testingDownloadLink ? 'animate-spin' : ''}`}
                        />
                        <span>{testingDownloadLink ? 'যাচাই…' : 'লিংক যাচাই'}</span>
                      </button>
                      <a
                        href={draft.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        title="ব্রাউজারে লিংক খুলুন"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    </>
                  )}
                </div>
                {downloadLinkCheck && (
                  <div
                    role="status"
                    className={`mt-1.5 flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed ${
                      downloadLinkCheck.type === 'success'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300'
                    }`}
                  >
                    {downloadLinkCheck.type === 'success' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{downloadLinkCheck.text}</span>
                  </div>
                )}
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  ক্রেতা কখনো এই মূল লিংক বা ফাইল হোস্টিংয়ের নাম দেখতে পাবে না। <strong>Google Drive-এর একক ফাইল এবং একাধিক ZIP রাখা ফোল্ডার</strong>—দুটোই সমর্থিত (Share → &ldquo;Anyone with the link&rdquo; → &ldquo;Viewer&rdquo;)। বড় সফটওয়্যার ২-৩টি ZIP করে ফোল্ডারে রাখলে ক্রেতা একে একে প্রতিটি পার্ট আমাদের ওয়েবসাইট থেকেই নিরাপদে ডাউনলোড করতে পারবে। (বি.দ্র.: MEGA লিংক ব্রাউজারে এনক্রিপ্টেড থাকে বলে সরাসরি স্ট্রিম হয় না।)
                </p>
              </div>
            </div>

            {/* Software Card Thumbnail Upload / URL */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  সফটওয়্যার থাম্বনেইল (কার্ডে ছবি দেখানোর জন্য)
                </label>
                {draft.thumbnailUrl.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setThumbnailErrorPreview(false);
                      setThumbnailStatus(null);
                      setDraft({ ...draft, thumbnailUrl: '' });
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 hover:underline dark:text-rose-400"
                  >
                    <X className="h-3 w-3" />
                    <span>থাম্বনেইল সরান</span>
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative flex aspect-[16/10] w-full shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white sm:w-44 dark:border-slate-700 dark:bg-slate-950">
                  {resolvingThumbnail ? (
                    <div className="flex flex-col items-center gap-1.5 px-2 text-center text-[11px] text-teal-600 dark:text-teal-400">
                      <RefreshCw className="h-5 w-5 animate-spin" />
                      <span>ফেসবুক থেকে ছবি আনা হচ্ছে…</span>
                    </div>
                  ) : isSafeThumbnailSrc(draft.thumbnailUrl) &&
                    !isFacebookOrDriveThumbnailUrl(draft.thumbnailUrl) &&
                    !thumbnailErrorPreview ? (
                    <img
                      src={isSafeThumbnailSrc(draft.thumbnailUrl)!}
                      alt={draft.title || 'Software thumbnail preview'}
                      referrerPolicy="no-referrer"
                      onError={() => setThumbnailErrorPreview(true)}
                      className="h-full w-full object-cover object-[50%_18%]"
                    />
                  ) : isFacebookOrDriveThumbnailUrl(draft.thumbnailUrl) ? (
                    <div className="flex flex-col items-center gap-1 px-2 text-center text-[11px] text-indigo-600 dark:text-indigo-400">
                      <Link2 className="h-5 w-5" />
                      <span>লিংক থেকে ছবি আনতে পাশে ক্লিক করুন</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-1 px-2 text-center text-[11px] text-slate-400 dark:text-slate-500">
                      <ImageIcon className="h-5 w-5" />
                      <span>কোনো থাম্বনেইল নেই</span>
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="hb-btn-anim inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-500 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
                      <Upload className="h-3.5 w-3.5" />
                      <span>থাম্বনেইল আপলোড করুন</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleThumbnailUpload(e)}
                        className="hidden"
                      />
                    </label>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      ১৬:৯ অনুপাতের PNG/JPG/WebP ছবি সেরা দেখাবে
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={
                        draft.thumbnailUrl.startsWith('data:')
                          ? ''
                          : draft.thumbnailUrl
                      }
                      onPaste={handleThumbnailLinkPaste}
                      onChange={(e) => {
                        setThumbnailErrorPreview(false);
                        setThumbnailStatus(null);
                        setDraft({ ...draft, thumbnailUrl: e.target.value });
                      }}
                      placeholder={
                        draft.thumbnailUrl.startsWith('data:')
                          ? 'ছবি সংযুক্ত রয়েছে (নতুন ফেসবুক/ছবির লিংক দিতে চাইলে এখানে পেস্ট করুন)'
                          : 'ফেসবুক পোস্ট/ছবির লিংক অথবা সরাসরি ছবির লিংক পেস্ট করুন (https://...)'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    {isFacebookOrDriveThumbnailUrl(draft.thumbnailUrl) && (
                      <button
                        type="button"
                        disabled={resolvingThumbnail || saving}
                        onClick={() => void handleResolveThumbnailLink()}
                        className="hb-btn-anim inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {resolvingThumbnail ? (
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" />
                        )}
                        <span>ছবি আনুন</span>
                      </button>
                    )}
                  </div>
                  {thumbnailStatus ? (
                    <p
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                        thumbnailStatus.type === 'success'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300'
                      }`}
                    >
                      {thumbnailStatus.text}
                    </p>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      ফেসবুকে Public পোস্ট করে পোস্টের লিংক বা ছবির &ldquo;Copy image address&rdquo; এখানে পেস্ট করলেই থাম্বনেইল স্বয়ংক্রিয়ভাবে যুক্ত হয়ে যাবে।
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                ডেসক্রিপশন (বিস্তারিত বিবরণ ও ফিচার) *
              </label>
              <textarea
                rows={3}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="সফটওয়্যারটি দিয়ে কী কী কাজ করা যায় ও কী সুবিধা পাওয়া যাবে তা লিখুন…"
                className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  রেগুলার মূল্য (৳ BDT)
                </label>
                <input
                  type="number"
                  min={0}
                  value={draft.regularPriceBdt}
                  onChange={(e) => setDraft({ ...draft, regularPriceBdt: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  অফার / বিক্রয় মূল্য (৳ BDT)
                </label>
                <input
                  type="number"
                  min={0}
                  value={draft.offerPriceBdt}
                  onChange={(e) => setDraft({ ...draft, offerPriceBdt: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  কার্ড ক্রম (Sort Order)
                </label>
                <input
                  type="number"
                  min={1}
                  value={draft.sortOrder}
                  onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Countdown Timer Configuration */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-900/50">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    কাউন্টডাউন টাইটেল / লেবেল
                  </label>
                  <input
                    type="text"
                    value={draft.countdownLabel}
                    onChange={(e) => setDraft({ ...draft, countdownLabel: e.target.value })}
                    placeholder="স্পেশাল অফার শেষ হতে বাকি"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    কাউন্টডাউন শেষ হওয়ার সময়
                  </label>
                  <input
                    type="datetime-local"
                    value={draft.countdownLocal}
                    onChange={(e) => setDraft({ ...draft, countdownLocal: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">দ্রুত সেট:</span>
                {[
                  { label: '+২৪ ঘণ্টা', hours: 24 },
                  { label: '+৩ দিন', hours: 72 },
                  { label: '+৭ দিন', hours: 168 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, countdownLocal: addHoursDatetimeLocal(preset.hours) })
                    }
                    className="rounded border border-amber-300/80 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, countdownLocal: '' })}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  টাইমার সরান
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                {selectedItemId !== 'new' &&
                  (confirmDeleteItemId === selectedItemId ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDeleteItem(selectedItemId)}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                      >
                        হ্যাঁ, কার্ড মুছে ফেলুন
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteItemId(null)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                      >
                        না
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteItemId(selectedItemId)}
                      className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>কার্ড মুছুন</span>
                    </button>
                  ))}
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveItem()}
                className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>
                  {saving
                    ? 'সেভ হচ্ছে…'
                    : selectedItemId === 'new'
                      ? 'কার্ড যুক্ত করুন'
                      : 'কার্ড সেভ করুন'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
