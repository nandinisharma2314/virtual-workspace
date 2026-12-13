
import type { DashboardData, DashboardTaskFilter } from "@/lib/dashboardTypes";
export default function StatCards({ stats, onSelect }: { stats: DashboardData["stats"]; onSelect: (filter: DashboardTaskFilter) => void }) {
  if (!stats || stats.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4 shrink-0 w-full">
      {stats.map((s) => (
        <button
          type="button"
          onClick={() => onSelect(s.filter)}
          key={s.filter}
          className="rounded-xl border border-gray-200/80 bg-white px-3 py-2.5 shadow-2xs hover:border-gray-300/80 transition-all flex flex-col justify-between w-full h-full min-w-0 text-left focus-visible:outline-indigo-600"
        >
          <span className="text-[11px] font-medium leading-tight text-gray-500">{s.label}</span>
          <span className="mt-1 text-xl font-bold tracking-tight text-gray-900 leading-none">
            {s.value}
          </span>
          {/* Context for the number: green when all is well, red when something needs attention. */}
          {s.delta && (
            <span
              className={`mt-1 truncate text-[10px] font-semibold ${s.up ? "text-emerald-600" : "text-rose-600"}`}
              title={s.delta}
            >
              {s.delta}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
