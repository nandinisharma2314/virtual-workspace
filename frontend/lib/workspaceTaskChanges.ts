"use client";

import { useEffect, useEffectEvent } from "react";
import { invalidateDashboardResources } from "./useDashboardResource";

const taskChangeEvent = "workspace-task-changed";
const meetingChangeEvent = "workspace-meeting-changed";

export function publishWorkspaceTaskChange(workspaceId: number) {
  invalidateDashboardResources(workspaceId);
  window.dispatchEvent(new CustomEvent<number>(taskChangeEvent, { detail: workspaceId }));
}

export function publishWorkspaceMeetingChange(workspaceId: number) {
  invalidateDashboardResources(workspaceId, true);
  window.dispatchEvent(new CustomEvent<number>(meetingChangeEvent, { detail: workspaceId }));
}

function useWorkspaceChanges(eventName: string, workspaceId: number | undefined, refresh: () => void) {
  const refreshCurrent = useEffectEvent(refresh);
  useEffect(() => {
    if (!workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleChange = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail !== workspaceId) return;
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        refreshCurrent();
      }, 300);
    };
    window.addEventListener(eventName, handleChange);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(eventName, handleChange);
    };
  }, [workspaceId, eventName]);
}

export function useWorkspaceTaskChanges(workspaceId: number | undefined, refresh: () => void) {
  useWorkspaceChanges(taskChangeEvent, workspaceId, refresh);
}

export function useWorkspaceMeetingChanges(workspaceId: number | undefined, refresh: () => void) {
  useWorkspaceChanges(meetingChangeEvent, workspaceId, refresh);
}
