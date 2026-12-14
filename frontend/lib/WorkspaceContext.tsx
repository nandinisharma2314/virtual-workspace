"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, WifiOff } from "lucide-react";
import { API_URL, NETWORK_ERROR_MESSAGE, decodeToken, getActiveWorkspaceId, getAuthHeaders, getAuthToken, readApiError, setActiveWorkspaceId } from "./apis";

export interface WorkspaceMemberInfo {
  roleId?: number | null;
  username?: string | null;
  roleName: string;
  customRoleLabel: string;
  permissions: string[];
}

export interface Workspace {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  logo?: string | null;
  logoFileId?: number | null;
  ownerId?: number;
  isOwner?: boolean;
  createdAt?: string;
  currentMember?: WorkspaceMemberInfo;
}

export interface WorkspaceContextType {
  workspaces: Workspace[];
  currentWorkspace: Workspace | null;
  currentMember: WorkspaceMemberInfo | null;
  isLoading: boolean;
  /** Why the workspace list couldn't be loaded (null when it loaded). */
  loadError: string | null;
  can: (permission: string) => boolean;
  setCurrentWorkspaceId: (id: number) => void;
  /** Switches to a workspace object (e.g. one just joined, not yet in `workspaces`). */
  switchToWorkspace: (workspace: Workspace) => void;
  refreshWorkspaces: () => Promise<Workspace[]>;
  createWorkspace: (name: string, description?: string, slug?: string) => Promise<Workspace>;
  /** Leaves a workspace (its owner must transfer it first). Resolves to an error message, or null. */
  leaveWorkspace: (id: number) => Promise<string | null>;
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [currentWorkspace, setCurrentWorkspace] = useState<Workspace | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);

  /** Reloads the user's workspaces and keeps the stored active workspace when it still exists. */
  const refreshWorkspaces = useCallback(async (): Promise<Workspace[]> => {
    const request = getAuthToken() ? fetch(`${API_URL}/workspaces`, {
      headers: getAuthHeaders(), cache: "no-store", signal: AbortSignal.timeout(10_000),
    }) : Promise.resolve(null);
    return request
      .then(async (res) => {
        if (!res) return [];
        if (!res.ok) {
          // An expired session is sent to sign-in by the global fetch handler.
          if (res.status !== 401) setLoadError(await readApiError(res, "Your workspaces could not be loaded."));
          return [];
        }

        const list: Workspace[] = await res.json();
        setLoadError(null);
        setWorkspaces(list);

        const storedId = getActiveWorkspaceId();
        const active = list.find((w) => w.id === storedId) || list[0] || null;
        setCurrentWorkspace(active);
        if (!active && storedId) {
          localStorage.removeItem("active_workspace_id");
          document.cookie = "active_workspace_id=; path=/; max-age=0; SameSite=Lax";
        }
        if (active && active.id !== storedId) {
          setActiveWorkspaceId(active.id);
          // Refresh server components with the selected workspace cookie.
          router.refresh();
        }
        return list;
      })
      .catch((err) => {
        console.warn("Failed to load workspaces (backend might be restarting):", err);
        setLoadError(NETWORK_ERROR_MESSAGE);
        return [];
      })
      .finally(() => {
        setIsLoading(false);
      });
  }, [router]);

  const retryLoading = async () => {
    setIsRetrying(true);
    try {
      await refreshWorkspaces();
    } finally {
      setIsRetrying(false);
    }
  };

  useEffect(() => {
    refreshWorkspaces();
  }, [refreshWorkspaces]);

  const switchTo = useCallback(
    (workspace: Workspace) => {
      setCurrentWorkspace(workspace);
      setActiveWorkspaceId(workspace.id);
      // Client components refetch on this event; server components re-render on refresh.
      window.dispatchEvent(new CustomEvent("workspaceChanged", { detail: workspace }));
      router.refresh();
    },
    [router],
  );

  const setCurrentWorkspaceId = (id: number) => {
    const found = workspaces.find((w) => w.id === id);
    if (found) switchTo(found);
  };

  const createWorkspace = async (name: string, description?: string, slug?: string): Promise<Workspace> => {
    const session = decodeToken(getAuthToken())?.sid;
    const response = await fetch(`${API_URL}/workspaces`, {
      method: "POST",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name, description, ...(slug ? { slug } : {}) }),
    });
    if (!response.ok) throw new Error(await readApiError(response, "Could not create the workspace."));
    const created: Workspace = await response.json();
    if (!session || decodeToken(getAuthToken())?.sid !== session) return created;
    const list = await refreshWorkspaces();
    if (decodeToken(getAuthToken())?.sid === session) {
      const workspace = list.find((item) => item.id === created.id) ?? created;
      setWorkspaces((previous) => previous.some((item) => item.id === workspace.id) ? previous : [workspace, ...previous]);
      switchTo(workspace);
    }
    return created;
  };

  const leaveWorkspace = async (id: number): Promise<string | null> => {
    try {
      const res = await fetch(`${API_URL}/workspaces/${id}/leave`, { method: "POST" });
      if (!res.ok) return await readApiError(res, "You couldn't leave this workspace.");
    } catch {
      return NETWORK_ERROR_MESSAGE;
    }
    const wasCurrent = currentWorkspace?.id === id;
    const list = await refreshWorkspaces();
    if (wasCurrent && list[0]) switchTo(list[0]);
    return null;
  };

  const can = (permission: string): boolean => {
    if (!currentWorkspace) return false;
    if (currentWorkspace.isOwner) return true;
    return currentWorkspace.currentMember?.permissions?.includes(permission) ?? false;
  };

  return (
    <WorkspaceContext.Provider
      value={{
        workspaces,
        currentWorkspace,
        currentMember: currentWorkspace?.currentMember || null,
        isLoading,
        loadError,
        can,
        setCurrentWorkspaceId,
        switchToWorkspace: switchTo,
        refreshWorkspaces,
        createWorkspace,
        leaveWorkspace,
      }}
    >
      {children}
      {loadError && (
        <div
          role="alert"
          className="fixed bottom-4 left-1/2 z-[9000] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-2xl border border-rose-200 bg-white px-4 py-3 shadow-xl"
        >
          <WifiOff size={18} className="shrink-0 text-rose-500" />
          <p className="flex-1 text-[12.5px] font-semibold text-gray-800">{loadError}</p>
          <button
            onClick={retryLoading}
            disabled={isRetrying}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gray-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-gray-800 disabled:opacity-60"
          >
            <RefreshCw size={12} className={isRetrying ? "animate-spin" : ""} />
            {isRetrying ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used within a WorkspaceProvider");
  }
  return context;
}
