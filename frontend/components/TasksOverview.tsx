"use client";

import type { DashboardData } from "@/lib/dashboardTypes";

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip,
  CartesianGrid,
} from "recharts";

const EMPTY_WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => ({
  day,
  completed: 0,
  inProgress: 0,
  todo: 0,
}));

interface TasksOverviewProps {
  tasksOverview?: DashboardData["tasksOverview"];
}

/** Whole-number axis ticks (0, 1, 2, 3 … or 0, 2, 4 …) up to at least the largest bar. */
function integerTicks(max: number) {
  const step = Math.max(1, Math.ceil(max / 4));
  const top = Math.max(step, step * Math.ceil(max / step));
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

export default function TasksOverview({ tasksOverview = [] }: TasksOverviewProps) {
  const currentData = Array.isArray(tasksOverview) && tasksOverview.length > 0 ? tasksOverview : EMPTY_WEEK;
  const largest = Math.max(
    0,
    ...currentData.flatMap((d) => [Number(d.completed) || 0, Number(d.inProgress) || 0, Number(d.todo) || 0]),
  );
  const ticks = largest > 0 ? integerTicks(largest) : [0, 1, 2, 3, 4];

  return (
    <div className="w-full h-full flex-1 flex flex-col justify-between rounded-xl border border-gray-200/80 bg-white p-3.5 shadow-2xs overflow-hidden min-h-0">
      <div className="flex items-center justify-between shrink-0 mb-1">
        <h3 className="text-[13px] font-bold text-gray-900 tracking-tight">Tasks Overview</h3>
      </div>

      <table className="sr-only">
        <caption>Task activity by day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Completed</th>
            <th scope="col">In progress</th>
            <th scope="col">To do</th>
          </tr>
        </thead>
        <tbody>
          {currentData.map((day) => (
            <tr key={day.day}>
              <th scope="row">{day.day}</th>
              <td>{day.completed}</td>
              <td>{day.inProgress}</td>
              <td>{day.todo}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex-1 min-h-[85px] w-full pt-1">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={currentData} barGap={2} barCategoryGap="18%" margin={{ top: 4, right: 6, left: -12, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#F1F2F4" />
            <XAxis
              dataKey="day"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "#6B7280", fontSize: 10, fontWeight: 500 }}
              dy={4}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={{ fill: "#6B7280", fontSize: 10, fontWeight: 500 }}
              width={28}
              allowDecimals={false}
              domain={[0, ticks[ticks.length - 1]]}
              ticks={ticks}
            />
            <Tooltip
              cursor={{ fill: "#F9FAFB" }}
              contentStyle={{
                borderRadius: 6,
                border: "1px solid #E5E7EB",
                fontSize: 11,
                padding: "4px 8px",
              }}
            />
            <Bar dataKey="inProgress" fill="#F59E0B" radius={[3, 3, 0, 0]} maxBarSize={8} />
            <Bar dataKey="todo" fill="#3B82F6" radius={[3, 3, 0, 0]} maxBarSize={8} />
            <Bar dataKey="completed" fill="#22C55E" radius={[3, 3, 0, 0]} maxBarSize={8} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-1.5 shrink-0 flex items-center justify-center gap-4 text-[11px] font-semibold text-gray-600">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#22C55E] shrink-0" /> Completed
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#F59E0B] shrink-0" /> In Progress
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#3B82F6] shrink-0" /> To Do
        </span>
      </div>
    </div>
  );
}
