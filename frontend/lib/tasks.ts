"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspace } from "./WorkspaceContext";
import { useWorkspaceTaskChanges } from "./workspaceTaskChanges";
import { API_URL, getAuthHeaders, readApiError } from "./apis";

/** Task statuses as the API stores them (see backend tasks/task-status.ts). */
export const TASK_STATUSES = [
  { id: "todo", label: "To Do", dotClass: "bg-gray-400" },
  { id: "in_progress", label: "In Progress", dotClass: "bg-blue-600" },
  { id: "review", label: "In Review", dotClass: "bg-amber-500" },
  { id: "done", label: "Done", dotClass: "bg-emerald-500" },
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number]["id"];

export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;

const STATUS_ALIASES: Record<string, TaskStatus> = {
  todo: "todo",
  "to-do": "todo",
  "to do": "todo",
  backlog: "todo",
  planned: "todo",
  open: "todo",
  in_progress: "in_progress",
  "in-progress": "in_progress",
  inprogress: "in_progress",
  "in progress": "in_progress",
  doing: "in_progress",
  review: "review",
  in_review: "review",
  "in-review": "review",
  inreview: "review",
  "in review": "review",
  done: "done",
  completed: "done",
  complete: "done",
  closed: "done",
};

/** Canonical status for any spelling older data may use (unknown values count as "todo"). */
export function normalizeTaskStatus(value: unknown): TaskStatus {
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  return Object.hasOwn(STATUS_ALIASES, key) ? STATUS_ALIASES[key] : "todo";
}

/** Status implied by a board column's title (mirrors the API, used when a card is added to a column). */
export function statusForListTitle(title: string): TaskStatus {
  const key = title.trim().toLowerCase();
  if (Object.hasOwn(STATUS_ALIASES, key)) return STATUS_ALIASES[key];
  if (/done|complete|shipped|closed|finished|resolved/.test(key)) return "done";
  if (/review|qa|testing|verify/.test(key)) return "review";
  if (/progress|doing|active|working|develop/.test(key)) return "in_progress";
  return "todo";
}

export const statusLabel = (value: unknown) =>
  TASK_STATUSES.find((s) => s.id === normalizeTaskStatus(value))?.label ?? "To Do";

/** Due dates are calendar dates stored at UTC midnight: YYYY-MM-DD in UTC is the intended day. */
export const dueDateKey = (iso: string) => new Date(iso).toISOString().slice(0, 10);

/** A due date's day as a local Date (midnight), for calendars and timelines. */
export const dueDateAsLocalDay = (iso: string) => {
  const [y, m, d] = dueDateKey(iso).split("-").map(Number);
  return new Date(y, m - 1, d);
};

export const formatDueDate = (iso: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(iso).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });

export interface TaskRecord {
  id: number;
  title: string;
  description?: string | null;
  status: string;
  priority?: string | null;
  projectId?: number | null;
  assigneeId?: number | null;
  assigneeName?: string | null;
  assigneeAvatar?: string | null;
  dueDate?: string | null;
  completedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/** The project's tasks the user can see (the API filters by project and by permission). */
export function useProjectTasks(projectId?: string | number) {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id;
  const scope = workspaceId && projectId ? `${workspaceId}:${projectId}` : null;
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    if (!projectId || !scope) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    return fetch(`${API_URL}/tasks?projectId=${encodeURIComponent(String(projectId))}`, {
      headers: getAuthHeaders(),
      signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const message = await readApiError(res, "Tasks could not be loaded");
          if (!signal.aborted) {
            setTasks([]);
            setError(message);
          }
          return;
        }
        const data = await res.json();
        if (!signal.aborted) {
          setTasks(Array.isArray(data) ? data : []);
          setError(null);
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          setTasks([]);
          setError("Tasks could not be loaded. Check your connection and try again.");
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoadedScope(scope);
      });
  }, [projectId, scope]);

  useEffect(() => {
    reload();
    return () => request.current?.abort();
  }, [reload]);
  useWorkspaceTaskChanges(scope ? workspaceId : undefined, reload);

  const showData = scope !== null && loadedScope === scope;
  return {
    tasks: showData ? tasks : [],
    setTasks,
    loading: Boolean(scope && !showData),
    error: showData ? error : null,
    reload,
  };
}

/** Changes a task's status; returns the server's error message on failure. */
export async function updateTaskStatus(taskId: number, status: TaskStatus): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/tasks/${taskId}`, {
      method: "PATCH",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ status }),
    });
    return res.ok ? null : await readApiError(res, "The task could not be updated");
  } catch {
    return "The task could not be updated";
  }
}
