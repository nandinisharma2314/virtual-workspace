"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Building2, Plus, RefreshCw } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import type {
  DashboardData,
  DashboardSchedule,
  DashboardScope,
  DashboardTaskFilter,
} from "@/lib/dashboardTypes";
import { useDashboardResource } from "@/lib/useDashboardResource";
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
import CreateWorkspaceDialog from "./workspaces/CreateWorkspaceDialog";

type Panel =
  | { kind: "task"; id: number }
  | { kind: "list"; filter: DashboardTaskFilter; title: string }
  | { kind: "createTask" }
  | { kind: "meeting" };

const dateFormat = new Intl.DateTimeFormat("en", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const cardStyle = "h-full rounded-2xl border border-slate-200 bg-white";
const primary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline-indigo-600";

function Skeleton({ label, className = "" }: { label: string; className?: string }) {
  return (
    <div role="status" aria-label={`Loading ${label}`} className={`space-y-3 p-4 ${className}`}>
      <div aria-hidden="true" className="h-4 w-2/5 rounded-full bg-slate-200 motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-4 w-3/4 rounded-full bg-slate-100 motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-4 w-1/2 rounded-full bg-slate-100 motion-safe:animate-pulse" />
    </div>
  );
}

function StatsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4" role="group" aria-label="Task statistics">
      {["tasks due today", "tasks in progress", "completed tasks", "overdue tasks"].map((label) => (
        <Skeleton key={label} label={label} className={cardStyle} />
      ))}
    </div>
  );
}

function Card<T>({
  resource,
  label,
  children,
  placeholder,
}: {
  resource: ReturnType<typeof useDashboardResource<T>>;
  label: string;
  children: (data: T) => ReactNode;
  placeholder?: ReactNode;
}) {
  const { state, load } = resource;
  if (state?.status === "error")
    return (
      <section aria-label={label} className={`${cardStyle} p-4`}>
        <h2 className="text-sm font-bold text-slate-900">{label}</h2>
        <ErrorState
          message={state.error ?? "This card could not be loaded."}
          onRetry={() => load()}
          className="!p-2"
        />
      </section>
    );
  if (state?.status !== "ready" || state.data === undefined)
    return placeholder ?? <Skeleton label={label.toLowerCase()} className={cardStyle} />;
  return children(state.data);
}

function EmptyDashboard() {
  const [createOpen, setCreateOpen] = useState(false);
  return (
    <section
      aria-labelledby="dashboard-workspace-setup"
      className="mt-2 flex flex-col items-center rounded-2xl border border-slate-200 bg-white px-4 py-8 text-center sm:py-12"
    >
      <span className="mb-3 grid size-12 place-items-center rounded-xl bg-indigo-100 text-indigo-700">
        <Building2 size={24} aria-hidden="true" />
      </span>
      <h2 id="dashboard-workspace-setup" className="text-lg font-bold text-slate-900">
        Set up a workspace
      </h2>
      <p className="mt-1 max-w-sm text-sm text-slate-600">
        Create a place for your team or accept an email invitation to see your tasks and schedule.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <button type="button" className={primary} onClick={() => setCreateOpen(true)}>
          <Plus size={16} aria-hidden="true" /> Create workspace
        </button>
      </div>
      {createOpen && <CreateWorkspaceDialog onClose={() => setCreateOpen(false)} />}
    </section>
  );
}

export default function DashboardSync({
  firstName,
  initialTime,
  initialOffset,
}: {
  firstName: string;
  initialTime: number;
  initialOffset: number;
}) {
  const { currentWorkspace, loadError, isLoading, refreshWorkspaces } = useWorkspace();
  const [clock, setClock] = useState(() => ({ now: initialTime, offset: initialOffset }));
  useEffect(() => {
    const tick = () => setClock({ now: Date.now(), offset: -new Date().getTimezoneOffset() });
    const initial = setTimeout(tick, 0);
    const interval = setInterval(tick, 15_000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, []);
  const date = new Date(clock.now + clock.offset * 60_000);
  const hour = date.getUTCHours();
  const greeting =
    hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="space-y-3">
      <header>
        <time dateTime={date.toISOString().slice(0, 10)} className="block text-xs font-medium text-slate-600">
          {dateFormat.format(date)}
        </time>
        <h1 className="mt-0.5 text-xl font-bold tracking-tight text-slate-900">
          {greeting}, {firstName}!
        </h1>
        {currentWorkspace && (
          <p className="mt-0.5 break-words text-sm font-semibold text-slate-700">
            Workspace · {currentWorkspace.name}
          </p>
        )}
      </header>
      {currentWorkspace ? (
        <WorkspaceDashboard
          key={currentWorkspace.id}
          workspaceId={String(currentWorkspace.id)}
          now={clock.now}
          offset={clock.offset}
        />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={refreshWorkspaces} className={cardStyle} />
      ) : isLoading ? (
        <>
          <StatsSkeleton />
          <div className="grid gap-3 md:grid-cols-2">
            <Skeleton label="quick actions" className={`min-h-40 ${cardStyle}`} />
            <Skeleton label="upcoming events" className={`min-h-40 ${cardStyle}`} />
          </div>
        </>
      ) : (
        <EmptyDashboard />
      )}
    </div>
  );
}

function WorkspaceDashboard({
  workspaceId,
  now,
  offset,
}: {
  workspaceId: string;
  now: number;
  offset: number;
}) {
  const { can } = useWorkspace();
  const key = `nannex:dashboard-scope:${workspaceId}`;
  const [preference, setPreference] = useState<DashboardScope>(() => {
    try {
      return localStorage.getItem(key) === "workspace" ? "workspace" : "mine";
    } catch {
      return "mine";
    }
  });
  const canReadWorkspace = can("tasks:read_all");
  const scope = canReadWorkspace ? preference : "mine";
  const changeScope = (next: DashboardScope) => {
    setPreference(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* The selected scope stays in memory. */
    }
  };

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Task scope" className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-700">Task scope</span>
        {canReadWorkspace ? (
          <div className="flex rounded-xl border border-slate-200 bg-white p-0.5">
            {(
              [
                ["mine", "My work"],
                ["workspace", "Workspace"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={scope === value}
                onClick={() => changeScope(value)}
                className="min-h-10 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 aria-pressed:bg-indigo-100 aria-pressed:text-indigo-900"
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <span className="rounded-lg bg-indigo-100 px-3 py-1.5 text-sm font-semibold text-indigo-900">
            My work
          </span>
        )}
      </div>
      <DashboardContent key={scope} workspaceId={workspaceId} scope={scope} now={now} offset={offset} />
    </div>
  );
}

function mergeEvents(current: DashboardSchedule, next: DashboardSchedule): DashboardSchedule {
  const seen = new Set(current.events.map((event) => event.id));
  return { ...next, events: [...current.events, ...next.events.filter((event) => !seen.has(event.id))] };
}

function relativeUpdate(updatedAt: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - updatedAt) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

function DashboardContent({
  workspaceId,
  scope,
  now,
  offset,
}: {
  workspaceId: string;
  scope: DashboardScope;
  now: number;
  offset: number;
}) {
  const { can } = useWorkspace();
  const [panel, setPanel] = useState<Panel>();
  const [selectedDay, setSelectedDay] = useState<string>();
  const query = new URLSearchParams({ scope, tzOffset: String(offset) });
  const calendarQuery = new URLSearchParams(query);
  if (selectedDay) {
    const day = new Date(`${selectedDay}T00:00:00`);
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    calendarQuery.set("day", selectedDay);
    calendarQuery.set("tzOffset", String(-day.getTimezoneOffset()));
    calendarQuery.set("endOffset", String(-next.getTimezoneOffset()));
  }

  const stats = useDashboardResource<{ stats: DashboardData["stats"]; taskCount: number }>(
    workspaceId,
    `/dashboard/sections/stats?${query}`,
    "task statistics",
  );
  const progress = useDashboardResource<DashboardData["projectProgress"]>(
    workspaceId,
    `/dashboard/sections/progress?${query}`,
    "project progress",
  );
  const trend = useDashboardResource<DashboardData["tasksOverview"]>(
    workspaceId,
    `/dashboard/sections/task-trend?${query}`,
    "tasks overview",
  );
  const roadmap = useDashboardResource<DashboardData["roadmap"]>(
    workspaceId,
    `/dashboard/roadmap?scope=${scope}`,
    "roadmap",
  );
  const workload = useDashboardResource<DashboardData["teamWorkload"]>(
    workspaceId,
    "/dashboard/sections/workload",
    "team workload",
  );
  const files = useDashboardResource<DashboardData["recentFiles"]>(
    workspaceId,
    `/dashboard/sections/files?${query}`,
    "recent files",
  );
  const activity = useDashboardResource<DashboardData["activityFeed"]>(
    workspaceId,
    "/dashboard/sections/activity",
    "activity",
  );
  const schedule = useDashboardResource<DashboardSchedule>(
    workspaceId,
    `/dashboard/calendar?${calendarQuery}`,
    "schedule",
    mergeEvents,
  );

  const { load: loadStats } = stats;
  const { load: loadProgress } = progress;
  const { load: loadTrend } = trend;
  const { load: loadRoadmap } = roadmap;
  const { load: loadWorkload } = workload;
  const { load: loadFiles } = files;
  const { load: loadActivity } = activity;
  const { load: loadSchedule } = schedule;
  const refreshTasks = useCallback(
    () =>
      Promise.all([
        loadStats(),
        loadProgress(),
        loadTrend(),
        loadRoadmap(),
        loadWorkload(),
        loadActivity(),
        loadSchedule(),
      ]),
    [loadStats, loadProgress, loadTrend, loadRoadmap, loadWorkload, loadActivity, loadSchedule],
  );
  useWorkspaceTaskChanges(Number(workspaceId), refreshTasks);

  const states = [
    stats.state,
    progress.state,
    trend.state,
    roadmap.state,
    workload.state,
    files.state,
    activity.state,
    schedule.state,
  ];
  const updating = states.some((state) => !state || state.status === "loading");
  const stale = states.some((state) => state?.status === "error");
  const updateTimes = states.flatMap((state) => (state?.updatedAt ? [state.updatedAt] : []));
  const updatedAt = updateTimes.length ? Math.min(...updateTimes) : 0;
  const closePanel = () => setPanel(undefined);
  const openTask = (id: number) => setPanel({ kind: "task", id });
  const canSchedule = can("meetings:create") || can("meetings:manage");
  const scheduleState = schedule.state;
  const loadingSchedule = !scheduleState || scheduleState.status === "loading";
  const scheduledEvents =
    scheduleState?.status === "ready" || scheduleState?.cursor ? scheduleState.data : undefined;
  const scheduleFeedback =
    scheduleState?.status === "error" ? (
      <ErrorState
        message={scheduleState.error ?? "Could not load the schedule."}
        onRetry={() => loadSchedule(scheduleState.cursor)}
        className="mt-2 rounded-xl border border-slate-200 !p-3"
      />
    ) : loadingSchedule && !scheduledEvents ? (
      <Skeleton label="schedule" />
    ) : undefined;

  return (
    <div className="space-y-3">
      <Card resource={stats} label="Task statistics" placeholder={<StatsSkeleton />}>
        {(data) => (
          <StatCards
            stats={data.stats}
            onSelect={(filter) => {
              const stat = data.stats.find((item) => item.filter === filter);
              if (stat) setPanel({ kind: "list", filter, title: stat.label });
            }}
          />
        )}
      </Card>
      <QuickActionsCard
        empty={stats.state?.status === "ready" && stats.state.data?.taskCount === 0}
        onCreateTask={() => setPanel({ kind: "createTask" })}
        onSchedule={() => setPanel({ kind: "meeting" })}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`text-xs ${stale ? "font-semibold text-amber-800" : "text-slate-600"}`}>
          {updatedAt > 0 && (
            <>
              Updated{" "}
              <time dateTime={new Date(updatedAt).toISOString()}>{relativeUpdate(updatedAt, now)}</time>
            </>
          )}
          {stale && (updatedAt ? " · Some cards need a retry" : "Some cards could not be updated")}
          {!updatedAt && !stale && "Updating dashboard"}
        </p>
        <button
          type="button"
          disabled={updating}
          onClick={() => void Promise.all([refreshTasks(), loadFiles()])}
          className="flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
        >
          <RefreshCw size={15} aria-hidden="true" className={updating ? "motion-safe:animate-spin" : ""} />{" "}
          {updating ? "Refreshing" : "Refresh"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12">
        <div className="xl:col-span-4">
          <CalendarCard selectedDay={selectedDay} onSelectDay={setSelectedDay} />
        </div>
        <div className="xl:col-span-8">
          <UpcomingListCard
            data={scheduledEvents}
            selectedDay={selectedDay}
            onClearDay={() => setSelectedDay(undefined)}
            onOpenTask={openTask}
            onLoadMore={loadSchedule}
            busy={loadingSchedule}
            feedback={scheduleFeedback}
          />
        </div>
        <div className="h-[27rem] min-w-0 md:col-span-2 xl:col-span-8">
          <Card resource={roadmap} label="Roadmap">
            {(data) => (
              <RoadmapBoard
                roadmap={data}
                roadmapWorkspaceId={workspaceId}
                roadmapScope={scope}
                boardTitle="Roadmap"
                onOpenTask={openTask}
              />
            )}
          </Card>
        </div>
        <div className="min-h-52 xl:col-span-4">
          <Card resource={files} label="Recent files">
            {(data) => <RecentFilesCard recentFiles={data} />}
          </Card>
        </div>
        <div className="h-56 xl:col-span-4">
          <Card resource={progress} label="Project progress">
            {(data) => <ProjectProgress projectProgress={data} />}
          </Card>
        </div>
        <div className="h-56 xl:col-span-4">
          <Card resource={trend} label="Tasks overview">
            {(data) => <TasksOverview tasksOverview={data} />}
          </Card>
        </div>
        <div className="h-56 xl:col-span-4">
          <Card resource={workload} label="Team workload">
            {(data) => <TeamWorkload teamWorkload={data} />}
          </Card>
        </div>
        <div className="min-h-52 xl:col-span-12">
          <Card resource={activity} label="Activity">
            {(data) => (
              <ActivityFeedCard activityFeed={data} onOpenTask={openTask} showReports={can("reports:view")} />
            )}
          </Card>
        </div>
      </div>

      {panel?.kind === "list" && (
        <DashboardTaskList
          key={panel.filter}
          workspaceId={workspaceId}
          scope={scope}
          filter={panel.filter}
          title={panel.title}
          onClose={closePanel}
          onOpenTask={openTask}
        />
      )}
      {panel?.kind === "task" && (
        <CardDetailModal
          taskId={panel.id}
          isOpen
          onClose={closePanel}
          onTaskUpdated={() => void refreshTasks()}
          showBoardLink
        />
      )}
      {panel?.kind === "createTask" && can("tasks:create") && (
        <DashboardCreateTask
          workspaceId={workspaceId}
          onClose={closePanel}
          onCreated={(id) => {
            openTask(id);
            void refreshTasks();
          }}
        />
      )}
      {panel?.kind === "meeting" && canSchedule && (
        <MeetingFormModal
          isOpen
          onClose={closePanel}
          onSaved={() => {
            void loadSchedule();
          }}
        />
      )}
    </div>
  );
}
