import {
  Check,
  CheckCircle2,
  Clock,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type {
  CourseRecord,
  PaidVerificationRequest,
  PaidVerificationRequestStatus,
  PurchaseVerificationType,
  SoftwareResourceRecord,
  VerifiedPurchaseRecord,
} from '../types';

interface VerifiedBuyersTabProps {
  courses: CourseRecord[];
  softwareResources: SoftwareResourceRecord[];
  requireStudentVerification: boolean;
  onNotice: (msg: string) => void;
  onError: (msg: string | null) => void;
  onPendingCountChange?: (count: number) => void;
  onRequestsChanged?: () => void;
  refreshPulse?: number;
}

const TYPE_LABELS: Record<PurchaseVerificationType, string> = {
  course: 'Course Buyer',
  software: 'Software Buyer',
  bundle: 'Course + Software',
};

export function VerifiedBuyersTab({
  courses,
  softwareResources,
  requireStudentVerification,
  onNotice,
  onError,
  onPendingCountChange,
  onRequestsChanged,
  refreshPulse = 0,
}: VerifiedBuyersTabProps) {
  const [buyers, setBuyers] = useState<VerifiedPurchaseRecord[]>([]);
  const [paidRequests, setPaidRequests] = useState<PaidVerificationRequest[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [requestFilter, setRequestFilter] = useState<PaidVerificationRequestStatus | 'all'>('pending');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const [webhookConfigured, setWebhookConfigured] = useState(false);
  const [externalLookupConfigured, setExternalLookupConfigured] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');

  // Single buyer form
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [purchaseType, setPurchaseType] = useState<PurchaseVerificationType>('course');
  const [productName, setProductName] = useState('');
  const [orderId, setOrderId] = useState('');
  const [notes, setNotes] = useState('');

  // Bulk import toggle
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');

  const loadBuyers = useCallback(
    async (query?: string, isManual = false) => {
      setLoading(true);
      const minSpin = isManual ? new Promise((r) => window.setTimeout(r, 380)) : Promise.resolve();
      try {
        const [buyersRes, requestsRes] = await Promise.all([
          api.listVerifiedStudents(query),
          api.listPaidVerificationRequests(),
          minSpin,
        ]);
        setBuyers(buyersRes.buyers);
        setWebhookConfigured(buyersRes.webhookConfigured);
        setExternalLookupConfigured(buyersRes.externalLookupConfigured);
        setPaidRequests(requestsRes.requests);
        setPendingCount(requestsRes.pendingCount);
        onPendingCountChange?.(requestsRes.pendingCount);
        if (isManual) {
          onNotice(
            `তালিকা রিফ্রেশ হয়েছে (${buyersRes.buyers.length} জন ক্রেতা, ${requestsRes.pendingCount}টি পেন্ডিং)।`
          );
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Failed to load verified buyers.');
      } finally {
        setLoading(false);
      }
    },
    [onError, onNotice, onPendingCountChange]
  );

  useEffect(() => {
    void loadBuyers();
  }, [loadBuyers]);

  useEffect(() => {
    if (!refreshPulse) return;
    void loadBuyers(search);
  }, [refreshPulse, loadBuyers, search]);

  const handleApproveRequest = async (reqItem: PaidVerificationRequest) => {
    onError(null);
    setReviewingId(reqItem.id);
    try {
      const res = await api.approvePaidVerificationRequest(reqItem.id, {
        adminNote: (noteDrafts[reqItem.id] || '').trim(),
      });
      setPendingCount(res.pendingCount);
      onPendingCountChange?.(res.pendingCount);
      onNotice(`${reqItem.email} (Order/TrxID: ${reqItem.orderId}) অনুমোদিত হয়েছে এবং Paid অ্যাক্সেস চালু হয়েছে।`);
      await loadBuyers(search);
      onRequestsChanged?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'অনুমোদন করা যায়নি।');
    } finally {
      setReviewingId(null);
    }
  };

  const handleRejectRequest = async (reqItem: PaidVerificationRequest) => {
    onError(null);
    setReviewingId(reqItem.id);
    try {
      const note = (noteDrafts[reqItem.id] || '').trim();
      const res = await api.rejectPaidVerificationRequest(reqItem.id, {
        adminNote: note || 'প্রদত্ত Order / Transaction ID যাচাই করা যায়নি। সঠিক ID দিন।',
      });
      setPendingCount(res.pendingCount);
      onPendingCountChange?.(res.pendingCount);
      onNotice(`${reqItem.email}-এর আবেদন বাতিল (Reject) করা হয়েছে।`);
      await loadBuyers(search);
      onRequestsChanged?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'বাতিল করা যায়নি।');
    } finally {
      setReviewingId(null);
    }
  };

  const handleAddBuyer = async (e: FormEvent) => {
    e.preventDefault();
    onError(null);
    setSubmitting(true);
    try {
      const res = await api.addVerifiedStudent({
        email,
        fullName,
        phone,
        purchaseType,
        productName,
        orderId,
        notes,
        isActive: true,
      });
      onNotice(`Verified purchase saved for ${res.buyer.email}.`);
      setEmail('');
      setFullName('');
      setPhone('');
      setProductName('');
      setOrderId('');
      setNotes('');
      await loadBuyers(search);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save verified buyer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkImport = async () => {
    onError(null);
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      onError('Paste at least one CSV line: email,fullName,phone,type(course|software),productName,orderId');
      return;
    }

    const entries = lines.map((line) => {
      const parts = line.split(',').map((p) => p.trim());
      const rawType = (parts[3] || '').toLowerCase();
      const parsedType: PurchaseVerificationType =
        rawType === 'software' || rawType === 'bundle' ? rawType : 'course';
      return {
        email: parts[0] || '',
        fullName: parts[1] || '',
        phone: parts[2] || '',
        purchaseType: parsedType,
        productName: parts[4] || '',
        orderId: parts[5] || '',
      };
    });

    setSubmitting(true);
    try {
      const res = await api.bulkImportVerifiedStudents(entries);
      setBuyers(res.buyers);
      setBulkText('');
      setBulkOpen(false);
      onNotice(`Imported ${res.imported} verified buyer(s) (skipped ${res.skipped}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (buyer: VerifiedPurchaseRecord) => {
    onError(null);
    try {
      await api.updateVerifiedStudent(buyer.id, { isActive: !buyer.isActive });
      onNotice(
        `${buyer.email} access ${buyer.isActive ? 'suspended' : 'activated'}.`
      );
      await loadBuyers(search);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleDelete = async (buyer: VerifiedPurchaseRecord) => {
    onError(null);
    try {
      await api.deleteVerifiedStudent(buyer.id);
      onNotice(`Removed ${buyer.email} from verified buyers.`);
      await loadBuyers(search);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete buyer record.');
    }
  };

  const activeCount = buyers.filter((b) => b.isActive).length;
  const courseCount = buyers.filter((b) => b.isActive && b.purchaseType === 'course').length;
  const softwareCount = buyers.filter((b) => b.isActive && b.purchaseType === 'software').length;

  const productSuggestions = [
    ...courses.map((c) => c.name),
    ...softwareResources.map((r) => r.name),
  ];

  const webhookEndpoint =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhooks/course-purchase`
      : '/api/webhooks/course-purchase';

  const filteredRequests = paidRequests.filter((r) =>
    requestFilter === 'all' ? true : r.status === requestFilter
  );

  return (
    <div className="space-y-5">
      {/* Status Overview Banner */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="hb-card-anim hb-stagger-1 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Pending Approvals</div>
          <div
            className={`mt-1 flex items-center gap-1.5 font-mono text-lg font-semibold tabular-nums ${
              pendingCount > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <Clock className="h-4 w-4 shrink-0" />
            <span>{pendingCount}</span>
          </div>
        </div>
        <div className="hb-card-anim hb-stagger-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Registration Guard</div>
          <div
            className={`mt-1 flex items-center gap-1.5 text-xs font-semibold ${
              requireStudentVerification
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{requireStudentVerification ? 'Strict Admin Approval' : 'Admin Approval'}</span>
          </div>
        </div>
        <div className="hb-card-anim hb-stagger-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Buyers</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {activeCount}
          </div>
        </div>
        <div className="hb-card-anim hb-stagger-4 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Course / Software</div>
          <div className="mt-1 font-mono text-lg font-semibold text-teal-700 tabular-nums dark:text-teal-400">
            {courseCount} / {softwareCount}
          </div>
        </div>
      </div>

      {/* Pending Paid Student Approvals Queue */}
      <div className="rounded-xl border border-amber-300/80 bg-amber-50/55 p-4 space-y-3 dark:border-amber-800/70 dark:bg-amber-950/20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-amber-700 dark:text-amber-400" />
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                অপেক্ষমাণ পেইড স্টুডেন্ট অনুমোদন (Paid Approval Queue)
              </h4>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                ভুয়া Transaction ID প্রতিরোধে অ্যাডমিন অনুমোদন না দেওয়া পর্যন্ত কোনো পেইড শিক্ষার্থী ড্যাশবোর্ডে প্রবেশ করতে পারবে না।
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'pending', label: `Pending (${paidRequests.filter((r) => r.status === 'pending').length})` },
                { id: 'rejected', label: `Rejected (${paidRequests.filter((r) => r.status === 'rejected').length})` },
                { id: 'approved', label: `Approved (${paidRequests.filter((r) => r.status === 'approved').length})` },
                { id: 'all', label: `All (${paidRequests.length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setRequestFilter(f.id)}
                className={`hb-btn-anim rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  requestFilter === f.id
                    ? 'border-amber-600 bg-amber-600 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="rounded-lg border border-dashed border-amber-300/70 bg-white/70 px-4 py-4 text-center text-xs text-slate-500 dark:border-amber-800/50 dark:bg-slate-900/50 dark:text-slate-400">
            {requestFilter === 'pending'
              ? 'বর্তমানে অনুমোদনের অপেক্ষায় কোনো পেইড স্টুডেন্ট আবেদন নেই।'
              : 'এই ক্যাটাগরিতে কোনো আবেদন পাওয়া যায়নি।'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredRequests.map((reqItem) => {
              const isBusy = reviewingId === reqItem.id;
              return (
                <div
                  key={reqItem.id}
                  className="hb-card-anim flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#111827]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {reqItem.fullName || reqItem.email}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          reqItem.requestType === 'upgrade'
                            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                            : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                        }`}
                      >
                        {reqItem.requestType === 'upgrade' ? 'Free → Paid Upgrade' : 'New Registration'}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          reqItem.status === 'pending'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : reqItem.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {reqItem.status}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                      <span>{reqItem.email}</span>
                      {reqItem.phone && <span>· {reqItem.phone}</span>}
                      <span>· {new Date(reqItem.updatedAt || reqItem.createdAt).toLocaleString()}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 font-mono text-xs font-bold text-teal-900 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-200">
                        Trx / Order ID: {reqItem.orderId}
                      </span>
                      {reqItem.adminNote && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Note: {reqItem.adminNote}
                        </span>
                      )}
                    </div>
                  </div>

                  {reqItem.status !== 'approved' && (
                    <div className="flex shrink-0 flex-col gap-2 sm:w-72">
                      <input
                        type="text"
                        value={noteDrafts[reqItem.id] ?? ''}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                        }
                        placeholder="Optional note / rejection reason..."
                        className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApproveRequest(reqItem)}
                          className="hb-btn-anim inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>অনুমোদন করুন</span>
                        </button>
                        {reqItem.status === 'pending' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRejectRequest(reqItem)}
                            className="hb-btn-anim inline-flex items-center justify-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>বাতিল</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Course Website Integration Info */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
            <Webhook className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <span>কোর্স/সফটওয়্যার বিক্রয় ওয়েবসাইট অটো-সিঙ্ক (Webhook & Live API)</span>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span
              className={`rounded px-2 py-0.5 font-medium ${
                webhookConfigured
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
              }`}
            >
              Webhook: {webhookConfigured ? 'Active' : 'Set COURSE_WEBHOOK_SECRET'}
            </span>
            <span
              className={`rounded px-2 py-0.5 font-medium ${
                externalLookupConfigured
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Live API: {externalLookupConfigured ? 'Connected' : 'Optional'}
            </span>
          </div>
        </div>
        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
          আপনার কোর্স বিক্রির ওয়েবসাইট থেকে অর্ডার সম্পন্ন হলে{' '}
          <code className="rounded bg-slate-200/80 px-1 py-0.5 font-mono text-[10px] dark:bg-slate-800">
            POST {webhookEndpoint}
          </code>{' '}
          ঠিকানায় <code className="font-mono text-[10px]">x-webhook-secret</code> হেডারসহ{' '}
          <code className="font-mono text-[10px]">
            {'{ email, fullName, phone, purchaseType, productName, orderId }'}
          </code>{' '}
          পাঠালে স্বয়ংক্রিয়ভাবে শিক্ষার্থী যাচাই হয়ে যাবে।
        </p>
      </div>

      {/* Add Verified Buyer Form */}
      <form
        onSubmit={handleAddBuyer}
        className="rounded-xl border border-slate-200 p-4 space-y-3 dark:border-slate-800"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              কোর্স বা সফটওয়্যার ক্রেতা যোগ করুন
            </h4>
          </div>
          <button
            type="button"
            onClick={() => setBulkOpen((v) => !v)}
            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/90 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{bulkOpen ? 'Close Bulk Import' : 'Bulk CSV Import'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Buyer Email *
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="student@example.com"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Full Name
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Student full name"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Phone / WhatsApp
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="01XXXXXXXXX"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Purchase Type *
            </label>
            <select
              value={purchaseType}
              onChange={(e) => setPurchaseType(e.target.value as PurchaseVerificationType)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="course">Course Buyer (কোর্স)</option>
              <option value="software">Software Buyer (সফটওয়্যার)</option>
              <option value="bundle">Bundle (Course + Software)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Course / Software Name
            </label>
            <input
              type="text"
              list="hb1-product-suggestions"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder="e.g. Digital Marketing / Tool A"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <datalist id="hb1-product-suggestions">
              {productSuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Order / Transaction ID *
            </label>
            <input
              type="text"
              required
              minLength={4}
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
              placeholder="e.g. ORD-1024 / BKA89X22P"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional admin note (e.g. bKash TrxID or batch name)"
            className="min-w-[220px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={submitting}
            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{submitting ? 'Saving…' : 'Verify & Add Buyer'}</span>
          </button>
        </div>
      </form>

      {/* Bulk CSV Import Panel */}
      {bulkOpen && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 space-y-3 dark:border-teal-900/50 dark:bg-teal-950/20">
          <div>
            <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
              Bulk CSV Import (একসাথে অনেক শিক্ষার্থী যোগ করুন)
            </h4>
            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
              প্রতি লাইনে ফরম্যাট:{' '}
              <code className="font-mono">email,fullName,phone,course|software|bundle,productName,orderId</code>
            </p>
          </div>
          <textarea
            rows={4}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'rahim@example.com,Abdur Rahim,01700000000,course,Digital Marketing,ORD-101\nkarim@example.com,Karim Mia,01800000000,software,Adobe Illustrator Batch Processing — Tool A,ORD-102'}
            className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setBulkOpen(false)}
              className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleBulkImport()}
              className="hb-btn-anim rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
            >
              Import Buyers
            </button>
          </div>
        </div>
      )}

      {/* Search & Buyers Table */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                const next = e.target.value;
                setSearch(next);
                void loadBuyers(next);
              }}
              placeholder="Search by email, name, phone, course/software, or Order ID..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-8 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadBuyers(search, true)}
            className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/90 px-3 py-2 text-xs font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5 font-medium">Buyer</th>
                <th className="px-3.5 py-2.5 font-medium">Purchase</th>
                <th className="px-3.5 py-2.5 font-medium">Order ID / Source</th>
                <th className="px-3.5 py-2.5 font-medium">Status</th>
                <th className="px-3.5 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {buyers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                    {loading
                      ? 'Loading verified buyers…'
                      : 'এখনো কোনো যাচাইকৃত কোর্স বা সফটওয়্যার ক্রেতা যোগ করা হয়নি।'}
                  </td>
                </tr>
              ) : (
                buyers.map((b) => (
                  <tr key={b.id}>
                    <td className="px-3.5 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {b.fullName || b.email}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{b.email}</div>
                      {b.phone && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {b.phone}
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          b.purchaseType === 'software'
                            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                            : b.purchaseType === 'bundle'
                              ? 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300'
                              : 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                        }`}
                      >
                        {TYPE_LABELS[b.purchaseType]}
                      </span>
                      {b.productName && (
                        <div className="mt-1 font-medium text-slate-700 dark:text-slate-300">
                          {b.productName}
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                        {b.orderId || 'Email-match'}
                      </div>
                      <div className="text-[10px] uppercase text-slate-400">{b.source}</div>
                    </td>
                    <td className="px-3.5 py-2.5">
                      {b.isActive ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-400">
                          <XCircle className="h-3.5 w-3.5" />
                          Revoked
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(b)}
                        className={`hb-btn-anim rounded border px-2 py-1 text-[11px] font-medium ${
                          b.isActive
                            ? 'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300'
                            : 'border-emerald-200 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                        }`}
                      >
                        {b.isActive ? 'Revoke' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(b)}
                        className="hb-btn-anim rounded border border-rose-200 bg-rose-50/90 p-1 text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                        aria-label={`Delete ${b.email}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
