"use client";

import type { ProjectRecord } from "@/lib/projectRecords";
import { useState, useEffect } from "react";
import Avatar from "@/components/Avatar";
import { API_URL, getAuthHeaders } from "@/lib/apis";
import { FileRecord, formatFileSize, openFile } from "@/lib/files";
import { toast } from "@/lib/toast";
import { projectStatusLabel } from "./projectStatus";
import { Calendar, Flag, Users, CheckCircle2 } from "lucide-react";

export default function ProjectDetailsPanel({ projectId, project }: { projectId?: string; project?: ProjectRecord }) {
  const [recentFiles, setRecentFiles] = useState<FileRecord[]>([]);

  // The project's own files (not the whole workspace's).
  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    fetch(`${API_URL}/files?projectId=${encodeURIComponent(projectId)}&limit=5`, { headers: getAuthHeaders(), signal: controller.signal })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!controller.signal.aborted) setRecentFiles(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRecentFiles([]);
      });
    return () => controller.abort();
  }, [projectId]);

  const members: { userId: number; name: string; avatar?: string | null; role?: string }[] = project?.members ?? [];

  return (
    <aside className="hidden xl:flex w-[320px] shrink-0 bg-white flex-col h-full overflow-hidden border-l border-gray-200/80 text-[#111827] select-none">
      <div className="h-12 shrink-0 border-b border-gray-200/80 px-5 flex items-center bg-white">
        <h2 className="text-[13px] font-extrabold text-gray-900">Project details</h2>
      </div>

      <div className="flex-1 min-h-0 px-4 py-3 flex flex-col overflow-y-auto gap-4">
        <div className="space-y-2.5 px-0.5">
          <div className="flex items-center gap-2.5 text-[12.5px]">
            <Flag size={15} className="text-gray-600 shrink-0" strokeWidth={2.2} />
            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-50 text-blue-700">
              {projectStatusLabel(project?.status)}
            </span>
          </div>
          {typeof project?.progress === "number" && (
            <div className="flex items-center gap-2.5 text-[12.5px]">
              <CheckCircle2 size={15} className="text-gray-600 shrink-0" strokeWidth={2.2} />
              <div className="flex-1">
                <div className="flex justify-between text-[11.5px] font-semibold text-gray-600">
                  <span>{project.completedTasks ?? 0} of {project.totalTasks ?? 0} tasks done</span>
                  <span>{project.progress}%</span>
                </div>
                <div className="mt-1 h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: `${project.progress}%` }} />
                </div>
              </div>
            </div>
          )}
          {project?.createdAt && (
            <div className="flex items-center gap-2.5 text-[12.5px]">
              <Calendar size={15} className="text-gray-600 shrink-0" strokeWidth={2.2} />
              <span className="text-gray-500 text-[11px] font-medium">Created</span>
              <span className="text-[12px] font-bold">{new Date(project.createdAt).toLocaleDateString()}</span>
            </div>
          )}
        </div>

        <div className="h-px bg-gray-100 w-full shrink-0" />

        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-[12.5px] font-extrabold text-gray-900">
            <Users size={14} className="text-gray-600" /> Members ({members.length})
          </h3>
          {members.length === 0 ? (
            <p className="text-xs text-gray-600">No members assigned yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {members.slice(0, 8).map((m) => (
                <li key={m.userId} className="flex items-center gap-2">
                  <Avatar name={m.name} avatar={m.avatar ?? undefined} size={22} />
                  <span className="flex-1 truncate text-[12px] font-semibold text-gray-800">{m.name}</span>
                  {m.role && <span className="text-[10.5px] font-semibold text-gray-600 capitalize">{m.role}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="h-px bg-gray-100 w-full shrink-0" />

        <div>
          <h3 className="text-[12.5px] font-extrabold text-gray-900 mb-2">Recent files</h3>
          {recentFiles.length > 0 ? (
            <div className="space-y-1.5">
              {recentFiles.map((rf) => (
                <button
                  key={rf.id}
                  onClick={async () => {
                    const failure = await openFile(rf.id);
                    if (failure) toast.error(failure);
                  }}
                  className="w-full text-left flex items-center gap-2.5 p-1 rounded-xl hover:bg-gray-50/80 transition-colors"
                >
                  <div className="h-7 w-7 rounded-lg bg-gray-700 text-white flex items-center justify-center text-[9px] font-black shrink-0 uppercase">
                    {(rf.name.split(".").pop() || "file").slice(0, 4)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="block text-[12px] font-extrabold text-gray-900 truncate leading-tight">{rf.name}</span>
                    <span className="block text-[11px] text-gray-600 font-medium truncate mt-0.5">
                      {formatFileSize(rf.size)} · {new Date(rf.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-600">No files uploaded to this project yet.</p>
          )}
        </div>
      </div>
    </aside>
  );
}
