"use client";

export default function ProjectTaskLoadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
      <p role="alert" className="text-sm font-semibold text-gray-600">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
      >
        Retry task loading
      </button>
    </div>
  );
}
