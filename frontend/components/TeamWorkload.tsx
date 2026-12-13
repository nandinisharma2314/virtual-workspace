
import type { DashboardData } from "@/lib/dashboardTypes";
import Avatar from "./Avatar";
import { Users } from "lucide-react";

export default function TeamWorkload({ teamWorkload = [] }: { teamWorkload?: DashboardData["teamWorkload"] }) {
  return (
    <div className="w-full h-full flex-1 flex flex-col justify-between rounded-xl border border-gray-200/80 bg-white p-3.5 shadow-2xs overflow-hidden min-h-0">
      <h3 className="text-[13px] font-bold text-gray-900 tracking-tight shrink-0">Team Workload</h3>
      <ul className="mt-2 flex-1 min-h-0 space-y-2.5 overflow-y-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] pr-0.5 flex flex-col justify-start">
        {teamWorkload.length > 0 ? (
          teamWorkload.map((m, i) => (
            <li key={m.id || i} className="flex items-center gap-2.5">
              <Avatar person={m.key} name={m.name} avatar={m.avatar} size={24} />
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate font-semibold text-gray-800">{m.name}</span>
                    {m.roleName && (
                      <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.2 text-[10px] font-semibold text-gray-500">
                        {m.roleName}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-bold text-gray-900">{m.openTasks ?? 0} open</span>
                </div>
                {/* Bars compare people with the busiest member. */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                  <div
                    className="h-full rounded-full bg-blue-500 transition-all duration-300"
                    style={{ width: `${m.pct}%` }}
                  />
                </div>
              </div>
            </li>
          ))
        ) : (
          <li className="flex-1 flex flex-col items-center justify-center text-center p-3 text-gray-400">
            <Users size={20} className="mb-1 text-gray-300" />
            <p className="text-xs">No open tasks are assigned yet</p>
          </li>
        )}
      </ul>
    </div>
  );
}
