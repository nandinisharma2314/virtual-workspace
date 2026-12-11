"use client";

import { useEffect } from "react";

const taskChangeEvent = "workspace-task-changed";

export function publishWorkspaceTaskChange(workspaceId: number) {
  window.dispatchEvent(new CustomEvent<number>(taskChangeEvent, { detail: workspaceId }));
}

/** Share the top bar's connection and coalesce bursts before refetching scoped data. */
export function useWorkspaceTaskChanges(
  workspaceId: number | undefined,
  refresh: () => void,
) {
  useEffect(() => {
    if (!workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleChange = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail !== workspaceId) return;
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        refresh();
      }, 300);
    };
    window.addEventListener(taskChangeEvent, handleChange);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(taskChangeEvent, handleChange);
    };
  }, [workspaceId, refresh]);
}
