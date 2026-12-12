"use client";

import type { ProjectRecord } from "@/lib/projectRecords";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Avatar from "@/components/Avatar";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";
import { UserPlus, X, Trash2, Users } from "lucide-react";
import { projectStatusBadge, projectStatusLabel } from "./projectStatus";

export default function ProjectHeader({
  activeTab,
  setActiveTab,
  project,
  onProjectChanged,
}: {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  project: ProjectRecord;
  onProjectChanged: () => void;
}) {
  const { currentWorkspace, can } = useWorkspace();
  const projectId = String(project.id);

  // Assign Members Modal state
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [workspaceMembers, setWorkspaceMembers] = useState<{ userId: number; name: string; email: string; avatar?: string | null; roleName?: string; customRoleLabel?: string }[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number | "">("");
  const [selectedRole, setSelectedRole] = useState("Contributor");
  const [isAssigning, setIsAssigning] = useState(false);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [membersAttempt, setMembersAttempt] = useState(0);
  const teamDialogRef = useRef<HTMLDivElement>(null);
  const memberSelectRef = useRef<HTMLSelectElement>(null);
  const assignButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isAssignModalOpen) return;
    const opener = assignButtonRef.current;
    memberSelectRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [isAssignModalOpen]);

  const handleTeamDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setIsAssignModalOpen(false);
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const controls = dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };

  // Load workspace members when assign modal opens
  useEffect(() => {
    if (!isAssignModalOpen || !currentWorkspace?.id) return;
    const controller = new AbortController();
    const loadMembers = async () => {
      setMembersLoading(true);
      setMembersError(null);
      setWorkspaceMembers([]);
      try {
        const res = await fetch(`${API_URL}/workspaces/${currentWorkspace.id}/members`, {
          headers: getAuthHeaders(),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(await readApiError(res, "Workspace members could not be loaded."));
        const data: unknown = await res.json();
        if (!Array.isArray(data) || !data.every((member) =>
          typeof member === "object" && member !== null &&
          "userId" in member && typeof member.userId === "number" &&
          "name" in member && typeof member.name === "string" &&
          "email" in member && typeof member.email === "string"
        )) throw new Error("Workspace members could not be loaded because the response was invalid.");
        if (!controller.signal.aborted) setWorkspaceMembers(data);
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setWorkspaceMembers([]);
          setMembersError(error instanceof Error ? error.message : "Workspace members could not be loaded.");
        }
      } finally {
        if (!controller.signal.aborted) setMembersLoading(false);
      }
    };
    void Promise.resolve().then(loadMembers);
    return () => controller.abort();
  }, [isAssignModalOpen, currentWorkspace?.id, membersAttempt]);

  const projectName = project.name || `Project #${projectId}`;
  const projectDesc = project.description || "";
  const assignedMembers = project.members || [];

  // Handle assigning a member to the project
  const handleAssignMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !selectedUserId) return;

    setIsAssigning(true);
    try {
      const res = await fetch(`${API_URL}/projects/${projectId}/members`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          userId: Number(selectedUserId),
          role: selectedRole,
        }),
      });

      if (res.ok) {
        toast.success("Member assigned to project");
        setSelectedUserId("");
        onProjectChanged();
      } else {
        toast.error(await readApiError(res, "Failed to assign member"));
      }
    } catch {
      toast.error("Error assigning member");
    } finally {
      setIsAssigning(false);
    }
  };

  // Handle removing a member from the project
  const handleRemoveMember = (userId: number, memberName: string) => {
    confirmDialog({
      title: "Remove member",
      message: `Remove ${memberName} from this project?`,
      variant: "danger",
      confirmText: "Remove",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/projects/${projectId}/members/${userId}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (res.ok) {
            toast.success("Member removed from project");
            onProjectChanged();
          } else {
            toast.error(await readApiError(res, "Failed to remove member"));
          }
        } catch {
          toast.error("Error removing member");
        }
      },
    });
  };

  const tabs = [
    "Board",
    "List",
    "Timeline",
    "Calendar",
    "Files",
    ...(can("reports:view") ? ["Reports"] : []),
    ...(can("projects:edit") || can("projects:delete") ? ["Settings"] : []),
  ];

  return (
    <div className="shrink-0 border-b border-gray-200/80 bg-white flex flex-col select-none">
      {/* Top Main Section */}
      <div className="px-5 pt-3 pb-1 flex flex-col justify-between">
        {/* Breadcrumb */}
        <div className="flex items-center gap-1 text-[11.5px] font-semibold text-gray-600 mb-1">
          <Link href="/projects" className="hover:text-gray-700 hover:underline">Projects</Link>
          <span>&gt;</span>
          <span className="text-gray-600 font-bold">{projectName}</span>
        </div>

        {/* Title and Right Actions Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[20px] sm:text-[22px] font-black text-gray-900 tracking-tight leading-tight truncate">
              {projectName}
            </h1>
            <span className={`shrink-0 font-black text-[11px] px-2.5 py-0.5 rounded-lg border uppercase tracking-wide ml-1 ${projectStatusBadge(project.status)}`}>
              {projectStatusLabel(project.status)}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Real Assigned Members Avatars */}
            <div className="flex items-center -space-x-1.5 overflow-hidden">
              {assignedMembers.length > 0 ? (
                <>
                  {assignedMembers.slice(0, 5).map((m) => (
                    <span key={m.userId} title={`${m.name} (${m.role})`}>
                      <Avatar name={m.name} avatar={m.avatar ?? undefined} size={26} ring />
                    </span>
                  ))}
                  {assignedMembers.length > 5 && (
                    <span className="flex h-[26px] items-center justify-center rounded-full bg-gray-100 px-2 text-[11px] font-black text-gray-700 ring-2 ring-white shadow-2xs">
                      +{assignedMembers.length - 5}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-[11px] text-gray-600 font-medium italic">
                  No members assigned
                </span>
              )}
            </div>

            {/* Share / Assign Button */}
            {can("projects:assign") && (
              <button
                ref={assignButtonRef}
                type="button"
                onClick={() => setIsAssignModalOpen(true)}
                aria-label="Assign team members to this project"
                className="flex items-center gap-1.5 rounded-xl border border-gray-200/90 bg-white hover:bg-gray-50 text-gray-800 px-3.5 py-1.5 text-xs font-extrabold shadow-2xs transition-all ml-1 cursor-pointer"
              >
                <UserPlus size={14} strokeWidth={2.3} />
                <span>Assign Team</span>
              </button>
            )}
          </div>
        </div>

        {/* Subtitle */}
        {projectDesc && (
          <p className="text-[12px] text-gray-500 font-medium mt-1">{projectDesc}</p>
        )}

        {/* Tabs Row */}
        <div aria-label="Project views" className="flex items-center gap-6 mt-3 -mb-px overflow-x-auto [scrollbar-width:none]">
          {tabs.map((tab) => {
            const isActive = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveTab(tab)}
                className={`pb-2 text-[13px] font-bold border-b-2 transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "border-[#2563EB] text-[#2563EB] font-extrabold"
                    : "border-transparent text-gray-500 hover:text-gray-800"
                }`}
              >
                {tab}
              </button>
            );
          })}
        </div>
      </div>

      {/* ASSIGN PROJECT MEMBERS MODAL */}
      {isAssignModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div ref={teamDialogRef} role="dialog" aria-modal="true" aria-labelledby="project-team-dialog-title" tabIndex={-1} onKeyDown={handleTeamDialogKeyDown} className="w-full max-w-lg rounded-3xl bg-white p-6 md:p-7 shadow-2xl animate-in fade-in zoom-in-95 duration-200 border border-gray-100">
            <div className="flex items-center justify-between pb-3.5 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Users size={18} />
                </span>
                <div>
                  <h3 id="project-team-dialog-title" className="text-base font-black text-gray-900 tracking-tight">
                    Project Team & Assignments
                  </h3>
                  <p className="text-xs text-gray-500 font-medium">
                    Assign workspace managers, supervisors, and employees
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close project team dialog"
                onClick={() => setIsAssignModalOpen(false)}
                className="p-1.5 text-gray-600 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Form to Assign New Member */}
            <form onSubmit={handleAssignMember} className="mt-4 p-4 rounded-2xl bg-indigo-50/40 border border-indigo-100/70 space-y-3">
              <div className="text-xs font-bold text-indigo-950">Add Member to Project:</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="project-team-member" className="block text-[11px] font-bold text-gray-600 mb-1">
                    Select Member
                  </label>
                  <select
                    ref={memberSelectRef}
                    id="project-team-member"
                    required
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(Number(e.target.value))}
                    className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer shadow-2xs"
                  >
                    <option value="" disabled>
                      Choose workspace member...
                    </option>
                    {workspaceMembers
                      .filter((wm) => !assignedMembers.some((am) => am.userId === wm.userId))
                      .map((wm) => (
                        <option key={wm.userId} value={wm.userId}>
                          {wm.name} ({wm.customRoleLabel || wm.roleName || "Member"})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="project-team-role" className="block text-[11px] font-bold text-gray-600 mb-1">
                    Project Role
                  </label>
                  <select
                    id="project-team-role"
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer shadow-2xs"
                  >
                    <option value="Manager">Project Manager</option>
                    <option value="Supervisor">Supervisor</option>
                    <option value="Lead Developer">Lead Developer</option>
                    <option value="Developer">Developer</option>
                    <option value="Designer">Designer</option>
                    <option value="QA Engineer">QA Engineer</option>
                    <option value="Contributor">Contributor</option>
                  </select>
                </div>
              </div>

              {membersLoading && <p role="status" className="text-xs text-gray-500">Loading workspace members…</p>}
              {membersError && (
                <div className="flex items-center justify-between gap-3" role="alert">
                  <p className="text-xs text-rose-700">{membersError}</p>
                  <button type="button" className="text-xs font-bold text-indigo-700 underline" onClick={() => setMembersAttempt((attempt) => attempt + 1)}>Retry</button>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={isAssigning || membersLoading || Boolean(membersError) || !selectedUserId}
                  className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isAssigning ? "Assigning..." : "Assign to Project"}
                </button>
              </div>
            </form>

            {/* Currently Assigned List */}
            <div className="mt-5">
              <div className="text-xs font-black uppercase tracking-wider text-gray-600 mb-2">
                Currently Assigned ({assignedMembers.length})
              </div>

              {assignedMembers.length === 0 ? (
                <div className="p-4 text-center text-xs text-gray-600 italic bg-gray-50 rounded-xl">
                  No members are currently assigned to this project.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                  {assignedMembers.map((m) => (
                    <div
                      key={m.userId}
                      className="flex items-center justify-between rounded-xl border border-gray-100 bg-white p-2.5 hover:bg-gray-50/80 transition-colors"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 text-xs font-bold">
                          {m.name ? m.name[0].toUpperCase() : "U"}
                        </div>
                        <div>
                          <div className="text-xs font-bold text-gray-900">{m.name}</div>
                          <div className="text-[10px] text-gray-600">{m.email}</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-indigo-50 border border-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                          {m.role || "Member"}
                        </span>
                        <button
                          onClick={() => handleRemoveMember(m.userId, m.name)}
                          className="p-1 text-gray-600 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                          title="Remove from project"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
