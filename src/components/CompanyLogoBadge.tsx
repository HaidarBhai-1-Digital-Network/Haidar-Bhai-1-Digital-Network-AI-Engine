import { useEffect, useState } from 'react';

interface CompanyLogoBadgeProps {
  logoUrl?: string | null;
  companyName?: string;
  className?: string;
  fallbackText?: string;
}

export function CompanyLogoBadge({
  logoUrl,
  companyName = 'Haidar Bhai 1 Digital Network',
  className = 'h-8 w-8 sm:h-9 sm:w-9',
  fallbackText = 'HB1',
}: CompanyLogoBadgeProps) {
  const [imgError, setImgError] = useState(false);
  const trimmedUrl = typeof logoUrl === 'string' ? logoUrl.trim() : '';

  useEffect(() => {
    setImgError(false);
  }, [trimmedUrl]);

  if (trimmedUrl && !imgError) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200/90 bg-white p-0.5 shadow-2xs dark:border-slate-700/80 dark:bg-slate-900 ${className}`}
      >
        <img
          src={trimmedUrl}
          alt={`${companyName} logo`}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full rounded-[5px] object-contain"
        />
      </div>
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-lg bg-teal-700 font-display text-xs font-bold text-white dark:bg-teal-600 ${className}`}
    >
      {fallbackText}
    </div>
  );
}
