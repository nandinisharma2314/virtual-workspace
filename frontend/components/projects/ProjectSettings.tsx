"use client";

import type { ProjectRecord } from "@/lib/projectRecords";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";
import { Loader2, AlertTriangle, Save } from "lucide-react";
import { PROJECT_STATUSES } from "./projectStatus";

export default function ProjectSettings({ project, onSaved }: { project: ProjectRecord; onSaved: () => void }) {
  const router = useRouter();
  const { can } = useWorkspace();
  const canEditProject = can("projects:edit");
  const canDeleteProject = can("projects:delete");

  const [name, setName] = useState(project.name || "");
  const [description, setDescription] = useState(project.description || "");
  const [status, setStatus] = useState(project.status || "active");
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.warning("Project name cannot be empty.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/projects/${project.id}`, {
        method: "PATCH",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ name: name.trim(), description: description.trim(), status }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "Failed to update project settings."));
        return;
      }
      toast.success("Project settings saved");
      onSaved();
    } catch {
      toast.error("Network error while updating project settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProject = () => {
    confirmDialog({
      title: "Delete project",
      message: `"${project.name}" will be deleted. Its tasks, files and documents are kept but no longer belong to a project.`,
      variant: "danger",
      confirmText: "Delete project",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/projects/${project.id}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (!res.ok) {
            toast.error(await readApiError(res, "Failed to delete project"));
            return;
          }
          toast.success("Project deleted");
          router.push("/projects");
        } catch {
          toast.error("Error deleting project");
        }
      },
    });
  };

  const inputClass =
    "w-full rounded-xl border border-gray-200/80 bg-white px-3 text-[13px] text-gray-800 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 shadow-2xs transition-all font-medium disabled:opacity-60";

  return (
    <div className="flex-1 min-h-0 p-3 sm:p-5 bg-[#FAFBFC] overflow-y-auto">
      <div className="max-w-2xl space-y-5">
        <form onSubmit={handleSave} className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs p-5 sm:p-8 space-y-5">
          <h3 className="text-[16px] font-black text-gray-900">General</h3>
          <div>
            <label htmlFor="project-name" className="block text-[12px] font-bold text-gray-700 mb-1.5">Project Name</label>
            <input
              id="project-name"
              type="text"
              maxLength={255}
              value={name}
              disabled={!canEditProject || saving}
              onChange={(e) => setName(e.target.value)}
              className={`${inputClass} h-10`}
            />
          </div>

          <div>
            <label htmlFor="project-description" className="block text-[12px] font-bold text-gray-700 mb-1.5">Description</label>
            <textarea
              id="project-description"
              rows={3}
              maxLength={5000}
              value={description}
              disabled={!canEditProject || saving}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe this project's purpose and scope..."
              className={`${inputClass} py-3 resize-none`}
            />
          </div>

          <div>
            <label htmlFor="project-status" className="block text-[12px] font-bold text-gray-700 mb-1.5">Status</label>
            <select
              id="project-status"
              value={status}
              disabled={!canEditProject || saving}
              onChange={(e) => setStatus(e.target.value)}
              className={`${inputClass} h-10`}
            >
              {PROJECT_STATUSES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>

          <p className="text-[12px] text-gray-500">
            Who can see this project: its members, and people whose role lets them see all projects.
          </p>

          {canEditProject ? (
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 text-[12.5px] font-extrabold shadow-2xs transition-all flex items-center gap-2 disabled:opacity-60"
            >
              {saving ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />}
              <span>{saving ? "Saving..." : "Save Changes"}</span>
            </button>
          ) : (
            <p className="text-[12px] font-semibold text-amber-700">Your role can view these settings but not change them.</p>
          )}
        </form>

        {canDeleteProject && (
          <div className="border border-rose-200 bg-rose-50/30 rounded-2xl p-5">
            <div className="flex items-start gap-3">
              <AlertTriangle className="text-rose-600 shrink-0 mt-0.5" size={18} />
              <div className="flex-1">
                <h4 className="text-[13px] font-bold text-rose-900">Delete Project</h4>
                <p className="text-[12px] text-rose-700 mt-1">
                  Removes the project and its member list. Tasks, files and documents are kept but unlinked from it.
                </p>
                <button
                  type="button"
                  onClick={handleDeleteProject}
                  className="mt-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1.5 text-[12px] font-bold transition-all"
                >
                  Delete this project
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
