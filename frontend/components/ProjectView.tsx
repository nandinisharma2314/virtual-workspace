"use client";

import type { ProjectRecord } from "@/lib/projectRecords";
import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useWorkspaceTaskChanges } from "@/lib/workspaceTaskChanges";
import ProjectHeader from "./projects/ProjectHeader";
import ProjectBoard from "./projects/ProjectBoard";
import ProjectDetailsPanel from "./projects/ProjectDetailsPanel";
import ProjectList from "./projects/ProjectList";
import ProjectTimeline from "./projects/ProjectTimeline";
import ProjectCalendar from "./projects/ProjectCalendar";
import ProjectFiles from "./projects/ProjectFiles";
import ProjectReports from "./projects/ProjectReports";
import ProjectSettings from "./projects/ProjectSettings";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";

function isProjectRecord(value: unknown): value is ProjectRecord {
  if (typeof value !== "object" || value === null || !("id" in value) || !("name" in value)) return false;
  if (!Number.isInteger(value.id) || typeof value.name !== "string") return false;
  if ("description" in value && value.description !== null && typeof value.description !== "string") return false;
  if ("status" in value && value.status !== null && typeof value.status !== "string") return false;
  if ("members" in value && (!Array.isArray(value.members) || !value.members.every((member) =>
    typeof member === "object" && member !== null &&
    "userId" in member && Number.isInteger(member.userId) &&
    "name" in member && typeof member.name === "string" &&
    "email" in member && typeof member.email === "string" &&
    "role" in member && typeof member.role === "string"
  ))) return false;
  return true;
}

export default function ProjectView({ projectId }: { projectId?: string }) {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;
  const [activeTab, setActiveTab] = useState("Board");
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
  const [projectWorkspaceId, setProjectWorkspaceId] = useState<number | null>(null);
  const [loading, setLoading] = useState(Boolean(projectId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);

  const loadProject = useCallback(async () => {
    const requestId = ++requestVersion.current;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    if (!projectId || !workspaceId) {
      setProject(null);
      setLoadedProjectId(null);
      setProjectWorkspaceId(null);
      setLoading(false);
      setLoadError(projectId ? "Select a workspace to view this project." : null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`${API_URL}/projects/${projectId}`, {
        headers: getAuthHeaders(),
        signal: controller.signal,
      });
      if (requestId !== requestVersion.current || controller.signal.aborted) return;
      if (!res.ok) {
        setLoadError(
          res.status === 404 || res.status === 403
            ? "This project doesn't exist or you don't have access to it."
            : await readApiError(res, "The project could not be loaded."),
        );
        return;
      }
      const data: unknown = await res.json();
      if (requestId !== requestVersion.current || controller.signal.aborted) return;
      if (!isProjectRecord(data) || String(data.id) !== projectId) {
        setLoadError("The project could not be loaded because the response was invalid.");
        return;
      }
      setProject(data as ProjectRecord);
      setLoadedProjectId(projectId);
      setProjectWorkspaceId(workspaceId);
    } catch {
      if (!controller.signal.aborted && requestId === requestVersion.current) {
        setLoadError("The project could not be loaded. Check your connection and try again.");
      }
    } finally {
      if (requestId === requestVersion.current && !controller.signal.aborted) setLoading(false);
    }
  }, [projectId, workspaceId]);

  useEffect(() => {
    void Promise.resolve().then(loadProject);
    return () => {
      requestVersion.current += 1;
      activeRequest.current?.abort();
    };
  }, [loadProject]);
  useWorkspaceTaskChanges(projectId && workspaceId ? workspaceId : undefined, loadProject);

  const projectMatchesContext = Boolean(project && loadedProjectId === projectId && projectWorkspaceId === workspaceId);

  if (!projectMatchesContext && loading) {
    return (
      <div className="flex-1 flex justify-center items-center h-full w-full bg-[#FAFBFC]">
        <div className="h-8 w-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (loadError || !projectMatchesContext || !project) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 h-full w-full bg-[#FAFBFC] p-6 text-center">
        <p role="alert" className="text-[15px] font-bold text-gray-800">{loadError || "Project not found."}</p>
        {loadError && <button type="button" onClick={() => void loadProject()} className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-[13px] font-bold text-gray-700 hover:bg-gray-50">Try again</button>}
        <Link href="/projects" className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-indigo-700">
          Back to projects
        </Link>
      </div>
    );
  }

  return (
    <div data-project-detail-view className="flex w-full h-full min-h-0 overflow-hidden bg-white">
      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden bg-[#FAFBFC]">
        <ProjectHeader activeTab={activeTab} setActiveTab={setActiveTab} project={project} onProjectChanged={loadProject} />
        {activeTab === "Board" && <ProjectBoard projectId={projectId} />}
        {activeTab === "List" && <ProjectList projectId={projectId} />}
        {activeTab === "Timeline" && <ProjectTimeline projectId={projectId} />}
        {activeTab === "Calendar" && <ProjectCalendar projectId={projectId} />}
        {activeTab === "Files" && <ProjectFiles projectId={Number(projectId)} />}
        {activeTab === "Reports" && <ProjectReports projectId={projectId} />}
        {activeTab === "Settings" && <ProjectSettings key={`${project.id}:${project.name}:${project.description ?? ""}:${project.status ?? ""}`} project={project} onSaved={loadProject} />}
      </div>

      <ProjectDetailsPanel projectId={projectId} project={project} />
    </div>
  );
}
