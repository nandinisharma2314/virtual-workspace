"use client";

import Link from "next/link";
import { Zap, MessageSquare, Video, LayoutGrid, FolderOpen } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";

type Stat = { label: string; value: string };

/** Shortcuts to common actions, with a one-line summary built from the dashboard's own numbers. */
export default function QuickActionsCard({ stats = [] }: { stats?: Stat[] }) {
  const { can } = useWorkspace();
  const value = (label: string) => stats.find((s) => s.label === label)?.value ?? "0";

  const actions = [
    { href: "/chat", label: "Open team chat", icon: MessageSquare, show: true },
    { href: "/meetings", label: "Schedule a meeting", icon: Video, show: can("meetings:create") || can("meetings:manage") },
    { href: "/boards", label: "Go to boards", icon: LayoutGrid, show: can("boards:read_all") || can("boards:read_assigned") || can("boards:create") },
    { href: "/files", label: "Browse files", icon: FolderOpen, show: true },
  ].filter((a) => a.show);

  return (
    <div className="w-full h-full flex-1 flex flex-col justify-between rounded-xl border border-purple-200/60 bg-gradient-to-br from-[#F8F5FF] via-[#FAF6FF] to-[#F3EEFF] p-3 sm:p-3.5 shadow-2xs overflow-hidden min-h-0">
      <div className="flex items-start gap-2.5 sm:gap-3 shrink-0">
        <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-[#EDE5FF] border border-purple-200/50 shadow-2xs mt-0.5">
          <Zap size={18} className="text-[#8B5CF6]" strokeWidth={2.3} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] sm:text-[14px] font-extrabold text-[#111827] leading-tight truncate">Quick actions</h3>
          <p className="text-[10.5px] sm:text-[11px] text-gray-500 font-medium leading-tight mt-0.5 truncate">
            {value("Tasks Due Today")} due today · {value("Overdue")} overdue · {value("In Progress")} in progress
          </p>
        </div>
      </div>

      <ul className="flex-1 min-h-0 mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 content-center overflow-y-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
        {actions.map(({ href, label, icon: Icon }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              className="flex w-full items-center gap-2 rounded-xl border border-white sm:border-purple-100 bg-white/85 px-2.5 py-1.5 text-left text-[11.5px] font-semibold text-[#4B5563] hover:bg-white hover:border-purple-200 shadow-2xs transition-all truncate"
            >
              <Icon size={13} className="text-[#6B7280] shrink-0" strokeWidth={2.2} />
              <span className="truncate">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
