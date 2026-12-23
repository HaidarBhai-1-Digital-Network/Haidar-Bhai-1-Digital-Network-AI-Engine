import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { dismissToast, subscribeToasts, type ToastItem } from '../lib/toast';

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    return subscribeToasts(setItems);
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed top-4 right-4 left-4 z-[200] flex flex-col items-end gap-2 sm:left-auto sm:w-full sm:max-w-sm"
    >
      {items.map((item) => {
        const tone =
          item.kind === 'success'
            ? {
                shell:
                  'border-emerald-500/45 bg-slate-950/95 text-emerald-50 shadow-emerald-950/40 dark:bg-[#0B1416]/95',
                iconWrap: 'bg-emerald-500/20 text-emerald-400',
                bar: 'bg-emerald-400',
                Icon: CheckCircle2,
              }
            : item.kind === 'error'
              ? {
                  shell:
                    'border-rose-500/50 bg-slate-950/95 text-rose-50 shadow-rose-950/45 dark:bg-[#190C10]/95',
                  iconWrap: 'bg-rose-500/20 text-rose-400',
                  bar: 'bg-rose-400',
                  Icon: AlertCircle,
                }
              : {
                  shell:
                    'border-sky-500/45 bg-slate-950/95 text-sky-50 shadow-sky-950/40 dark:bg-[#0B1320]/95',
                  iconWrap: 'bg-sky-500/20 text-sky-400',
                  bar: 'bg-sky-400',
                  Icon: Info,
                };
        const Icon = tone.Icon;

        return (
          <div
            key={item.id}
            role={item.kind === 'error' ? 'alert' : 'status'}
            className={`hb-toast-enter pointer-events-auto relative flex w-full items-start gap-2.5 overflow-hidden rounded-xl border px-3.5 py-2.5 shadow-2xl backdrop-blur-md sm:w-auto sm:min-w-[260px] sm:max-w-sm ${tone.shell}`}
          >
            <div
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${tone.iconWrap}`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <p className="min-w-0 flex-1 pt-0.5 text-xs font-medium leading-relaxed break-words">
              {item.message}
            </p>
            <button
              type="button"
              data-no-anim="true"
              onClick={() => dismissToast(item.id)}
              aria-label="Close notification"
              className="mt-0.5 shrink-0 rounded-md p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <span
              aria-hidden="true"
              style={{ animationDuration: `${item.durationMs}ms` }}
              className={`hb-toast-progress absolute inset-x-0 bottom-0 h-[2.5px] origin-left ${tone.bar}`}
            />
          </div>
        );
      })}
    </div>
  );
}
