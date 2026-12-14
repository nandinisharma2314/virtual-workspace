"use client";

import type { ProjectRecord } from "@/lib/projectRecords";
import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { Search, Plus, LayoutGrid, List, FolderOpen, Clock, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { API_URL, NETWORK_ERROR_MESSAGE, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";
import ErrorState from "@/components/ErrorState";
import { projectStatusLabel } from "./projectStatus";

export default function ProjectsDirectory({ openCreate = false }: { openCreate?: boolean }) {
  const { currentWorkspace, can } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectsWorkspaceId, setProjectsWorkspaceId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(openCreate);
  const canOpenCreate = isCreateModalOpen && can("projects:create");
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newTeamId, setNewTeamId] = useState<number | "">("");
  const [creating, setCreating] = useState(false);
  const [teams, setTeams] = useState<{ id: number; name: string }[]>([]);
  const [teamsWorkspaceId, setTeamsWorkspaceId] = useState<number | null>(null);
  const requestVersion = useRef(0);
  const activeRead = useRef<AbortController | null>(null);
  const createDialogRef = useRef<HTMLDivElement>(null);
  const createOpenerRef = useRef<HTMLElement | null>(null);
  const createCloseRef = useRef<() => void>(() => {});
  useEffect(() => {
    createCloseRef.current = () => setIsCreateModalOpen(false);
  }, []);
  const router = useRouter();

  const fetchProjects = useCallback(async () => {
    const requestId = ++requestVersion.current;
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    setLoading(true);
    setLoadError(null);
    if (!workspaceId) {
      setProjects([]);
      setTeams([]);
      setProjectsWorkspaceId(null);
      setTeamsWorkspaceId(null);
      setLoading(false);
      return;
    }
    const headers = getAuthHeaders();
    try {
      const [projectResponse, teamResponse] = await Promise.all([
        fetch(`${API_URL}/projects`, { headers, signal: controller.signal }),
        fetch(`${API_URL}/teams`, { headers, signal: controller.signal }),
      ]);
      if (requestId !== requestVersion.current || controller.signal.aborted) return;
      if (!projectResponse.ok) {
        setLoadError(await readApiError(projectResponse, "Projects could not be loaded."));
        setProjects([]);
        setProjectsWorkspaceId(null);
        return;
      }
      const projectData: unknown = await projectResponse.json();
      if (requestId !== requestVersion.current || controller.signal.aborted) return;
      if (!Array.isArray(projectData) || !projectData.every((item) =>
        typeof item === "object" && item !== null && Number.isInteger((item as Record<string, unknown>).id) && typeof (item as Record<string, unknown>).name === "string",
      )) {
        setLoadError("Projects could not be loaded because the response was invalid.");
        setProjects([]);
        setProjectsWorkspaceId(null);
        return;
      }
      setProjects(projectData as ProjectRecord[]);
      setProjectsWorkspaceId(workspaceId);
      if (teamResponse.ok) {
        const teamData: unknown = await teamResponse.json();
        if (requestId !== requestVersion.current || controller.signal.aborted) return;
        const validTeams = Array.isArray(teamData) && teamData.every((item) =>
          typeof item === "object" && item !== null && Number.isInteger((item as Record<string, unknown>).id) && typeof (item as Record<string, unknown>).name === "string",
        ) ? teamData as { id: number; name: string }[] : [];
        setTeams(validTeams);
        setTeamsWorkspaceId(workspaceId);
      } else {
        setTeams([]);
        setTeamsWorkspaceId(null);
      }
      setLoadError(null);
    } catch (err) {
      if (controller.signal.aborted || requestId !== requestVersion.current) return;
      console.error("Failed to fetch projects or teams:", err);
      setLoadError(NETWORK_ERROR_MESSAGE);
      setProjects([]);
      setProjectsWorkspaceId(null);
    } finally {
      if (requestId === requestVersion.current) setLoading(false);
    }
  }, [workspaceId]);

  const openCreateModal = (event: React.MouseEvent<HTMLButtonElement>) => {
    createOpenerRef.current = event.currentTarget;
    setIsCreateModalOpen(true);
  };

  // Reloads when the workspace changes.
  useEffect(() => {
    let isCurrentEffect = true;
    queueMicrotask(() => {
      if (isCurrentEffect) void fetchProjects();
    });
    return () => {
      isCurrentEffect = false;
      requestVersion.current += 1;
      activeRead.current?.abort();
      activeRead.current = null;
    };
  }, [fetchProjects]);

  useEffect(() => {
    if (!canOpenCreate) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const opener = createOpenerRef.current;
    const dialog = createDialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ) ?? []);
    focusable()[0]?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        createCloseRef.current();
      } else if (event.key === "Tab") {
        const elements = focusable();
        if (elements.length === 0) return;
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      (previouslyFocused ?? opener)?.focus();
    };
  }, [canOpenCreate]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;

    setCreating(true);
    try {
      const res = await fetch(`${API_URL}/projects`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: newName.trim(),
          description: newDescription.trim() || undefined,
          teamId: newTeamId ? Number(newTeamId) : undefined,
        }),
      });

      if (!res.ok) {
        toast.error(await readApiError(res, "The project could not be created"));
        return;
      }
      const created = await res.json();
      setNewName("");
      setNewDescription("");
      setNewTeamId("");
      setIsCreateModalOpen(false);
      toast.success("Project created");
      router.push(`/projects/${created.id}`);
    } catch (err) {
      console.error("Failed to create project:", err);
      toast.error("The project could not be created");
    } finally {
      setCreating(false);
    }
  };

  const filteredProjects = projects.filter((p) =>
    (p.name || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
    (p.description || "").toLowerCase().includes(searchQuery.toLowerCase())
  );
  const visibleProjects = projectsWorkspaceId === workspaceId ? filteredProjects : [];
  const visibleTeams = teamsWorkspaceId === workspaceId ? teams : [];

  return (
    <div className="flex flex-col w-full h-full bg-[#FAFBFC] overflow-y-auto">
      <div className="flex shrink-0 flex-col border-b border-gray-200/80 bg-white px-3 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-gray-900">Projects</h1>
            <p className="text-[13px] text-gray-500 font-medium mt-1">
              Manage your active projects, track progress, and collaborate with your team.
            </p>
          </div>
          {can("projects:create") && (
            <button
              type="button"
              onClick={openCreateModal}
              className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 transition-colors cursor-pointer"
            >
              <Plus size={16} strokeWidth={2.5} />
              Create Project
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Search projects..."
              aria-label="Search projects"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-gray-200/80 bg-white py-1.5 pl-8 pr-3 text-sm text-gray-800 placeholder:text-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
            />
          </div>

          <div className="flex items-center gap-2">
            <div className="flex bg-gray-100 p-0.5 rounded-lg">
              <button
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
                aria-pressed={viewMode === "grid"}
                className={`p-1.5 rounded-md transition-colors ${viewMode === "grid" ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
              >
                <LayoutGrid size={14} />
              </button>
              <button
                onClick={() => setViewMode("list")}
                aria-label="List view"
                aria-pressed={viewMode === "list"}
                className={`p-1.5 rounded-md transition-colors ${viewMode === "list" ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
              >
                <List size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="px-3 py-4 sm:px-5">
        {loading ? (
          <div className="flex justify-center items-center py-20">
            <div className="h-7 w-7 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : loadError && visibleProjects.length === 0 ? (
          <ErrorState message={loadError} onRetry={fetchProjects} className="py-20" />
        ) : visibleProjects.length === 0 ? (
          <div className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-gray-200/80 bg-white p-5 text-center shadow-2xs">
            <div className="h-16 w-16 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-4">
              <FolderOpen size={32} />
            </div>
            <h3 className="text-base font-bold text-gray-900">No projects found</h3>
            <p className="text-sm text-gray-500 max-w-sm mt-1 mb-6">
              {searchQuery ? "No projects match your search query." : "Get started by creating your first workspace project to track tasks and progress."}
            </p>
            {can("projects:create") && (
              <button
              type="button"
              onClick={openCreateModal}
                className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 transition-colors cursor-pointer"
              >
                <Plus size={16} strokeWidth={2.5} />
                Create Project
              </button>
            )}
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {visibleProjects.map((project) => (
              <Link
                key={project.id}
                href={`/projects/${project.id}`}
                className="group flex flex-col rounded-xl border border-gray-200/80 bg-white p-5 hover:border-indigo-300 hover:shadow-md transition-all cursor-pointer"
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                    <FolderOpen size={20} strokeWidth={2.2} />
                  </div>
                </div>

                <h3 className="text-[15px] font-bold text-gray-900 leading-tight mb-1">{project.name}</h3>
                <p className="text-[12px] text-gray-500 line-clamp-2 min-h-[36px]">{project.description || "No description provided."}</p>

                <div className="mt-4 mb-4">
                  <div className="flex items-center justify-between text-[11px] font-semibold mb-1.5">
                    <span className="text-gray-500">Progress</span>
                    <span className="text-gray-900">{project.progress || 0}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        project.status === "completed" ? "bg-emerald-500" :
                        project.status === "at_risk" ? "bg-rose-500" :
                        "bg-indigo-600"
                      }`}
                      style={{ width: `${project.progress || 0}%` }}
                    />
                  </div>
                </div>

                <div className="mt-auto pt-4 border-t border-gray-100 flex items-center justify-between">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider ${
                    project.status === "completed" ? "bg-emerald-50 text-emerald-700" :
                    project.status === "at_risk" ? "bg-rose-50 text-rose-700" :
                    "bg-blue-50 text-blue-700"
                  }`}>
                    {projectStatusLabel(project.status)}
                  </span>
                  
                  <div className="flex items-center gap-1.5 text-gray-400">
                    <Clock size={12} />
                    <span className="text-[11px] font-medium text-gray-500">
                      {project.createdAt ? new Date(project.createdAt).toLocaleDateString() : ""}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-gray-200/80 bg-white overflow-hidden shadow-sm">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/80 border-b border-gray-200/80">
                  <th className="px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider">Project Name</th>
                  <th className="px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider">Status</th>
                  <th className="px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider">Progress</th>
                  <th className="px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider">Created</th>
                </tr>
              </thead>
              <tbody>
                {visibleProjects.map((project) => (
                  <tr
                    key={project.id}
                    className="border-b border-gray-100 hover:bg-gray-50/50 transition-colors last:border-0"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                          <FolderOpen size={16} strokeWidth={2.5} />
                        </div>
                        <div>
                          <Link href={`/projects/${project.id}`} className="text-[14px] font-bold text-gray-900 hover:text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600">{project.name}</Link>
                          <div className="text-[12px] text-gray-500">{project.description || "No description"}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider ${
                        project.status === "completed" ? "bg-emerald-50 text-emerald-700" :
                        project.status === "at_risk" ? "bg-rose-50 text-rose-700" :
                        "bg-blue-50 text-blue-700"
                      }`}>
                        {projectStatusLabel(project.status)}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 rounded-full bg-gray-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              project.status === "completed" ? "bg-emerald-500" :
                              project.status === "at_risk" ? "bg-rose-500" :
                              "bg-indigo-600"
                            }`}
                            style={{ width: `${project.progress || 0}%` }}
                          />
                        </div>
                        <span className="text-[12px] font-semibold text-gray-600">{project.progress || 0}%</span>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <span className="text-[13px] font-medium text-gray-600">
                        {project.createdAt ? new Date(project.createdAt).toLocaleDateString() : ""}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canOpenCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div ref={createDialogRef} role="dialog" aria-modal="true" aria-labelledby="create-project-dialog-title" tabIndex={-1} className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center p-5 border-b border-gray-100">
              <h2 id="create-project-dialog-title" className="text-lg font-bold text-gray-900">Create New Project</h2>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                aria-label="Close project form"
                className="p-1 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateProject} className="p-5 space-y-4">
              <div>
                <label htmlFor="project-name" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                  Project Name
                </label>
                <input
                  type="text"
                  id="project-name"
                  maxLength={255}
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Website Redesign"
                  className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-800 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                />
              </div>

              <div>
                <label htmlFor="project-description" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                  Description
                </label>
                <textarea
                  value={newDescription}
                  id="project-description"
                  maxLength={5000}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Briefly describe the project goals..."
                  rows={3}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-800 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                />
              </div>

              <div>
                <label htmlFor="project-team" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                  Assign Team (Optional)
                </label>
                <select
                  value={newTeamId}
                  id="project-team"
                  onChange={(e) => setNewTeamId(e.target.value ? Number(e.target.value) : "")}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all cursor-pointer"
                >
                  <option value="">No Team</option>
                  {visibleTeams.map(t => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || !newName.trim()}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl shadow-xs transition-colors"
                >
                  {creating ? "Creating..." : "Create Project"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
