"use client";

import type { DashboardData } from "@/lib/dashboardTypes";

import { PieChart, Pie, Cell, ResponsiveContainer } from "recharts";

const EMPTY_PROGRESS: NonNullable<DashboardData["projectProgress"]> = [
  { name: "Completed", value: 0, color: "#22C55E" },
  { name: "In Progress", value: 0, color: "#F59E0B" },
  { name: "Not Started", value: 0, color: "#3B82F6" },
];

export default function ProjectProgress({ projectProgress = [] }: { projectProgress?: DashboardData["projectProgress"] }) {
  const legendItems = projectProgress.length > 0 ? projectProgress : EMPTY_PROGRESS;
  const hasData = legendItems.some((p) => p.value > 0);
  const chartData = hasData ? legendItems : [{ name: "No tasks", value: 100, color: "#E5E7EB" }];
  const completedEntry = legendItems.find((p) => p.name === "Completed");
  const overallProgress = completedEntry ? completedEntry.value : 0;

  return (
    <div className="@container w-full h-full flex-1 flex flex-col justify-between rounded-xl border border-gray-200/80 bg-white p-4 shadow-2xs overflow-hidden min-h-0">
      <h3 className="text-[13px] font-bold text-gray-900 tracking-tight shrink-0 mb-1">Project Progress</h3>

      {/* Narrow cards put the legend under the chart so its labels aren't cut off. */}
      <div className="flex flex-col @[14rem]:flex-row items-center justify-between gap-2.5 @[14rem]:gap-4 flex-1 min-h-0 py-0.5">
        <div className="relative h-[108px] w-[108px] shrink-0 mx-auto @[14rem]:mx-0 flex items-center justify-center">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={chartData}
                dataKey="value"
                innerRadius={36}
                outerRadius={50}
                paddingAngle={hasData ? 3 : 0}
                stroke="#FFFFFF"
                strokeWidth={hasData ? 1.5 : 0}
                startAngle={90}
                endAngle={-270}
              >
                {chartData.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-2">
            <span className="text-[17px] font-black text-gray-900 leading-none tracking-tight">{overallProgress}%</span>
            <span className="text-[7.5px] font-semibold text-gray-500 mt-1 leading-none tracking-tight">Overall Progress</span>
          </div>
        </div>

        <ul className="w-full @[14rem]:w-auto flex-1 min-w-0 flex flex-col justify-center gap-2 @[14rem]:pl-2">
          {legendItems.map((p) => (
            <li key={p.name} className="flex items-center justify-between text-[12px] leading-none">
              <span className="flex items-center gap-2 text-[#374151] font-semibold truncate pr-2">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: p.color }}
                />
                <span className="truncate leading-none">{p.name}</span>
              </span>
              <span className="font-bold text-[#374151] shrink-0 text-[12px] leading-none">{p.value}%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
