import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import {
  WorkspaceAccess,
  hasPermission,
} from '../workspaces/workspace-access.js';
import { ChatService } from '../chat/chat.service.js';
import {
  isDoneStatus,
  normalizeTaskStatus,
  taskStatusAliases,
} from '../tasks/task-status.js';
import { dueDateKey } from '../tasks/due-date.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const PRIORITY_TAGS: Record<string, string> = {
  urgent: 'bg-rose-100 text-rose-700',
  high: 'bg-amber-100 text-amber-700',
  medium: 'bg-blue-100 text-blue-700',
  low: 'bg-emerald-100 text-emerald-700',
};

const ROADMAP_COLUMNS = [
  {
    id: 1,
    key: 'todo',
    title: 'To Do',
    accent: 'bg-gray-400',
    headerBg: 'bg-gray-50',
  },
  {
    id: 2,
    key: 'inprogress',
    title: 'In Progress',
    accent: 'bg-blue-500',
    headerBg: 'bg-blue-50',
  },
  {
    id: 3,
    key: 'done',
    title: 'Done',
    accent: 'bg-emerald-500',
    headerBg: 'bg-emerald-50',
  },
] as const;
const ROADMAP_IN_PROGRESS = taskStatusAliases('in_progress', 'review');
const ROADMAP_DONE = taskStatusAliases('done');

const STATUS_TRIM =
  ' \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
const taskStatusSql = sql`lower(btrim(coalesce(${schema.tasks.status}, ''), ${STATUS_TRIM}))`;
const roadmapStatus = sql<string>`case
  when ${inArray(taskStatusSql, ROADMAP_IN_PROGRESS)} then 'inprogress'
  when ${inArray(taskStatusSql, ROADMAP_DONE)} then 'done'
  else 'todo' end`;
const dueDay = sql`(${schema.tasks.dueDate} at time zone 'UTC')::date`;

function taskFilters(today: string) {
  return {
    today: sql`${roadmapStatus} <> 'done' and ${dueDay} = ${today}::date`,
    overdue: sql`${roadmapStatus} <> 'done' and ${dueDay} < ${today}::date`,
    inProgress: sql`${roadmapStatus} = 'inprogress'`,
    completed: sql`${roadmapStatus} = 'done'`,
  };
}

function taskScope(
  workspaceId: number,
  userId: number,
  workspaceWide: boolean,
) {
  return and(
    eq(schema.tasks.workspaceId, workspaceId),
    workspaceWide ? undefined : eq(schema.tasks.assigneeId, userId),
  );
}

function clockFor(offset: number) {
  return new LocalClock(Math.max(-840, Math.min(840, Math.round(offset) || 0)));
}

function roadmapCard(
  task: Pick<typeof schema.tasks.$inferSelect, 'id' | 'title' | 'priority'>,
  workspaceWide: boolean,
) {
  const priority = (task.priority || 'medium').toLowerCase();
  return {
    id: task.id,
    title: task.title,
    tag: priority.toUpperCase(),
    tagColor: PRIORITY_TAGS[priority] ?? PRIORITY_TAGS.medium,
    people: workspaceWide ? [] : ['you'],
  };
}

const taskColumns = {
  id: schema.tasks.id,
  title: schema.tasks.title,
  priority: schema.tasks.priority,
  status: schema.tasks.status,
  dueDate: schema.tasks.dueDate,
  completedAt: schema.tasks.completedAt,
  createdAt: schema.tasks.createdAt,
  updatedAt: schema.tasks.updatedAt,
};
type TaskRow = Pick<typeof schema.tasks.$inferSelect, keyof typeof taskColumns>;

/**
 * Formats dates in the viewer's timezone. `offsetMinutes` is minutes ahead of UTC
 * (i.e. -new Date().getTimezoneOffset() in the browser).
 */
class LocalClock {
  constructor(readonly offsetMinutes: number) {}

  private shift(date: Date) {
    return new Date(date.getTime() + this.offsetMinutes * 60_000);
  }

  /** Start of the viewer's local day containing `date`, as a real instant. */
  startOfDay(date: Date) {
    const local = this.shift(date);
    local.setUTCHours(0, 0, 0, 0);
    return new Date(local.getTime() - this.offsetMinutes * 60_000);
  }

  dateKey(date: Date) {
    const local = this.shift(date);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  }

  time(date: Date) {
    const local = this.shift(date);
    const h = local.getUTCHours();
    const m = String(local.getUTCMinutes()).padStart(2, '0');
    return `${h % 12 || 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
  }

  shortDate(date: Date) {
    const local = this.shift(date);
    return `${MONTHS[local.getUTCMonth()]} ${local.getUTCDate()}`;
  }

  weekday(date: Date) {
    return WEEKDAYS[this.shift(date).getUTCDay()];
  }
}

function relativeTime(date: Date, now: Date) {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)} days ago`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)} hours ago`;
  if (minutes >= 1) return `${minutes} mins ago`;
  return 'Just now';
}

function nameKey(name: string | null | undefined) {
  return (name || 'user').split(' ')[0].toLowerCase();
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly chatService: ChatService,
  ) {}

  isWorkspaceScope(access: WorkspaceAccess, scope?: string) {
    if (scope === undefined || scope === 'mine') return false;
    if (scope !== 'workspace')
      throw new BadRequestException('Invalid dashboard scope');
    if (!hasPermission(access, 'tasks:read_all'))
      throw new ForbiddenException(
        'You do not have access to workspace-wide tasks',
      );
    return true;
  }

  async getMatchingTasks(
    userId: number,
    access: WorkspaceAccess,
    filter: string,
    offset: number,
    scope?: string,
    before?: string,
  ) {
    const workspaceWide = this.isWorkspaceScope(access, scope);
    const filters = taskFilters(clockFor(offset).dateKey(new Date()));
    if (!Object.hasOwn(filters, filter))
      throw new BadRequestException('Invalid dashboard task filter');
    const cursor = before === undefined ? undefined : Number(before);
    if (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor < 1)) {
      throw new BadRequestException('Invalid dashboard task cursor');
    }
    const t = schema.tasks;
    const size = 25;
    const rows = await this.dbService.db
      .select({
        id: t.id,
        title: t.title,
        dueDate: t.dueDate,
        status: t.status,
      })
      .from(t)
      .where(
        and(
          taskScope(access.id, userId, workspaceWide),
          filters[filter as keyof typeof filters],
          cursor === undefined ? undefined : lt(t.id, cursor),
        ),
      )
      .orderBy(desc(t.id))
      .limit(size + 1);
    return {
      items: rows.slice(0, size),
      nextCursor: rows.length > size ? rows[size - 1].id : null,
    };
  }

  async getRoadmap(
    userId: number,
    workspaceId: number,
    query = '',
    column?: string,
    cursor?: string,
    pageSize = 20,
    workspaceWide = false,
  ) {
    if (
      typeof query !== 'string' ||
      query.length > 255 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 50 ||
      (cursor !== undefined &&
        (!column || typeof cursor !== 'string' || cursor.length > 2048))
    ) {
      throw new BadRequestException('Invalid roadmap page parameters');
    }
    const selected: readonly (typeof ROADMAP_COLUMNS)[number][] =
      column === undefined
        ? ROADMAP_COLUMNS
        : ROADMAP_COLUMNS.filter(({ key }) => key === column);
    if (selected.length === 0)
      throw new BadRequestException('Invalid roadmap column');
    const search = query.toLowerCase();
    const scopeFor = (key?: string) => [
      workspaceId,
      userId,
      key,
      search,
      ...(workspaceWide ? ['workspace'] : []),
    ];
    const scope = scopeFor(column);
    let after: number | undefined;
    if (cursor !== undefined) {
      try {
        const raw: unknown = JSON.parse(
          Buffer.from(cursor, 'base64url').toString('utf8'),
        );
        if (
          !Array.isArray(raw) ||
          raw.length !== scope.length + 1 ||
          !scope.every((value, index) => raw[index] === value)
        ) {
          throw new Error('Unmatched scope');
        }
        const id: unknown = raw[scope.length];
        if (
          typeof id !== 'number' ||
          !Number.isSafeInteger(id) ||
          id < 1 ||
          Buffer.from(JSON.stringify([...scope, id])).toString('base64url') !==
            cursor
        ) {
          throw new Error('Invalid position');
        }
        after = id;
      } catch {
        throw new BadRequestException('Invalid roadmap cursor');
      }
    }

    const db = this.dbService.db;
    const t = schema.tasks;
    const matching = and(
      taskScope(workspaceId, userId, workspaceWide),
      search ? sql`strpos(lower(${t.title}), ${search}) > 0` : undefined,
    );
    const group = roadmapStatus;
    const [totals, pages] = await Promise.all([
      db
        .select({ key: group, total: count() })
        .from(t)
        .where(matching)
        .groupBy(sql`1`),
      Promise.all(
        selected.map(async (metadata) => {
          const rows = await db
            .select({
              id: t.id,
              title: t.title,
              priority: t.priority,
              createdAt: t.createdAt,
              dueDate: t.dueDate,
            })
            .from(t)
            .where(
              and(
                matching,
                eq(group, metadata.key),
                after === undefined ? undefined : gt(t.id, after),
              ),
            )
            .orderBy(asc(t.id))
            .limit(pageSize + 1);
          const hasMore = rows.length > pageSize;
          return {
            ...metadata,
            tasks: rows.slice(0, pageSize).map((task) => ({
              ...roadmapCard(task, workspaceWide),
              createdAt: task.createdAt?.toISOString(),
              dueDate: task.dueDate?.toISOString() ?? null,
            })),
            hasMore,
            nextCursor: hasMore
              ? Buffer.from(
                  JSON.stringify([
                    ...scopeFor(metadata.key),
                    rows[pageSize - 1].id,
                  ]),
                ).toString('base64url')
              : null,
          };
        }),
      ),
    ]);
    return pages.map((page) => ({
      ...page,
      count: totals.find(({ key }) => key === page.key)?.total ?? 0,
    }));
  }

  private async getTaskMetrics(
    workspaceId: number,
    userId: number,
    todayKey: string,
    weekStart: Date,
    prevWeekStart: Date,
    workspaceWide: boolean,
    section: 'stats' | 'progress' | 'task-trend' | 'all' = 'all',
  ) {
    const t = schema.tasks;
    const includeStats = section === 'all' || section === 'stats';
    const includeTrend = section === 'all' || section === 'task-trend';
    const filters = taskFilters(todayKey);
    const iso = (date: Date) => sql`${date.toISOString()}::timestamptz`;
    const occurrences = (condition: ReturnType<typeof sql>) =>
      sql<number>`count(*) filter (where ${condition})::int`;
    const daily = (
      date: typeof t.createdAt | typeof t.updatedAt | typeof t.completedAt,
    ) =>
      sql<number[]>`array[${sql.join(
        Array.from({ length: 7 }, (_, index) => {
          const start = new Date(weekStart.getTime() + index * DAY_MS);
          const end = new Date(start.getTime() + DAY_MS);
          return occurrences(
            sql`${date} >= ${iso(start)} and ${date} < ${iso(end)}`,
          );
        }),
        sql`, `,
      )}]`;
    const rows = await this.dbService.db
      .select({
        status: t.status,
        total: count(),
        dueToday: includeStats ? occurrences(filters.today) : sql<number>`0`,
        overdue: includeStats ? occurrences(filters.overdue) : sql<number>`0`,
        oldestOverdueDays: includeStats
          ? sql<number>`coalesce(round(extract(epoch from (
          (${todayKey}::date::timestamp at time zone 'UTC') -
          min(${t.dueDate}) filter (where ${dueDay} < ${todayKey}::date)
        )) / 86400)::int, 0)`
          : sql<number>`0`,
        doneThisWeek: includeStats
          ? occurrences(sql`${t.completedAt} >= ${iso(weekStart)}`)
          : sql<number>`0`,
        donePrevWeek: includeStats
          ? occurrences(
              sql`${t.completedAt} >= ${iso(prevWeekStart)} and ${t.completedAt} < ${iso(weekStart)}`,
            )
          : sql<number>`0`,
        completedDaily: includeTrend ? daily(t.completedAt) : sql<null>`null`,
        inProgressDaily: includeTrend ? daily(t.updatedAt) : sql<null>`null`,
        todoDaily: includeTrend ? daily(t.createdAt) : sql<null>`null`,
      })
      .from(t)
      .where(taskScope(workspaceId, userId, workspaceWide))
      .groupBy(t.status);

    const metrics = {
      dueToday: 0,
      overdue: 0,
      oldestOverdueDays: 0,
      done: 0,
      inProgress: 0,
      inReview: 0,
      todo: 0,
      doneThisWeek: 0,
      donePrevWeek: 0,
      completedDaily: Array.from({ length: 7 }, () => 0),
      inProgressDaily: Array.from({ length: 7 }, () => 0),
      todoDaily: Array.from({ length: 7 }, () => 0),
    };
    const addDaily = (totals: number[], dailyCounts: number[] | null) =>
      dailyCounts?.forEach((value, index) => {
        totals[index] += value;
      });
    for (const row of rows) {
      const status = normalizeTaskStatus(row.status);
      if (status === 'done') {
        metrics.done += row.total;
        metrics.doneThisWeek += row.doneThisWeek;
        metrics.donePrevWeek += row.donePrevWeek;
        addDaily(metrics.completedDaily, row.completedDaily);
        continue;
      }
      metrics.dueToday += row.dueToday;
      metrics.overdue += row.overdue;
      metrics.oldestOverdueDays = Math.max(
        metrics.oldestOverdueDays,
        row.oldestOverdueDays,
      );
      if (status === 'in_progress' || status === 'review') {
        metrics.inProgress += row.total;
        if (status === 'review') metrics.inReview += row.total;
        addDaily(metrics.inProgressDaily, row.inProgressDaily);
      } else {
        metrics.todo += row.total;
        addDaily(metrics.todoDaily, row.todoDaily);
      }
    }
    return metrics;
  }

  private formatTaskSummary(
    metrics: Awaited<ReturnType<DashboardService['getTaskMetrics']>>,
    clock: LocalClock,
    weekStart: Date,
  ) {
    const stats = [
      {
        filter: 'today',
        label: 'Tasks Due Today',
        value: String(metrics.dueToday),
        delta:
          metrics.overdue > 0
            ? `${metrics.overdue} overdue`
            : 'Nothing overdue',
        up: metrics.overdue === 0,
      },
      {
        filter: 'inProgress',
        label: 'In Progress',
        value: String(metrics.inProgress),
        delta: `${metrics.inReview} in review`,
        up: true,
      },
      {
        filter: 'completed',
        label: 'Completed',
        value: String(metrics.done),
        delta: `${metrics.doneThisWeek} this week (${metrics.donePrevWeek} last week)`,
        up: metrics.doneThisWeek >= metrics.donePrevWeek,
      },
      {
        filter: 'overdue',
        label: 'Overdue',
        value: String(metrics.overdue),
        delta:
          metrics.overdue > 0
            ? `oldest is ${metrics.oldestOverdueDays} day(s) late`
            : 'All on track',
        up: metrics.overdue === 0,
      },
    ];

    const notStarted = metrics.todo;
    const total = metrics.done + metrics.inProgress + notStarted;
    const projectProgress =
      total > 0
        ? [
            {
              name: 'Completed',
              value: Math.round((metrics.done / total) * 100),
              color: '#22C55E',
            },
            {
              name: 'In Progress',
              value: Math.round((metrics.inProgress / total) * 100),
              color: '#F59E0B',
            },
            {
              name: 'Not Started',
              value: Math.round((notStarted / total) * 100),
              color: '#3B82F6',
            },
          ]
        : [];

    const tasksOverview = metrics.completedDaily.map((completed, index) => ({
      day: clock.weekday(new Date(weekStart.getTime() + index * DAY_MS)),
      completed,
      inProgress: metrics.inProgressDaily[index],
      todo: metrics.todoDaily[index],
    }));
    return { stats, projectProgress, tasksOverview, taskCount: total };
  }

  async getSection(
    userId: number,
    access: WorkspaceAccess,
    section: string,
    offset: number,
    scope?: string,
  ) {
    const clock = clockFor(offset);
    const now = new Date();
    switch (section) {
      case 'stats':
      case 'progress':
      case 'task-trend': {
        const workspaceWide = this.isWorkspaceScope(access, scope);
        const weekStart = new Date(
          clock.startOfDay(now).getTime() - 6 * DAY_MS,
        );
        const metrics = await this.getTaskMetrics(
          access.id,
          userId,
          clock.dateKey(now),
          weekStart,
          new Date(weekStart.getTime() - 7 * DAY_MS),
          workspaceWide,
          section,
        );
        const summary = this.formatTaskSummary(metrics, clock, weekStart);
        if (section === 'progress') return summary.projectProgress;
        if (section === 'task-trend') return summary.tasksOverview;
        return { stats: summary.stats, taskCount: summary.taskCount };
      }
      case 'workload':
        return this.getTeamWorkload(userId, access);
      case 'activity': {
        const recent = await this.getRecentActivity(userId, access, now);
        return recent.map((activity) => ({ ...activity, detail: '' }));
      }
      case 'files':
        return this.getRecentFiles(access.id, clock);
      default:
        throw new BadRequestException('Invalid dashboard section');
    }
  }

  private async getTeamWorkload(userId: number, access: WorkspaceAccess) {
    const db = this.dbService.db;
    const workspaceId = access.id;
    const canReadAll = hasPermission(access, 'tasks:read_all');
    const [members, workloadCounts] = await Promise.all([
      db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          avatar: schema.users.avatar,
          roleName: schema.workspaceRoles.name,
        })
        .from(schema.workspaceMembers)
        .innerJoin(
          schema.users,
          eq(schema.workspaceMembers.userId, schema.users.id),
        )
        .leftJoin(
          schema.workspaceRoles,
          eq(schema.workspaceMembers.roleId, schema.workspaceRoles.id),
        )
        .where(
          and(
            eq(schema.workspaceMembers.workspaceId, workspaceId),
            eq(schema.workspaceMembers.status, 'active'),
            canReadAll ? undefined : eq(schema.workspaceMembers.userId, userId),
          ),
        ),
      db
        .select({
          assigneeId: schema.tasks.assigneeId,
          status: schema.tasks.status,
          total: count(),
        })
        .from(schema.tasks)
        .where(
          and(
            eq(schema.tasks.workspaceId, workspaceId),
            canReadAll
              ? isNotNull(schema.tasks.assigneeId)
              : eq(schema.tasks.assigneeId, userId),
          ),
        )
        .groupBy(schema.tasks.assigneeId, schema.tasks.status),
    ]);
    const openByAssignee = new Map<number, number>();
    for (const { assigneeId, status, total } of workloadCounts) {
      if (assigneeId !== null && !isDoneStatus(status)) {
        openByAssignee.set(
          assigneeId,
          (openByAssignee.get(assigneeId) ?? 0) + total,
        );
      }
    }
    const openCounts = members.map((member) => ({
      member,
      openTasks: openByAssignee.get(member.id) ?? 0,
    }));
    const busiest = openCounts.reduce(
      (max, { openTasks }) => Math.max(max, openTasks),
      0,
    );
    return openCounts
      .map(({ member: m, openTasks }) => ({
        id: m.id,
        key: nameKey(m.name),
        name: m.name,
        avatar: m.avatar,
        roleName: m.roleName ?? null,
        openTasks,
        pct: busiest > 0 ? Math.round((openTasks / busiest) * 100) : 0,
      }))
      .sort(
        (a, b) => b.openTasks - a.openTasks || a.name.localeCompare(b.name),
      );
  }

  private async getRecentActivity(
    userId: number,
    access: WorkspaceAccess,
    now: Date,
  ) {
    const db = this.dbService.db;
    const workspaceId = access.id;
    const canReadAll = hasPermission(access, 'tasks:read_all');
    const activities = await db
      .select({
        id: schema.taskActivities.id,
        taskId: schema.tasks.id,
        action: schema.taskActivities.action,
        details: schema.taskActivities.details,
        createdAt: schema.taskActivities.createdAt,
        userId: schema.taskActivities.userId,
        userName: schema.users.name,
        taskTitle: schema.tasks.title,
      })
      .from(schema.taskActivities)
      .innerJoin(
        schema.tasks,
        eq(schema.taskActivities.taskId, schema.tasks.id),
      )
      .leftJoin(schema.users, eq(schema.taskActivities.userId, schema.users.id))
      .where(
        and(
          eq(schema.tasks.workspaceId, workspaceId),
          canReadAll ? undefined : eq(schema.tasks.assigneeId, userId),
        ),
      )
      .orderBy(desc(schema.taskActivities.createdAt))
      .limit(5);

    const describe = (a: (typeof activities)[number]) => {
      const details = (a.details ?? {}) as Record<string, unknown>;
      switch (a.action) {
        case 'created':
          return `created task "${a.taskTitle}"`;
        case 'status_changed':
        case 'moved_list':
          return isDoneStatus(details.to ?? details.status)
            ? `completed task "${a.taskTitle}"`
            : `moved "${a.taskTitle}"${typeof details.targetListTitle === 'string' ? ` to ${details.targetListTitle}` : ''}`;
        case 'assigned':
          return `reassigned "${a.taskTitle}"`;
        case 'commented':
          return `commented on "${a.taskTitle}"`;
        default:
          return `updated "${a.taskTitle}"`;
      }
    };
    const recentActivity = activities.map((a) => ({
      id: a.id,
      taskId: a.taskId,
      key: nameKey(a.userName),
      name: a.userId === userId ? 'You' : a.userName || 'Someone',
      action: describe(a),
      time: relativeTime(a.createdAt, now),
      createdAt: a.createdAt.toISOString(),
    }));
    return recentActivity;
  }

  private async getRecentFiles(workspaceId: number, clock: LocalClock) {
    const db = this.dbService.db;
    const files = await db
      .select({
        id: schema.files.id,
        name: schema.files.name,
        createdAt: schema.files.createdAt,
      })
      .from(schema.files)
      .where(
        and(
          eq(schema.files.workspaceId, workspaceId),
          isNull(schema.files.channelId),
        ),
      )
      .orderBy(desc(schema.files.createdAt))
      .limit(5);
    return files.map((f) => {
      const lower = f.name.toLowerCase();
      return {
        id: f.id,
        name: f.name,
        updated: clock.shortDate(f.createdAt),
        icon: lower.endsWith('.pdf')
          ? 'pdf'
          : lower.endsWith('.fig')
            ? 'figma'
            : 'doc',
      };
    });
  }

  private visibleMeetings(userId: number, access: WorkspaceAccess) {
    const { meetings, meetingAttendees } = schema;
    return and(
      eq(meetings.workspaceId, access.id),
      hasPermission(access, 'workspace:manage')
        ? undefined
        : or(
            eq(meetings.organizerId, userId),
            inArray(
              meetings.id,
              this.dbService.db
                .select({ id: meetingAttendees.meetingId })
                .from(meetingAttendees)
                .where(eq(meetingAttendees.userId, userId)),
            ),
          ),
    );
  }

  async getCalendarEvents(
    userId: number,
    access: WorkspaceAccess,
    day: string | undefined,
    offset: number,
    endOffset: number,
    cursor?: string,
    taskView?: string,
  ) {
    const upcoming = day === undefined;
    if (
      (!upcoming &&
        (typeof day !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
          day.startsWith('0000'))) ||
      !Number.isInteger(offset) ||
      Math.abs(offset) > 840 ||
      !Number.isInteger(endOffset) ||
      Math.abs(endOffset) > 840 ||
      Math.abs(offset - endOffset) > 120
    ) {
      throw new BadRequestException('Invalid calendar date or offset');
    }
    const clock = new LocalClock(offset);
    const now = new Date();
    const date = day ?? clock.dateKey(now);
    const utcStart = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(utcStart.getTime()) || dueDateKey(utcStart) !== date) {
      throw new BadRequestException('Invalid calendar date');
    }
    const localStart = new Date(utcStart.getTime() - offset * 60_000);
    const utcEnd = new Date(utcStart.getTime() + DAY_MS);
    const localEnd = new Date(utcStart.getTime() + DAY_MS - endOffset * 60_000);
    const scope = [
      access.id,
      userId,
      day,
      offset,
      endOffset,
      ...(taskView === undefined ? [] : [taskView]),
    ];
    let position = sql``;
    if (cursor !== undefined) {
      try {
        if (upcoming || typeof cursor !== 'string' || cursor.length > 512)
          throw new Error('Bad cursor');
        const decoded: unknown = JSON.parse(
          Buffer.from(cursor, 'base64url').toString('utf8'),
        );
        if (
          !Array.isArray(decoded) ||
          decoded.length !== scope.length + 3 ||
          !scope.every((value, index) => decoded[index] === value)
        )
          throw new Error('Bad scope');
        const kind: unknown = decoded[scope.length];
        const start: unknown = decoded[scope.length + 1];
        const id: unknown = decoded[scope.length + 2];
        if (
          (kind !== 0 && kind !== 1) ||
          typeof start !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(start) ||
          !Number.isFinite(Date.parse(start)) ||
          new Date(start).toISOString().slice(0, 19) !== start.slice(0, 19) ||
          typeof id !== 'number' ||
          !Number.isSafeInteger(id) ||
          id < 1 ||
          Buffer.from(JSON.stringify([...scope, kind, start, id])).toString(
            'base64url',
          ) !== cursor
        ) {
          throw new Error('Bad position');
        }
        position = sql`where (kind, starts_at, id) > (${kind}, ${start}::timestamptz, ${id})`;
      } catch {
        throw new BadRequestException('Invalid calendar cursor');
      }
    }
    const { meetings, tasks } = schema;
    const workspaceWide =
      taskView === undefined
        ? hasPermission(access, 'tasks:read_all')
        : this.isWorkspaceScope(access, taskView);
    const limit = upcoming ? 6 : 20;
    const meetingWindow = upcoming
      ? sql`and ${meetings.endTime} >= ${now.toISOString()}::timestamptz
            order by ${meetings.startTime}, ${meetings.id} limit ${limit}`
      : sql`and ${meetings.startTime} >= ${localStart.toISOString()}::timestamptz
            and ${meetings.startTime} < ${localEnd.toISOString()}::timestamptz`;
    const deadlineWindow = upcoming
      ? sql`and ${roadmapStatus} <> 'done' order by ${tasks.dueDate}, ${tasks.id} limit ${limit}`
      : sql`and ${tasks.dueDate} < ${utcEnd.toISOString()}::timestamptz`;
    const order = upcoming
      ? sql`case when kind = 1 then date_trunc('day', starts_at, 'UTC') + interval '1 day'
          - (${offset} * interval '1 minute') else starts_at end, kind, id`
      : sql`kind, starts_at, id`;
    const { rows } = await this.dbService.db.execute<{
      kind: number;
      id: number;
      title: string;
      starts_at: string;
      ends_at: string;
      position: string;
    }>(sql`
      select kind, id, title, starts_at::text as starts_at, ends_at::text as ends_at,
        to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as position from (
        (select 0 as kind, ${meetings.id} as id, ${meetings.title} as title,
          ${meetings.startTime} as starts_at, ${meetings.endTime} as ends_at
        from ${meetings} where ${this.visibleMeetings(userId, access)} ${meetingWindow})
        union all
        (select 1 as kind, ${tasks.id} as id, ${tasks.title} as title,
          ${tasks.dueDate} as starts_at, ${tasks.dueDate} as ends_at
        from ${tasks} where ${taskScope(access.id, userId, workspaceWide)}
          and ${tasks.dueDate} >= ${utcStart.toISOString()}::timestamptz
          ${deadlineWindow})
      ) as events ${position}
      order by ${order} limit ${limit + 1}
    `);
    const last = rows[limit - 1];
    return {
      events: rows.slice(0, limit).map((item) => ({
        id: `${item.kind}:${item.id}`,
        entityId: item.id,
        kind: item.kind ? 'task' : 'meeting',
        day: item.kind
          ? dueDateKey(new Date(item.starts_at))
          : clock.dateKey(new Date(item.starts_at)),
        title: item.kind ? `Due: ${item.title}` : item.title,
        time: item.kind
          ? 'Deadline'
          : `${clock.time(new Date(item.starts_at))} - ${clock.time(new Date(item.ends_at))}`,
        color: item.kind ? 'bg-amber-500' : 'bg-indigo-500',
        ...(item.kind === 0
          ? {
              startsAt: new Date(item.starts_at).toISOString(),
              endsAt: new Date(item.ends_at).toISOString(),
            }
          : {}),
      })),
      nextCursor:
        !upcoming && rows.length > limit
          ? Buffer.from(
              JSON.stringify([...scope, last.kind, last.position, last.id]),
            ).toString('base64url')
          : null,
    };
  }

  async getDashboardData(
    userId: number,
    access: WorkspaceAccess,
    tzOffsetMinutes = 0,
    pagedRoadmap = false,
    separateCalendar = false,
    scope?: string,
  ) {
    const db = this.dbService.db;
    const workspaceId = access.id;
    const clock = clockFor(tzOffsetMinutes);
    const workspaceWide = this.isWorkspaceScope(access, scope);
    const now = new Date();
    const todayStart = clock.startOfDay(now);
    const weekStart = new Date(todayStart.getTime() - 6 * DAY_MS);
    const prevWeekStart = new Date(weekStart.getTime() - 7 * DAY_MS);
    const canReadAll = hasPermission(access, 'tasks:read_all');

    const todayKey = clock.dateKey(now);
    const selectedTasks = taskScope(workspaceId, userId, workspaceWide);
    const legacyTasks: Promise<TaskRow[]> = pagedRoadmap
      ? Promise.resolve([])
      : db.select(taskColumns).from(schema.tasks).where(selectedTasks);
    const [roadmapPages, metrics, myTasks, datedOpenTasks] = await Promise.all([
      pagedRoadmap
        ? this.getRoadmap(
            userId,
            workspaceId,
            '',
            undefined,
            undefined,
            undefined,
            workspaceWide,
          )
        : undefined,
      pagedRoadmap
        ? this.getTaskMetrics(
            workspaceId,
            userId,
            todayKey,
            weekStart,
            prevWeekStart,
            workspaceWide,
          )
        : undefined,
      legacyTasks,
      pagedRoadmap
        ? db
            .select({
              id: schema.tasks.id,
              title: schema.tasks.title,
              dueDate: schema.tasks.dueDate,
            })
            .from(schema.tasks)
            .where(
              and(
                selectedTasks,
                sql`${roadmapStatus} <> 'done'`,
                sql`${schema.tasks.dueDate} >= ${todayKey}::date`,
              ),
            )
            .orderBy(asc(schema.tasks.dueDate), asc(schema.tasks.id))
            .limit(3)
        : undefined,
    ]);

    const status = (t: TaskRow) => normalizeTaskStatus(t.status) ?? 'todo';
    const open = myTasks.filter((t) => !isDoneStatus(t.status));
    // Due dates are calendar dates; compare them with the viewer's local date.
    const dueToday = open.filter(
      (t) => t.dueDate && dueDateKey(t.dueDate) === todayKey,
    );
    const overdue = open.filter(
      (t) => t.dueDate && dueDateKey(t.dueDate) < todayKey,
    );
    const inProgress = myTasks.filter(
      (t) => status(t) === 'in_progress' || status(t) === 'review',
    );
    const inReview = myTasks.filter((t) => status(t) === 'review');
    const done = myTasks.filter((t) => isDoneStatus(t.status));
    const doneThisWeek = done.filter(
      (t) => t.completedAt && t.completedAt >= weekStart,
    ).length;
    const donePrevWeek = done.filter(
      (t) =>
        t.completedAt &&
        t.completedAt >= prevWeekStart &&
        t.completedAt < weekStart,
    ).length;
    const todayAsDate = new Date(`${todayKey}T00:00:00.000Z`).getTime();
    const oldestOverdueDays = overdue.reduce(
      (max, t) =>
        Math.max(
          max,
          Math.round((todayAsDate - t.dueDate!.getTime()) / DAY_MS),
        ),
      0,
    );

    const taskSummary = metrics ?? {
      dueToday: dueToday.length,
      overdue: overdue.length,
      inProgress: inProgress.length,
      inReview: inReview.length,
      done: done.length,
      todo: myTasks.filter((task) => status(task) === 'todo').length,
      doneThisWeek,
      donePrevWeek,
      oldestOverdueDays,
      completedDaily: [],
      inProgressDaily: [],
      todoDaily: [],
    };
    if (!metrics) {
      for (let index = 0; index < 7; index++) {
        const start = new Date(weekStart.getTime() + index * DAY_MS);
        const end = new Date(start.getTime() + DAY_MS);
        const within = (date: Date | null) =>
          date && date >= start && date < end;
        taskSummary.completedDaily.push(
          done.filter((task) => within(task.completedAt)).length,
        );
        taskSummary.inProgressDaily.push(
          inProgress.filter((task) => within(task.updatedAt)).length,
        );
        taskSummary.todoDaily.push(
          myTasks.filter(
            (task) => status(task) === 'todo' && within(task.createdAt),
          ).length,
        );
      }
    }
    const { stats, projectProgress, tasksOverview } = this.formatTaskSummary(
      taskSummary,
      clock,
      weekStart,
    );

    const roadmap =
      roadmapPages ??
      ROADMAP_COLUMNS.map((metadata, index) => {
        const items = [
          myTasks.filter((t) => status(t) === 'todo'),
          inProgress,
          done,
        ][index];
        return {
          ...metadata,
          count: items.length,
          tasks: items.map((task) => roadmapCard(task, workspaceWide)),
        };
      });

    const calendarRows: Promise<{ title: string; dueDate: Date | null }[]> =
      separateCalendar
        ? Promise.resolve([])
        : canReadAll || pagedRoadmap
          ? db
              .select({
                title: schema.tasks.title,
                dueDate: schema.tasks.dueDate,
              })
              .from(schema.tasks)
              .where(
                and(
                  eq(schema.tasks.workspaceId, workspaceId),
                  isNotNull(schema.tasks.dueDate),
                  canReadAll ? undefined : eq(schema.tasks.assigneeId, userId),
                ),
              )
          : Promise.resolve(myTasks);
    const [calendarTasks, teamWorkload, recentActivity, recentFiles] =
      await Promise.all([
        calendarRows,
        this.getTeamWorkload(userId, access),
        this.getRecentActivity(userId, access, now),
        this.getRecentFiles(workspaceId, clock),
      ]);
    const activityFeed = recentActivity.map((activity) => ({
      ...activity,
      detail: '',
    }));

    const visibleMeetings = db
      .select({
        id: schema.meetings.id,
        title: schema.meetings.title,
        startTime: schema.meetings.startTime,
        endTime: schema.meetings.endTime,
      })
      .from(schema.meetings)
      .where(
        and(
          this.visibleMeetings(userId, access),
          separateCalendar ? gte(schema.meetings.endTime, now) : undefined,
        ),
      )
      .orderBy(asc(schema.meetings.startTime), asc(schema.meetings.id));
    const workspaceMeetings = await (separateCalendar
      ? visibleMeetings.limit(3)
      : visibleMeetings);

    const colors = [
      'bg-indigo-500',
      'bg-purple-500',
      'bg-blue-500',
      'bg-emerald-500',
      'bg-amber-500',
      'bg-rose-500',
    ];
    const calendarData = separateCalendar
      ? []
      : [
          ...workspaceMeetings.map((m, i) => ({
            date: clock.dateKey(m.startTime),
            title: m.title,
            time: `${clock.time(m.startTime)} - ${clock.time(m.endTime)}`,
            color: colors[i % colors.length],
            startTime: m.startTime.toISOString(),
            endTime: m.endTime.toISOString(),
          })),
          ...calendarTasks
            .filter((t) => t.dueDate)
            .map((t) => ({
              date: dueDateKey(t.dueDate!),
              title: `Due: ${t.title}`,
              time: 'Deadline',
              color: 'bg-amber-500',
              startTime: t.dueDate!.toISOString(),
              endTime: t.dueDate!.toISOString(),
            })),
        ];

    const eventColors = [
      { color: 'text-blue-500', bg: 'bg-blue-50' },
      { color: 'text-purple-500', bg: 'bg-purple-50' },
      { color: 'text-emerald-500', bg: 'bg-emerald-50' },
      { color: 'text-amber-500', bg: 'bg-amber-50' },
    ];
    const dayLabel = (d: Date) =>
      clock.dateKey(d) === clock.dateKey(now) ? 'Today' : clock.shortDate(d);
    const upcoming = [
      ...workspaceMeetings
        .filter((m) => m.endTime >= now)
        .map((m) => ({
          id: m.id,
          kind: 'meeting' as const,
          at: m.startTime,
          title: m.title,
          time: `${dayLabel(m.startTime)}, ${clock.time(m.startTime)}`,
        })),
      ...(datedOpenTasks ?? open)
        .filter((t) => t.dueDate && dueDateKey(t.dueDate) >= todayKey)
        .map((t) => {
          const key = dueDateKey(t.dueDate!);
          // Sort deadlines at the end of the viewer's day they fall on.
          const endOfDueDay = new Date(
            Date.parse(`${key}T00:00:00.000Z`) -
              clock.offsetMinutes * 60_000 +
              DAY_MS -
              1,
          );
          return {
            id: t.id,
            kind: 'task' as const,
            at: endOfDueDay,
            title: `Due: ${t.title}`,
            time: `${key === todayKey ? 'Today' : MONTHS[Number(key.slice(5, 7)) - 1] + ' ' + Number(key.slice(8, 10))} (Deadline)`,
          };
        }),
    ]
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, 3);
    const upcomingEventsCard = upcoming.map((e, i) => ({
      title: e.title,
      time: e.time,
      startTime: e.at.toISOString(),
      ...eventColors[i % eventColors.length],
    }));
    const upcomingList = upcoming.map((e) => ({
      id: e.id,
      kind: e.kind,
      title: e.title,
      time: e.time,
      icon: e.kind === 'meeting' ? 'video' : 'deadline',
    }));

    const channels = pagedRoadmap
      ? []
      : await this.chatService.getChannelsForUser(userId, workspaceId);
    const mostRecent = [...channels]
      .filter((c) => c.latestMessage)
      .sort(
        (a, b) =>
          Date.parse(b.latestMessage!.createdAt) -
          Date.parse(a.latestMessage!.createdAt),
      )[0];
    const target = mostRecent ?? channels[0];
    const latest = target?.latestMessage;
    const upNextChannel = target
      ? {
          channel: target,
          latestMessage: latest
            ? { ...latest, time: clock.time(new Date(latest.createdAt)) }
            : null,
        }
      : null;

    return {
      refreshedAt: now.toISOString(),
      stats,
      projectProgress,
      roadmap,
      tasksOverview,
      teamWorkload,
      recentActivity,
      calendarData,
      upcomingEventsCard,
      upcomingList,
      recentFiles,
      activityFeed,
      channels,
      upNextChannel,
    };
  }
}
