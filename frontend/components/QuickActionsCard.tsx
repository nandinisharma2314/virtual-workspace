"use client";

import Link from "next/link";
import {
  ClipboardPlus,
  FolderOpen,
  LayoutGrid,
  MessageSquare,
  Plus,
  UserPlus,
  Video,
  Zap,
} from "lucide-react";
import type { DashboardData, DashboardTaskFilter } from "@/lib/dashboardTypes";
import { useWorkspace } from "@/lib/WorkspaceContext";

const actionClass =
  "flex min-h-10 w-full items-center gap-1.5 rounded-lg border border-purple-100 bg-white/85 px-2 py-1.5 text-left text-xs font-semibold leading-tight text-gray-600 shadow-2xs hover:border-purple-200 hover:bg-white focus-visible:outline-indigo-600 md:min-h-5 md:py-0.5 md:text-[11px]";
const iconClass = "size-[13px] shrink-0 text-gray-500";

export default function QuickActionsCard({
  stats,
  onCreateTask,
  onSchedule,
}: {
  stats?: DashboardData["stats"];
  onCreateTask: () => void;
  onSchedule: () => void;
}) {
  const { can } = useWorkspace();
  const canOpenBoards = can("boards:read_all") || can("boards:read_assigned") || can("boards:create");
  const count = (filter: DashboardTaskFilter) => stats?.find((stat) => stat.filter === filter)?.value ?? "0";

  return (
    <section className="flex h-full min-h-0 w-full flex-col rounded-xl border border-purple-200/60 bg-gradient-to-br from-[#F8F5FF] via-[#FAF6FF] to-[#F3EEFF] p-3 shadow-2xs sm:p-3.5">
      <div className="flex shrink-0 items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-purple-200/50 bg-[#EDE5FF] text-violet-500">
          <Zap size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-[14px] font-extrabold leading-tight text-gray-900">Quick actions</h2>
          {stats && (
            <p className="mt-0.5 text-[11px] font-medium leading-tight text-gray-500">
              {count("today")} due today · {count("overdue")} overdue · {count("inProgress")} in progress
            </p>
          )}
        </div>
      </div>

      <div className="mt-2.5 grid min-h-0 flex-1 grid-cols-2 content-start gap-1.5 overflow-y-auto md:mt-2 md:gap-1">
        <Link href="/chat" className={actionClass}>
          <MessageSquare className={iconClass} aria-hidden="true" /> Open team chat
        </Link>
        {(can("meetings:create") || can("meetings:manage")) && (
          <button type="button" className={actionClass} onClick={onSchedule}>
            <Video className={iconClass} aria-hidden="true" /> Schedule a meeting
          </button>
        )}
        {canOpenBoards && (
          <Link href="/boards" className={actionClass}>
            <LayoutGrid className={iconClass} aria-hidden="true" /> Go to boards
          </Link>
        )}
        <Link href="/files" className={actionClass}>
          <FolderOpen className={iconClass} aria-hidden="true" /> Browse files
        </Link>
        {can("tasks:create") && (
          <button type="button" className={actionClass} onClick={onCreateTask}>
            <ClipboardPlus className={iconClass} aria-hidden="true" /> Create task
          </button>
        )}
        {can("projects:create") && (
          <Link href="/projects?create=1" className={actionClass}>
            <Plus className={iconClass} aria-hidden="true" /> Create project
          </Link>
        )}
        {can("members:invite") && (
          <Link href="/workspaces/settings#invite" className={actionClass}>
            <UserPlus className={iconClass} aria-hidden="true" /> Invite teammates
          </Link>
        )}
      </div>
    </section>
  );
}
