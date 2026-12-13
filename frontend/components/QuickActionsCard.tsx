"use client";

import Link from "next/link";
import { ClipboardPlus, FolderOpen, LayoutGrid, MessageSquare, Plus, UserPlus, Video } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";

const actionClass = "flex min-h-11 items-center gap-2 rounded-xl border border-indigo-100 bg-white px-3 py-2 text-left text-sm font-semibold text-slate-700 hover:border-indigo-400";

export default function QuickActionsCard({ empty, onCreateTask, onSchedule }: {
  empty: boolean;
  onCreateTask: () => void;
  onSchedule: () => void;
}) {
  const { can } = useWorkspace();
  const canCreateBoard = can("boards:read_all") || can("boards:read_assigned") || can("boards:create");

  return (
    <section className="h-full space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
      <div>
        <h2 className="text-base font-bold text-slate-900">{empty ? "Get started" : "Quick actions"}</h2>
        {empty && <p className="mt-1 text-sm text-slate-600">No tasks in this view yet.</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {can("tasks:create") && <button type="button" className={actionClass} onClick={onCreateTask}><ClipboardPlus size={16} className="shrink-0" /> Create task</button>}
        {can("projects:create") && <Link href="/projects?create=1" className={actionClass}><Plus size={16} className="shrink-0" /> Create project</Link>}
        {(can("meetings:create") || can("meetings:manage")) && <button type="button" className={actionClass} onClick={onSchedule}><Video size={16} className="shrink-0" /> Schedule a meeting</button>}
        {empty && can("members:invite") && <Link href="/workspaces/settings#invite" className={actionClass}><UserPlus size={16} className="shrink-0" /> Invite teammates</Link>}
        {canCreateBoard && <Link href="/boards" className={actionClass}><LayoutGrid size={16} className="shrink-0" /> Go to boards</Link>}
        <Link href="/chat" className={actionClass}><MessageSquare size={16} className="shrink-0" /> Open chat</Link>
        <Link href="/files" className={actionClass}><FolderOpen size={16} className="shrink-0" /> Browse files</Link>
      </div>
    </section>
  );
}
