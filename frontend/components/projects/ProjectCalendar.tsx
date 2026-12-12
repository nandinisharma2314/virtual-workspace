"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import CardDetailModal from "@/components/boards/CardDetailModal";
import ProjectTaskLoadError from "@/components/projects/ProjectTaskLoadError";
import { TaskRecord, dueDateKey, normalizeTaskStatus, useProjectTasks } from "@/lib/tasks";

const daysOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");
const localKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const chipColor = (status: string) => {
  const s = normalizeTaskStatus(status);
  if (s === "done") return "bg-emerald-100 text-emerald-800 border-emerald-200";
  if (s === "in_progress") return "bg-blue-100 text-blue-800 border-blue-200";
  if (s === "review") return "bg-amber-100 text-amber-800 border-amber-200";
  return "bg-gray-100 text-gray-800 border-gray-200";
};

/** Project tasks placed on their due dates. */
export default function ProjectCalendar({ projectId }: { projectId?: string }) {
  const { tasks, loading, error, reload } = useProjectTasks(projectId);
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const cells = useMemo(() => {
    const startOffset = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const total = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    return Array.from({ length: total }, (_, i) => new Date(year, month, 1 - startOffset + i));
  }, [year, month]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, TaskRecord[]>();
    for (const t of tasks) {
      if (!t.dueDate) continue;
      const key = dueDateKey(t.dueDate);
      map.set(key, [...(map.get(key) ?? []), t]);
    }
    return map;
  }, [tasks]);
  const undatedCount = tasks.filter((t) => !t.dueDate).length;

  const monthLabel = currentDate.toLocaleString(undefined, { month: "long", year: "numeric" });
  const todayKey = localKey(new Date());

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFBFC] select-none w-full">
      <div className="h-12 border-b border-gray-100 px-5 bg-white flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-[13px] font-bold text-gray-900">{monthLabel}</span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentDate(new Date(year, month - 1, 1))}
              className="p-1 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition-colors"
              aria-label="Previous month"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => setCurrentDate(new Date(year, month + 1, 1))}
              className="p-1 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition-colors"
              aria-label="Next month"
            >
              <ChevronRight size={16} />
            </button>
          </div>
          {undatedCount > 0 && (
            <span className="hidden sm:inline text-[11.5px] font-medium text-gray-600">
              {undatedCount} {undatedCount === 1 ? "task has" : "tasks have"} no due date
            </span>
          )}
        </div>

        <button
          onClick={() => setCurrentDate(new Date())}
          className="rounded-lg border border-gray-200/80 bg-white px-3 py-1.5 text-[11.5px] font-bold text-gray-700 hover:bg-gray-50 shadow-2xs transition-all"
        >
          Today
        </button>
      </div>

      <div className="flex-1 min-h-0 p-3 sm:p-5 flex flex-col">
        <div className="flex-1 min-h-0 bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden flex flex-col">
          <div className="grid grid-cols-7 border-b border-gray-100 bg-gray-50/50 shrink-0">
            {daysOfWeek.map((day) => (
              <div key={day} className="py-2.5 text-center text-[10px] sm:text-[12px] font-bold text-gray-500 uppercase tracking-wider border-r border-gray-100 last:border-r-0">
                {day}
              </div>
            ))}
          </div>

          {loading ? (
            <div className="flex-1 flex items-center justify-center text-gray-600 gap-2">
              <Loader2 className="animate-spin" size={18} />
              <span className="text-sm font-semibold">Loading calendar...</span>
            </div>
          ) : error ? (
            <ProjectTaskLoadError message={error} onRetry={() => void reload()} />
          ) : (
            <div className="flex-1 grid grid-cols-7 bg-gray-50 overflow-y-auto">
              {cells.map((date) => {
                const key = localKey(date);
                const inMonth = date.getMonth() === month;
                const dayTasks = tasksByDay.get(key) ?? [];
                return (
                  <div key={key} className={`border-r border-b border-gray-100 p-1.5 sm:p-2 flex flex-col min-h-[90px] ${inMonth ? "bg-white" : "bg-gray-50/60"}`}>
                    <span
                      className={`text-[12px] font-bold w-6 h-6 mb-1.5 flex items-center justify-center rounded-full shrink-0 ${
                        key === todayKey ? "bg-indigo-600 text-white shadow-xs" : inMonth ? "text-gray-700" : "text-gray-500"
                      }`}
                    >
                      {date.getDate()}
                    </span>
                    <div className="flex-1 overflow-y-auto space-y-1">
                      {dayTasks.map((task) => (
                        <button
                          key={task.id}
                          onClick={() => setOpenTaskId(task.id)}
                          className={`w-full text-left text-[11px] font-semibold px-2 py-0.5 rounded-md border truncate ${chipColor(task.status)}`}
                          title={task.title}
                        >
                          {task.title}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <CardDetailModal taskId={openTaskId} isOpen={openTaskId !== null} onClose={() => setOpenTaskId(null)} onTaskUpdated={reload} />
    </div>
  );
}
