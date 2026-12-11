import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { dueDateKey } from '../tasks/due-date.js';
import {
  tasks,
  users,
  projects,
  sprints,
  timeLogs,
  workspaceMembers,
  workspaceRoles,
} from '../database/schema.js';
import { and, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import { isDoneStatus } from '../tasks/task-status.js';

/** "+25% from previous period", or plain words when the previous period had none. */
function trendText(current: number, previous: number) {
  if (previous === 0) {
    return current === 0
      ? 'Same as previous period'
      : 'None in previous period';
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}% from previous period`;
}

@Injectable()
export class ReportsService {
  constructor(private readonly dbService: DatabaseService) {}

  /**
   * Analytics for one workspace; every query is scoped to that workspace. `tzOffsetMinutes` is
   * the viewer's offset from UTC, so "today" and "overdue" follow their calendar.
   */
  async getDashboardData(
    range: string | undefined,
    workspaceId: number,
    tzOffsetMinutes = 0,
  ) {
    const db = this.dbService.db;
    const offsetMs =
      Math.max(-840, Math.min(840, Math.round(tzOffsetMinutes) || 0)) * 60_000;
    // Viewer-local calendar date of an instant, e.g. "2026-11-05".
    const localDateKey = (d: Date) =>
      new Date(d.getTime() + offsetMs).toISOString().slice(0, 10);

    let startDate: Date;
    const now = new Date();

    if (range === 'Today') {
      startDate = new Date(
        Date.parse(`${localDateKey(now)}T00:00:00.000Z`) - offsetMs,
      );
    } else if (range === 'Last 7 Days') {
      startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (range === 'Last 30 Days') {
      startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    } else if (range === 'This Quarter' || range === 'This Year') {
      const localNow = new Date(now.getTime() + offsetMs);
      const periodMonth =
        range === 'This Quarter'
          ? Math.floor(localNow.getUTCMonth() / 3) * 3
          : 0;
      startDate = new Date(
        Date.UTC(localNow.getUTCFullYear(), periodMonth, 1) - offsetMs,
      );
    } else {
      // Default to last 30 days if not specified
      startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    const duration = now.getTime() - startDate.getTime();
    const prevStartDate = new Date(startDate.getTime() - duration);

    // 1. KPIs
    const todayKey = localDateKey(now);
    const previousDateKey = localDateKey(startDate);
    const dbTasks = await db
      .select({
        status: tasks.status,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        completedAt: tasks.completedAt,
        sprintId: tasks.sprintId,
        assigneeId: tasks.assigneeId,
        projectId: tasks.projectId,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.workspaceId, workspaceId),
          or(
            gte(tasks.createdAt, prevStartDate),
            gte(tasks.updatedAt, prevStartDate),
            lt(tasks.dueDate, new Date(`${todayKey}T00:00:00.000Z`)),
          ),
        ),
      );
    const allTasks = dbTasks.filter(
      (t) =>
        new Date(t.createdAt) >= startDate ||
        new Date(t.updatedAt) >= startDate,
    );
    const prevTasks = dbTasks.filter((t) => {
      const created = new Date(t.createdAt).getTime();
      const updated = new Date(t.updatedAt).getTime();
      return (
        (created >= prevStartDate.getTime() && created < startDate.getTime()) ||
        (updated >= prevStartDate.getTime() && updated < startDate.getTime())
      );
    });

    // Tasks Completed
    const completedTasks = allTasks.filter((t) => isDoneStatus(t.status));
    const tasksCompletedCount = completedTasks.length;

    const prevCompletedTasks = prevTasks.filter((t) => isDoneStatus(t.status));
    const prevTasksCompletedCount = prevCompletedTasks.length;

    const completedTrendStr = trendText(
      tasksCompletedCount,
      prevTasksCompletedCount,
    );

    // Overdue: open tasks whose due day (a calendar date) is before the viewer's today.
    const isOverdue = (t: (typeof dbTasks)[number], dateKey: string) =>
      !isDoneStatus(t.status) &&
      t.dueDate !== null &&
      dueDateKey(t.dueDate) < dateKey;
    const overdueTasksCount = dbTasks.filter((t) =>
      isOverdue(t, todayKey),
    ).length;
    const prevOverdueTasksCount = dbTasks.filter((t) =>
      isOverdue(t, previousDateKey),
    ).length;
    const overdueTrendStr = trendText(overdueTasksCount, prevOverdueTasksCount);

    // Avg Completion Time
    let totalCompletionTime = 0;
    completedTasks.forEach((t) => {
      totalCompletionTime +=
        new Date(t.completedAt ?? t.updatedAt).getTime() -
        new Date(t.createdAt).getTime();
    });
    const avgCompletionDays =
      completedTasks.length > 0
        ? totalCompletionTime / completedTasks.length / (1000 * 60 * 60 * 24)
        : 0;

    let prevTotalCompletionTime = 0;
    prevCompletedTasks.forEach((t) => {
      prevTotalCompletionTime +=
        new Date(t.completedAt ?? t.updatedAt).getTime() -
        new Date(t.createdAt).getTime();
    });
    const prevAvgCompletionDays =
      prevCompletedTasks.length > 0
        ? prevTotalCompletionTime /
          prevCompletedTasks.length /
          (1000 * 60 * 60 * 24)
        : 0;
    // Only comparable when both periods have completed tasks.
    const avgCompletionDiff = avgCompletionDays - prevAvgCompletionDays;
    const avgCompletionTrendStr =
      completedTasks.length > 0 && prevCompletedTasks.length > 0
        ? `${avgCompletionDiff > 0 ? '+' : ''}${avgCompletionDiff.toFixed(1)} days from previous period`
        : 'No earlier period to compare';

    const sprintTotals = new Map<
      number,
      { planned: number; completed: number }
    >();
    const memberTotals = new Map<number, { open: number; completed: number }>();
    const projectTotals = new Map<
      number,
      { total: number; completed: number; overdue: number }
    >();
    for (const task of allTasks) {
      const done = isDoneStatus(task.status);
      if (task.sprintId !== null) {
        const totals = sprintTotals.get(task.sprintId) ?? {
          planned: 0,
          completed: 0,
        };
        totals.planned++;
        if (done) totals.completed++;
        sprintTotals.set(task.sprintId, totals);
      }
      if (task.assigneeId !== null) {
        const totals = memberTotals.get(task.assigneeId) ?? {
          open: 0,
          completed: 0,
        };
        if (done) totals.completed++;
        else totals.open++;
        memberTotals.set(task.assigneeId, totals);
      }
      if (task.projectId !== null) {
        const totals = projectTotals.get(task.projectId) ?? {
          total: 0,
          completed: 0,
          overdue: 0,
        };
        totals.total++;
        if (done) totals.completed++;
        if (isOverdue(task, todayKey)) totals.overdue++;
        projectTotals.set(task.projectId, totals);
      }
    }

    // 2. Velocity Data (completed vs planned per sprint)
    const workspaceProjects = db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    const allSprints = await db
      .select({ id: sprints.id, name: sprints.name })
      .from(sprints)
      .where(
        or(
          eq(sprints.workspaceId, workspaceId),
          and(
            isNull(sprints.workspaceId),
            inArray(sprints.projectId, workspaceProjects),
          ),
        ),
      )
      .orderBy(sprints.id);
    const velocityData = allSprints.map((sprint) => ({
      name: sprint.name,
      completed: sprintTotals.get(sprint.id)?.completed ?? 0,
      planned: sprintTotals.get(sprint.id)?.planned ?? 0,
    }));

    // 3. Workload Data (tasks per user); `role` is the person's role in this workspace.
    const allUsers = (
      await db
        .select({
          user: {
            id: users.id,
            name: users.name,
            roleName: workspaceRoles.name,
            customRoleLabel: workspaceMembers.customRoleLabel,
          },
        })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .leftJoin(
          workspaceRoles,
          eq(workspaceMembers.roleId, workspaceRoles.id),
        )
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.status, 'active'),
          ),
        )
    ).map((r) => r.user);

    const workloadData = allUsers
      .map((user) => ({
        name: (user.name || 'User').split(' ')[0],
        tasks: memberTotals.get(user.id)?.open ?? 0,
      }))
      .filter((u) => u.tasks > 0);

    const teamPerformanceData = allUsers
      .map((user) => ({
        id: user.id,
        name: user.name || 'User',
        role: user.customRoleLabel || user.roleName || 'Member',
        tasks: memberTotals.get(user.id)?.open ?? 0,
        completed: memberTotals.get(user.id)?.completed ?? 0,
      }))
      .filter((u) => u.tasks > 0 || u.completed > 0);

    // Share of the period's tasks that are done.
    const completionRate =
      allTasks.length > 0
        ? Math.round((tasksCompletedCount / allTasks.length) * 100)
        : 0;

    // 4. Project Performance
    const allProjects = await db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    // A project is at risk when it has overdue work, not because of a progress threshold.
    const projectPerformance = allProjects.map((project) => {
      const { total, completed, overdue } = projectTotals.get(project.id) ?? {
        total: 0,
        completed: 0,
        overdue: 0,
      };
      const progress = total > 0 ? Math.round((completed / total) * 100) : 0;
      const status =
        total === 0
          ? 'No tasks'
          : completed === total
            ? 'Completed'
            : overdue > 0
              ? 'At Risk'
              : 'On Track';

      return {
        id: project.id,
        name: project.name,
        status,
        progress,
        tasksCount: `${completed}/${total} tasks`,
        overdue,
      };
    });

    // 6. Time Tracking Logs
    // Only time logged against this workspace's tasks or projects.
    const logs = await db
      .select({
        id: timeLogs.id,
        date: timeLogs.date,
        userId: timeLogs.userId,
        taskTitle: tasks.title,
        projectName: projects.name,
        hours: timeLogs.hours,
      })
      .from(timeLogs)
      .leftJoin(
        tasks,
        and(eq(timeLogs.taskId, tasks.id), eq(tasks.workspaceId, workspaceId)),
      )
      .leftJoin(
        projects,
        and(
          eq(timeLogs.projectId, projects.id),
          eq(projects.workspaceId, workspaceId),
        ),
      )
      .where(
        and(
          gte(timeLogs.date, startDate),
          or(
            eq(tasks.workspaceId, workspaceId),
            eq(projects.workspaceId, workspaceId),
          ),
        ),
      )
      .orderBy(timeLogs.date);
    const memberNames = new Map(allUsers.map((user) => [user.id, user.name]));
    const timeTrackingLogs = logs.map((log) => ({
      id: log.id,
      date: log.date.toISOString(),
      member:
        log.userId === null
          ? 'Unknown'
          : (memberNames.get(log.userId) ?? 'Unknown'),
      task: log.taskTitle ?? 'Unknown',
      project: log.projectName ?? 'Unknown',
      hours: log.hours,
    }));

    return {
      kpis: {
        tasksCompleted: tasksCompletedCount,
        tasksCompletedTrend: completedTrendStr,
        overdueTasks: overdueTasksCount,
        overdueTasksTrend: overdueTrendStr,
        completionRate,
        // null when nothing was completed in the period (rather than "0.0 days").
        avgCompletionDays:
          completedTasks.length > 0 ? avgCompletionDays.toFixed(1) : null,
        avgCompletionTrend: avgCompletionTrendStr,
        // The previous period's numbers, so the page can tell better from worse.
        previous: {
          tasksCompleted: prevTasksCompletedCount,
          overdueTasks: prevOverdueTasksCount,
          avgCompletionDays:
            prevCompletedTasks.length > 0
              ? prevAvgCompletionDays.toFixed(1)
              : null,
        },
      },
      velocityData,
      workloadData,
      projectPerformance,
      teamPerformanceData,
      timeTrackingLogs,
    };
  }
}
