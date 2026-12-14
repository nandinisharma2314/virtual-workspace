"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Building2, Plus, RefreshCw } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import type {
  DashboardData,
  DashboardSchedule,
  DashboardScope,
  DashboardTaskFilter,
} from "@/lib/dashboardTypes";
import { useDashboardResource } from "@/lib/useDashboardResource";
import {
  publishWorkspaceMeetingChange,
  publishWorkspaceTaskChange,
  useWorkspaceMeetingChanges,
  useWorkspaceTaskChanges,
} from "@/lib/workspaceTaskChanges";
import { decodeToken, getAuthToken, subscribeToSession } from "@/lib/apis";
import { readDashboardPreference, writeDashboardPreference } from "@/lib/dashboardPreferences";
import ActivityFeedCard from "./ActivityFeedCard";
import CalendarCard, { calendarDateKey } from "./CalendarCard";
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
import UpcomingListCard, { ScheduleList } from "./UpcomingListCard";
import CreateWorkspaceDialog from "./workspaces/CreateWorkspaceDialog";

type Panel =
  | { kind: "task"; id: number }
  | { kind: "list"; filter: DashboardTaskFilter; title: string }
  | { kind: "createTask" }
  | { kind: "meeting" };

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
  const [clock, setClock] = useState(() => ({
    now: initialTime,
    offset: initialOffset,
  }));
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
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-lg font-bold leading-tight tracking-tight text-gray-900">
          {greeting}, {firstName}!
        </h1>
        <p className="hidden text-xs text-gray-500 sm:block">Here’s what’s happening with your team today.</p>
      </header>
      {currentWorkspace ? (
        <DashboardContent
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

function mergeEvents(current: DashboardSchedule, next: DashboardSchedule): DashboardSchedule {
  const seen = new Set(current.events.map((event) => event.id));
  return {
    ...next,
    events: [...current.events, ...next.events.filter((event) => !seen.has(event.id))],
  };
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
  now,
  offset,
}: {
  workspaceId: string;
  now: number;
  offset: number;
}) {
  const { can, currentWorkspace } = useWorkspace();
  const token = useSyncExternalStore(subscribeToSession, getAuthToken, () => null);
  const session = decodeToken(token);
  const today = calendarDateKey(new Date(now));
  const cacheScope =
    session?.sid && (session.exp ?? 0) * 1000 > now
      ? JSON.stringify([
          session.sid,
          currentWorkspace?.isOwner,
          currentWorkspace?.currentMember?.permissions,
          today,
        ])
      : "";
  const workspaceNumber = Number(workspaceId);
  const preferenceKey = `nannex:dashboard:${session?.sub ?? ""}:${workspaceId}`;
  const [panel, setPanel] = useState<Panel>();
  const scopeKey = `nannex:dashboard-scope:${workspaceId}`;
  const [preference, setPreference] = useState<DashboardScope>(() =>
    readDashboardPreference(scopeKey) === "workspace" ? "workspace" : "mine",
  );
  const canReadWorkspace = can("tasks:read_all");
  const scope = canReadWorkspace ? preference : "mine";
  const changeScope = (next: DashboardScope) => {
    if (scope === next) return;
    setPanel(undefined);
    setPreference(next);
    writeDashboardPreference(scopeKey, next);
  };
  const calendarKey = `${preferenceKey}:calendar-day`;
  const [selectedDay, setSelectedDay] = useState(() => {
    const savedDay = readDashboardPreference(calendarKey);
    if (savedDay && /^\d{4}-\d{2}-\d{2}$/.test(savedDay) && !savedDay.startsWith("0000")) {
      const date = new Date(`${savedDay}T00:00:00`);
      if (calendarDateKey(date) === savedDay) return savedDay;
    }
  });
  const selectDay = (day: string) => {
    setSelectedDay(day);
    writeDashboardPreference(calendarKey, day);
  };
  const query = new URLSearchParams({ scope, tzOffset: String(offset) });
  const calendarDay = selectedDay ?? today;
  const day = new Date(`${calendarDay}T00:00:00`);
  const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  const calendarQuery = new URLSearchParams({
    scope,
    day: calendarDay,
    tzOffset: String(-day.getTimezoneOffset()),
    endOffset: String(-next.getTimezoneOffset()),
  });

  const stats = useDashboardResource<{
    stats: DashboardData["stats"];
    taskCount: number;
  }>(workspaceId, cacheScope, `/dashboard/sections/stats?${query}`, "task statistics");
  const progress = useDashboardResource<DashboardData["projectProgress"]>(
    workspaceId,
    cacheScope,
    `/dashboard/sections/progress?${query}`,
    "project progress",
  );
  const trend = useDashboardResource<DashboardData["tasksOverview"]>(
    workspaceId,
    cacheScope,
    `/dashboard/sections/task-trend?${query}`,
    "tasks overview",
  );
  const roadmap = useDashboardResource<DashboardData["roadmap"]>(
    workspaceId,
    cacheScope,
    `/dashboard/roadmap?scope=${scope}`,
    "roadmap",
  );
  const workload = useDashboardResource<DashboardData["teamWorkload"]>(
    workspaceId,
    cacheScope,
    "/dashboard/sections/workload",
    "team workload",
  );
  const files = useDashboardResource<DashboardData["recentFiles"]>(
    workspaceId,
    cacheScope,
    `/dashboard/sections/files?${query}`,
    "recent files",
  );
  const activity = useDashboardResource<DashboardData["activityFeed"]>(
    workspaceId,
    cacheScope,
    "/dashboard/sections/activity",
    "activity",
  );
  const schedule = useDashboardResource<DashboardSchedule>(
    workspaceId,
    cacheScope,
    `/dashboard/calendar?${calendarQuery}`,
    "selected day’s schedule",
    mergeEvents,
  );
  const upcoming = useDashboardResource<DashboardSchedule>(
    workspaceId,
    cacheScope,
    `/dashboard/calendar?${query}`,
    "upcoming events",
  );

  const refreshMeetings = () => Promise.all([schedule.revalidate(), upcoming.revalidate()]);
  useWorkspaceMeetingChanges(workspaceNumber, refreshMeetings);
  useWorkspaceTaskChanges(workspaceNumber, () =>
    Promise.all([
      stats.revalidate(),
      progress.revalidate(),
      trend.revalidate(),
      roadmap.revalidate(),
      workload.revalidate(),
      activity.revalidate(),
      refreshMeetings(),
    ]),
  );
  const refreshAll = () =>
    Promise.all([
      stats.load(),
      progress.load(),
      trend.load(),
      roadmap.load(),
      workload.load(),
      files.load(),
      activity.load(),
      schedule.load(),
      upcoming.load(),
    ]);

  const states = [
    stats.state,
    progress.state,
    trend.state,
    roadmap.state,
    workload.state,
    files.state,
    activity.state,
    schedule.state,
    upcoming.state,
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
        onRetry={() => schedule.load(scheduleState.cursor)}
        className="mt-2 rounded-xl border border-slate-200 !p-3"
      />
    ) : loadingSchedule && !scheduledEvents ? (
      <Skeleton label="schedule" />
    ) : undefined;

  return (
    <div className="space-y-2.5">
      <div className="flex min-h-8 flex-wrap items-center justify-end gap-2">
        {canReadWorkspace && (
          <div
            role="group"
            aria-label="Dashboard task scope"
            className="mr-auto flex w-fit rounded-lg border border-slate-200 bg-white p-0.5"
          >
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
                className="min-h-8 rounded-md px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 aria-pressed:bg-indigo-100 aria-pressed:text-indigo-900"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <p className={`text-xs ${stale ? "font-semibold text-amber-800" : "text-slate-500"}`}>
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
          onClick={() => void refreshAll()}
          className="flex min-h-8 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
        >
          <RefreshCw size={13} aria-hidden="true" className={updating ? "motion-safe:animate-spin" : ""} />
          {updating ? "Refreshing" : "Refresh"}
        </button>
      </div>

      <div className="grid grid-cols-1 items-stretch gap-3.5 xl:grid-cols-[minmax(0,1fr)_315px]">
        <div className="flex min-w-0 flex-col gap-3.5">
          <div className="grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-[minmax(0,1fr)_270px]">
            <div className="flex min-w-0 flex-col gap-3.5">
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
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                <div className="h-[215px] min-w-0">
                  <Card resource={progress} label="Project progress">
                    {(data) => <ProjectProgress projectProgress={data} />}
                  </Card>
                </div>
                <div className="h-[215px] min-w-0">
                  <Card resource={trend} label="Tasks overview">
                    {(data) => <TasksOverview tasksOverview={data} />}
                  </Card>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                <div className="h-[170px] min-w-0">
                  <Card resource={workload} label="Team workload">
                    {(data) => <TeamWorkload teamWorkload={data} />}
                  </Card>
                </div>
                <div className="min-w-0 md:h-[170px]">
                  <QuickActionsCard
                    stats={stats.state?.status === "ready" ? stats.state.data?.stats : undefined}
                    onCreateTask={() => setPanel({ kind: "createTask" })}
                    onSchedule={() => setPanel({ kind: "meeting" })}
                  />
                </div>
              </div>
            </div>
            <div className="h-[380px] min-w-0 lg:relative lg:h-auto">
              <div className="h-full lg:absolute lg:inset-0">
                <CalendarCard selectedDay={calendarDay} onSelectDay={selectDay}>
                  <ScheduleList
                    data={scheduledEvents}
                    onOpenTask={openTask}
                    onLoadMore={schedule.load}
                    busy={loadingSchedule}
                    feedback={scheduleFeedback}
                    showDay={false}
                  />
                </CalendarCard>
              </div>
            </div>
          </div>

          <div className="h-[245px] min-w-0">
            <Card resource={roadmap} label="Roadmap">
              {(data) => (
                <RoadmapBoard
                  roadmap={data}
                  roadmapWorkspaceId={workspaceId}
                  roadmapScope={scope}
                  preferenceKey={preferenceKey}
                  compactRoadmap
                  onOpenTask={openTask}
                />
              )}
            </Card>
          </div>
        </div>

        <aside
          aria-label="Dashboard activity"
          className="grid min-w-0 grid-cols-1 gap-3.5 md:grid-cols-3 xl:grid-cols-1 xl:grid-rows-[1fr_1fr_1.1fr]"
        >
          <div className="min-h-[200px] min-w-0 xl:relative">
            <div className="h-full xl:absolute xl:inset-0">
              <Card resource={upcoming} label="Upcoming">
                {(data) => <UpcomingListCard data={data} onOpenTask={openTask} />}
              </Card>
            </div>
          </div>
          <div className="min-h-[200px] min-w-0 xl:relative">
            <div className="h-full xl:absolute xl:inset-0">
              <Card resource={files} label="Recent files">
                {(data) => <RecentFilesCard recentFiles={data} />}
              </Card>
            </div>
          </div>
          <div className="min-h-[200px] min-w-0 xl:relative">
            <div className="h-full xl:absolute xl:inset-0">
              <Card resource={activity} label="Activity">
                {(data) => (
                  <ActivityFeedCard
                    activityFeed={data}
                    onOpenTask={openTask}
                    showReports={can("reports:view")}
                  />
                )}
              </Card>
            </div>
          </div>
        </aside>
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
          onTaskUpdated={() => publishWorkspaceTaskChange(workspaceNumber)}
          showBoardLink
        />
      )}
      {panel?.kind === "createTask" && can("tasks:create") && (
        <DashboardCreateTask
          workspaceId={workspaceId}
          onClose={closePanel}
          onCreated={(id) => {
            openTask(id);
            publishWorkspaceTaskChange(workspaceNumber);
          }}
        />
      )}
      {panel?.kind === "meeting" && canSchedule && (
        <MeetingFormModal
          isOpen
          onClose={closePanel}
          onSaved={() => publishWorkspaceMeetingChange(workspaceNumber)}
        />
      )}
    </div>
  );
}
