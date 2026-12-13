import type { DashboardData } from "@/lib/dashboardTypes";
import { CalendarClock, Video } from "lucide-react";
import Link from "next/link";

const rowClass = "flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-indigo-50 focus-visible:outline-indigo-600";

export default function UpcomingListCard({ upcomingList, onOpenTask }: {
  upcomingList: DashboardData["upcomingList"];
  onOpenTask: (id: number) => void;
}) {
  return (
    <section className="flex h-full min-h-0 flex-col rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900">Upcoming</h2>
        <Link href="/calendar" className="text-sm font-semibold text-indigo-700 hover:underline">Calendar</Link>
      </div>
      {upcomingList.length ? (
        <ul className="divide-y divide-slate-100">
          {upcomingList.map((item) => {
            const meeting = item.kind === "meeting";
            const Icon = meeting ? Video : CalendarClock;
            const contents = <>
              <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${meeting ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}><Icon size={16} aria-hidden="true" /></span>
              <span className="min-w-0">
                <span className="block break-words text-sm font-semibold text-slate-900">{item.title}</span>
                <span className="block text-xs text-slate-600">{meeting ? "Meeting" : "Deadline"} · {item.time}</span>
              </span>
            </>;
            return (
              <li key={`${item.kind}:${item.id}`}>
                {meeting
                  ? <Link className={rowClass} href={`/meetings?meeting=${item.id}`}>{contents}</Link>
                  : <button type="button" className={rowClass} onClick={() => onOpenTask(item.id)}>{contents}</button>}
              </li>
            );
          })}
        </ul>
      ) : <p className="py-6 text-center text-sm text-slate-600">No upcoming meetings or deadlines.</p>}
    </section>
  );
}
