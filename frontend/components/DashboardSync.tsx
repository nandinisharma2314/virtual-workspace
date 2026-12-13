"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { API_URL, getAuthHeaders, NETWORK_ERROR_MESSAGE, readApiError } from "@/lib/apis";
import type { DashboardData, DashboardScope, DashboardTaskFilter } from "@/lib/dashboardTypes";
import { useWorkspaceTaskChanges } from "@/lib/workspaceTaskChanges";
import ActivityFeedCard from "./ActivityFeedCard";
import CalendarCard from "./CalendarCard";
import CardDetailModal from "./boards/CardDetailModal";
import { DashboardCreateTask, DashboardTaskList } from "./DashboardTaskDialog";
import ErrorState from "./ErrorState";
import MeetingFormModal from "./meetings/MeetingFormModal";
import ProjectProgress from "./ProjectProgress";
import QuickActionsCard from "./QuickActionsCard";
import RecentFilesCard from "./RecentFilesCard";
import RoadmapBoard from "./RoadmapBoard";
import StatCards from "./StatCards";
import TasksOverview from "./TasksOverview";
import TeamWorkload from "./TeamWorkload";
import UpcomingListCard from "./UpcomingListCard";

type Initial = { workspaceId?: string; offset: number | null; data: DashboardData | null; error: string | null };
type Panel = { kind: "task"; id: number } | { kind: "list"; filter: DashboardTaskFilter } | { kind: "createTask" } | { kind: "meeting" };

function scopeKey(workspaceId: string) {
  return `nannex:dashboard-scope:${workspaceId}`;
}

export default function DashboardSync({ initial }: { initial: Initial }) {
  const { currentWorkspace, loadError, isLoading } = useWorkspace();
  if (!currentWorkspace) {
    return <p role={loadError ? "alert" : "status"} className="py-12 text-center text-sm text-slate-600">
      {loadError ? "Load your workspace to view its dashboard." : isLoading ? "Loading dashboard…" : "Choose a workspace to view its dashboard."}
    </p>;
  }
  const workspaceId = String(currentWorkspace.id);
  return <WorkspaceDashboard key={workspaceId} workspaceId={workspaceId} initial={initial.workspaceId === workspaceId ? initial : undefined} />;
}

function WorkspaceDashboard({ workspaceId, initial }: { workspaceId: string; initial?: Initial }) {
  const { can } = useWorkspace();
  const [preference, setPreference] = useState<DashboardScope>(() => {
    try { return localStorage.getItem(scopeKey(workspaceId)) === "workspace" ? "workspace" : "mine"; } catch { return "mine"; }
  });
  const canReadWorkspace = can("tasks:read_all");
  const scope = canReadWorkspace ? preference : "mine";
  const changeScope = (next: DashboardScope) => {
    setPreference(next);
    try { localStorage.setItem(scopeKey(workspaceId), next); } catch { /* Still switch in this tab. */ }
  };

  return (
    <div className="space-y-3">
      {canReadWorkspace && (
        <div aria-label="Dashboard task scope" role="group" className="flex w-fit gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {([["mine", "My work"], ["workspace", "Workspace"]] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={scope === value} onClick={() => changeScope(value)}
              className="min-h-10 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 aria-pressed:bg-indigo-100 aria-pressed:text-indigo-900">{label}</button>
          ))}
        </div>
      )}
      <DashboardContent key={scope} workspaceId={workspaceId} scope={scope} initial={scope === "mine" ? initial : undefined} />
    </div>
  );
}

function DashboardContent({ workspaceId, scope, initial }: { workspaceId: string; scope: DashboardScope; initial?: Initial }) {
  const { can } = useWorkspace();
  const [data, setData] = useState(initial?.data ?? null);
  const [error, setError] = useState(initial?.error ?? "");
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const pending = useRef<AbortController | null>(null);
  const closePanel = () => setPanel(undefined);
  const openTask = (id: number) => setPanel({ kind: "task", id });
  const load = useCallback(async () => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    const headers = new Headers(getAuthHeaders());
    headers.set("x-workspace-id", workspaceId);
    const params = new URLSearchParams({
      roadmap: "paged", calendar: "day", tzOffset: String(-new Date().getTimezoneOffset()), scope,
    });
    try {
      const response = await fetch(`${API_URL}/dashboard?${params}`, {
        headers, cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
      });
      if (request.signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        setData(null);
        setPanel(undefined);
      }
      if (!response.ok) throw new Error(await readApiError(response, "Could not refresh the dashboard."));
      const next: DashboardData = await response.json();
      if (!request.signal.aborted) setData(next);
    } catch (error) {
      if (!request.signal.aborted) setError(error instanceof Error && error.name === "Error" ? error.message : NETWORK_ERROR_MESSAGE);
    } finally {
      if (pending.current === request) pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }, [scope, workspaceId]);

  useEffect(() => {
    const timer = !initial?.data || initial.offset !== -new Date().getTimezoneOffset() ? window.setTimeout(load, 0) : undefined;
    return () => {
      window.clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [initial, load]);
  useWorkspaceTaskChanges(Number(workspaceId), load);

  if (!data) return error
    ? <ErrorState message={error} onRetry={load} className="rounded-2xl border border-slate-200 bg-white" />
    : <p role="status" className="py-12 text-center text-sm text-slate-600">Loading dashboard…</p>;

  const activeFilter = panel?.kind === "list" ? data.stats.find((stat) => stat.filter === panel.filter) : undefined;
  const canSchedule = can("meetings:create") || can("meetings:manage");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600" role="status">{busy ? "Refreshing dashboard…" : <>Updated <time dateTime={data.refreshedAt}>{new Date(data.refreshedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time></>}</p>
        <button type="button" disabled={busy} onClick={() => void load()} className="flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60">
          <RefreshCw size={15} aria-hidden="true" className={busy ? "motion-safe:animate-spin" : ""} /> {error ? "Retry refresh" : "Refresh"}
        </button>
      </div>
      {error && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Showing the last successful update. {error}</p>}

      <StatCards stats={data.stats} onSelect={(filter) => setPanel({ kind: "list", filter })} />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12">
        <div className="xl:col-span-4"><QuickActionsCard empty={data.roadmap.every((column) => !column.count)} onCreateTask={() => setPanel({ kind: "createTask" })} onSchedule={() => setPanel({ kind: "meeting" })} /></div>
        <div className="xl:col-span-4"><UpcomingListCard upcomingList={data.upcomingList} onOpenTask={openTask} /></div>
        <div className="min-h-60 xl:col-span-4"><CalendarCard workspaceId={workspaceId} /></div>

        <div className="h-56 xl:col-span-4"><ProjectProgress projectProgress={data.projectProgress} /></div>
        <div className="h-56 xl:col-span-4"><TasksOverview tasksOverview={data.tasksOverview} /></div>
        <div className="h-56 xl:col-span-4"><TeamWorkload teamWorkload={data.teamWorkload} /></div>

        <div className="h-[23rem] min-w-0 md:col-span-2 xl:col-span-8"><RoadmapBoard roadmap={data.roadmap} roadmapWorkspaceId={workspaceId} roadmapScope={scope} boardTitle="Roadmap" onOpenTask={openTask} /></div>
        <div className="min-h-52 xl:col-span-4"><RecentFilesCard recentFiles={data.recentFiles} /></div>
        <div className="min-h-52 xl:col-span-12"><ActivityFeedCard activityFeed={data.activityFeed} onOpenTask={openTask} showReports={can("reports:view")} /></div>
      </div>

      {activeFilter && <DashboardTaskList key={activeFilter.filter} workspaceId={workspaceId} scope={scope} filter={activeFilter.filter} title={activeFilter.label} onClose={closePanel} onOpenTask={openTask} />}
      {panel?.kind === "task" && <CardDetailModal taskId={panel.id} isOpen onClose={closePanel} onTaskUpdated={load} showBoardLink />}
      {panel?.kind === "createTask" && can("tasks:create") && <DashboardCreateTask workspaceId={workspaceId} onClose={closePanel} onCreated={(id) => { openTask(id); void load(); }} />}
      {panel?.kind === "meeting" && canSchedule && <MeetingFormModal isOpen onClose={closePanel} onSaved={() => { void load(); }} />}
    </div>
  );
}
