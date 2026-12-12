"use client";

import { Loader2, BarChart2, Download, Lock } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { dueDateKey, normalizeTaskStatus, statusLabel, useProjectTasks } from "@/lib/tasks";

const pad = (n: number) => String(n).padStart(2, "0");
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const csvCell = (value: unknown) => {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export default function ProjectReports({ projectId }: { projectId?: string }) {
  const { can } = useWorkspace();
  const canViewReports = can("reports:view");
  const { tasks, loading, error } = useProjectTasks(canViewReports ? projectId : undefined);

  if (!canViewReports) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-8 bg-[#FAFBFC] w-full">
        <div className="text-center max-w-sm bg-white p-8 rounded-2xl border border-gray-200/80 shadow-2xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 mb-3">
            <Lock size={22} />
          </div>
          <h3 className="text-sm font-bold text-gray-900">Access Restricted</h3>
          <p className="text-xs text-gray-500 mt-1">You do not have permission to view workspace or project analytics.</p>
        </div>
      </div>
    );
  }

  const total = tasks.length;
  const countStatus = (s: string) => tasks.filter((t) => normalizeTaskStatus(t.status) === s).length;
  const completed = countStatus("done");
  const inProgress = countStatus("in_progress");
  const inReview = countStatus("review");
  const todo = countStatus("todo");
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const today = todayKey();
  const overdue = tasks.filter((t) => normalizeTaskStatus(t.status) !== "done" && t.dueDate && dueDateKey(t.dueDate) < today).length;

  const priorities = [
    { key: "urgent", label: "Urgent", color: "bg-rose-600" },
    { key: "high", label: "High", color: "bg-rose-400" },
    { key: "medium", label: "Medium", color: "bg-amber-500" },
    { key: "low", label: "Low", color: "bg-emerald-500" },
  ].map((p) => ({ ...p, count: tasks.filter((t) => (t.priority || "medium").toLowerCase() === p.key).length }));
  const maxPriority = Math.max(1, ...priorities.map((p) => p.count));

  const assigneeMap: Record<string, number> = {};
  tasks.forEach((t) => {
    const name = t.assigneeName || "Unassigned";
    assigneeMap[name] = (assigneeMap[name] || 0) + 1;
  });
  const assigneesList = Object.entries(assigneeMap)
    .map(([name, count]) => ({ name, count, pct: pct(count) }))
    .sort((a, b) => b.count - a.count);

  // Ring segments proportional to each status.
  const segments = [
    { value: completed, color: "#22C55E" },
    { value: inReview, color: "#F59E0B" },
    { value: inProgress, color: "#3B82F6" },
    { value: todo, color: "#D1D5DB" },
  ];
  let angle = 0;
  const ring =
    total === 0
      ? "#E5E7EB"
      : `conic-gradient(${segments
          .map((s) => {
            const start = angle;
            angle += (s.value / total) * 360;
            return `${s.color} ${start}deg ${angle}deg`;
          })
          .join(", ")})`;

  const exportCsv = () => {
    const header = ["Title", "Status", "Priority", "Assignee", "Due date", "Created"];
    const rows = tasks.map((t) => [
      t.title,
      statusLabel(t.status),
      t.priority || "medium",
      t.assigneeName || "",
      t.dueDate ? dueDateKey(t.dueDate) : "",
      t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : "",
    ]);
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `project-${projectId}-tasks.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stat = (label: string, value: number, badge?: { text: string; className: string }) => (
    <div className="bg-white rounded-2xl border border-gray-200/80 p-4 shadow-2xs flex flex-col justify-between">
      <span className="text-[12px] font-bold text-gray-500 mb-2">{label}</span>
      <div className="flex items-end justify-between">
        <span className="text-2xl font-black text-gray-900">{value}</span>
        {badge && <span className={`text-[11px] font-extrabold px-1.5 py-0.5 rounded ${badge.className}`}>{badge.text}</span>}
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFBFC] select-none w-full">
      <div className="h-12 border-b border-gray-100 px-5 bg-white flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <BarChart2 size={16} className="text-indigo-600" />
          <span className="text-[13px] font-bold text-gray-900">Project Metrics</span>
        </div>
        <button
          onClick={exportCsv}
          disabled={tasks.length === 0}
          className="flex items-center gap-1.5 rounded-lg border border-gray-200/80 bg-white px-3 py-1.5 text-[11.5px] font-bold text-gray-700 hover:bg-gray-50 disabled:bg-gray-100 disabled:text-gray-700 shadow-2xs transition-all"
        >
          <Download size={13} className="text-gray-500" />
          <span>Export CSV</span>
        </button>
      </div>

      <div className="flex-1 min-h-0 p-3 sm:p-5 overflow-y-auto">
        {loading ? (
          <div className="py-24 flex items-center justify-center text-gray-600 gap-2">
            <Loader2 className="animate-spin" size={18} />
            <span className="text-sm font-semibold">Calculating reports...</span>
          </div>
        ) : error ? (
          <div className="py-24 text-center text-sm font-semibold text-gray-500">{error}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 mb-5">
              {stat("Total Tasks", total)}
              {stat("Completed", completed, { text: `${pct(completed)}%`, className: "text-emerald-800 bg-emerald-50" })}
              {stat("In Progress", inProgress + inReview, { text: `${pct(inProgress + inReview)}%`, className: "text-blue-600 bg-blue-50" })}
              {stat("To Do", todo, { text: `${pct(todo)}%`, className: "text-gray-700 bg-gray-100" })}
              {stat("Overdue", overdue, overdue > 0 ? { text: "past due", className: "text-rose-600 bg-rose-50" } : undefined)}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="flex flex-col gap-4">
                <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs min-h-64 flex flex-col">
                  <h3 className="text-[13px] font-bold text-gray-800 mb-4">Task Status Distribution</h3>
                  <div className="flex-1 flex flex-wrap items-center justify-center gap-8">
                    <div className="relative w-32 h-32 rounded-full flex items-center justify-center" style={{ background: ring }}>
                      <div className="w-[104px] h-[104px] rounded-full bg-white flex flex-col items-center justify-center">
                        <span className="text-xl font-black text-gray-900 leading-none">{total}</span>
                        <span className="text-[10px] font-bold text-gray-600 uppercase mt-1">Total</span>
                      </div>
                    </div>
                    <div className="flex flex-col gap-3">
                      {[
                        { label: "Done", value: completed, color: "bg-emerald-500" },
                        { label: "In Review", value: inReview, color: "bg-amber-500" },
                        { label: "In Progress", value: inProgress, color: "bg-blue-500" },
                        { label: "To Do", value: todo, color: "bg-gray-300" },
                      ].map((row) => (
                        <div key={row.label} className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${row.color}`}></span>
                          <span className="text-[12px] font-semibold text-gray-600 w-24">{row.label}</span>
                          <span className="text-[12px] font-bold text-gray-900">
                            {row.value} <span className="text-gray-600 font-medium">({pct(row.value)}%)</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs min-h-64 flex flex-col">
                  <h3 className="text-[13px] font-bold text-gray-800 mb-4">Tasks by Assignee</h3>
                  <div className="flex-1 flex flex-col justify-start gap-3 pt-2 overflow-y-auto">
                    {assigneesList.length === 0 ? (
                      <p className="text-xs text-gray-600 text-center my-auto">No tasks yet.</p>
                    ) : (
                      assigneesList.slice(0, 8).map((item) => (
                        <div key={item.name} className="flex items-center gap-3">
                          <span className="text-[11.5px] font-semibold text-gray-600 w-28 truncate">{item.name}</span>
                          <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                            <div className="h-full bg-indigo-500 rounded-full transition-all" style={{ width: `${item.pct}%` }}></div>
                          </div>
                          <span className="text-[11.5px] font-bold text-gray-900 w-6 text-right">{item.count}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-4">
                <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs min-h-64 flex flex-col">
                  <h3 className="text-[13px] font-bold text-gray-800 mb-4">Tasks by Priority</h3>
                  <div className="flex-1 flex items-end justify-center gap-8 pb-4">
                    {priorities.map((p) => (
                      <div key={p.key} className="flex flex-col items-center gap-2">
                        <span className="text-[11px] font-bold text-gray-500">{p.count}</span>
                        <div className={`w-10 rounded-t-lg transition-all ${p.color}`} style={{ height: `${Math.max(8, (p.count / maxPriority) * 120)}px` }}></div>
                        <span className="text-[11.5px] font-semibold text-gray-600">{p.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs min-h-64 flex flex-col justify-between">
                  <h3 className="text-[13px] font-bold text-gray-800 mb-2">Overall Completion Progress</h3>
                  <div className="flex-1 flex flex-col justify-center items-center">
                    <span className="text-4xl font-black text-indigo-600 mb-2">{pct(completed)}%</span>
                    <span className="text-xs font-semibold text-gray-500 mb-4">
                      {completed} of {total} tasks completed
                    </span>
                    <div className="w-full max-w-xs h-3 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full bg-indigo-600 rounded-full transition-all" style={{ width: `${pct(completed)}%` }}></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
