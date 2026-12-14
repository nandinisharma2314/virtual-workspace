import type { DashboardSchedule } from "@/lib/dashboardTypes";
import { CalendarClock, Video } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

const rowClass =
  "flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-indigo-50 focus-visible:outline-indigo-600";
const shortcut =
  "min-h-9 rounded-lg px-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-indigo-600";
const eventTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function formatDay(day: string) {
  return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export default function UpcomingListCard({
  data,
  selectedDay,
  onClearDay,
  onOpenTask,
  onLoadMore,
  busy,
  feedback,
}: {
  data?: DashboardSchedule;
  selectedDay?: string;
  onClearDay: () => void;
  onOpenTask: (id: number) => void;
  onLoadMore: (cursor: string) => void;
  busy: boolean;
  feedback?: ReactNode;
}) {
  return (
    <section aria-label="Upcoming" className="h-full rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="font-bold text-slate-900">Upcoming</h2>
        {selectedDay && (
          <button type="button" className={shortcut} onClick={onClearDay}>
            Clear date filter
          </button>
        )}
      </div>
      {selectedDay && (
        <p className="mb-2 text-sm font-medium text-slate-600" aria-live="polite">
          {formatDay(selectedDay)}
        </p>
      )}
      {data?.events.length ? (
        <ul className="divide-y divide-slate-100">
          {data.events.map((item) => {
            const meeting = item.kind === "meeting";
            const Icon = meeting ? Video : CalendarClock;
            const time =
              meeting && item.startsAt && item.endsAt
                ? `${eventTime.format(new Date(item.startsAt))} – ${eventTime.format(new Date(item.endsAt))}`
                : item.time;
            const detail = [!selectedDay && formatDay(item.day), time].filter(Boolean).join(" · ");
            const contents = (
              <>
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-lg ${meeting ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}
                >
                  <Icon size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block break-words text-sm font-semibold text-slate-900">{item.title}</span>
                  <span className="block text-xs text-slate-600">{detail}</span>
                </span>
              </>
            );
            return (
              <li key={item.id}>
                {meeting ? (
                  <Link className={rowClass} href={`/meetings?meeting=${item.entityId}`}>
                    {contents}
                  </Link>
                ) : (
                  <button type="button" className={rowClass} onClick={() => onOpenTask(item.entityId)}>
                    {contents}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        data && (
          <p className="py-6 text-center text-sm text-slate-600">
            {selectedDay ? "No events scheduled for this day." : "No upcoming meetings or deadlines."}
          </p>
        )
      )}
      {feedback}
      {data?.nextCursor && !feedback && (
        <button
          type="button"
          className={shortcut}
          onClick={() => {
            if (data.nextCursor) onLoadMore(data.nextCursor);
          }}
          disabled={busy}
        >
          {busy ? "Loading events…" : "Load more events"}
        </button>
      )}
    </section>
  );
}
