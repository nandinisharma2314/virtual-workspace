"use client";

import { useMemo, useState } from "react";
import Avatar from "@/components/Avatar";
import CardDetailModal from "@/components/boards/CardDetailModal";
import ProjectTaskLoadError from "@/components/projects/ProjectTaskLoadError";
import { CheckCircle2, Circle, Loader2 } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";
import {
  TASK_STATUSES,
  TaskRecord,
  TaskStatus,
  dueDateKey,
  formatDueDate,
  normalizeTaskStatus,
  statusLabel,
  updateTaskStatus,
  useProjectTasks,
} from "@/lib/tasks";

const statusColor: Record<TaskStatus, string> = {
  todo: "text-gray-500",
  in_progress: "text-blue-600",
  review: "text-amber-700",
  done: "text-emerald-800",
};
const priorityRank: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const priorityColor: Record<string, string> = {
  urgent: "text-rose-700",
  high: "text-rose-700",
  medium: "text-amber-800",
  low: "text-emerald-800",
};

type SortKey = "due" | "priority" | "title" | "newest";

export default function ProjectList({ projectId }: { projectId?: string }) {
  const { can } = useWorkspace();
  const canEditTasks = can("tasks:edit_all") || can("tasks:edit_assigned");
  const { tasks, setTasks, loading, error, reload } = useProjectTasks(projectId);
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "all">("all");
  const [sortKey, setSortKey] = useState<SortKey>("due");
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);

  const visibleTasks = useMemo(() => {
    const filtered = tasks.filter((t) => statusFilter === "all" || normalizeTaskStatus(t.status) === statusFilter);
    const byDue = (a: TaskRecord, b: TaskRecord) =>
      (a.dueDate ? dueDateKey(a.dueDate) : "9999") .localeCompare(b.dueDate ? dueDateKey(b.dueDate) : "9999");
    const compare: Record<SortKey, (a: TaskRecord, b: TaskRecord) => number> = {
      due: byDue,
      priority: (a, b) => (priorityRank[a.priority ?? "medium"] ?? 2) - (priorityRank[b.priority ?? "medium"] ?? 2),
      title: (a, b) => a.title.localeCompare(b.title),
      newest: (a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
    };
    return [...filtered].sort(compare[sortKey]);
  }, [tasks, statusFilter, sortKey]);

  const toggleDone = async (task: TaskRecord) => {
    const next: TaskStatus = normalizeTaskStatus(task.status) === "done" ? "todo" : "done";
    const previous = task.status;
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: next } : t)));
    const failure = await updateTaskStatus(task.id, next);
    if (failure) {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: previous } : t)));
      toast.error(failure);
    }
  };

  const selectClass =
    "rounded-lg border border-gray-200/80 bg-white px-2.5 py-1.5 text-[11.5px] font-bold text-gray-700 hover:bg-gray-50 shadow-2xs";

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFBFC] select-none w-full">
      <div className="h-12 border-b border-gray-100 px-5 bg-white flex items-center gap-3 shrink-0">
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "all")} className={selectClass} aria-label="Filter by status">
          <option value="all">All statuses</option>
          {TASK_STATUSES.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
        <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className={selectClass} aria-label="Sort tasks">
          <option value="due">Sort: Due date</option>
          <option value="priority">Sort: Priority</option>
          <option value="title">Sort: Title</option>
          <option value="newest">Sort: Newest</option>
        </select>
      </div>

      <div className="flex-1 min-h-0 p-3 sm:p-5 overflow-y-auto">
        <div className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-x-auto">
          {loading ? (
            <div className="py-12 flex items-center justify-center text-gray-600 gap-2">
              <Loader2 className="animate-spin" size={18} />
              <span className="text-sm font-semibold">Loading tasks...</span>
            </div>
          ) : error ? (
            <ProjectTaskLoadError message={error} onRetry={() => void reload()} />
          ) : visibleTasks.length === 0 ? (
            <div className="py-16 text-center text-gray-600">
              <p className="text-sm font-bold text-gray-600">No tasks found</p>
              <p className="text-xs text-gray-600 mt-1">
                {tasks.length === 0 ? "Create a task in the Board view to get started." : "No tasks match this filter."}
              </p>
            </div>
          ) : (
            <table className="w-full min-w-[640px] text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50">
                  <th className="py-3 px-4 text-[12.5px] font-bold text-gray-500 w-[45%]">Task</th>
                  <th className="py-3 px-4 text-[12.5px] font-bold text-gray-500">Assignee</th>
                  <th className="py-3 px-4 text-[12.5px] font-bold text-gray-500">Status</th>
                  <th className="py-3 px-4 text-[12.5px] font-bold text-gray-500">Due Date</th>
                  <th className="py-3 px-4 text-[12.5px] font-bold text-gray-500">Priority</th>
                </tr>
              </thead>
              <tbody>
                {visibleTasks.map((task) => {
                  const status = normalizeTaskStatus(task.status);
                  const isCompleted = status === "done";
                  const priority = (task.priority || "medium").toLowerCase();
                  return (
                    <tr
                      key={task.id}
                      onClick={() => setOpenTaskId(task.id)}
                      className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors group cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canEditTasks) toggleDone(task);
                            }}
                            disabled={!canEditTasks}
                            aria-label={isCompleted ? `Mark ${task.title} as not done` : `Mark ${task.title} as done`}
                            className="shrink-0 disabled:cursor-default"
                          >
                            {isCompleted ? (
                              <CheckCircle2 size={16} className="text-emerald-500" strokeWidth={2.5} />
                            ) : (
                              <Circle size={16} className="text-gray-300 group-hover:text-gray-600 transition-colors" strokeWidth={2} />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenTaskId(task.id);
                            }}
                            aria-label={`Open task details for ${task.title}`}
                            className={`text-left text-[13px] font-bold ${isCompleted ? "text-gray-600 line-through" : "text-gray-900"}`}
                          >
                            {task.title}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {task.assigneeName ? (
                          <div className="flex items-center gap-2">
                            <Avatar name={task.assigneeName} avatar={task.assigneeAvatar ?? undefined} size={22} />
                            <span className="text-[12.5px] font-semibold text-gray-700">{task.assigneeName}</span>
                          </div>
                        ) : (
                          <span className="text-[12.5px] font-semibold text-gray-600">Unassigned</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`text-[12px] font-extrabold ${statusColor[status]}`}>{statusLabel(status)}</span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="text-[12.5px] font-semibold text-gray-600">
                          {task.dueDate ? formatDueDate(task.dueDate, { month: "short", day: "numeric", year: "numeric" }) : "—"}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`text-[12px] font-extrabold capitalize ${priorityColor[priority] ?? "text-amber-500"}`}>{priority}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <CardDetailModal taskId={openTaskId} isOpen={openTaskId !== null} onClose={() => setOpenTaskId(null)} onTaskUpdated={reload} />
    </div>
  );
}
