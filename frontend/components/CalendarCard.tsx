"use client";

import { useState } from "react";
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
}: {
  selectedDay?: string;
  onSelectDay: (day: string) => void;
}) {
  const [month, setMonth] = useState(() => new Date());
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
    "grid min-h-9 min-w-9 place-items-center rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-indigo-600";

  return (
    <section
      aria-label="Dashboard calendar"
      className="h-full rounded-2xl border border-slate-200 bg-white p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-slate-900">Calendar</h2>
        <Link href="/calendar" className="text-xs font-semibold text-indigo-700 hover:underline">
          Full calendar
        </Link>
      </div>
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
      <table className="w-full table-fixed text-center">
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
                      className={`mx-auto grid min-h-9 w-full max-w-9 place-items-center rounded-lg text-xs hover:bg-slate-100 focus-visible:outline-indigo-600 aria-pressed:bg-indigo-600 aria-pressed:text-white ${day.getMonth() === monthIndex ? "font-semibold text-slate-900" : "text-slate-500"} ${key === today ? "ring-1 ring-inset ring-indigo-300" : ""}`}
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
    </section>
  );
}
