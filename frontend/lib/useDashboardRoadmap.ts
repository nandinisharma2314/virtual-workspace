"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, getAuthHeaders, readApiError } from "./apis";
import type { DashboardRoadmapColumn, DashboardScope } from "./dashboardTypes";

type Roadmap = DashboardRoadmapColumn[];
type View = {
  source: Roadmap;
  query: string;
  columns: Roadmap;
  busy: number[];
  errors: Record<number, string>;
};

export function useDashboardRoadmap(source: Roadmap | undefined, workspaceId: string | undefined, query: string, scope: DashboardScope = "mine") {
  const [view, setView] = useState<View>();
  const requests = useRef(new Map<number, AbortController>());
  const active = view?.source === source && view?.query === query ? view : undefined;
  const columns = active?.columns ?? (query ? [] : source);

  const requestPage = useCallback(async (column?: DashboardRoadmapColumn) => {
    if (!source || !workspaceId) return;
    const requestId = column?.id ?? 0;
    if (requests.current.has(requestId)) return;
    const controller = new AbortController();
    requests.current.set(requestId, controller);
    const update = (apply: (current: View) => View) => {
      setView((current) => apply(current?.source === source && current.query === query
        ? current
        : { source, query, columns: query ? [] : source, busy: [], errors: {} }));
    };
    update((current) => ({
      ...current,
      busy: [...current.busy, requestId],
      errors: { ...current.errors, [requestId]: "" },
    }));
    const params = new URLSearchParams({ q: query, scope });
    if (column?.nextCursor) {
      params.set("column", column.key);
      params.set("cursor", column.nextCursor);
    }
    try {
      const headers = new Headers(getAuthHeaders());
      headers.set("x-workspace-id", workspaceId);
      const response = await fetch(`${API_URL}/dashboard/roadmap?${params}`, { headers, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        requests.current.forEach((pending) => {
          if (pending !== controller) pending.abort();
        });
        if (!controller.signal.aborted) {
          update((current) => ({
            ...current,
            columns: [],
            busy: [],
            errors: { 0: "Your access to this roadmap has changed." },
          }));
        }
        return;
      }
      if (!response.ok) throw new Error(await readApiError(response, "Could not load roadmap cards."));
      const pages: Roadmap = await response.json();
      if (controller.signal.aborted) return;
      update((current) => ({
        ...current,
        columns: column ? current.columns.map((existing) => {
          const page = pages.find(({ id }) => id === existing.id);
          if (!page) return existing;
          const seen = new Set(existing.tasks.map(({ id }) => id));
          return { ...page, tasks: [...existing.tasks, ...page.tasks.filter(({ id }) => !seen.has(id))] };
        }) : pages,
      }));
    } catch (error) {
      if (!controller.signal.aborted) {
        update((current) => ({
          ...current,
          errors: { ...current.errors, [requestId]: error instanceof Error ? error.message : "Could not load roadmap cards." },
        }));
      }
    } finally {
      if (requests.current.get(requestId) === controller) requests.current.delete(requestId);
      if (!controller.signal.aborted) {
        update((current) => ({ ...current, busy: current.busy.filter((id) => id !== requestId) }));
      }
    }
  }, [source, workspaceId, query, scope]);

  useEffect(() => {
    const pending = requests.current;
    const timer = query && source ? setTimeout(() => void requestPage(), 250) : undefined;
    return () => {
      clearTimeout(timer);
      pending.forEach((controller) => controller.abort());
      pending.clear();
    };
  }, [query, source, requestPage]);

  return { active, columns, requestPage };
}
