"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { Search, Plus, MoreVertical, Mail, User, Edit2, Trash2, X, Copy, Check } from "lucide-react";
import Avatar from "@/components/Avatar";
import { API_URL, NETWORK_ERROR_MESSAGE, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";
import ErrorState from "@/components/ErrorState";

type Member = {
  id: number;
  name: string;
  email: string;
  avatar?: string | null;
  department?: string | null;
  status: "active" | "suspended" | string;
  roleId?: number | null;
  roleName?: string | null;
  customRoleLabel?: string | null;
  permissions?: string[];
};

type Role = {
  id: number;
  name: string;
  description?: string | null;
  permissions?: string[];
};

type TeamSummary = {
  id: number;
  name: string;
  leadId: number | null;
  managerId: number | null;
  members: { userId: number; name: string }[];
};

const ALL = "All members";
const NO_DEPARTMENT = "No department";
const departmentOf = (m: Member) => m.department?.trim() || NO_DEPARTMENT;
const roleTitle = (m: Member) => m.customRoleLabel || m.roleName || "Member";

function Modal({ isOpen, onClose, title, children, returnFocusRef }: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const returnFocusTarget = returnFocusRef?.current;
    const dialog = dialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ) ?? []);
    focusable()[0]?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (elements.length === 0) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      (returnFocusTarget ?? previouslyFocused)?.focus();
    };
  }, [isOpen, returnFocusRef]);

  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-xl animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-bold text-gray-900">{title}</h2>
          <button onClick={onClose} className="p-1 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors" aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

function MemberCard({
  member,
  teamSummary,
  messageHref,
  onViewProfile,
  onEditMember,
  onRemoveMember,
}: {
  member: Member;
  teamSummary?: string | null;
  messageHref: string | null;
  onViewProfile: (opener: HTMLButtonElement | null) => void;
  onEditMember?: () => void;
  onRemoveMember?: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const actionsButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const suspended = member.status !== "active";

  return (
    <div className={`group relative flex flex-col rounded-2xl border border-gray-200/80 bg-white p-5 shadow-xs transition-all hover:shadow-md hover:border-gray-300 ${suspended ? "opacity-70" : ""}`}>
      <div className="absolute right-4 top-4" ref={menuRef}>
        <button
          ref={actionsButtonRef}
          onClick={() => setIsOpen(!isOpen)}
          aria-label={`Actions for ${member.name}`}
          className={`text-gray-400 hover:text-gray-600 p-1 rounded-md hover:bg-gray-50 transition-opacity ${isOpen ? "opacity-100 bg-gray-50" : "opacity-0 group-hover:opacity-100 focus:opacity-100"}`}
        >
          <MoreVertical size={16} />
        </button>

        {isOpen && (
          <div className="absolute right-0 top-8 w-44 rounded-xl bg-white shadow-[0_4px_20px_-4px_rgba(0,0,0,0.1)] border border-gray-100 py-1.5 z-20">
            <button onClick={() => { onViewProfile(actionsButtonRef.current); setIsOpen(false); }} className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-semibold text-gray-700 hover:bg-gray-50 hover:text-indigo-600 transition-colors">
              <User size={14} />
              View Profile
            </button>
            {onEditMember && (
              <button onClick={() => { setIsOpen(false); onEditMember(); }} className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-semibold text-gray-700 hover:bg-gray-50 hover:text-indigo-600 transition-colors">
                <Edit2 size={14} />
                Edit Role &amp; Access
              </button>
            )}
            {onRemoveMember && (
              <>
                <div className="h-[1px] bg-gray-100 my-1"></div>
                <button onClick={() => { setIsOpen(false); onRemoveMember(); }} className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-semibold text-red-600 hover:bg-red-50 transition-colors">
                  <Trash2 size={14} />
                  Remove from workspace
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col items-center text-center mt-2">
        <div className="relative mb-4">
          <Avatar person={member.name.split(" ")[0].toLowerCase()} name={member.name} avatar={member.avatar ?? undefined} size={64} />
        </div>

        <h3 className="text-[15px] font-extrabold text-gray-900">{member.name}</h3>
        <p className="text-[13px] font-medium text-gray-500 mt-0.5">{roleTitle(member)}</p>
        {member.roleName && member.customRoleLabel && member.customRoleLabel !== member.roleName && (
          <span className="mt-1 rounded-full bg-gray-100 px-2 py-0.5 text-[10.5px] font-bold text-gray-600">
            {member.roleName}
          </span>
        )}
        {teamSummary && (
          <p className="text-[11px] font-semibold text-indigo-600 mt-1 truncate max-w-full" title={teamSummary}>
            {teamSummary}
          </p>
        )}
        {suspended && (
          <span className="mt-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-amber-700">Suspended</span>
        )}

        <div className="mt-5 flex gap-2 w-full">
          {messageHref ? (
            <Link href={messageHref} className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 py-1.5 text-[12px] font-bold text-gray-600 hover:bg-gray-50 transition-colors">
              <Mail size={14} />
              Message
            </Link>
          ) : (
            <span className="flex-1 rounded-lg border border-dashed border-gray-200 py-1.5 text-[12px] font-bold text-gray-400">You</span>
          )}
        </div>
      </div>
    </div>
  );
}

export default function TeamsView() {
  const { currentWorkspace, can } = useWorkspace();
  const myPermissions = currentWorkspace?.currentMember?.permissions ?? [];
  const canGrantPermissions = (permissions?: string[] | null) =>
    Boolean(currentWorkspace?.isOwner) ||
    (permissions ?? []).every((p) => myPermissions.includes(p));
  const workspaceId = currentWorkspace?.id ?? null;
  const [currentUserId] = useState<number | null>(() => decodeToken(getAuthToken())?.sub ?? null);
  const [members, setMembers] = useState<Member[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [membersWorkspaceId, setMembersWorkspaceId] = useState<number | null>(null);
  const [rolesWorkspaceId, setRolesWorkspaceId] = useState<number | null>(null);
  const [teamsWorkspaceId, setTeamsWorkspaceId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeDept, setActiveDept] = useState(ALL);
  const [teamScope, setTeamScope] = useState<"auto" | "my_team" | "all">("auto");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended">("all");
  const requestVersion = useRef(0);
  const activeRead = useRef<AbortController | null>(null);

  const canInvite = can("members:invite");
  const canEditMembers = can("members:assign_role");
  const canRemoveMembers = can("members:remove");

  const fetchMembers = useCallback(async () => {
    const requestId = ++requestVersion.current;
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    setLoading(true);
    setLoadError(null);
    if (!workspaceId) {
      setMembers([]);
      setRoles([]);
      setTeams([]);
      setMembersWorkspaceId(null);
      setRolesWorkspaceId(null);
      setTeamsWorkspaceId(null);
      setLoading(false);
      return;
    }

    try {
      const [membersRes, rolesRes, teamsRes] = await Promise.all([
        fetch(`${API_URL}/workspaces/${workspaceId}/members`, { headers: getAuthHeaders(), signal: controller.signal }),
        fetch(`${API_URL}/workspaces/${workspaceId}/roles`, { headers: getAuthHeaders(), signal: controller.signal }),
        fetch(`${API_URL}/teams`, { headers: getAuthHeaders(), signal: controller.signal }),
      ]);
      if (requestId !== requestVersion.current || controller.signal.aborted) return;
      if (!membersRes.ok) {
        setLoadError(await readApiError(membersRes, "Members could not be loaded."));
        setMembers([]);
        setMembersWorkspaceId(null);
        return;
      }
      const data: unknown = await membersRes.json();
      if (requestId !== requestVersion.current || controller.signal.aborted) return;
      if (!Array.isArray(data) || !data.every((item) => {
        if (typeof item !== "object" || item === null) return false;
        const member = item as Record<string, unknown>;
        return Number.isInteger(member.userId) && typeof member.name === "string" &&
          typeof member.email === "string" && typeof member.status === "string";
      })) {
        setLoadError("Members could not be loaded because the response was invalid.");
        setMembers([]);
        setMembersWorkspaceId(null);
        return;
      }
      const nextMembers = data.map((item) => {
        const user = item as Record<string, unknown>;
        return {
          id: user.userId as number,
          name: user.name as string,
          email: user.email as string,
          avatar: typeof user.avatar === "string" ? user.avatar : null,
          department: typeof user.department === "string" ? user.department : null,
          status: user.status as string,
          roleId: typeof user.roleId === "number" ? user.roleId : null,
          roleName: typeof user.roleName === "string" ? user.roleName : null,
          customRoleLabel: typeof user.customRoleLabel === "string" ? user.customRoleLabel : null,
          permissions: Array.isArray(user.permissions)
            ? (user.permissions as string[])
            : [],
        } satisfies Member;
      });
      setMembers(nextMembers);
      setMembersWorkspaceId(workspaceId);
      if (rolesRes.ok) {
        const roleData: unknown = await rolesRes.json();
        if (requestId !== requestVersion.current || controller.signal.aborted) return;
        const nextRoles = Array.isArray(roleData) && roleData.every((item) =>
          typeof item === "object" && item !== null && Number.isInteger((item as Record<string, unknown>).id) && typeof (item as Record<string, unknown>).name === "string",
        ) ? roleData as Role[] : [];
        setRoles(nextRoles);
        setRolesWorkspaceId(workspaceId);
      } else {
        setRoles([]);
        setRolesWorkspaceId(null);
      }
      if (teamsRes.ok) {
        const teamData: unknown = await teamsRes.json();
        if (requestId !== requestVersion.current || controller.signal.aborted) return;
        setTeams(Array.isArray(teamData) ? (teamData as TeamSummary[]) : []);
        setTeamsWorkspaceId(workspaceId);
      } else {
        setTeams([]);
        setTeamsWorkspaceId(null);
      }
      setLoadError(null);
    } catch (err) {
      if (controller.signal.aborted || requestId !== requestVersion.current) return;
      console.error("Error loading workspace members:", err);
      setLoadError(NETWORK_ERROR_MESSAGE);
      setMembers([]);
      setMembersWorkspaceId(null);
    } finally {
      if (requestId === requestVersion.current) setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    let isCurrentEffect = true;
    queueMicrotask(() => {
      if (isCurrentEffect) void fetchMembers();
    });
    return () => {
      isCurrentEffect = false;
      requestVersion.current += 1;
      activeRead.current?.abort();
      activeRead.current = null;
    };
  }, [fetchMembers]);

  // Modals state
  const [viewingMember, setViewingMember] = useState<Member | null>(null);
  const profileOpenerRef = useRef<HTMLElement | null>(null);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [editForm, setEditForm] = useState({ roleId: 0, customRoleLabel: "", status: "active" });
  const [isAddingMember, setIsAddingMember] = useState(false);
  const [addForm, setAddForm] = useState({ email: "", roleId: 0, customRoleLabel: "" });
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [removingMember, setRemovingMember] = useState<Member | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const rawMembers = membersWorkspaceId === workspaceId ? members : [];
  const workspaceTeams = teamsWorkspaceId === workspaceId ? teams : [];
  const viewerPermissions = currentWorkspace?.currentMember?.permissions ?? [];
  const isTeamScopedRole =
    !currentWorkspace?.isOwner &&
    !viewerPermissions.includes("teams:manage") &&
    !viewerPermissions.includes("members:invite");
  const myTeams =
    currentUserId !== null
      ? workspaceTeams.filter(
          (t) =>
            t.leadId === currentUserId ||
            t.managerId === currentUserId ||
            t.members.some((m) => m.userId === currentUserId),
        )
      : [];
  const hasMyTeams = myTeams.length > 0;
  const activeScope: "my_team" | "all" =
    teamScope === "auto"
      ? isTeamScopedRole && hasMyTeams
        ? "my_team"
        : "all"
      : teamScope === "my_team" && hasMyTeams
      ? "my_team"
      : "all";
  const myTeamMemberIds = (() => {
    const allowedIds = new Set<number>();
    if (currentUserId !== null) allowedIds.add(currentUserId);
    for (const t of myTeams) {
      if (t.managerId) allowedIds.add(t.managerId);
      if (t.leadId) allowedIds.add(t.leadId);
      for (const tm of t.members) allowedIds.add(tm.userId);
    }
    return allowedIds;
  })();
  const myTeamMembers = hasMyTeams ? rawMembers.filter((m) => myTeamMemberIds.has(m.id)) : [];
  const visibleMembers = activeScope === "my_team" ? myTeamMembers : rawMembers;
  const visibleRoles = rolesWorkspaceId === workspaceId ? roles : [];
  const assignableRoles = visibleRoles.filter((role) =>
    canGrantPermissions(role.permissions),
  );
  const defaultRoleId = assignableRoles[0]?.id ?? 0;

  const departments = [ALL, ...Array.from(new Set(visibleMembers.map(departmentOf))).sort()];
  const q = search.toLowerCase();
  const filteredMembers = visibleMembers.filter(
    (m) =>
      (activeDept === ALL || departmentOf(m) === activeDept) &&
      (statusFilter === "all" || (statusFilter === "active" ? m.status === "active" : m.status !== "active")) &&
      (m.name.toLowerCase().includes(q) || roleTitle(m).toLowerCase().includes(q) || m.email?.toLowerCase().includes(q)),
  );

  const dmHrefFor = (m: Member) =>
    currentUserId === null || m.id === currentUserId
      ? null
      : `/chat?channel=dm-${Math.min(currentUserId, m.id)}-${Math.max(currentUserId, m.id)}`;

  const isOwner = (m: Member) => currentWorkspace?.ownerId === m.id;

  const openEdit = (m: Member) => {
    setEditingMember(m);
    setEditForm({ roleId: m.roleId ?? defaultRoleId, customRoleLabel: m.customRoleLabel ?? "", status: m.status === "active" ? "active" : "suspended" });
  };

  const handleSaveEdit = async () => {
    if (!editingMember || !workspaceId) return;
    setIsSaving(true);
    try {
      const res = await fetch(`${API_URL}/workspaces/${workspaceId}/members/${editingMember.id}`, {
        method: "PATCH",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          roleId: editForm.roleId || undefined,
          customRoleLabel: editForm.customRoleLabel.trim(),
          status: editForm.status,
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The member could not be updated"));
        return;
      }
      setEditingMember(null);
      toast.success("Member updated");
      fetchMembers();
    } catch {
      toast.error("Network error occurred.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleInvite = async () => {
    if (!workspaceId || !addForm.email.trim()) return;
    setIsSaving(true);
    try {
      const res = await fetch(`${API_URL}/workspaces/${workspaceId}/invites`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          email: addForm.email.trim(),
          ...((addForm.roleId === 0 ? defaultRoleId : addForm.roleId) > 0
            ? { roleId: addForm.roleId === 0 ? defaultRoleId : addForm.roleId }
            : {}),
          customRoleLabel: addForm.customRoleLabel.trim() || undefined,
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "Failed to invite user"));
        return;
      }
      const inv = await res.json();
      if (inv.autoAccepted) {
        toast.success("They already had an account and were added to the workspace.");
        closeInvite();
      } else {
        // The invitation was emailed; the link can also be shared directly (it only works for that email).
        setCreatedInviteUrl(`${window.location.origin}/invite/${inv.token}`);
        if (inv.emailDelivered === false) toast.warning("The invitation was created, but the email couldn't be delivered. Copy the link to share it.");
        else toast.success("Invitation sent");
      }
      fetchMembers();
    } catch {
      toast.error("Network error inviting member");
    } finally {
      setIsSaving(false);
    }
  };

  const closeInvite = () => {
    setIsAddingMember(false);
    setCreatedInviteUrl(null);
    setAddForm({ email: "", roleId: 0, customRoleLabel: "" });
  };

  const handleRemove = async () => {
    if (!removingMember || !workspaceId) return;
    const member = removingMember;
    setRemovingMember(null);
    try {
      const res = await fetch(`${API_URL}/workspaces/${workspaceId}/members/${member.id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "Failed to remove member"));
        return;
      }
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      toast.success(`${member.name} was removed from the workspace`);
    } catch {
      toast.error("Network error occurred.");
    }
  };

  const fieldClass = "w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 bg-white";

  return (
    <div className="flex w-full h-full min-h-0 bg-transparent overflow-hidden">
      {/* Departments Sidebar */}
      <div className="w-[240px] shrink-0 border-r border-gray-200/80 bg-[#F9FAFB] h-full hidden md:flex flex-col">
        <div className="p-4 border-b border-gray-200/80">
          <h2 className="text-[14px] font-black text-gray-900 tracking-tight">Departments</h2>
          <p className="text-[11px] text-gray-400 mt-0.5">From each person&apos;s profile</p>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {departments.map((dept) => (
            <button
              key={dept}
              onClick={() => setActiveDept(dept)}
              className={`w-full flex items-center justify-between px-3 py-2 text-[13px] font-bold rounded-lg transition-colors ${
                activeDept === dept ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-100"
              }`}
            >
              <span className="truncate">{dept}</span>
              <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${activeDept === dept ? "bg-indigo-100 text-indigo-700" : "bg-gray-200 text-gray-600"}`}>
              {dept === ALL ? visibleMembers.length : visibleMembers.filter((m) => departmentOf(m) === dept).length}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 bg-white">
        <header className="flex min-h-[60px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 px-4 sm:px-6 py-2 bg-white z-10">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[17px] font-black tracking-tight text-gray-900">{activeDept}</h1>
            <div className="h-4 w-[1px] bg-gray-300"></div>
            <span className="text-[13px] font-bold text-gray-500">{filteredMembers.length} members</span>
            {hasMyTeams && (
              <div className="inline-flex items-center rounded-xl border border-gray-200 bg-gray-50 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setTeamScope("my_team")}
                  className={`rounded-lg px-2.5 py-1 transition-colors cursor-pointer ${
                    activeScope === "my_team"
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  My Team ({myTeamMembers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTeamScope("all")}
                  className={`rounded-lg px-2.5 py-1 transition-colors cursor-pointer ${
                    activeScope === "all"
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  All Company ({rawMembers.length})
                </button>
              </div>
            )}
            {activeScope === "my_team" && hasMyTeams && (
              <span className="rounded-full bg-indigo-50 border border-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                {myTeams.map((t) => t.name).join(", ")}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
              <input
                type="text"
                placeholder="Search members..."
                aria-label="Search members"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 w-48 sm:w-60 rounded-xl border border-gray-200 bg-gray-50 pl-9 pr-3 text-[13px] font-medium text-gray-900 outline-none transition-all focus:border-indigo-500 focus:bg-white focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "suspended")}
              aria-label="Filter by status"
              className="h-9 rounded-xl border border-gray-200 bg-white px-3 text-[13px] font-bold text-gray-700"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
            <select
              value={activeDept}
              onChange={(e) => setActiveDept(e.target.value)}
              aria-label="Department"
              className="md:hidden h-9 rounded-xl border border-gray-200 bg-white px-3 text-[13px] font-bold text-gray-700"
            >
              {departments.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            {canInvite && (
              <button
                onClick={() => setIsAddingMember(true)}
                className="flex h-9 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-[13px] font-bold text-white transition-all hover:bg-indigo-700 shadow-sm"
              >
                <Plus size={16} strokeWidth={2.5} />
                <span className="hidden sm:inline">Invite Member</span>
              </button>
            )}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto bg-[#FAFBFC] p-4 sm:p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 mx-auto max-w-7xl">
            {filteredMembers.map((member) => {
              const manageable =
                !isOwner(member) &&
                member.id !== currentUserId &&
                canGrantPermissions(member.permissions);
              const ledTeam = teams.find((t) => t.leadId === member.id);
              const memberTeam = teams.find((t) => t.members.some((tm) => tm.userId === member.id));
              const teamLeadName = memberTeam?.leadId
                ? rawMembers.find((m) => m.id === memberTeam.leadId)?.name
                : null;
              const ledManagerName = ledTeam?.managerId
                ? rawMembers.find((m) => m.id === ledTeam.managerId)?.name
                : null;
              const teamSummary = ledTeam
                ? `Leads ${ledTeam.name}${ledManagerName ? ` · Mgr: ${ledManagerName}` : ""}`
                : memberTeam
                ? `${memberTeam.name}${teamLeadName ? ` · Lead: ${teamLeadName}` : ""}`
                : null;
              return (
                <MemberCard
                  key={member.id}
                  member={member}
                  teamSummary={teamSummary}
                  messageHref={dmHrefFor(member)}
                  onViewProfile={(opener) => {
                    profileOpenerRef.current = opener;
                    setViewingMember(member);
                  }}
                  onEditMember={canEditMembers && manageable ? () => openEdit(member) : undefined}
                  onRemoveMember={canRemoveMembers && manageable ? () => setRemovingMember(member) : undefined}
                />
              );
            })}
          </div>

          {!loading && loadError && visibleMembers.length === 0 && (
            <ErrorState message={loadError} onRetry={fetchMembers} className="h-64" />
          )}

          {!loading && !loadError && filteredMembers.length === 0 && (
            <div className="flex flex-col items-center justify-center h-64 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-400 mb-3">
                <Search size={24} />
              </div>
              <h3 className="text-[15px] font-bold text-gray-900">No members found</h3>
              <p className="text-[13px] font-medium text-gray-500 mt-1">Try adjusting your search or filter criteria.</p>
            </div>
          )}
        </div>
      </div>

      {/* View Profile Modal */}
      <Modal isOpen={!!viewingMember} onClose={() => setViewingMember(null)} title="Member Profile" returnFocusRef={profileOpenerRef}>
        {viewingMember && (
          <div className="flex flex-col items-center">
            <div className="mb-4">
              <Avatar person={viewingMember.name.split(" ")[0].toLowerCase()} name={viewingMember.name} avatar={viewingMember.avatar ?? undefined} size={96} />
            </div>
            <h3 className="text-xl font-bold text-gray-900">{viewingMember.name}</h3>
            <p className="text-sm font-medium text-indigo-600 mb-4">{roleTitle(viewingMember)}</p>

            <div className="w-full space-y-3 bg-gray-50 p-4 rounded-xl border border-gray-100">
              <div className="flex justify-between items-center gap-3">
                <span className="text-sm text-gray-500">Department</span>
                <span className="text-sm font-semibold text-gray-900">{departmentOf(viewingMember)}</span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <span className="text-sm text-gray-500">Membership</span>
                <span className={`text-sm font-semibold ${viewingMember.status === "active" ? "text-emerald-600" : "text-amber-600"}`}>
                  {viewingMember.status === "active" ? "Active" : "Suspended"}
                </span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <span className="text-sm text-gray-500">Email</span>
                <span className="text-sm font-semibold text-gray-900 break-all text-right">{viewingMember.email}</span>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Member Modal */}
      <Modal isOpen={!!editingMember} onClose={() => setEditingMember(null)} title={`Edit ${editingMember?.name ?? "member"}`}>
        {editingMember && (
          <div className="flex flex-col space-y-4">
            <div>
              <label htmlFor="edit-member-role" className="block text-xs font-bold text-gray-700 mb-1">Workspace role</label>
              <select
                id="edit-member-role"
                value={editForm.roleId}
                onChange={(e) => setEditForm({ ...editForm, roleId: Number(e.target.value) })}
                className={fieldClass}
              >
                {assignableRoles.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="edit-member-title" className="block text-xs font-bold text-gray-700 mb-1">Title shown to others (optional)</label>
              <input
                id="edit-member-title"
                type="text"
                maxLength={100}
                placeholder="e.g. Senior Frontend Engineer"
                value={editForm.customRoleLabel}
                onChange={(e) => setEditForm({ ...editForm, customRoleLabel: e.target.value })}
                className={fieldClass}
              />
            </div>
            <div>
              <label htmlFor="edit-member-status" className="block text-xs font-bold text-gray-700 mb-1">Access</label>
              <select
                id="edit-member-status"
                value={editForm.status}
                onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                className={fieldClass}
              >
                <option value="active">Active</option>
                <option value="suspended">Suspended (can&apos;t open this workspace)</option>
              </select>
            </div>

            <div className="pt-4 flex gap-3 w-full">
              <button onClick={() => setEditingMember(null)} className="flex-1 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-sm hover:bg-gray-200 transition-colors">
                Cancel
              </button>
              <button onClick={handleSaveEdit} disabled={isSaving} className="flex-1 py-2 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 disabled:opacity-60 transition-colors shadow-sm">
                Save Changes
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Invite Member Modal */}
      <Modal isOpen={isAddingMember} onClose={closeInvite} title="Invite Workspace Member">
        <div className="flex flex-col space-y-4">
          {createdInviteUrl ? (
            <div className="space-y-3">
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium">
                We emailed an invitation. You can also share this link — it only works for {addForm.email.trim()}.
              </div>
              <div className="flex items-center gap-2">
                <input type="text" readOnly value={createdInviteUrl} aria-label="Invitation link" className="flex-1 px-3 py-2 rounded-xl border border-gray-200 text-xs bg-gray-50 text-gray-700 select-all" />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(createdInviteUrl);
                      setCopiedInvite(true);
                      setTimeout(() => setCopiedInvite(false), 2000);
                    } catch {
                      toast.error("Couldn't copy the link");
                    }
                  }}
                  className="p-2 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shrink-0"
                  title="Copy link"
                  aria-label="Copy invitation link"
                >
                  {copiedInvite ? <Check size={16} /> : <Copy size={16} />}
                </button>
              </div>
              <div className="pt-2 flex justify-end">
                <button onClick={closeInvite} className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-sm hover:bg-gray-200 transition-colors">
                  Done
                </button>
              </div>
            </div>
          ) : visibleRoles.length === 0 ? (
            <p className="text-[13px] text-gray-500">Workspace roles could not be loaded, so invitations can&apos;t be sent right now.</p>
          ) : (
            <>
              <div>
                <label htmlFor="invite-email" className="block text-xs font-bold text-gray-700 mb-1">Email Address</label>
                <input
                  id="invite-email"
                  type="email"
                  placeholder="colleague@example.com"
                  value={addForm.email}
                  onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  className={fieldClass}
                />
              </div>
              <div>
                <label htmlFor="invite-role" className="block text-xs font-bold text-gray-700 mb-1">Workspace Role</label>
                <select
                  id="invite-role"
                  value={addForm.roleId || defaultRoleId}
                  onChange={(e) => setAddForm({ ...addForm, roleId: Number(e.target.value) })}
                  className={fieldClass}
                >
                  <option value={-1}>No role yet — assign one later</option>
                  {assignableRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}{r.description ? ` — ${r.description}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="invite-title" className="block text-xs font-bold text-gray-700 mb-1">Title (Optional)</label>
                <input
                  id="invite-title"
                  type="text"
                  maxLength={100}
                  placeholder="e.g. Senior Frontend Engineer"
                  value={addForm.customRoleLabel}
                  onChange={(e) => setAddForm({ ...addForm, customRoleLabel: e.target.value })}
                  className={fieldClass}
                />
              </div>

              <div className="pt-4 flex gap-3 w-full">
                <button onClick={closeInvite} className="flex-1 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-sm hover:bg-gray-200 transition-colors">
                  Cancel
                </button>
                <button
                  onClick={handleInvite}
                  disabled={!addForm.email.trim() || isSaving}
                  className="flex-1 py-2 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Send Invite
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* Confirm Remove Modal */}
      <Modal isOpen={!!removingMember} onClose={() => setRemovingMember(null)} title="Remove Member">
        <div className="flex flex-col space-y-4">
          <p className="text-[13px] font-medium text-gray-600">
            {removingMember?.name} will lose access to this workspace and its channels, projects, teams and boards. Their
            account and the work they created stay.
          </p>
          <div className="pt-2 flex gap-3 w-full">
            <button onClick={() => setRemovingMember(null)} className="flex-1 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-sm hover:bg-gray-200 transition-colors">
              Cancel
            </button>
            <button onClick={handleRemove} className="flex-1 py-2 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 transition-colors shadow-sm">
              Remove
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
