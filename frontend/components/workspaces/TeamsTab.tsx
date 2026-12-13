"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Avatar from "@/components/Avatar";
import { API_URL, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { toast, confirmDialog } from "@/lib/toast";
import { Plus, Trash2, Edit3, X, UserPlus } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";

interface TeamMember {
  userId: number;
  name: string;
  email: string;
  avatar?: string | null;
  role?: string | null;
}

interface Team {
  id: number;
  name: string;
  description: string | null;
  workspaceId: number;
  leadId: number | null;
  managerId: number | null;
  createdAt: string;
  members: TeamMember[];
  memberCount: number;
}

interface WorkspaceMember {
  userId: number;
  name: string;
  email: string;
  roleName?: string | null;
  customRoleLabel?: string | null;
}

function isTeam(value: unknown): value is Team {
  return typeof value === "object" && value !== null &&
    "id" in value && typeof value.id === "number" &&
    "name" in value && typeof value.name === "string" &&
    "members" in value && Array.isArray(value.members);
}

export default function TeamsTab({ members }: { members: WorkspaceMember[] }) {
  const { currentWorkspace, can } = useWorkspace();
  const workspaceId = currentWorkspace?.id;
  const currentUserId = decodeToken(getAuthToken())?.sub ?? null;
  const isAdminOrOwner =
    Boolean(currentWorkspace?.isOwner) ||
    currentWorkspace?.currentMember?.roleName === "Admin";
  const canManageTeams = can("teams:manage");
  const canManageTeamRecord = (team: Team) =>
    canManageTeams && (isAdminOrOwner || (currentUserId !== null && team.managerId === currentUserId));
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<number | null>(null);
  const loadController = useRef<AbortController | null>(null);
  const stateWorkspaceId = useRef(workspaceId);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const teamModalRef = useRef<HTMLDivElement>(null);
  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [leadId, setLeadId] = useState<number | "">("");
  const [managerId, setManagerId] = useState<number | "">("");
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [memberToAdd, setMemberToAdd] = useState<number | "">("");

  useEffect(() => {
    if (!isModalOpen) return;
    const modal = teamModalRef.current;
    if (!modal) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableElements = () => Array.from(
      modal.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((element) => !element.hidden && element.getAttribute("aria-hidden") !== "true");
    focusableElements()[0]?.focus();

    const handleModalKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsModalOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusableElements();
      const first = elements[0];
      const last = elements.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    modal.addEventListener("keydown", handleModalKeyDown);
    return () => {
      modal.removeEventListener("keydown", handleModalKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [isModalOpen]);

  const loadTeams = useCallback(async () => {
    loadController.current?.abort();
    if (!workspaceId) {
      setLoading(false);
      setLoadedWorkspaceId(null);
      setLoadError(false);
      return;
    }
    const requestedWorkspaceId = workspaceId;
    const controller = new AbortController();
    loadController.current = controller;
    if (stateWorkspaceId.current !== requestedWorkspaceId) {
      stateWorkspaceId.current = requestedWorkspaceId;
      setIsModalOpen(false);
      setEditingTeam(null);
      setName("");
      setDescription("");
      setLeadId("");
      setManagerId("");
      setSelectedEmployeeIds([]);
      setMemberToAdd("");
    }
    setLoading(true);
    setLoadedWorkspaceId(null);
    setLoadError(false);
    try {
      const res = await fetch(`${API_URL}/teams`, {
        headers: getAuthHeaders({ "x-workspace-id": String(requestedWorkspaceId) }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(await readApiError(res, "Failed to load teams"));
      const data: unknown = await res.json();
      if (!Array.isArray(data) || !data.every(isTeam)) {
        throw new Error("The teams response was invalid");
      }
      if (controller.signal.aborted) return;
      setTeams(data);
      setEditingTeam((prev) => (prev ? data.find((team) => team.id === prev.id) ?? null : prev));
      setLoadedWorkspaceId(requestedWorkspaceId);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("Failed to load teams:", error);
      setLoadError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
      if (loadController.current === controller) loadController.current = null;
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadTeams(), 0);
    return () => {
      window.clearTimeout(timer);
      loadController.current?.abort();
    };
  }, [loadTeams]);

  const handleOpenModal = (team?: Team) => {
    if (!canManageTeams) return;
    if (team && !canManageTeamRecord(team)) return;
    setEditingTeam(team ?? null);
    setName(team?.name ?? "");
    setDescription(team?.description ?? "");
    setLeadId(team?.leadId ?? "");
    setManagerId(team ? (team.managerId ?? "") : (isAdminOrOwner ? "" : (currentUserId ?? "")));
    setSelectedEmployeeIds([]);
    setMemberToAdd("");
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !name.trim() || !canManageTeams) return;

    setIsSubmitting(true);
    try {
      const res = await fetch(editingTeam ? `${API_URL}/teams/${editingTeam.id}` : `${API_URL}/teams`, {
        method: editingTeam ? "PATCH" : "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: name.trim(),
          // An empty description clears it when editing.
          description: description.trim(),
          leadId: leadId ? Number(leadId) : null,
          managerId: managerId ? Number(managerId) : null,
        }),
      });

      if (!res.ok) {
        toast.error(await readApiError(res, "Failed to save team"));
        return;
      }
      const savedTeam: Team = await res.json();
      if (!editingTeam && selectedEmployeeIds.length > 0 && savedTeam?.id) {
        await Promise.all(
          selectedEmployeeIds.map((empId) =>
            fetch(`${API_URL}/teams/${savedTeam.id}/members`, {
              method: "POST",
              headers: getAuthHeaders({ "Content-Type": "application/json" }),
              body: JSON.stringify({ userId: empId }),
            }),
          ),
        );
      }
      toast.success(editingTeam ? "Team updated" : "Team created");
      setIsModalOpen(false);
      loadTeams();
    } catch {
      toast.error("Error saving team");
    } finally {
      setIsSubmitting(false);
    }
  };

  const addMember = async () => {
    if (!editingTeam || !memberToAdd) return;
    const res = await fetch(`${API_URL}/teams/${editingTeam.id}/members`, {
      method: "POST",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ userId: Number(memberToAdd) }),
    });
    if (!res.ok) {
      toast.error(await readApiError(res, "Couldn't add the member"));
      return;
    }
    setMemberToAdd("");
    loadTeams();
  };

  const removeMember = async (userId: number) => {
    if (!editingTeam) return;
    const res = await fetch(`${API_URL}/teams/${editingTeam.id}/members/${userId}`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      toast.error(await readApiError(res, "Couldn't remove the member"));
      return;
    }
    loadTeams();
  };

  const handleDelete = (team: Team) => {
    if (!canManageTeams) return;
    confirmDialog({
      title: "Delete team",
      message: `"${team.name}" will be deleted. Its projects, channels and meetings are kept.`,
      variant: "danger",
      confirmText: "Delete team",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/teams/${team.id}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (res.ok) {
            toast.success("Team deleted");
            loadTeams();
          } else {
            toast.error(await readApiError(res, "Failed to delete team"));
          }
        } catch {
          toast.error("Error deleting team");
        }
      },
    });
  };

  if (loading || loadedWorkspaceId !== workspaceId) {
    return <div role="status" className="p-8 text-center text-gray-500">Loading teams...</div>;
  }
  if (loadError) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center" role="alert">
        <p className="text-sm text-rose-700">Teams could not be loaded.</p>
        <button type="button" onClick={() => void loadTeams()} className="mt-3 rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">Retry</button>
      </div>
    );
  }

  const fieldClass =
    "w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100";
  const roleLabel = (m?: WorkspaceMember) => (m?.roleName ? ` (${m.roleName})` : "");
  const isEmployeeRole = (roleName?: string | null) =>
    !roleName ||
    (roleName !== "Admin" && roleName !== "Manager" && roleName !== "Team Lead");
  const managerCandidates = members.filter(
    (m) => m.roleName === "Manager" || (managerId !== "" && m.userId === managerId),
  );
  const leadCandidates = members.filter(
    (m) => m.roleName === "Team Lead" || (leadId !== "" && m.userId === leadId),
  );
  const employeeMembers = members.filter((m) => isEmployeeRole(m.roleName));
  const nonMembers = editingTeam
    ? employeeMembers.filter((m) => !editingTeam.members.some((tm) => tm.userId === m.userId))
    : employeeMembers.filter((m) => !selectedEmployeeIds.includes(m.userId));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-gray-200/80 shadow-2xs">
        <div>
          <h2 className="text-base font-black text-gray-900 tracking-tight">Teams Management</h2>
          <p className="text-xs text-gray-500 font-medium mt-0.5">
            Assign a Reporting Manager, choose a Team Lead under them, and group employees under each Team Lead.
          </p>
        </div>
        {canManageTeams && (
          <button
            onClick={() => handleOpenModal()}
            className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 transition-all cursor-pointer"
          >
            <Plus size={15} />
            <span>Create Team</span>
          </button>
        )}
      </div>

      {teams.length === 0 && <p className="text-center text-sm text-gray-500 py-8">No teams yet.</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {teams.map((team) => {
          const lead = members.find((m) => m.userId === team.leadId);
          const manager = members.find((m) => m.userId === team.managerId);

          return (
            <div
              key={team.id}
              className="group relative flex flex-col justify-between rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:shadow-md hover:border-indigo-200 transition-all duration-200"
            >
              <div>
                <h3 className="text-base font-extrabold text-gray-900">{team.name}</h3>
                <p className="mt-1 text-xs text-gray-500 font-medium leading-relaxed min-h-[36px]">{team.description || "No description provided."}</p>

                <div className="mt-4 pt-3 border-t border-gray-100 flex flex-col gap-2">
                  <div className="flex justify-between items-center text-xs gap-2">
                    <span className="text-gray-400 font-bold">Reporting Manager:</span>
                    <span className="font-semibold text-gray-800 truncate">
                      {manager ? `${manager.name}${roleLabel(manager)}` : "Unassigned"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs gap-2">
                    <span className="text-gray-400 font-bold">Team Lead:</span>
                    <span className="font-semibold text-indigo-700 truncate">
                      {lead ? `${lead.name}${roleLabel(lead)}` : "Unassigned"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-gray-400 font-bold">Team Members:</span>
                    <span className="flex items-center -space-x-1.5">
                      {team.members.slice(0, 5).map((m) => (
                        <span key={m.userId} title={m.name}>
                          <Avatar name={m.name} avatar={m.avatar ?? undefined} size={22} ring />
                        </span>
                      ))}
                      {team.memberCount === 0 && <span className="font-semibold text-gray-800">None yet</span>}
                      {team.memberCount > 5 && <span className="pl-2.5 font-bold text-gray-500">+{team.memberCount - 5}</span>}
                    </span>
                  </div>
                </div>
              </div>

              {canManageTeamRecord(team) ? (
                <div className="mt-5 pt-3 border-t border-gray-100 flex items-center justify-between">
                  <button
                    onClick={() => handleOpenModal(team)}
                    className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors cursor-pointer"
                  >
                    <Edit3 size={13} />
                    <span>Edit Team</span>
                  </button>
                  <button
                    onClick={() => handleDelete(team)}
                    className="flex items-center gap-1 text-xs font-bold text-rose-500 hover:text-rose-700 transition-colors cursor-pointer p-1 rounded-lg hover:bg-rose-50"
                    title="Delete team"
                    aria-label={`Delete ${team.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
          <div ref={teamModalRef} role="dialog" aria-modal="true" aria-labelledby="team-dialog-title" tabIndex={-1} className="bg-white rounded-3xl shadow-2xl w-full max-w-md max-h-[92vh] overflow-hidden flex flex-col">
            <div className="bg-gray-50 px-6 py-5 border-b border-gray-100 flex justify-between items-center shrink-0">
              <h3 id="team-dialog-title" className="text-lg font-black text-gray-900">{editingTeam ? "Edit Team" : "Create Team"}</h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 bg-gray-100 hover:bg-gray-200 p-1.5 rounded-full transition-colors cursor-pointer"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 overflow-y-auto">
              <div className="space-y-4">
                <div>
                  <label htmlFor="team-name" className="block text-xs font-bold text-gray-700 mb-1">Team Name *</label>
                  <input id="team-name" type="text" required maxLength={255} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} placeholder="e.g. Frontend Engineering" />
                </div>
                <div>
                  <label htmlFor="team-description" className="block text-xs font-bold text-gray-700 mb-1">Description</label>
                  <input id="team-description" type="text" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className={fieldClass} placeholder="Short description" />
                </div>
                <div>
                  <label htmlFor="team-manager" className="block text-xs font-bold text-gray-700 mb-1">Reporting Manager</label>
                  <select
                    id="team-manager"
                    value={managerId}
                    disabled={!isAdminOrOwner}
                    onChange={(e) => setManagerId(e.target.value ? Number(e.target.value) : "")}
                    className={`${fieldClass} cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed`}
                  >
                    <option value="">Unassigned</option>
                    {managerCandidates.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name} — {m.roleName || "Manager"}
                      </option>
                    ))}
                  </select>
                  {!isAdminOrOwner ? (
                    <p className="mt-1 text-[11px] text-gray-400">Assigned to you as the Reporting Manager.</p>
                  ) : managerCandidates.length === 0 ? (
                    <p className="mt-1 text-[11px] text-amber-600">No members with the Manager role yet.</p>
                  ) : null}
                </div>
                <div>
                  <label htmlFor="team-lead" className="block text-xs font-bold text-gray-700 mb-1">Team Lead</label>
                  <select id="team-lead" value={leadId} onChange={(e) => setLeadId(e.target.value ? Number(e.target.value) : "")} className={`${fieldClass} cursor-pointer`}>
                    <option value="">Unassigned</option>
                    {leadCandidates.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name} — {m.roleName || "Team Lead"}
                      </option>
                    ))}
                  </select>
                  {leadCandidates.length === 0 ? (
                    <p className="mt-1 text-[11px] text-amber-600">No members with the Team Lead role yet.</p>
                  ) : (
                    <p className="mt-1 text-[11px] text-gray-400">Works under the Reporting Manager and leads the employees below.</p>
                  )}
                </div>

                {editingTeam ? (
                  <div className="pt-2 border-t border-gray-100">
                    <span className="block text-xs font-bold text-gray-700 mb-2">Employees ({editingTeam.memberCount})</span>
                    <ul className="space-y-1.5 mb-3 max-h-40 overflow-y-auto">
                      {editingTeam.members.map((m) => {
                        const wsMember = members.find((wm) => wm.userId === m.userId);
                        return (
                          <li key={m.userId} className="flex items-center gap-2">
                            <Avatar name={m.name} avatar={m.avatar ?? undefined} size={22} />
                            <span className="flex-1 truncate text-[13px] font-semibold text-gray-800">
                              {m.name}
                              {wsMember?.roleName ? (
                                <span className="ml-1.5 text-[11px] font-medium text-gray-400">({wsMember.roleName})</span>
                              ) : null}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeMember(m.userId)}
                              className="p-1 text-gray-400 hover:text-rose-600 rounded-md hover:bg-rose-50"
                              aria-label={`Remove ${m.name} from the team`}
                            >
                              <X size={13} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {nonMembers.length > 0 ? (
                      <div className="flex gap-2">
                        <select
                          value={memberToAdd}
                          onChange={(e) => setMemberToAdd(e.target.value ? Number(e.target.value) : "")}
                          className={`${fieldClass} py-2 cursor-pointer`}
                          aria-label="Employees"
                        >
                          <option value="">Select an employee…</option>
                          {nonMembers.map((m) => (
                            <option key={m.userId} value={m.userId}>
                              {m.name} — {m.roleName || "Normal Employee"}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={addMember}
                          disabled={!memberToAdd}
                          className="shrink-0 flex items-center gap-1 rounded-xl bg-indigo-50 px-3 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                        >
                          <UserPlus size={14} /> Add
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-gray-400">No unassigned employees available.</p>
                    )}
                  </div>
                ) : (
                  <div>
                    <label htmlFor="team-employees" className="block text-xs font-bold text-gray-700 mb-1">Employees</label>
                    {selectedEmployeeIds.length > 0 && (
                      <ul className="space-y-1.5 mb-2 max-h-32 overflow-y-auto">
                        {selectedEmployeeIds.map((empId) => {
                          const emp = employeeMembers.find((m) => m.userId === empId);
                          if (!emp) return null;
                          return (
                            <li key={emp.userId} className="flex items-center gap-2 rounded-lg bg-gray-50 px-2.5 py-1.5">
                              <span className="flex-1 truncate text-xs font-semibold text-gray-800">{emp.name}</span>
                              <button
                                type="button"
                                onClick={() => setSelectedEmployeeIds((prev) => prev.filter((id) => id !== empId))}
                                className="p-0.5 text-gray-400 hover:text-rose-600"
                                aria-label={`Remove ${emp.name}`}
                              >
                                <X size={13} />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <select
                      id="team-employees"
                      value=""
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        if (id && !selectedEmployeeIds.includes(id)) {
                          setSelectedEmployeeIds((prev) => [...prev, id]);
                        }
                      }}
                      className={`${fieldClass} cursor-pointer`}
                    >
                      <option value="">
                        {nonMembers.length > 0 ? "Select employees…" : "No employees available"}
                      </option>
                      {nonMembers.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name} — {m.roleName || "Normal Employee"}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <div className="mt-8 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-5 py-2.5 text-sm font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !name.trim()}
                  className="px-5 py-2.5 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl transition-all shadow-md hover:shadow-lg cursor-pointer"
                >
                  {isSubmitting ? "Saving..." : "Save Team"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
