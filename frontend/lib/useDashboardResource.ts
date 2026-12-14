"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, getAuthHeaders, NETWORK_ERROR_MESSAGE, readApiError } from "./apis";

type ResourceState<T> = {
  key: string;
  status: "loading" | "ready" | "error";
  data?: T;
  error?: string;
  updatedAt?: number;
  cursor?: string;
};

type CachedResource = { data: unknown; updatedAt: number };

const cache = new Map<string, CachedResource>();
const freshFor = 5_000;
const reuseWithin = 30_000;

export function invalidateDashboardResources(workspaceId?: number, meetingOnly = false) {
  if (workspaceId === undefined) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    const [workspace, , path] = JSON.parse(key) as [string, string, string];
    if (workspace === String(workspaceId) && (!meetingOnly || path.startsWith("/dashboard/calendar?"))) {
      cache.delete(key);
    }
  }
}

export function useDashboardResource<T>(
  workspaceId: string,
  cacheScope: string,
  path: string,
  label: string,
  append?: (current: T, next: T) => T,
) {
  const key = JSON.stringify([workspaceId, cacheScope, path]);
  const [state, setState] = useState<ResourceState<T>>();
  const pending = useRef<AbortController | null>(null);
  const requestData = useCallback(
    async (cursor?: string, background = false) => {
      if (cursor && pending.current) return;
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      // Only confirmed results can be reused after a workspace or scope switch.
      cache.delete(key);
      setState((current) => {
        const previous = current?.key === key ? current : undefined;
        if (background && previous?.status === "ready") return previous;
        return {
          ...previous,
          key,
          status: "loading",
          cursor,
          error: undefined,
        };
      });

      try {
        const headers = new Headers(getAuthHeaders());
        headers.set("x-workspace-id", workspaceId);
        const url = new URL(API_URL + path, window.location.origin);
        if (cursor) url.searchParams.set("cursor", cursor);
        const response = await fetch(url, {
          headers,
          cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
        });
        if (!response.ok) {
          const error = await readApiError(response, `Could not load ${label}.`);
          if (request.signal.aborted) return;
          const clearData = response.status === 401 || response.status === 403;
          setState((current) => ({
            ...(current?.key === key && !clearData ? current : undefined),
            key,
            status: "error",
            error,
            cursor: clearData ? undefined : cursor,
          }));
          return;
        }

        const data: T = await response.json();
        if (request.signal.aborted) return;
        const updatedAt = Date.now();
        if (cacheScope && !cursor) {
          cache.set(key, { data, updatedAt });
          if (cache.size > 90) {
            const oldest = cache.keys().next();
            if (!oldest.done) cache.delete(oldest.value);
          }
        }
        setState((current) => ({
          key,
          status: "ready",
          updatedAt,
          data:
            cursor && current?.key === key && current.data !== undefined && append
              ? append(current.data, data)
              : data,
        }));
      } catch (error) {
        if (request.signal.aborted) return;
        setState((current) => ({
          ...(current?.key === key ? current : undefined),
          key,
          status: "error",
          cursor,
          error: error instanceof Error && error.name === "Error" ? error.message : NETWORK_ERROR_MESSAGE,
        }));
      } finally {
        if (pending.current === request) pending.current = null;
      }
    },
    [append, cacheScope, key, label, path, workspaceId],
  );

  const load = useCallback((cursor?: string) => requestData(cursor), [requestData]);
  const revalidate = useCallback(() => requestData(undefined, true), [requestData]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (pending.current) return;
      const cached = cacheScope ? cache.get(key) : undefined;
      const age = cached ? Date.now() - cached.updatedAt : Infinity;
      if (cached && age < reuseWithin) {
        setState({
          key,
          status: "ready",
          updatedAt: cached.updatedAt,
          data: cached.data as T,
        });
        if (age >= freshFor) void revalidate();
      } else {
        void load();
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [cacheScope, key, load, revalidate]);

  return { state: state?.key === key ? state : undefined, load, revalidate };
}
