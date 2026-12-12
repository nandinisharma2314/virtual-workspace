"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { dueDateAsLocalDay, formatDueDate, normalizeTaskStatus } from "@/lib/tasks";

type GanttList = {
  id: number | string;
  title: string;
  accent?: string;
  total: number;
  tasks: {
    id: number;
    title: string;
    status: string;
    createdAt?: string;
    dueDate?: string | null;
    assigneeName?: string | null;
  }[];
};

interface GanttChartViewProps {
  columns: GanttList[];
  onOpenTask?: (taskId: number) => void;
}

type Scale = "days" | "weeks";

const DAY_MS = 86_400_000;
const SCALES: Record<Scale, { label: string; units: number; unitDays: number }> = {
  days: { label: "4 weeks", units: 28, unitDays: 1 },
  weeks: { label: "6 months", units: 26, unitDays: 7 },
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const daysBetween = (a: Date, b: Date) => Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY_MS);
/** Monday of the week containing `d`. */
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));

const barClass = (status: string) => {
  const s = normalizeTaskStatus(status);
  if (s === "done") return "bg-emerald-500 hover:bg-emerald-600 text-white";
  if (s === "review") return "bg-amber-400 hover:bg-amber-500 text-amber-950";
  if (s === "in_progress") return "bg-blue-500 hover:bg-blue-600 text-white";
  return "bg-gray-300 hover:bg-gray-400 text-gray-800";
};

/**
 * Board tasks on a time axis: each bar runs from the day the task was created to its due date.
 * Tasks without a due date are listed without a bar. Dates are changed in the card details.
 */
export default function GanttChartView({ columns, onOpenTask }: GanttChartViewProps) {
  const [scale, setScale] = useState<Scale>("days");
  const [anchor, setAnchor] = useState(() => new Date());
  const { units, unitDays } = SCALES[scale];

  const windowStart = useMemo(
    () => (scale === "days" ? addDays(startOfDay(anchor), -3) : addDays(startOfWeek(anchor), -14)),
    [scale, anchor],
  );
  const windowDays = units * unitDays;
  const today = startOfDay(new Date());
  const todayOffset = daysBetween(windowStart, today);

  const unitsLabels = Array.from({ length: units }, (_, i) => addDays(windowStart, i * unitDays));
  const shift = (direction: 1 | -1) => setAnchor((prev) => addDays(prev, direction * Math.round(windowDays / 2)));

  const barFor = (task: GanttList["tasks"][number]) => {
    if (!task.dueDate) return null;
    const due = dueDateAsLocalDay(task.dueDate);
    const created = task.createdAt ? startOfDay(new Date(task.createdAt)) : due;
    const start = created <= due ? created : due;
    const from = daysBetween(windowStart, start);
    const to = daysBetween(windowStart, due) + 1; // the due day itself is included
    if (to <= 0 || from >= windowDays) return null;
    const left = Math.max(0, from);
    const right = Math.min(windowDays, to);
    return { left: `${(left / windowDays) * 100}%`, width: `${((right - left) / windowDays) * 100}%` };
  };

  const rangeLabel = `${windowStart.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${addDays(
    windowStart,
    windowDays - 1,
  ).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;

  const totalTasks = columns.reduce((acc, c) => acc + c.total, 0);
  const TaskItem = onOpenTask ? "button" : "span";

  return (
    <section aria-label="Gantt roadmap" className="flex-1 min-h-0 flex flex-col bg-white rounded-2xl border border-gray-200/80 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-gray-100 shrink-0">
        <span className="text-[12px] font-semibold text-gray-700">Bars run from when a task was created to its due date</span>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Gantt time scale" className="flex rounded-lg bg-gray-100 p-0.5">
            {(Object.keys(SCALES) as Scale[]).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={scale === s}
                onClick={() => setScale(s)}
                className={`px-2.5 py-1 text-[11.5px] font-bold rounded-md ${scale === s ? "bg-white text-gray-900 shadow-xs" : "text-gray-700"}`}
              >
                {SCALES[s].label}
              </button>
            ))}
          </div>
          <button onClick={() => setAnchor(new Date())} className="rounded-lg border border-gray-200 px-2.5 py-1 text-[11.5px] font-bold text-gray-700 hover:bg-gray-50">
            Today
          </button>
          <button onClick={() => shift(-1)} className="p-1 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Earlier">
            <ChevronLeft size={16} />
          </button>
          <span role="status" aria-label="Displayed Gantt date range" className="text-[12px] font-bold text-gray-900 whitespace-nowrap">{rangeLabel}</span>
          <button onClick={() => shift(1)} className="p-1 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Later">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        <div className="min-w-[760px]">
          <div className="sticky top-0 z-20 flex border-b border-gray-100 bg-gray-50">
            <div className="w-56 shrink-0 px-4 py-2 text-[12px] font-bold text-gray-700 border-r border-gray-100">Task</div>
            <div className="flex-1 flex">
              {unitsLabels.map((d) => {
                const isToday = scale === "days" && d.getTime() === today.getTime();
                return (
                  <div key={d.toISOString()} className="flex-1 min-w-[26px] border-r border-gray-100 last:border-r-0 py-1.5 text-center">
                    <div className="text-[9.5px] font-bold text-gray-600">{d.toLocaleDateString(undefined, { month: "short" })}</div>
                    <div className={`mx-auto text-[11px] font-black ${isToday ? "h-5 w-5 rounded-full bg-indigo-600 text-white flex items-center justify-center" : "text-gray-700"}`}>
                      {d.getDate()}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {totalTasks === 0 ? (
            <div className="py-16 text-center text-sm font-semibold text-gray-600">No cards on this board yet.</div>
          ) : (
            columns.map((column) => (
              <div key={column.id}>
                <div className="px-4 py-1.5 bg-gray-50/60 text-[11px] font-bold uppercase tracking-wider text-gray-700 flex items-center gap-2">
                  {column.accent && <span className={`h-2 w-2 rounded-full ${column.accent}`} />}
                  {column.title} ({column.total})
                </div>
                {column.tasks.map((task) => {
                  const bar = barFor(task);
                  return (
                    <div key={task.id} className="flex h-10 border-b border-gray-50 hover:bg-gray-50/50">
                      <TaskItem
                        onClick={onOpenTask && (() => onOpenTask(task.id))}
                        className="flex w-56 shrink-0 items-center px-4 text-left text-[12.5px] font-semibold text-gray-800 border-r border-gray-100"
                        title={task.title}
                      >
                        <span className="truncate">{task.title}</span>
                      </TaskItem>
                      <div className="flex-1 relative flex items-center">
                        {todayOffset >= 0 && todayOffset < windowDays && (
                          <div
                            className="absolute top-0 bottom-0 w-px bg-indigo-400/60 z-0"
                            style={{ left: `${((todayOffset + 0.5) / windowDays) * 100}%` }}
                            aria-hidden="true"
                          />
                        )}
                        {bar ? (
                          <TaskItem
                            onClick={onOpenTask && (() => onOpenTask(task.id))}
                            className={`absolute z-10 h-6 leading-6 rounded-lg px-2 text-[11px] font-semibold truncate text-left shadow-xs transition-colors ${barClass(task.status)}`}
                            style={{ left: bar.left, width: bar.width }}
                            title={`${task.title} · due ${formatDueDate(task.dueDate!, { month: "short", day: "numeric", year: "numeric" })}`}
                          >
                            {task.title}
                          </TaskItem>
                        ) : (
                          <span className="relative z-10 pl-3 text-[11px] font-medium text-gray-600">
                            {task.dueDate ? "Outside this range" : "No due date"}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
