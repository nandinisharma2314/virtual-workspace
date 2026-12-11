"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useWorkspaceTaskChanges } from "@/lib/workspaceTaskChanges";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { calendarWeekdays } from "@/lib/uiConstants";
import Link from "next/link";

type Schedule = {
  events: { id: string; title: string; time: string; color: string; startsAt?: string; endsAt?: string }[];
  nextCursor: string | null;
};

export default function CalendarCard({ workspaceId }: { workspaceId?: string }) {
  // Initialize to the present date automatically
  const [currentDate, setCurrentDate] = useState(() => new Date());
  
  // Selected day state default to current day
  const [selectedDay, setSelectedDay] = useState(() => new Date().getDate());
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const { currentWorkspace } = useWorkspace();
  const activeWorkspace = !currentWorkspace || String(currentWorkspace.id) === workspaceId ? workspaceId : undefined;
  const [revision, setRevision] = useState(0);
  const invalidate = useCallback(() => setRevision((value) => value + 1), []);
  useWorkspaceTaskChanges(currentWorkspace?.id, invalidate);
  const dateKey = `${selectedYear}-${String(selectedMonth + 1).padStart(2, "0")}-${String(selectedDay).padStart(2, "0")}`;
  const offset = -new Date(selectedYear, selectedMonth, selectedDay).getTimezoneOffset();
  const endOffset = -new Date(selectedYear, selectedMonth, selectedDay + 1).getTimezoneOffset();
  const scope = `${activeWorkspace ?? ""}:${dateKey}:${offset}:${endOffset}:${revision}`;
  const [schedule, setSchedule] = useState<{ scope: string; data?: Schedule; error?: string }>();
  const [busyScope, setBusyScope] = useState<string>();
  const pending = useRef<AbortController>(null);
  const visible = schedule?.scope === scope ? schedule : undefined;
  const activeSchedule = visible?.data?.events ?? [];
  const meetingTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: true });
  const request = useCallback(async (cursor?: string) => {
    if (!activeWorkspace || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusyScope(scope);
    const params = new URLSearchParams({ day: dateKey, tzOffset: String(offset), endOffset: String(endOffset) });
    if (cursor) params.set("cursor", cursor);
    try {
      const headers = new Headers(getAuthHeaders());
      headers.set("x-workspace-id", activeWorkspace);
      const response = await fetch(`${API_URL}/dashboard/calendar?${params}`, { headers, signal: controller.signal });
      if (response.status === 401 || response.status === 403) {
        if (!controller.signal.aborted) setSchedule({ scope, error: "Your access to this schedule has changed." });
        return;
      }
      if (!response.ok) throw new Error(await readApiError(response, "Could not load the schedule."));
      const data: Schedule = await response.json();
      if (!controller.signal.aborted) {
        setSchedule((current) => {
          if (!cursor || current?.scope !== scope || !current.data) return { scope, data };
          const seen = new Set(current.data.events.map(({ id }) => id));
          return { scope, data: { ...data, events: [...current.data.events, ...data.events.filter(({ id }) => !seen.has(id))] } };
        });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setSchedule((current) => ({
          scope,
          data: current?.scope === scope ? current.data : undefined,
          error: error instanceof Error ? error.message : "Could not load the schedule.",
        }));
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusyScope(undefined);
    }
  }, [activeWorkspace, dateKey, endOffset, offset, scope]);

  useEffect(() => {
    const timer = setTimeout(() => void request(), 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [request]);

  // Month navigation handlers
  const prevMonth = () => {
    setCurrentDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const nextMonth = () => {
    setCurrentDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const monthYearLabel = currentDate.toLocaleString(undefined, {
    month: "long",
    year: "numeric",
  });

  // Weeks (Monday first) covering the visible month. Cells are real dates, so months and years
  // roll over correctly at the start and end of the year.
  const gridWeeks = useMemo(() => {
    const startOffset = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;

    const allCells = Array.from({ length: totalCells }, (_, i) => {
      const date = new Date(year, month, 1 - startOffset + i);
      return {
        day: date.getDate(),
        isCurrentMonth: date.getMonth() === month,
        month: date.getMonth(),
        year: date.getFullYear(),
      };
    });

    const weeks: typeof allCells[] = [];
    for (let i = 0; i < allCells.length; i += 7) {
      weeks.push(allCells.slice(i, i + 7));
    }
    return weeks;
  }, [year, month]);

  const handleDateClick = (cell: { day: number; isCurrentMonth: boolean; month: number; year: number }) => {
    setSelectedDay(cell.day);
    setSelectedMonth(cell.month);
    setSelectedYear(cell.year);
    if (!cell.isCurrentMonth) {
      setCurrentDate(new Date(cell.year, cell.month, 1));
    }
  };

  const handleResetToToday = () => {
    const today = new Date();
    setCurrentDate(new Date(today.getFullYear(), today.getMonth(), 1));
    setSelectedDay(today.getDate());
    setSelectedMonth(today.getMonth());
    setSelectedYear(today.getFullYear());
  };

  return (
    <section aria-label="Dashboard calendar" className="w-full h-full flex-1 flex flex-col justify-between rounded-xl border border-gray-200/80 bg-white p-4 shadow-2xs overflow-hidden min-h-0">
      {/* Top title row */}
      <h3 className="text-[14px] font-extrabold text-[#111827] tracking-tight shrink-0 mb-2">
        Calendar
      </h3>

      {/* Month & navigation controls on dedicated functional row */}
      <div className="flex items-center justify-between shrink-0 mb-3">
        <span className="text-[13px] sm:text-[14px] font-bold text-gray-900">{monthYearLabel}</span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={handleResetToToday}
            className="h-7 rounded-lg border border-gray-200/80 bg-white px-2 text-[11px] font-bold text-gray-600 hover:bg-gray-50 hover:text-gray-900 shadow-2xs transition-all"
          >
            Today
          </button>
          <button
            onClick={prevMonth}
            aria-label="Previous Month"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-gray-200/80 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900 shadow-2xs transition-all active:scale-95"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            onClick={nextMonth}
            aria-label="Next Month"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-gray-200/80 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900 shadow-2xs transition-all active:scale-95"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {/* 7-Column Interactive Days Grid */}
      <table className="w-full table-fixed text-center shrink-0">
        <thead>
          <tr className="text-[#6B7280] text-[11px] font-semibold">
            {calendarWeekdays.map((d) => (
              <th key={d} className="pb-2 font-semibold">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {gridWeeks.map((week, wi) => (
            <tr key={wi}>
              {week.map((cell, di) => {
                const isSelected =
                  cell.day === selectedDay &&
                  cell.month === selectedMonth &&
                  cell.year === selectedYear;

                return (
                  <td key={di} className="py-0.5">
                    <button
                      onClick={() => handleDateClick(cell)}
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={new Date(cell.year, cell.month, cell.day).toLocaleDateString(undefined, { dateStyle: "full" })}
                      className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-[12px] transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 ${
                        isSelected
                          ? "bg-blue-600 font-bold text-white shadow-xs shadow-blue-500/30 scale-105"
                          : cell.isCurrentMonth
                          ? "text-[#111827] font-semibold hover:bg-gray-100 cursor-pointer"
                          : "text-gray-600 font-normal hover:bg-gray-50 cursor-pointer"
                      }`}
                    >
                      {cell.day}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {/* Dynamically Filtered Schedule Items with crisp horizontal line dividers */}
      <ul className="mt-3 border-y border-gray-100 divide-y divide-gray-100 flex-1 min-h-0 overflow-y-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] flex flex-col justify-around">
        {activeSchedule.length > 0 ? (
          activeSchedule.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 py-2.5 text-xs animate-fadeIn">
              <span className="flex items-center gap-2 min-w-0 truncate">
                <span className={`h-2 w-2 shrink-0 rounded-full ${s.color || 'bg-blue-500'}`} />
                <span className="font-semibold text-[#111827] text-[12px] truncate">{s.title}</span>
              </span>
              <span className="shrink-0 text-gray-400 font-medium text-[11px]">{s.startsAt && s.endsAt ? `${meetingTime.format(new Date(s.startsAt))} - ${meetingTime.format(new Date(s.endsAt))}` : s.time}</span>
            </li>
          ))
        ) : visible?.error ? null : (
          <li role="status" className="flex-1 flex items-center justify-center text-[12px] text-gray-500 py-4">
            {activeWorkspace && (!visible || busyScope === scope) ? "Loading schedule…" : "No events scheduled for this day"}
          </li>
        )}
        {visible?.error && <li role="alert" className="py-1 text-xs text-red-700">{visible.error}</li>}
        {(visible?.data?.nextCursor || visible?.error) && (
          <li className="py-1 text-center">
            <button type="button" className="text-xs font-semibold text-indigo-700" disabled={busyScope === scope}
              onClick={() => void request(visible.data?.nextCursor ?? undefined)}>
              {busyScope === scope ? "Loading…" : visible.error ? "Retry schedule" : "Load more events"}
            </button>
          </li>
        )}
      </ul>

      {/* Centered Interactive Bottom Link */}
      <div className="pt-2.5 pb-0.5 text-center shrink-0">
        <Link
          href="/calendar"
          className="text-[12px] font-bold text-indigo-600 hover:text-indigo-700 hover:underline transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 active:scale-95 inline-block"
        >
          View full calendar
        </Link>
      </div>
    </section>
  );
}
