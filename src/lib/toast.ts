export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  durationMs: number;
}

type ToastListener = (items: ToastItem[]) => void;

let nextToastId = 1;
let toasts: ToastItem[] = [];
const listeners = new Set<ToastListener>();
const timers = new Map<number, number>();

function notify() {
  const snapshot = [...toasts];
  listeners.forEach((listener) => listener(snapshot));
}

export function dismissToast(id: number) {
  const timer = timers.get(id);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timers.delete(id);
  }
  toasts = toasts.filter((t) => t.id !== id);
  notify();
}

export function showToast(kind: ToastKind, message: string, durationMs?: number) {
  const trimmed = message.trim();
  if (!trimmed) return;
  const resolvedDuration = durationMs ?? (kind === 'error' ? 4600 : 3000);

  // Deduplicate identical active message so rapid clicks feel clean
  const existing = toasts.find((t) => t.kind === kind && t.message === trimmed);
  if (existing) {
    dismissToast(existing.id);
  }

  const id = nextToastId++;
  const entry: ToastItem = { id, kind, message: trimmed, durationMs: resolvedDuration };
  toasts = [...toasts.slice(-3), entry];
  notify();

  const timer = window.setTimeout(() => {
    dismissToast(id);
  }, resolvedDuration);
  timers.set(id, timer);
}

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  listener([...toasts]);
  return () => {
    listeners.delete(listener);
  };
}

export const toast = {
  success: (message: string, durationMs?: number) => showToast('success', message, durationMs),
  error: (message: string, durationMs?: number) => showToast('error', message, durationMs),
  info: (message: string, durationMs?: number) => showToast('info', message, durationMs),
  dismiss: dismissToast,
};

/** Copy text reliably (with textarea fallback) and emit a clear toast notification. */
export async function copyWithToast(
  text: string,
  successMessage = 'কপি করা হয়েছে!'
): Promise<boolean> {
  const value = String(text ?? '');
  if (!value) {
    toast.error('কপি করার মতো কোনো তথ্য নেই।');
    return false;
  }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      toast.success(successMessage);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    if (ok) {
      toast.success(successMessage);
      return true;
    }
  } catch {
    // Ignore and notify error below
  }

  toast.error('কপি করা যায়নি। অনুগ্রহ করে ম্যানুয়ালি সিলেক্ট করে কপি করুন।');
  return false;
}
