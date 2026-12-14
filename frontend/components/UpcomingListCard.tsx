import type { DashboardSchedule } from "@/lib/dashboardTypes";
import { CalendarClock, CalendarDays, Video } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

const rowClass =
  "flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-xl px-1 py-2 text-left hover:bg-gray-50 focus-visible:outline-indigo-600";
const eventTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function formatDay(day: string) {
  return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function ScheduleList({
  data,
  onOpenTask,
  onLoadMore,
  busy,
  feedback,
  showDay = true,
}: {
  data?: DashboardSchedule;
  onOpenTask: (id: number) => void;
  onLoadMore?: (cursor: string) => void;
  busy?: boolean;
  feedback?: ReactNode;
  showDay?: boolean;
}) {
  const cursor = data?.nextCursor;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {data?.events.length ? (
        <ul className="divide-y divide-gray-100">
          {data.events.map((item) => {
            const meeting = item.kind === "meeting";
            const Icon = meeting ? Video : CalendarClock;
            const time =
              meeting && item.startsAt && item.endsAt
                ? `${eventTime.format(new Date(item.startsAt))} – ${eventTime.format(new Date(item.endsAt))}`
                : item.time;
            const detail = showDay ? `${formatDay(item.day)} · ${time}` : time;
            const contents = (
              <>
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-xl text-white shadow-2xs ${meeting ? "bg-emerald-600" : "bg-violet-600"}`}
                >
                  <Icon size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className="block truncate text-[13px] font-bold leading-tight text-gray-900"
                    title={item.title}
                  >
                    {item.title}
                  </span>
                  <span
                    className="mt-0.5 block truncate text-[11px] font-medium text-gray-500"
                    title={detail}
                  >
                    {detail}
                  </span>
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
          <div className="grid h-full min-h-16 place-content-center justify-items-center gap-1 p-2 text-center text-xs text-gray-500">
            <CalendarDays size={21} className="text-gray-400" aria-hidden="true" />
            <p>{showDay ? "No upcoming events" : "No events scheduled for this day"}</p>
          </div>
        )
      )}
      {feedback}
      {cursor && onLoadMore && !feedback && (
        <button
          type="button"
          className="min-h-8 px-2 text-xs font-semibold text-indigo-700 hover:underline"
          onClick={() => onLoadMore(cursor)}
          disabled={busy}
        >
          {busy ? "Loading events…" : "Load more events"}
        </button>
      )}
    </div>
  );
}

export default function UpcomingListCard({
  data,
  onOpenTask,
}: {
  data: DashboardSchedule;
  onOpenTask: (id: number) => void;
}) {
  return (
    <section
      aria-label="Upcoming"
      className="flex h-full min-h-0 flex-col rounded-2xl border border-gray-200/80 bg-white p-4 shadow-2xs"
    >
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2 px-0.5">
        <h2 className="text-[15px] font-extrabold tracking-tight text-gray-900">Upcoming</h2>
        <Link href="/calendar" className="text-xs font-bold text-indigo-600 hover:underline">
          View all
        </Link>
      </div>
      <ScheduleList data={data} onOpenTask={onOpenTask} />
    </section>
  );
}
