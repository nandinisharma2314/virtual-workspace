"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Building2, Plus, Search } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import CreateWorkspaceDialog from "@/components/workspaces/CreateWorkspaceDialog";
import WorkspaceAccessActivity from "@/components/workspaces/WorkspaceAccessActivity";
import WorkspaceOverview from "@/components/workspaces/WorkspaceOverview";
import { decodeToken, getAuthToken, subscribeToSession } from "@/lib/apis";
import { workspaceLogoSrc } from "@/lib/emailFlow";
import { type Workspace, useWorkspace } from "@/lib/WorkspaceContext";

const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700";
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:border-indigo-300";
const getUserId = () => decodeToken(getAuthToken())?.sub ?? null;

function WorkspaceLogo({ workspace }: { workspace: Workspace }) {
  const [failed, setFailed] = useState<string>();
  const logo = workspaceLogoSrc(workspace);
  if (logo && logo !== failed) {
    // eslint-disable-next-line @next/next/no-img-element -- Workspace images can be hosted externally.
    return <img src={logo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(logo)} className="size-11 shrink-0 rounded-xl object-cover" />;
  }
  return <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-indigo-100 text-lg font-bold text-indigo-800">{workspace.name[0]?.toUpperCase() ?? <Building2 size={18} />}</span>;
}

export default function WorkspacesPage() {
  const { workspaces, currentWorkspace, isLoading, loadError, switchToWorkspace } = useWorkspace();
  const userId = useSyncExternalStore(subscribeToSession, getUserId, () => null);
  const [search, setSearch] = useState("");
  const [create, setCreate] = useState(false);
  const query = search.trim().toLowerCase();
  const sorted = [...workspaces].sort((a, b) =>
    Number(b.id === currentWorkspace?.id) - Number(a.id === currentWorkspace?.id) || a.name.localeCompare(b.name));
  const matches = sorted.filter((workspace) =>
    [workspace.name, workspace.slug, workspace.currentMember?.username, workspace.currentMember?.customRoleLabel || workspace.currentMember?.roleName]
      .some((value) => value?.toLowerCase().includes(query.replace(/^[@/]/, ""))));

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar />
      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar />
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6 sm:py-7">
            <header className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Workspaces</h1>
                <p className="mt-1 text-sm text-slate-600">Switch workspaces or manage your access.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={primary} onClick={() => setCreate(true)}><Plus size={17} /> Create workspace</button>
              </div>
            </header>

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
              <section aria-labelledby="workspace-directory-title" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 id="workspace-directory-title" className="text-lg font-bold">Your workspaces</h2>
                  <label className="relative flex w-full items-center sm:w-52">
                    <span className="sr-only">Search workspaces</span>
                    <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 text-slate-500" />
                    <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workspaces" className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm" />
                  </label>
                </div>
                {matches.length ? (
                  <ul className="divide-y divide-slate-100">
                    {matches.map((workspace) => {
                      const active = currentWorkspace?.id === workspace.id;
                      const role = workspace.isOwner ? "Owner" : workspace.currentMember?.customRoleLabel || workspace.currentMember?.roleName || "Member";
                      const username = workspace.currentMember?.username;
                      return (
                        <li key={workspace.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <WorkspaceLogo workspace={workspace} />
                            <div className="min-w-0">
                              <p className="break-words text-sm font-bold">{workspace.name} {active && <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Active</span>}</p>
                              <p className="break-all text-xs text-slate-600">/{workspace.slug} · {role}{username ? ` · @${username}` : ""}</p>
                            </div>
                          </div>
                          {active ? <Link href="/" className={secondary}>Open dashboard</Link>
                            : <button type="button" className={secondary} aria-label={`Open workspace ${workspace.name}`} onClick={() => switchToWorkspace(workspace)}>Open workspace</button>}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p role={loadError ? "alert" : "status"} className="py-2 text-sm text-slate-600">
                    {isLoading ? "Loading workspaces…" : loadError ? "Workspaces could not be loaded." : query ? "No workspaces match your search." : "You don’t belong to a workspace yet."}
                  </p>
                )}
              </section>
              {userId !== null && <WorkspaceAccessActivity key={userId} />}
            </div>

            {currentWorkspace && userId !== null && (
              <WorkspaceOverview key={`${userId}:${currentWorkspace.id}`} workspace={currentWorkspace} userId={userId} />
            )}
          </div>
        </main>
        {create && <CreateWorkspaceDialog onClose={() => setCreate(false)} />}
      </div>
    </div>
  );
}
