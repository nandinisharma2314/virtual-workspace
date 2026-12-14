"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, getAuthHeaders, NETWORK_ERROR_MESSAGE, readApiError } from "./apis";

type ResourceState<T> = {
  path: string;
  status: "loading" | "ready" | "error";
  data?: T;
  error?: string;
  updatedAt?: number;
  cursor?: string;
};

export function useDashboardResource<T>(
  workspaceId: string,
  path: string,
  label: string,
  append?: (current: T, next: T) => T,
) {
  const [state, setState] = useState<ResourceState<T>>();
  const pending = useRef<AbortController | null>(null);
  const load = useCallback(
    async (cursor?: string) => {
      if (cursor && pending.current) return;
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      setState((current) => ({
        ...(current?.path === path ? current : undefined),
        path,
        status: "loading",
        cursor,
        error: undefined,
      }));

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
          const message = await readApiError(response, `Could not load ${label}.`);
          if (!request.signal.aborted)
            setState((current) => ({
              path,
              status: "error",
              error: message,
              ...(response.status !== 401 && response.status !== 403
                ? {
                    cursor,
                    data: current?.data,
                    updatedAt: current?.updatedAt,
                  }
                : {}),
            }));
          return;
        }

        const data: T = await response.json();
        const updatedAt = Date.now();
        if (!request.signal.aborted)
          setState((current) => ({
            path,
            status: "ready",
            updatedAt,
            data: cursor && current?.data && append ? append(current.data, data) : data,
          }));
      } catch (error) {
        if (!request.signal.aborted)
          setState((current) => ({
            ...current,
            path,
            status: "error",
            cursor,
            error: error instanceof Error && error.name === "Error" ? error.message : NETWORK_ERROR_MESSAGE,
          }));
      } finally {
        if (pending.current === request) pending.current = null;
      }
    },
    [append, label, path, workspaceId],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [load]);

  return { state: state?.path === path ? state : undefined, load };
}
