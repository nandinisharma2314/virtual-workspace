"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, getAuthHeaders, NETWORK_ERROR_MESSAGE, readApiError } from "./apis";

/** A request owned by the current workspace or account view. */
export function useWorkspaceResource<T>(path: string, fallback: string, workspaceId?: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const request = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    const headers = new Headers(getAuthHeaders());
    if (workspaceId) headers.set("x-workspace-id", String(workspaceId));
    try {
      const response = await fetch(`${API_URL}${path}`, {
        headers, cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) setData(undefined);
        const message = await readApiError(response, fallback);
        if (!controller.signal.aborted) setError(message);
        return;
      }
      const value: T = await response.json();
      if (!controller.signal.aborted) setData(value);
    } catch {
      if (!controller.signal.aborted) setError(NETWORK_ERROR_MESSAGE);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [fallback, path, workspaceId]);

  useEffect(() => {
    const initial = window.setTimeout(reload, 0);
    return () => {
      window.clearTimeout(initial);
      request.current?.abort();
      request.current = null;
    };
  }, [reload]);

  return { data, error, loading, reload };
}
