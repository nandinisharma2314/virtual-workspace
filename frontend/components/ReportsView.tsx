"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  BarChart3,
  TrendingUp,
  Download,
  Calendar as CalendarIcon,
  ChevronDown,
  Clock,
  CheckCircle2,
  AlertCircle,
  Users,
  Lock,
  Percent,
} from "lucide-react";
import Link from "next/link";
import { API_URL, NETWORK_ERROR_MESSAGE, getAuthHeaders, readApiError } from "@/lib/apis";
import { toast } from "@/lib/toast";
import { useWorkspaceTaskChanges } from "@/lib/workspaceTaskChanges";
import { useWorkspace } from "@/lib/WorkspaceContext";
import ErrorState from "@/components/ErrorState";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  Legend
} from "recharts";

type Kpis = {
  tasksCompleted: number;
  tasksCompletedTrend?: string;
  overdueTasks: number;
  overdueTasksTrend?: string;
  completionRate: number;
  avgCompletionDays: string | null;
  avgCompletionTrend?: string;
  previous?: { tasksCompleted: number; overdueTasks: number; avgCompletionDays: string | null };
};

type SprintVelocity = { name: string; completed: number; planned: number };
type MemberWorkload = { name: string; tasks: number };
type ProjectPerformance = {
  id: number;
  name: string;
  status: string;
  progress: number;
  tasksCount: string;
  overdue: number;
};
type MemberPerformance = MemberWorkload & { id: number; role: string; completed: number };
type TimeLog = { id: number; date: string; member: string; task: string; project: string; hours: number };

const EMPTY_KPIS: Kpis = { tasksCompleted: 0, overdueTasks: 0, completionRate: 0, avgCompletionDays: null };

/** Trend line under a KPI: green when better than the previous period, red when worse. */
function TrendLine({ text, better }: { text?: string; better: boolean | null }) {
  if (!text) return null;
  const tone = better === null ? "text-gray-500" : better ? "text-emerald-700" : "text-rose-700";
  return (
    <div className={`mt-1 flex items-center gap-1 text-[10px] font-bold ${tone}`}>
      {better !== null && <TrendingUp size={12} className={better ? "" : "rotate-180"} />}
      <span>{text}</span>
    </div>
  );
}

/** Placeholder for a chart or table with nothing to show for the period. */
function EmptyChart({ text }: { text: string }) {
  return <div className="flex h-full min-h-[120px] items-center justify-center px-4 text-center text-[12px] font-medium text-gray-600">{text}</div>;
}

export default function ReportsView() {
  const { currentWorkspace, can, isLoading: wsLoading } = useWorkspace();
  const canViewReports = can("reports:view");

  const [dateRange, setDateRange] = useState("Last 30 Days");
  const [isDateDropdownOpen, setIsDateDropdownOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("overview");
  const dateRangeButton = useRef<HTMLButtonElement>(null);

  const [velocityData, setVelocityData] = useState<SprintVelocity[]>([]);
  const [workloadData, setWorkloadData] = useState<MemberWorkload[]>([]);
  const [projectPerformance, setProjectPerformance] = useState<ProjectPerformance[]>([]);
  const [teamPerformanceData, setTeamPerformanceData] = useState<MemberPerformance[]>([]);
  const [timeTrackingLogs, setTimeTrackingLogs] = useState<TimeLog[]>([]);
  const [kpis, setKpis] = useState<Kpis>(EMPTY_KPIS);

  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ key: string; error: string | null }>();
  const requestKey = JSON.stringify([currentWorkspace?.id, dateRange, attempt]);
  const isLoading = settled?.key !== requestKey;
  const loadError = isLoading ? null : settled.error;

  useEffect(() => {
    if (!canViewReports || !currentWorkspace?.id) return;
    const controller = new AbortController();
    const { signal } = controller;
    // "Today" and "overdue" follow the viewer's calendar.
    const tzOffset = -new Date().getTimezoneOffset();
    fetch(`${API_URL}/reports/dashboard?range=${encodeURIComponent(dateRange)}&tzOffset=${tzOffset}`, {
      headers: getAuthHeaders(),
      signal,
    })
      .then(async (res) => {
        if (signal.aborted) return;
        if (!res.ok) {
          const message = await readApiError(res, "Reports could not be loaded.");
          if (!signal.aborted) setSettled({ key: requestKey, error: message });
          return;
        }
        const data = await res.json();
        if (signal.aborted) return;
        setVelocityData(data.velocityData ?? []);
        setWorkloadData(data.workloadData ?? []);
        setProjectPerformance(data.projectPerformance ?? []);
        setTeamPerformanceData(data.teamPerformanceData ?? []);
        setKpis(data.kpis ?? EMPTY_KPIS);
        setTimeTrackingLogs(data.timeTrackingLogs ?? []);
        setSettled({ key: requestKey, error: null });
      })
      .catch(() => {
        if (!signal.aborted) setSettled({ key: requestKey, error: NETWORK_ERROR_MESSAGE });
      });
    return () => controller.abort();
  }, [dateRange, canViewReports, currentWorkspace?.id, requestKey]);

  const changeRange = (range: string) => {
    if (range === dateRange) return;
    setDateRange(range);
    setAttempt((n) => n + 1);
  };

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useWorkspaceTaskChanges(canViewReports ? currentWorkspace?.id : undefined, retry);

  const previous = kpis.previous;
  // No change shows no arrow.
  const completedBetter = previous && kpis.tasksCompleted !== previous.tasksCompleted ? kpis.tasksCompleted > previous.tasksCompleted : null;
  const overdueBetter = previous && kpis.overdueTasks !== previous.overdueTasks ? kpis.overdueTasks < previous.overdueTasks : null;
  const avgBetter =
    previous?.avgCompletionDays != null &&
    kpis.avgCompletionDays != null &&
    kpis.avgCompletionDays !== previous.avgCompletionDays
      ? Number(kpis.avgCompletionDays) < Number(previous.avgCompletionDays)
      : null;

  /** Downloads the data behind the open tab as CSV. */
  const exportCsv = () => {
    const rows: Record<string, unknown>[] =
      activeTab === "team" ? teamPerformanceData : activeTab === "time" ? timeTrackingLogs : projectPerformance;
    if (!rows.length) {
      toast.info("There is no data to export for this view.");
      return;
    }
    const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    const cell = (value: unknown) => {
      const raw = value == null ? "" : String(value);
      // Spreadsheet apps can interpret user-entered text as a formula.
      const text = typeof value === "string" && /^[\s]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const csv = [headers.join(","), ...rows.map((r) => headers.map((h) => cell(r[h])).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `report-${activeTab}-${dateRange.toLowerCase().replace(/\s+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!wsLoading && !canViewReports) {
    return (
      <div className="flex w-full h-full min-h-0 flex-col items-center justify-center p-8 bg-[#FAFBFC]">
        <div className="text-center max-w-sm bg-white p-8 rounded-2xl border border-gray-200/80 shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 mb-4">
            <Lock size={26} />
          </div>
          <h2 className="text-lg font-bold text-gray-900">Access Restricted</h2>
          <p className="text-xs text-gray-500 mt-2 leading-relaxed">
            You do not have permission to view workspace analytics and reports. Contact your workspace administrator for access.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div data-reports-view className="flex w-full h-full min-h-0 flex-col bg-transparent overflow-hidden">
      {/* Header */}
      <header className="flex min-h-[60px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-200/80 bg-white px-4 py-2 sm:px-6 z-10">
        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          <h1 className="text-[17px] font-black tracking-tight text-gray-900">
            Analytics & Reports
          </h1>
          <div className="h-4 w-[1px] bg-gray-300"></div>
          <div className="flex space-x-1" role="group" aria-label="Report views">
            <button 
              onClick={() => setActiveTab("overview")}
              aria-pressed={activeTab === "overview"}
              className={`px-3 py-1.5 text-[13px] font-bold rounded-lg transition-colors ${activeTab === "overview" ? "text-indigo-600 bg-indigo-50" : "text-gray-600 hover:bg-gray-50"}`}
            >
              Overview
            </button>
            <button 
              onClick={() => setActiveTab("team")}
              aria-pressed={activeTab === "team"}
              className={`px-3 py-1.5 text-[13px] font-bold rounded-lg transition-colors ${activeTab === "team" ? "text-indigo-600 bg-indigo-50" : "text-gray-600 hover:bg-gray-50"}`}
            >
              Team
            </button>
            <button 
              onClick={() => setActiveTab("time")}
              aria-pressed={activeTab === "time"}
              className={`px-3 py-1.5 text-[13px] font-bold rounded-lg transition-colors ${activeTab === "time" ? "text-indigo-600 bg-indigo-50" : "text-gray-600 hover:bg-gray-50"}`}
            >
              Time Tracking
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <button 
              ref={dateRangeButton}
              onClick={() => setIsDateDropdownOpen(!isDateDropdownOpen)}
              aria-label={`Date range: ${dateRange}`}
              aria-expanded={isDateDropdownOpen}
              aria-controls="reports-date-range-options"
              className="flex h-9 items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 text-[13px] font-semibold text-gray-700 transition-all hover:bg-gray-50 shadow-sm w-40"
            >
              <div className="flex items-center gap-2">
                <CalendarIcon size={14} className="text-gray-400" />
                <span>{dateRange}</span>
              </div>
              <ChevronDown size={14} className="text-gray-400" />
            </button>
            
            {isDateDropdownOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsDateDropdownOpen(false)} />
                <div
                  id="reports-date-range-options"
                  role="group"
                  aria-label="Choose a reporting period"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setIsDateDropdownOpen(false);
                      dateRangeButton.current?.focus();
                    }
                  }}
                  className="absolute right-0 top-full mt-1.5 w-40 bg-white border border-gray-100 rounded-xl shadow-xl z-50 py-1.5 flex flex-col animate-in fade-in zoom-in-95 duration-100"
                >
                  {["Today", "Last 7 Days", "Last 30 Days", "This Quarter", "This Year"].map((range) => (
                    <button
                      key={range}
                      aria-pressed={dateRange === range}
                      onClick={() => {
                        changeRange(range);
                        setIsDateDropdownOpen(false);
                      }}
                      className={`text-left px-4 py-2 text-[12px] font-semibold transition-colors hover:bg-gray-50 ${
                        dateRange === range ? "text-indigo-600 bg-indigo-50/50" : "text-gray-700"
                      }`}
                    >
                      {range}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <button
            onClick={exportCsv}
            disabled={isLoading || Boolean(loadError)}
            aria-disabled={isLoading || Boolean(loadError)}
            className="flex h-9 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-[13px] font-bold text-white transition-all hover:bg-indigo-700 shadow-sm"
          >
            <Download size={15} strokeWidth={2.5} />
            <span>Export CSV</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className={`flex-1 overflow-y-auto bg-[#FAFBFC] transition-opacity duration-200 ${isLoading ? 'opacity-50 pointer-events-none' : 'opacity-100'}`}>
        <div className="py-4 px-4 sm:px-6 space-y-4 w-full">
          {isLoading && <p role="status" className="text-sm text-gray-500">Loading reports…</p>}
          {loadError && (
            <ErrorState message={loadError} onRetry={retry} className="rounded-2xl border border-gray-200/80 bg-white" />
          )}
          
          {!isLoading && !loadError && activeTab === "overview" && (
            <div className="flex flex-col 2xl:flex-row gap-6">
              <div className="flex-1 space-y-4 min-w-0">
                {/* KPI Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-xs relative overflow-hidden">
              <div className="absolute top-0 right-0 p-4 opacity-10">
                <CheckCircle2 size={32} className="text-emerald-500" />
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 mb-1">
                <div className="flex h-5 w-5 items-center justify-center rounded-md bg-emerald-50 text-emerald-600">
                  <CheckCircle2 size={12} />
                </div>
                Tasks Completed
              </div>
              <div className="text-xl font-black text-gray-900 tracking-tight">
                {kpis.tasksCompleted}
              </div>
              <TrendLine text={kpis.tasksCompletedTrend} better={completedBetter} />
            </div>

            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-xs relative overflow-hidden">
              <div className="absolute top-0 right-0 p-4 opacity-10">
                <Clock size={32} className="text-blue-500" />
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 mb-1">
                <div className="flex h-5 w-5 items-center justify-center rounded-md bg-blue-50 text-blue-600">
                  <Clock size={12} />
                </div>
                Avg. Completion Time
              </div>
              <div className="text-xl font-black text-gray-900 tracking-tight">
                {kpis.avgCompletionDays ?? "—"}{" "}
                {kpis.avgCompletionDays != null && <span className="text-[13px] text-gray-500 font-semibold">days</span>}
              </div>
              <TrendLine
                text={kpis.avgCompletionDays == null ? "Nothing completed in this period" : kpis.avgCompletionTrend}
                better={avgBetter}
              />
            </div>

            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-xs relative overflow-hidden">
              <div className="absolute top-0 right-0 p-4 opacity-10">
                <AlertCircle size={32} className="text-rose-500" />
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 mb-1">
                <div className="flex h-5 w-5 items-center justify-center rounded-md bg-rose-50 text-rose-600">
                  <AlertCircle size={12} />
                </div>
                Overdue Tasks
              </div>
              <div className="text-xl font-black text-gray-900 tracking-tight">
                {kpis.overdueTasks}
              </div>
              <TrendLine text={kpis.overdueTasksTrend} better={overdueBetter} />
            </div>

            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-xs relative overflow-hidden">
              <div className="absolute top-0 right-0 p-4 opacity-10">
                <Percent size={32} className="text-indigo-500" />
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 mb-1">
                <div className="flex h-5 w-5 items-center justify-center rounded-md bg-indigo-50 text-indigo-600">
                  <Percent size={12} />
                </div>
                Completion Rate
              </div>
              <div className="text-xl font-black text-gray-900 tracking-tight">
                {kpis.completionRate ?? 0}<span className="text-[13px] text-gray-500 font-semibold">%</span>
              </div>
              <TrendLine text="of this period's tasks are done" better={null} />
            </div>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            
            {/* Sprint Velocity Line Chart */}
            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-xs flex flex-col">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="text-[14px] font-extrabold text-gray-900">Sprint Velocity</h3>
                  <p className="text-[12px] font-medium text-gray-500 mt-0.5">Completed vs planned tasks per sprint</p>
                </div>
              </div>
              <div className="h-[180px] w-full">
                {velocityData.length === 0 ? (
                  <EmptyChart text="No sprints in this period. Velocity appears once sprints have tasks." />
                ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={velocityData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#6B7280' }} dy={10} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#6B7280' }} allowDecimals={false} />
                    <Tooltip 
                      contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                      itemStyle={{ fontSize: '13px', fontWeight: 600 }}
                    />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '20px' }} />
                    <Line type="monotone" dataKey="completed" name="Completed" stroke="#4F46E5" strokeWidth={3} activeDot={{ r: 6 }} />
                    <Line type="monotone" dataKey="planned" name="Planned" stroke="#94A3B8" strokeWidth={3} strokeDasharray="5 5" />
                  </LineChart>
                </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Team Workload Bar Chart */}
            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-xs flex flex-col">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="text-[14px] font-extrabold text-gray-900">Team Workload</h3>
                  <p className="text-[12px] font-medium text-gray-500 mt-0.5">Active tasks per member</p>
                </div>
              </div>
              <div className="h-[180px] w-full">
                {workloadData.length === 0 ? (
                  <EmptyChart text="Nobody has open tasks assigned right now." />
                ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={workloadData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#6B7280' }} dy={10} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#6B7280' }} allowDecimals={false} />
                    <Tooltip 
                      cursor={{ fill: '#F3F4F6' }}
                      contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                    />
                    <Bar dataKey="tasks" name="Active Tasks" fill="#0EA5E9" radius={[4, 4, 0, 0]} barSize={40} />
                  </BarChart>
                </ResponsiveContainer>
                )}
              </div>
            </div>

          </div>

          {/* Project Performance Table */}
          <div className="rounded-2xl border border-gray-200/80 bg-white shadow-xs overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-200/80 flex items-center justify-between">
              <h3 className="text-[14px] font-extrabold text-gray-900 flex items-center gap-2">
                <BarChart3 size={16} className="text-gray-400" />
                Project Performance
              </h3>
              <Link href="/projects" className="text-[12px] font-bold text-indigo-600 hover:text-indigo-700">
                Open projects
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200/80 text-[10px] font-extrabold text-gray-600 uppercase tracking-wider">
                    <th className="px-5 py-2 font-extrabold">Project Name</th>
                    <th className="px-5 py-2 font-extrabold">Status</th>
                    <th className="px-5 py-2 font-extrabold w-1/3">Progress</th>
                    <th className="px-5 py-2 font-extrabold">Tasks Completed</th>
                    <th className="px-5 py-2 font-extrabold text-right">Overdue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {projectPerformance.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-[12px] font-medium text-gray-600">
                        No projects in this workspace yet.
                      </td>
                    </tr>
                  )}
                  {projectPerformance.map((project) => (
                    <tr key={project.id} className="hover:bg-gray-50 transition-colors">
                      <td className="px-5 py-2.5">
                        <span className="block max-w-[260px] truncate text-[13px] font-bold text-gray-900" title={project.name}>{project.name}</span>
                      </td>
                      <td className="px-5 py-2.5">
                        <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          project.status === "On Track" ? "bg-emerald-100 text-emerald-700" :
                          project.status === "At Risk" ? "bg-rose-100 text-rose-700" :
                          project.status === "Completed" ? "bg-indigo-100 text-indigo-700" :
                          "bg-gray-100 text-gray-600"
                        }`}>
                          {project.status}
                        </span>
                      </td>
                      <td className="px-5 py-2.5">
                        <div className="flex items-center gap-3">
                          <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden flex-1">
                            <div 
                              className={`h-full rounded-full ${project.progress === 100 ? "bg-indigo-500" : "bg-emerald-500"}`} 
                              style={{ width: `${project.progress}%` }}
                            ></div>
                          </div>
                          <span className="text-[11px] font-bold text-gray-500 w-8">{project.progress}%</span>
                        </div>
                      </td>
                      <td className="px-5 py-2.5 text-[12px] font-semibold text-gray-700 whitespace-nowrap">
                        {project.tasksCount}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <span className={`text-[12px] font-bold ${project.overdue > 0 ? "text-rose-700" : "text-gray-600"}`}>
                          {project.overdue > 0 ? `${project.overdue} overdue` : "None"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
              </div>

              {/* Right Sidebar Widgets */}
              <div className="w-full 2xl:w-[320px] shrink-0 space-y-4">
                
                {/* Summary from this period's numbers */}
                <div className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-xs">
                  <h3 className="text-[14px] font-extrabold text-gray-900 mb-4">Summary ({dateRange})</h3>
                  <div className="space-y-4">
                    <div className="rounded-xl bg-indigo-50/50 border border-indigo-100/50 p-4">
                      <h4 className="text-[12px] font-black text-indigo-900 mb-1">Delivery</h4>
                      <p className="text-[11px] font-medium text-indigo-700/80 leading-relaxed">
                        {kpis.tasksCompleted} task{kpis.tasksCompleted === 1 ? "" : "s"} completed
                        {kpis.tasksCompletedTrend ? ` (${kpis.tasksCompletedTrend})` : ""}.
                      </p>
                    </div>
                    <div className={`rounded-xl p-4 border ${kpis.overdueTasks > 0 ? "bg-rose-50/50 border-rose-100/50" : "bg-emerald-50/50 border-emerald-100/50"}`}>
                      <h4 className={`text-[12px] font-black mb-1 ${kpis.overdueTasks > 0 ? "text-rose-900" : "text-emerald-900"}`}>Deadlines</h4>
                      <p className={`text-[11px] font-medium leading-relaxed ${kpis.overdueTasks > 0 ? "text-rose-700/80" : "text-emerald-700/80"}`}>
                        {kpis.overdueTasks > 0
                          ? `${kpis.overdueTasks} open task${kpis.overdueTasks === 1 ? " is" : "s are"} past due.`
                          : "No open tasks are past their due date."}
                      </p>
                    </div>
                  </div>
                </div>

              </div>
            </div>
          )}

          {!isLoading && !loadError && activeTab === "team" && (
            <div className="rounded-2xl border border-gray-200/80 bg-white shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-gray-200/80 flex items-center justify-between">
                <h3 className="text-[14px] font-extrabold text-gray-900 flex items-center gap-2">
                  <Users size={16} className="text-gray-400" />
                  Team Performance
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200/80 text-[10px] font-extrabold text-gray-600 uppercase tracking-wider">
                      <th className="px-5 py-2 font-extrabold">Team Member</th>
                      <th className="px-5 py-2 font-extrabold">Role</th>
                      <th className="px-5 py-2 font-extrabold">Open Tasks</th>
                      <th className="px-5 py-2 font-extrabold text-right">Completed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {teamPerformanceData.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-5 py-6 text-center text-[12px] font-medium text-gray-600">
                          No assigned tasks in this period.
                        </td>
                      </tr>
                    )}
                    {teamPerformanceData.map((member) => (
                      <tr key={member.id} className="hover:bg-gray-50 transition-colors">
                        <td className="px-5 py-2.5 text-[13px] font-bold text-gray-900">{member.name}</td>
                        <td className="px-5 py-2.5 text-[12px] font-semibold text-gray-600">{member.role}</td>
                        <td className="px-5 py-2.5 text-[12px] font-bold text-gray-900">{member.tasks}</td>
                        <td className="px-5 py-2.5 text-right text-[12px] font-bold text-emerald-700">{member.completed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!isLoading && !loadError && activeTab === "time" && (
            <div className="rounded-2xl border border-gray-200/80 bg-white shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-gray-200/80 flex items-center justify-between">
                <h3 className="text-[14px] font-extrabold text-gray-900 flex items-center gap-2">
                  <Clock size={16} className="text-gray-400" />
                  Time Tracking Logs
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200/80 text-[10px] font-extrabold text-gray-600 uppercase tracking-wider">
                      <th className="px-5 py-2 font-extrabold">Date</th>
                      <th className="px-5 py-2 font-extrabold">Project</th>
                      <th className="px-5 py-2 font-extrabold">Task</th>
                      <th className="px-5 py-2 font-extrabold">Member</th>
                      <th className="px-5 py-2 font-extrabold text-right">Hours</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {timeTrackingLogs.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-5 py-6 text-center text-[12px] font-medium text-gray-600">
                          No time was logged in this period.
                        </td>
                      </tr>
                    )}
                    {timeTrackingLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-gray-50 transition-colors">
                        <td className="px-5 py-2.5 text-[12px] font-semibold text-gray-600 whitespace-nowrap">
                          {new Date(log.date).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}
                        </td>
                        <td className="px-5 py-2.5 text-[13px] font-bold text-gray-900">{log.project}</td>
                        <td className="px-5 py-2.5 text-[12px] font-semibold text-gray-700">{log.task}</td>
                        <td className="px-5 py-2.5 text-[12px] font-bold text-gray-900">{log.member}</td>
                        <td className="px-5 py-2.5 text-[13px] font-black text-indigo-600 text-right">{log.hours}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

        </div>
      </main>
    </div>
  );
}
