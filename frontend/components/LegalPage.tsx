import type { ReactNode } from "react";
import PublicTopbar from "@/components/PublicTopbar";

/** Shared shell for the public Privacy Policy / Terms pages. */
export default function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900">
      <PublicTopbar />
      <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-4 sm:px-6">
        <div className="rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-10">
          <h1 className="text-3xl font-black tracking-tight">{title}</h1>
          <p className="mt-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Last updated: {updated}
          </p>
          <div className="mt-6 space-y-4 text-sm leading-relaxed text-slate-600 [&_h2]:mt-8 [&_h2]:text-base [&_h2]:font-black [&_h2]:text-slate-900 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
