"use client";

import { useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

/**
 * Shown in place of content that couldn't be loaded, so a failed request never looks like
 * an empty list.
 */
export default function ErrorState({
  message,
  onRetry,
  className = "",
}: {
  message: string;
  onRetry?: () => unknown;
  className?: string;
}) {
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    if (!onRetry || retrying) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div role="alert" className={`flex flex-col items-center justify-center gap-3 p-8 text-center ${className}`}>
      <AlertCircle size={28} className="text-rose-400" />
      <p className="max-w-sm text-[13px] font-semibold text-gray-700">{message}</p>
      {onRetry && (
        <button
          onClick={retry}
          disabled={retrying}
          className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 shadow-xs hover:bg-gray-50 disabled:opacity-60"
        >
          <RefreshCw size={13} className={retrying ? "animate-spin" : ""} />
          {retrying ? "Retrying…" : "Try again"}
        </button>
      )}
    </div>
  );
}
