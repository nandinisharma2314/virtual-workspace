"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { calendarWeekdays } from "@/lib/uiConstants";

export function calendarDateKey(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export default function CalendarCard({
  selectedDay,
  onSelectDay,
  children,
}: {
  selectedDay?: string;
  onSelectDay: (day: string) => void;
  children: ReactNode;
}) {
  const [month, setMonth] = useState(() =>
    selectedDay ? new Date(`${selectedDay}T00:00:00`) : new Date(),
  );
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstDay = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const days = Array.from(
    { length: Math.ceil((firstDay + lastDay) / 7) * 7 },
    (_, index) => new Date(year, monthIndex, index - firstDay + 1),
  );
  const today = calendarDateKey(new Date());
  const select = (date: Date) => {
    if (date.getMonth() !== monthIndex || date.getFullYear() !== year) setMonth(date);
    onSelectDay(calendarDateKey(date));
  };
  const control =
    "grid min-h-8 min-w-8 place-items-center rounded-lg border border-gray-200 px-1.5 text-[11px] font-semibold text-gray-700 hover:bg-gray-50 focus-visible:outline-indigo-600";

  return (
    <section
      aria-label="Dashboard calendar"
      className="flex h-full min-h-0 flex-col rounded-xl border border-gray-200/80 bg-white p-4 shadow-2xs"
    >
      <h2 className="shrink-0 text-sm font-extrabold tracking-tight text-gray-900">Calendar</h2>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-900" aria-live="polite">
          {month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
        </span>
        <div className="flex gap-1">
          <button type="button" className={control} onClick={() => select(new Date())}>
            Today
          </button>
          <button
            type="button"
            className={control}
            aria-label="Previous month"
            onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={control}
            aria-label="Next month"
            onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      <table className="w-full shrink-0 table-fixed text-center">
        <thead>
          <tr>
            {calendarWeekdays.map((label) => (
              <th key={label} scope="col" className="pb-1 text-xs font-medium text-slate-600">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: days.length / 7 }, (_, index) => (
            <tr key={days[index * 7].toISOString()}>
              {days.slice(index * 7, index * 7 + 7).map((day) => {
                const key = calendarDateKey(day);
                return (
                  <td key={key} className="py-0.5">
                    <button
                      type="button"
                      aria-pressed={selectedDay === key}
                      aria-current={key === today ? "date" : undefined}
                      aria-label={day.toLocaleDateString(undefined, { dateStyle: "full" })}
                      onClick={() => select(day)}
                      className={`mx-auto grid min-h-7 w-full max-w-8 place-items-center rounded-full text-xs hover:bg-slate-100 focus-visible:outline-indigo-600 aria-pressed:bg-indigo-600 aria-pressed:text-white ${day.getMonth() === monthIndex ? "font-semibold text-slate-900" : "text-slate-500"} ${key === today ? "ring-1 ring-inset ring-indigo-300" : ""}`}
                    >
                      {day.getDate()}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div
        className="mt-3 flex min-h-0 flex-1 flex-col border-y border-gray-100 pt-1"
        aria-label="Selected day’s events"
      >
        {children}
      </div>
      <Link
        href="/calendar"
        className="mt-2 shrink-0 text-center text-xs font-bold text-indigo-600 hover:underline"
      >
        View full calendar
      </Link>
    </section>
  );
}
