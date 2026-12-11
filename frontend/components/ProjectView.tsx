"use client";

import type { ProjectRecord } from "@/lib/projectRecords";
import { useState, useEffect, useCallback } from "react";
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

export default function ProjectView({ projectId }: { projectId?: string }) {
  const { currentWorkspace } = useWorkspace();
  const [activeTab, setActiveTab] = useState("Board");
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [loading, setLoading] = useState(Boolean(projectId));
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadProject = useCallback(async () => {
    if (!projectId) return;
    return fetch(`${API_URL}/projects/${projectId}`, { headers: getAuthHeaders() })
      .then(async (res) => {
        if (!res.ok) {
          setLoadError(
            res.status === 404 || res.status === 403
              ? "This project doesn't exist or you don't have access to it."
              : await readApiError(res, "The project could not be loaded."),
          );
          return;
        }
        setProject(await res.json());
        setLoadError(null);
      })
      .catch(() => {
        setLoadError("The project could not be loaded. Check your connection and try again.");
      })
      .finally(() => {
        setLoading(false);
      });
  }, [projectId]);

  useEffect(() => {
    loadProject();
  }, [loadProject]);
  useWorkspaceTaskChanges(projectId ? currentWorkspace?.id : undefined, loadProject);

  if (loading) {
    return (
      <div className="flex-1 flex justify-center items-center h-full w-full bg-[#FAFBFC]">
        <div className="h-8 w-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (loadError || !project) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 h-full w-full bg-[#FAFBFC] p-6 text-center">
        <p className="text-[15px] font-bold text-gray-800">{loadError || "Project not found."}</p>
        <Link href="/projects" className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-indigo-700">
          Back to projects
        </Link>
      </div>
    );
  }

  return (
    <div className="flex w-full h-full min-h-0 overflow-hidden bg-white">
      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden bg-[#FAFBFC]">
        <ProjectHeader activeTab={activeTab} setActiveTab={setActiveTab} project={project} onProjectChanged={loadProject} />
        {activeTab === "Board" && <ProjectBoard projectId={projectId} />}
        {activeTab === "List" && <ProjectList projectId={projectId} />}
        {activeTab === "Timeline" && <ProjectTimeline projectId={projectId} />}
        {activeTab === "Calendar" && <ProjectCalendar projectId={projectId} />}
        {activeTab === "Files" && <ProjectFiles projectId={Number(projectId)} />}
        {activeTab === "Reports" && <ProjectReports projectId={projectId} />}
        {activeTab === "Settings" && <ProjectSettings project={project} onSaved={loadProject} />}
      </div>

      <ProjectDetailsPanel projectId={projectId} project={project} />
    </div>
  );
}
