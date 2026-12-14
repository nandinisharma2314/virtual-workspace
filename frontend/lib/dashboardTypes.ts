export type DashboardScope = "mine" | "workspace";
export type DashboardTaskFilter = "today" | "inProgress" | "completed" | "overdue";

export type DashboardData = {
  stats: { filter: DashboardTaskFilter; label: string; value: string; delta: string; up: boolean }[];
  projectProgress: { name: string; value: number; color: string }[];
  tasksOverview: { day: string; completed: number; inProgress: number; todo: number }[];
  teamWorkload: { id: number; key: string; name: string; avatar: string | null; roleName?: string | null; openTasks: number; pct: number }[];
  recentFiles: { id: number; name: string; updated: string; icon: string }[];
  activityFeed: { id: number; taskId: number; key: string; name: string; action: string; time: string; detail: string }[];
  calendarData: { date: string; title: string; time: string; color: string }[];
  roadmap: DashboardRoadmapColumn[];
};

export type DashboardRoadmapColumn = {
  id: number;
  key: string;
  title: string;
  accent: string;
  headerBg: string;
  count: number;
  hasMore: boolean;
  nextCursor: string | null;
  tasks: {
    id: number; title: string; tag: string; tagColor: string; people: string[];
    createdAt?: string; dueDate?: string | null;
  }[];
};

export type DashboardEvent = {
  id: string;
  entityId: number;
  kind: "meeting" | "task";
  day: string;
  title: string;
  time: string;
  startsAt?: string;
  endsAt?: string;
};

export type DashboardSchedule = {
  events: DashboardEvent[];
  nextCursor: string | null;
};
