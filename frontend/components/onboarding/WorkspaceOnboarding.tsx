"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { decodeToken, getAuthToken, hasValidSession, subscribeToSession } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import CreateWorkspaceDialog from "../workspaces/CreateWorkspaceDialog";

type Step = "create" | "workspaces" | "team" | "boards";
type Progress = Step | "finished";
type SavedProgress = { key: string; progress: Progress | null };

const RestartTutorialContext = createContext(() => {});
const excludedRoutes = [
  "/login", "/register", "/forgot-password", "/reset-password", "/get-started",
  "/invite", "/verify-email", "/privacy", "/terms", "/meetings/join",
];

const getUserId = () => hasValidSession() ? decodeToken(getAuthToken())?.sub ?? null : null;
const noUser = () => null;

function readProgress(key: string): Progress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved === "create" || saved === "workspaces" || saved === "team" || saved === "boards" || saved === "finished") {
      return saved;
    }

    // Accept progress objects with dismissed, done, and step fields.
    if (saved?.dismissed === true || saved?.done === true) return "finished";
    if (saved?.step === 2) return "boards";
    if (saved?.step === 1) return "team";
    if (saved?.step === 0) return "workspaces";
  } catch {
    // Unavailable or invalid browser storage starts with no saved progress.
  }
  return null;
}

export function WorkspaceTutorialProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { workspaces, isLoading, loadError } = useWorkspace();
  const hasWorkspace = workspaces.length > 0;
  const userId = useSyncExternalStore(subscribeToSession, getUserId, noUser);
  const key = userId === null ? null : `nannex:onboarding:${userId}`;
  const [saved, setSaved] = useState<SavedProgress | null>(null);

  useEffect(() => {
    if (!key) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore browser progress after hydration.
    setSaved({ key, progress: readProgress(key) });
  }, [key]);

  const saveProgress = useCallback((progress: Progress) => {
    if (!key) return;
    setSaved({ key, progress });
    try {
      localStorage.setItem(key, JSON.stringify(progress));
    } catch {
      // Keep the updated progress in memory for this session.
    }
  }, [key]);

  const ready = key !== null && saved?.key === key && !isLoading && !loadError &&
    pathname !== null && !excludedRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const progress = saved?.progress ?? null;

  useEffect(() => {
    // Store the starting step across full-page navigation.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Keep this initial record in memory if browser storage is unavailable.
    if (ready && !hasWorkspace && progress === null) saveProgress("create");
  }, [ready, hasWorkspace, progress, saveProgress]);

  let step: Step | null = null;
  if (ready && progress !== "finished") {
    if (!hasWorkspace) step = "create";
    else if (progress === "create") step = "team";
    else step = progress;
  }

  return (
    <RestartTutorialContext.Provider value={() => saveProgress(hasWorkspace ? "workspaces" : "create")}>
      {children}
      {step && <WorkspaceTutorial step={step} saveProgress={saveProgress} />}
    </RestartTutorialContext.Provider>
  );
}

export function useWorkspaceTutorial() {
  return useContext(RestartTutorialContext);
}

const primary = "inline-flex min-h-10 items-center justify-center rounded-lg bg-indigo-600 px-3 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";
const secondary = "inline-flex min-h-10 items-center rounded-lg px-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-600";

function WorkspaceTutorial({ step, saveProgress }: { step: Step; saveProgress: (progress: Progress) => void }) {
  const { can } = useWorkspace();
  const [createOpen, setCreateOpen] = useState(false);
  const canInvite = can("members:invite");
  const canOpenBoards = can("boards:read_all") || can("boards:read_assigned") || can("boards:create");
  const steps = {
    create: {
      number: 1,
      title: "Create your first workspace",
      body: "Create a workspace for your team, or open an email invitation to access an existing workspace.",
      href: "/workspaces",
      link: "View invitations",
    },
    workspaces: {
      number: 1,
      title: "Find your workspaces",
      body: "Use the workspace menu in the top bar to switch teams or create another workspace.",
      href: "/workspaces",
      link: "View workspaces",
    },
    team: {
      number: 2,
      title: canInvite ? "Invite your teammates" : "Meet your teammates",
      body: canInvite
        ? "Open Teams to see who's in your workspace and invite new members."
        : "Open Teams to see who's in your workspace.",
      href: "/teams",
      link: "Open Teams",
    },
    boards: {
      number: 3,
      title: canOpenBoards ? "Organize work with boards" : "Keep in touch with Chat",
      body: canOpenBoards
        ? "Use Boards to see tasks, track progress, and plan projects."
        : "Use Chat to follow conversations and message your teammates.",
      href: canOpenBoards ? "/boards" : "/chat",
      link: canOpenBoards ? "Open Boards" : "Open Chat",
    },
  };
  const { number, title, body, href, link } = steps[step];

  const advance = () => {
    if (step === "create") setCreateOpen(true);
    else if (step === "workspaces") saveProgress("team");
    else if (step === "team") saveProgress("boards");
    else saveProgress("finished");
  };

  return (
    <>
      <aside
        aria-label="Workspace tutorial"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            saveProgress("finished");
          }
        }}
        className="fixed inset-x-3 bottom-3 z-30 max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-xl shadow-slate-900/15 sm:bottom-5 sm:left-auto sm:right-5 sm:w-88 [body:has(dialog[open])_&]:hidden"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-indigo-700">Getting started · {number} of 3</p>
          <button
            type="button"
            className="min-h-10 rounded-lg px-2 text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-indigo-600"
            onClick={() => saveProgress("finished")}
          >
            Skip tutorial
          </button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 className="text-base font-bold">{title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">{body}</p>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Link
            href={href}
            className={secondary}
            onNavigate={step === "boards" ? () => saveProgress("finished") : undefined}
          >
            {link}
          </Link>
          <button type="button" onClick={advance} className={primary}>
            {step === "create" ? "Create workspace" : step === "boards" ? "Done" : "Next"}
          </button>
        </div>
      </aside>
      {createOpen && <CreateWorkspaceDialog onClose={() => setCreateOpen(false)} />}
    </>
  );
}
