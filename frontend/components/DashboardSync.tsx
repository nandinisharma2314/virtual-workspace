"use client";

import { useCallback, useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useWorkspaceTaskChanges } from "@/lib/workspaceTaskChanges";
import ErrorState from "./ErrorState";

// One automatic re-render per page load at most, even if the cookie can't be stored.
let refreshedForTimezone = false;

/**
 * The dashboard is rendered on the server in the viewer's time zone, read from a cookie the
 * browser writes. On a first visit (or after a clock change) the server didn't have it yet,
 * so the page is rendered once more. Also shows the error when the dashboard couldn't load.
 */
export default function DashboardSync({ renderedOffset, workspaceId, error, children }: {
  renderedOffset: number | null;
  workspaceId?: string;
  error: string | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const { currentWorkspace } = useWorkspace();
  const refreshDashboard = useCallback(() => router.refresh(), [router]);
  useWorkspaceTaskChanges(currentWorkspace?.id, refreshDashboard);

  useEffect(() => {
    if (refreshedForTimezone || renderedOffset === -new Date().getTimezoneOffset()) return;
    refreshedForTimezone = true;
    router.refresh();
  }, [renderedOffset, router]);

  if (currentWorkspace && String(currentWorkspace.id) !== workspaceId) {
    return <div role="status" className="flex flex-1 items-center justify-center text-sm text-gray-600">Loading dashboard…</div>;
  }
  if (!error) return children;
  return (
    <ErrorState
      message={error}
      onRetry={() => router.refresh()}
      className="flex-1 rounded-xl border border-gray-200/80 bg-white"
    />
  );
}
