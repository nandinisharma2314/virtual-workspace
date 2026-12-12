"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { TASK_STATUSES, TaskRecord, dueDateAsLocalDay, normalizeTaskStatus, useProjectTasks } from "@/lib/tasks";
import ProjectTaskLoadError from "@/components/projects/ProjectTaskLoadError";

const DAYS = 14;
const DAY_MS = 86_400_000;

const barColor: Record<string, string> = {
  todo: "bg-gray-300 hover:bg-gray-400 text-gray-700",
  in_progress: "bg-blue-700 hover:bg-blue-800 text-white",
  review: "bg-amber-400 hover:bg-amber-500 text-amber-950",
  done: "bg-emerald-700 hover:bg-emerald-800 text-white",
};
const headerColor: Record<string, string> = {
  todo: "bg-gray-50/30 text-gray-500",
  in_progress: "bg-blue-50/30 text-blue-600",
  review: "bg-amber-50/30 text-amber-600",
  done: "bg-emerald-50/30 text-emerald-800",
};

const startOfLocalDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysBetween = (a: Date, b: Date) => Math.round((startOfLocalDay(b).getTime() - startOfLocalDay(a).getTime()) / DAY_MS);

export default function ProjectTimeline({ projectId }: { projectId?: string }) {
  const { tasks, loading, error, reload } = useProjectTasks(projectId);
  // The visible window starts a few days before today and can be moved two weeks at a time.
  const [windowStart, setWindowStart] = useState(() => {
    const d = startOfLocalDay(new Date());
    d.setDate(d.getDate() - 3);
    return d;
  });
  const today = startOfLocalDay(new Date());

  const days = Array.from({ length: DAYS }, (_, i) => new Date(windowStart.getFullYear(), windowStart.getMonth(), windowStart.getDate() + i));
  const rangeStartStr = days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const rangeEndStr = days[DAYS - 1].toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

  const shiftWindow = (offsetDays: number) =>
    setWindowStart((prev) => new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + offsetDays));
  const goToToday = () => setWindowStart(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3));

  /** A bar from the task's creation day to its due day, clipped to the window; null if outside it. */
  const barFor = (task: TaskRecord) => {
    if (!task.dueDate) return null;
    const due = dueDateAsLocalDay(task.dueDate);
    const created = task.createdAt ? startOfLocalDay(new Date(task.createdAt)) : due;
    const start = created <= due ? created : due;
    const startIdx = daysBetween(windowStart, start);
    const endIdx = daysBetween(windowStart, due);
    if (endIdx < 0 || startIdx >= DAYS) return null;
    const from = Math.max(0, startIdx);
    const to = Math.min(DAYS - 1, endIdx);
    return { left: `${(from / DAYS) * 100}%`, width: `${((to - from + 1) / DAYS) * 100}%` };
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFBFC] select-none w-full">
      <div className="h-12 border-b border-gray-100 px-5 bg-white flex items-center justify-between shrink-0">
        <span className="text-[12px] font-bold text-gray-700">Created → due date</span>
        <div className="flex items-center gap-2">
          <button onClick={goToToday} className="rounded-lg border border-gray-200 px-2.5 py-1 text-[11.5px] font-bold text-gray-700 hover:bg-gray-50">
            Today
          </button>
          <button onClick={() => shiftWindow(-DAYS)} className="p-1 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Previous two weeks">
            <ChevronLeft size={16} />
          </button>
          <span className="text-[12px] font-bold text-gray-900">{rangeStartStr} – {rangeEndStr}</span>
          <button onClick={() => shiftWindow(DAYS)} className="p-1 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Next two weeks">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 p-3 sm:p-5 bg-[#FAFBFC] flex flex-col">
        <div className="flex-1 min-h-0 bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-auto flex flex-col">
          <div className="min-w-[720px] flex flex-col flex-1 min-h-0">
            <div className="flex shrink-0 border-b border-gray-100 bg-gray-50/50">
              <div className="w-56 shrink-0 py-3 px-4 border-r border-gray-100 text-[12.5px] font-bold text-gray-500 flex items-end">Task</div>
              <div className="flex-1 flex">
                {days.map((dateObj) => {
                  const isCurrentDay = dateObj.getTime() === today.getTime();
                  return (
                    <div key={dateObj.toISOString()} className="flex-1 flex flex-col items-center justify-end py-2 min-w-[30px] border-r border-gray-100 last:border-r-0">
                      <span className="text-[10px] font-bold text-gray-600 mb-1">{dateObj.toLocaleDateString(undefined, { month: "short" })}</span>
                      <span className={`text-[12px] font-black ${isCurrentDay ? "bg-indigo-600 text-white rounded-full w-6 h-6 flex items-center justify-center" : "text-gray-700"}`}>
                        {dateObj.getDate()}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              {loading ? (
                <div className="py-24 flex items-center justify-center text-gray-600 gap-2">
                  <Loader2 className="animate-spin" size={18} />
                  <span className="text-sm font-semibold">Loading timeline...</span>
                </div>
              ) : error ? (
                <ProjectTaskLoadError message={error} onRetry={() => void reload()} />
              ) : tasks.length === 0 ? (
                <div className="py-24 text-center text-gray-600">
                  <p className="text-sm font-bold text-gray-600">No tasks on the timeline</p>
                  <p className="text-xs text-gray-600 mt-1">Tasks with a due date are plotted from the day they were created.</p>
                </div>
              ) : (
                TASK_STATUSES.map((status) => {
                  const group = tasks.filter((t) => normalizeTaskStatus(t.status) === status.id);
                  if (group.length === 0) return null;
                  return (
                    <div key={status.id}>
                      <div className={`py-2 px-4 text-[11.5px] font-bold uppercase tracking-wider ${headerColor[status.id]}`}>
                        {status.label} ({group.length})
                      </div>
                      {group.map((t) => {
                        const bar = barFor(t);
                        return (
                          <div key={t.id} className="flex border-b border-gray-50 relative h-10 hover:bg-gray-50/50 transition-colors">
                            <div className="w-56 shrink-0 px-4 flex items-center border-r border-gray-100 text-[12.5px] font-semibold text-gray-800 truncate">{t.title}</div>
                            <div className="flex-1 relative flex items-center">
                              <div className="absolute inset-0 flex">
                                {days.map((d) => (
                                  <div key={d.toISOString()} className="flex-1 border-r border-gray-50 last:border-r-0 h-full" />
                                ))}
                              </div>
                              {bar ? (
                                <div
                                  className={`absolute h-6 font-semibold text-[11px] px-2 rounded-lg shadow-xs flex items-center truncate transition-colors z-10 ${barColor[status.id]}`}
                                  style={{ left: bar.left, width: bar.width }}
                                  title={t.title}
                                >
                                  {t.title}
                                </div>
                              ) : (
                                <span className="relative z-10 pl-3 text-[11px] font-medium text-gray-600">
                                  {t.dueDate ? "Outside this range" : "No due date"}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
