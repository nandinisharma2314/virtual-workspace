import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export const settingsCard = "rounded-xl border border-gray-200/80 bg-white shadow-2xs";
export const settingsAction =
  "inline-flex min-h-10 shrink-0 items-center justify-center gap-2 self-start rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-indigo-600 sm:self-auto";

export function SettingsPanelHeading({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3 sm:items-center">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
          <Icon size={17} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold tracking-tight text-gray-900">{title}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{description}</p>
        </div>
      </div>
      {action}
    </div>
  );
}

export function SettingsEmpty({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <section
      className={`${settingsCard} flex min-h-48 flex-col items-center justify-center px-5 py-7 text-center`}
    >
      <span className="mb-3 grid size-11 place-items-center rounded-xl border border-violet-200/60 bg-violet-50 text-violet-600">
        <Icon size={21} aria-hidden="true" />
      </span>
      <h3 className="text-sm font-bold text-gray-900">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-600">{description}</p>
    </section>
  );
}

export function SettingsLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="grid gap-3 md:grid-cols-3">
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className={`${settingsCard} space-y-3 p-4 motion-safe:animate-pulse`}
        >
          <div className="h-3.5 w-2/5 rounded-full bg-slate-200" />
          <div className="h-3 w-3/4 rounded-full bg-slate-100" />
        </div>
      ))}
    </div>
  );
}
