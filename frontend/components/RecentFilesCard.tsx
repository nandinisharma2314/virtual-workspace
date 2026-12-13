
"use client";

import { openFile } from "@/lib/files";
import { toast } from "@/lib/toast";
import type { DashboardData } from "@/lib/dashboardTypes";
import { FileText, PenTool, File } from "lucide-react";
import Link from "next/link";

const iconMap: Record<string, { icon: React.ElementType; bgClass: string }> = {
  pdf: { icon: FileText, bgClass: "bg-[#F43F5E] text-white shadow-sm shadow-rose-500/20" },
  figma: { icon: PenTool, bgClass: "bg-[#1E293B] text-white shadow-sm shadow-slate-900/20" },
  doc: { icon: File, bgClass: "bg-[#2563EB] text-white shadow-sm shadow-blue-500/20" },
};

export default function RecentFilesCard({ recentFiles = [] }: { recentFiles?: DashboardData["recentFiles"] }) {
  return (
    <div className="w-full h-full flex-1 flex flex-col justify-between rounded-2xl border border-gray-200/80 bg-white p-4 sm:p-4.5 shadow-2xs overflow-hidden min-h-0">
      <div className="flex items-center justify-between shrink-0 mb-2 px-0.5">
        <h3 className="text-[14.5px] sm:text-[15px] font-bold text-[#111827] tracking-tight">
          Recent Files
        </h3>
        <Link href="/files" className="text-[12px] sm:text-[12.5px] font-bold text-indigo-600 hover:text-indigo-700 hover:underline transition-all">
          View all
        </Link>
      </div>

      {recentFiles.length > 0 ? (
        <ul className="flex-1 min-h-0 divide-y divide-gray-100/80 overflow-y-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] flex flex-col">
          {recentFiles.map((f) => {
            const cfg = iconMap[f.icon] || { icon: FileText, bgClass: "bg-[#F43F5E] text-white" };
            const Icon = cfg.icon;
            return (
              <li key={f.id}>
                <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-indigo-50" onClick={async () => {
                  const error = await openFile(f.id);
                  if (error) toast.error(error);
                }}>
                <span className={`flex h-9 w-9 sm:h-[38px] sm:w-[38px] shrink-0 items-center justify-center rounded-xl sm:rounded-[14px] ${cfg.bgClass}`}>
                  <Icon size={18} strokeWidth={2.3} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-slate-900">{f.name}</span>
                  <span className="mt-0.5 block text-xs text-slate-600">{f.updated}</span>
                </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex-1 flex items-center justify-center text-[12px] text-gray-400">
          No recent files
        </div>
      )}
    </div>
  );
}
