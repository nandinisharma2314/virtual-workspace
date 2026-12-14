"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { API_URL, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { toast, confirmDialog } from "@/lib/toast";
import {
  Shield,
  Users,
  Mail,
  Settings as SettingsIcon,
  Plus,
  Trash2,
  Edit3,
  X,
  Search,
  Lock,
  Layers,
  UserCheck,
  Building,
  Copy,
  } from "lucide-react";
import { useRouter } from "next/navigation";
import TeamsTab from "@/components/workspaces/TeamsTab";
import {
  SettingsEmpty,
  SettingsLoading,
  SettingsPanelHeading,
  settingsAction,
  settingsCard,
} from "@/components/workspaces/SettingsPanel";

interface PermissionDef {
  key: string;
  label: string;
  group: "Workspace" | "Members" | "Projects" | "Tasks" | "Collaboration" | "Analytics";
  description?: string;
}

interface WorkspaceRole {
  id: number;
  workspaceId: number;
  name: string;
  description: string | null;
  permissions: string[];
}

interface WorkspaceMember {
  memberId: number;
  userId: number;
  name: string;
  email: string;
  avatar?: string | null;
  department?: string | null;
  status: string;
  joinedAt: string;
  customRoleLabel?: string | null;
  username?: string | null;
  roleId?: number | null;
  roleName?: string | null;
  roleIsSystem?: boolean;
  permissions?: string[];
}

interface WorkspaceInvite {
  id: number;
  email: string;
  token: string;
  roleId: number;
  customRoleLabel?: string | null;
  status: string;
  createdAt: string;
  expiresAt: string;
  roleName?: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return isRecord(value) && typeof value.id === "number" && typeof value.name === "string" && Array.isArray(value.permissions);
}

function isWorkspaceMember(value: unknown): value is WorkspaceMember {
  return isRecord(value) && typeof value.memberId === "number" && typeof value.userId === "number" &&
    typeof value.name === "string" && typeof value.email === "string" && typeof value.status === "string";
}

function isWorkspaceInvite(value: unknown): value is WorkspaceInvite {
  return isRecord(value) && typeof value.id === "number" && typeof value.email === "string" &&
    typeof value.token === "string" && typeof value.status === "string" && typeof value.expiresAt === "string";
}

function isListOf<T>(value: unknown, isItem: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.every(isItem);
}

export default function WorkspaceSettingsPage() {
  const router = useRouter();
  const { currentWorkspace, can, refreshWorkspaces, leaveWorkspace, isLoading: wsLoading } = useWorkspace();

  const isOwner = Boolean(currentWorkspace?.isOwner);
  // Non-owners may only assign roles whose permissions they hold themselves.
  const canGrantRole = (role: { permissions?: string[] }) =>
    isOwner ||
    (role.permissions || []).every((p) =>
      (currentWorkspace?.currentMember?.permissions ?? []).includes(p),
    );
  const canManageRoles = isOwner || can("roles:manage");
  const canAssignRoles = isOwner || can("members:assign_role");
  const canRemoveMembers = isOwner || can("members:remove");
  const canInvite = isOwner || can("members:invite");
  const canManageTeams = isOwner || can("teams:manage");
  const canManageWorkspace = isOwner || can("workspace:manage");
  const canViewMembers = canManageRoles || canAssignRoles || canRemoveMembers || canInvite;
  const hasAnyAccess = canManageRoles || canViewMembers || canManageTeams || canInvite || canManageWorkspace;

  const [preferredTab, setActiveTab] = useState<"roles" | "members" | "invites" | "teams" | "general">("roles");

  // Data states
  const [permissionsList, setPermissionsList] = useState<PermissionDef[]>([]);
  const [roles, setRoles] = useState<WorkspaceRole[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<number | null>(null);
  const [isLoadingWorkspaceData, setIsLoadingWorkspaceData] = useState(true);
  const [workspaceDataError, setWorkspaceDataError] = useState(false);
  const workspaceLoadController = useRef<AbortController | null>(null);
  const previousWorkspaceId = useRef<number | undefined>(undefined);

  // Search & Filter
  const [memberSearch, setMemberSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");

  // Create Role Modal
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const roleModalRef = useRef<HTMLDivElement>(null);
  const [editingRole, setEditingRole] = useState<WorkspaceRole | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleDesc, setRoleDesc] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [isSubmittingRole, setIsSubmittingRole] = useState(false);
  const [permissionGroupFilter, setPermissionGroupFilter] = useState<string>("All");

  // Invite Modal
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const inviteModalRef = useRef<HTMLDivElement>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRoleId, setInviteRoleId] = useState<number | "">("");
  const [inviteCustomLabel, setInviteCustomLabel] = useState("");
  const [isSubmittingInvite, setIsSubmittingInvite] = useState(false);

  // General Settings state
  const workspaceId = currentWorkspace?.id;
  const [draftWorkspaceId, setDraftWorkspaceId] = useState(workspaceId);
  const [wsName, setWsName] = useState(currentWorkspace?.name ?? "");
  const [wsDesc, setWsDesc] = useState(currentWorkspace?.description ?? "");
  if (draftWorkspaceId !== workspaceId) {
    setDraftWorkspaceId(workspaceId);
    setWsName(currentWorkspace?.name ?? "");
    setWsDesc(currentWorkspace?.description ?? "");
  }
  const [isSavingGeneral, setIsSavingGeneral] = useState(false);

  // Ownership transfer
  const [newOwnerId, setNewOwnerId] = useState<number | "">("");
  const [isTransferring, setIsTransferring] = useState(false);

  // Member editing state
  const [editingMember, setEditingMember] = useState<WorkspaceMember | null>(null);
  const [editingMemberRoleId, setEditingMemberRoleId] = useState<number | "">("");
  const [isUpdatingMemberRole, setIsUpdatingMemberRole] = useState(false);
  const editMemberModalRef = useRef<HTMLDivElement>(null);

  const currentUserId = decodeToken(getAuthToken())?.sub ?? null;

  useEffect(() => {
    if (!isRoleModalOpen && !isInviteModalOpen && !editingMember) return;
    const modal = (
      editingMember
        ? editMemberModalRef
        : isInviteModalOpen
          ? inviteModalRef
          : roleModalRef
    ).current;
    if (!modal) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableElements = () => Array.from(
      modal.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((element) => !element.hidden && element.getAttribute("aria-hidden") !== "true");
    focusableElements()[0]?.focus();

    const handleModalKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (editingMember) setEditingMember(null);
        else if (isInviteModalOpen) setIsInviteModalOpen(false);
        else setIsRoleModalOpen(false);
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
  }, [isInviteModalOpen, isRoleModalOpen, editingMember]);

  const workspaceDataCurrent = loadedWorkspaceId === workspaceId;
  const workspaceRoles = useMemo(() => (workspaceDataCurrent ? roles : []), [workspaceDataCurrent, roles]);
  const workspaceMembers = useMemo(() => (workspaceDataCurrent ? members : []), [workspaceDataCurrent, members]);
  const workspaceInvites = useMemo(() => (workspaceDataCurrent ? invites : []), [workspaceDataCurrent, invites]);

  useEffect(() => {
    if (!workspaceDataCurrent) return;
    const action = window.location.hash;
    const tab = action === "#invite" && canInvite ? "invites"
      : action === "#members" && canViewMembers ? "members"
      : action === "#general" && canManageWorkspace ? "general" : null;
    if (!tab) return;
    const timer = window.setTimeout(() => {
      setActiveTab(tab);
      if (action === "#invite") setIsInviteModalOpen(true);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canInvite, canManageWorkspace, canViewMembers, workspaceDataCurrent]);

  // Load Permissions definitions
  useEffect(() => {
    async function loadPermissions() {
      try {
        const res = await fetch(`${API_URL}/workspaces/permissions`, {
          headers: getAuthHeaders(),
        });
        if (res.ok) {
          const data = await res.json();
          setPermissionsList(data);
        }
      } catch (err) {
        console.error("Failed to load permissions list:", err);
      }
    }
    loadPermissions();
  }, []);

  // Load Workspace Data
  const loadWorkspaceData = useCallback(async () => {
    workspaceLoadController.current?.abort();
    if (!workspaceId) {
      setLoadedWorkspaceId(null);
      setIsLoadingWorkspaceData(false);
      setWorkspaceDataError(false);
      return;
    }
    const requestedWorkspaceId = workspaceId;
    const controller = new AbortController();
    workspaceLoadController.current = controller;
    setLoadedWorkspaceId(null);
    setIsLoadingWorkspaceData(true);
    setWorkspaceDataError(false);
    const headers = getAuthHeaders();
    try {
      const [rolesRes, membersRes, invitesRes] = await Promise.all([
        fetch(`${API_URL}/workspaces/${requestedWorkspaceId}/roles`, { headers, signal: controller.signal }),
        fetch(`${API_URL}/workspaces/${requestedWorkspaceId}/members`, { headers, signal: controller.signal }),
        canInvite
          ? fetch(`${API_URL}/workspaces/${requestedWorkspaceId}/invites`, { headers, signal: controller.signal })
          : Promise.resolve(null),
      ]);
      if (!rolesRes.ok || !membersRes.ok || (invitesRes && !invitesRes.ok)) {
        throw new Error("Workspace settings could not be loaded.");
      }
      const [rolesData, membersData, invitesData]: [unknown, unknown, unknown] = await Promise.all([
        rolesRes.json(),
        membersRes.json(),
        invitesRes ? invitesRes.json() : Promise.resolve([]),
      ]);
      if (!isListOf(rolesData, isWorkspaceRole) || !isListOf(membersData, isWorkspaceMember) || !isListOf(invitesData, isWorkspaceInvite)) {
        throw new Error("Workspace settings response was invalid.");
      }
      if (controller.signal.aborted) return;
      setRoles(rolesData);
      setMembers(membersData);
      setInvites(invitesData);
      setLoadedWorkspaceId(requestedWorkspaceId);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("Failed to load workspace data:", err);
      setWorkspaceDataError(true);
    } finally {
      if (!controller.signal.aborted) setIsLoadingWorkspaceData(false);
      if (workspaceLoadController.current === controller) workspaceLoadController.current = null;
    }
  }, [canInvite, workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadWorkspaceData(), 0);
    return () => {
      window.clearTimeout(timer);
      workspaceLoadController.current?.abort();
    };
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (previousWorkspaceId.current === undefined) {
      previousWorkspaceId.current = workspaceId;
      return;
    }
    if (previousWorkspaceId.current === workspaceId) return;
    previousWorkspaceId.current = workspaceId;
    setMemberSearch("");
    setRoleFilter("all");
    setEditingMember(null);
    setIsRoleModalOpen(false);
    setIsInviteModalOpen(false);
    setEditingRole(null);
    setInviteRoleId("");
  }, [workspaceId]);

  // Group permissions by group
  const groupedPermissions = useMemo(() => {
    const map: Record<string, PermissionDef[]> = {};
    permissionsList.forEach((p) => {
      if (!map[p.group]) map[p.group] = [];
      map[p.group].push(p);
    });
    return map;
  }, [permissionsList]);

  const permissionGroups = ["All", ...Object.keys(groupedPermissions)];

  // Preset templates for roles
  const handleApplyTemplate = (templateName: string) => {
    if (templateName === "all") {
      setSelectedPermissions(permissionsList.map((p) => p.key));
    } else if (templateName === "clear") {
      setSelectedPermissions([]);
}
  };

  // Open Create/Edit Role modal
  const handleOpenRoleModal = (roleToEdit?: WorkspaceRole) => {
    if (roleToEdit) {
      setEditingRole(roleToEdit);
      setRoleName(roleToEdit.name);
      setRoleDesc(roleToEdit.description || "");
      setSelectedPermissions(roleToEdit.permissions || []);
    } else {
      setEditingRole(null);
      setRoleName("");
      setRoleDesc("");
      setSelectedPermissions([]);
    }
    setPermissionGroupFilter("All");
    setIsRoleModalOpen(true);
  };

  // Save Role
  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !roleName.trim()) return;

    setIsSubmittingRole(true);
    try {
      const url = editingRole
        ? `${API_URL}/workspaces/${workspaceId}/roles/${editingRole.id}`
        : `${API_URL}/workspaces/${workspaceId}/roles`;
      const method = editingRole ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          name: roleName.trim(),
          description: roleDesc.trim() || undefined,
          permissions: selectedPermissions,
        }),
      });

      if (res.ok) {
        toast.success(editingRole ? "Role updated successfully" : "Custom role created!");
        setIsRoleModalOpen(false);
        loadWorkspaceData();
      } else {
        const data = await res.json();
        toast.error(data.message || "Failed to save role");
      }
    } catch {
      toast.error("Error saving role");
    } finally {
      setIsSubmittingRole(false);
    }
  };

  // Delete Role
  const handleDeleteRole = async (role: WorkspaceRole) => {
    if (!workspaceId) return;

    if (
      !confirm(
        `Are you sure you want to delete role "${role.name}"? Members assigned to this role will lose it (no role assigned).`
      )
    ) {
      return;
    }

    try {
      const res = await fetch(`${API_URL}/workspaces/${workspaceId}/roles/${role.id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });

      if (res.ok) {
        toast.success("Role deleted successfully");
        loadWorkspaceData();
      } else {
        const data = await res.json();
        toast.error(data.message || "Failed to delete role");
      }
    } catch {
      toast.error("Error deleting role");
    }
  };

  // Update Member Role
  const handleSaveMemberRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !editingMember) return;
    setIsUpdatingMemberRole(true);
    try {
      const res = await fetch(`${API_URL}/workspaces/${workspaceId}/members/${editingMember.userId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          roleId: editingMemberRoleId ? Number(editingMemberRoleId) : null,
        }),
      });

      if (res.ok) {
        toast.success("Member role updated!");
        setEditingMember(null);
        loadWorkspaceData();
      } else {
        toast.error(await readApiError(res, "Failed to update member role"));
      }
    } catch {
      toast.error("Error updating member role");
    } finally {
      setIsUpdatingMemberRole(false);
    }
  };

  // Remove Member
  const handleRemoveMember = (targetUserId: number, memberName: string) => {
    if (!workspaceId) return;
    confirmDialog({
      title: "Remove member",
      message: `${memberName} will lose access to this workspace and its channels, projects, teams and boards.`,
      variant: "danger",
      confirmText: "Remove",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/workspaces/${workspaceId}/members/${targetUserId}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (res.ok) {
            toast.success("Member removed from workspace");
            loadWorkspaceData();
          } else {
            toast.error(await readApiError(res, "Failed to remove member"));
          }
        } catch {
          toast.error("Error removing member");
        }
      },
    });
  };

  // Revoke a pending invitation
  const handleRevokeInvite = (inviteId: number, email: string) => {
    if (!workspaceId) return;
    confirmDialog({
      title: "Revoke invitation",
      message: `The invitation link sent to ${email} will stop working.`,
      variant: "danger",
      confirmText: "Revoke",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/workspaces/${workspaceId}/invites/${inviteId}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (!res.ok) {
            toast.error(await readApiError(res, "The invitation could not be revoked"));
            return;
          }
          toast.success("Invitation revoked");
          loadWorkspaceData();
        } catch {
          toast.error("The invitation could not be revoked");
        }
      },
    });
  };

  // Open Invite Modal
  const handleOpenInviteModal = () => {
    setInviteEmail("");
    // No role preselected: the inviter picks one (or none) per invitation.
    setInviteRoleId("");
    setInviteCustomLabel("");
    setIsInviteModalOpen(true);
  };

  // Submit Invite
  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !inviteEmail.trim()) return;

    setIsSubmittingInvite(true);
    try {
      const res = await fetch(`${API_URL}/workspaces/${workspaceId}/invites`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          email: inviteEmail.trim(),
          ...(inviteRoleId ? { roleId: Number(inviteRoleId) } : {}),
          customRoleLabel: inviteCustomLabel.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        if (data.autoAccepted) {
          toast.success("Existing user was automatically added to the workspace!");
        } else if (data.emailDelivered === false) {
          toast.warning("The invitation was created, but the email couldn't be delivered. You can copy the invite link.");
        } else {
          toast.success("Invitation generated! You can copy the invite link.");
        }
        setIsInviteModalOpen(false);
        loadWorkspaceData();
      } else {
        toast.error(data.message || "Failed to invite member");
      }
    } catch {
      toast.error("Error sending invite");
    } finally {
      setIsSubmittingInvite(false);
    }
  };

  // Save General Settings
  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !wsName.trim()) return;

    setIsSavingGeneral(true);
    try {
      const res = await fetch(`${API_URL}/workspaces/${workspaceId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          name: wsName.trim(),
          description: wsDesc.trim(),
        }),
      });

      if (res.ok) {
        toast.success("Workspace updated successfully!");
        refreshWorkspaces();
      } else {
        const data = await res.json();
        toast.error(data.message || "Failed to update workspace");
      }
    } catch {
      toast.error("Error updating workspace");
    } finally {
      setIsSavingGeneral(false);
    }
  };

  // Delete Workspace (Danger Zone)
  const handleDeleteWorkspace = async () => {
    if (!currentWorkspace) return;
    const confirmName = prompt(
      `To confirm workspace deletion, please type the workspace name "${currentWorkspace.name}":`
    );
    if (confirmName !== currentWorkspace.name) {
      if (confirmName !== null) {
        toast.error("Workspace name did not match. Deletion cancelled.");
      }
      return;
    }

    try {
      const res = await fetch(`${API_URL}/workspaces/${currentWorkspace.id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        toast.success("Workspace deleted successfully");
        localStorage.removeItem("active_workspace_id");
        await refreshWorkspaces();
        router.push("/workspaces");
      } else {
        const err = await res.json();
        toast.error(err.message || "Failed to delete workspace");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to delete workspace");
    }
  };

  // Hand the workspace to another active member; the owner stays on as an Admin.
  const handleTransferOwnership = () => {
    if (!currentWorkspace || newOwnerId === "") return;
    const target = workspaceMembers.find((m) => m.userId === newOwnerId);
    if (!target) return;
    confirmDialog({
      title: "Transfer ownership?",
      message: `${target.name} will own "${currentWorkspace.name}" and become an Admin. You'll stay on as an Admin, and only the new owner can delete the workspace or transfer it again.`,
      confirmText: "Transfer ownership",
      variant: "warning",
      onConfirm: async () => {
        setIsTransferring(true);
        try {
          const res = await fetch(`${API_URL}/workspaces/${currentWorkspace.id}/transfer-ownership`, {
            method: "POST",
            headers: getAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ userId: target.userId }),
          });
          if (!res.ok) {
            toast.error(await readApiError(res, "Ownership could not be transferred."));
            return;
          }
          toast.success(`${target.name} now owns this workspace`);
          setNewOwnerId("");
          await refreshWorkspaces();
          loadWorkspaceData();
        } catch {
          toast.error("Ownership could not be transferred. Check your connection and try again.");
        } finally {
          setIsTransferring(false);
        }
      },
    });
  };

  const handleLeaveWorkspace = () => {
    if (!currentWorkspace) return;
    const ws = currentWorkspace;
    confirmDialog({
      title: "Leave workspace?",
      message: `You'll lose access to "${ws.name}", and its open tasks assigned to you will be unassigned. To come back, someone will need to invite you again.`,
      confirmText: "Leave workspace",
      variant: "danger",
      onConfirm: async () => {
        const error = await leaveWorkspace(ws.id);
        if (error) {
          toast.error(error);
          return;
        }
        toast.success(`You left ${ws.name}`);
        router.push("/");
      },
    });
  };

  // Copy Invite link
  const handleCopyInviteLink = async (token: string) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/invite/${token}`);
      toast.success("Invite link copied — it only works for the invited email");
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  // Only invitations that can still be used are listed.
  const pendingInvites = workspaceInvites.filter((inv) => inv.status === "pending" && new Date(inv.expiresAt) > new Date());

  // Filtered and hierarchy-sorted members
  const filteredMembers = useMemo(() => {
    const getRoleRank = (m: WorkspaceMember) => {
      // Owner first; everyone else alphabetical (custom roles have no inherent rank).
      if (m.userId === currentWorkspace?.ownerId) return 0;
      return 1;
    };

    return workspaceMembers
      .filter((m) => {
        const q = memberSearch.trim().toLowerCase();
        const matchesSearch =
          !q ||
          m.name?.toLowerCase().includes(q) ||
          m.email?.toLowerCase().includes(q) ||
          m.roleName?.toLowerCase().includes(q);
        const matchesRole = roleFilter === "all" || String(m.roleId) === roleFilter;
        return matchesSearch && matchesRole;
      })
      .sort((a, b) => {
        const rankDiff = getRoleRank(a) - getRoleRank(b);
        if (rankDiff !== 0) return rankDiff;
        return (a.name || "").localeCompare(b.name || "");
      });
  }, [workspaceMembers, memberSearch, roleFilter, currentWorkspace?.ownerId]);

  const roleCounts = useMemo(() => {
    const counts = new Map<number, number>();
    workspaceMembers.forEach((m) => {
      if (m.roleId) {
        counts.set(m.roleId, (counts.get(m.roleId) || 0) + 1);
      }
    });
    return counts;
  }, [workspaceMembers]);

  const orderedFilterRoles = useMemo(() => {
    return [...workspaceRoles].sort((a, b) => a.name.localeCompare(b.name));
  }, [workspaceRoles]);

  // Dynamic Available Tabs based on permissions
  const availableTabs = useMemo(() => {
    const tabs: {
      id: "roles" | "members" | "teams" | "invites" | "general";
      label: string;
      icon: typeof Shield;
      count?: number;
    }[] = [];
    if (canManageRoles) {
      tabs.push({ id: "roles", label: "Roles & Permissions", icon: Shield, count: workspaceRoles.length });
    }
    if (canViewMembers) {
      tabs.push({ id: "members", label: "Members", icon: Users, count: workspaceMembers.length });
    }
    if (canManageTeams) {
      tabs.push({ id: "teams", label: "Teams", icon: Building });
    }
    if (canInvite) {
      tabs.push({ id: "invites", label: "Invitations", icon: Mail, count: pendingInvites.length });
    }
    if (canManageWorkspace) {
      tabs.push({ id: "general", label: "General", icon: SettingsIcon });
    }
    return tabs;
  }, [canManageRoles, canViewMembers, canManageTeams, canInvite, canManageWorkspace, workspaceRoles.length, workspaceMembers.length, pendingInvites.length]);

  const activeTab = availableTabs.some((tab) => tab.id === preferredTab)
    ? preferredTab
    : availableTabs[0]?.id;

  if (!currentWorkspace || (!wsLoading && !hasAnyAccess)) {
    return (
      <div className="flex h-screen w-full overflow-hidden bg-[#FAFBFC]">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Topbar />
          <main className="w-full min-w-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
            <h1 className="mb-4 text-lg font-bold tracking-tight text-gray-900">Workspace settings</h1>
            {wsLoading ? (
              <SettingsLoading label="Loading workspace settings" />
            ) : currentWorkspace ? (
              <>
                <SettingsEmpty
                  icon={Lock}
                  title="Access restricted"
                  description="Your workspace role does not have access to these settings."
                />
                <button type="button" onClick={() => router.push("/workspaces")} className={`${settingsAction} mt-3`}>
                  Return to Workspaces
                </button>
              </>
            ) : (
              <SettingsEmpty
                icon={Building}
                title="No active workspace"
                description="Create or select a workspace to manage its settings."
              />
            )}
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAFBFC]">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar />

        <main className="w-full min-w-0 flex-1 space-y-4 overflow-y-auto px-3 py-4 sm:px-5">
          <header className="space-y-3">
            <div className="flex min-w-0 items-start gap-3">
              <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl border border-violet-200 bg-violet-100 text-base font-bold text-violet-700">
                {currentWorkspace.name.charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0">
                <h1 className="text-lg font-bold leading-tight tracking-tight text-gray-900">Workspace settings</h1>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 break-words text-xs font-semibold text-slate-700">{currentWorkspace.name}</span>
                  <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                    {currentWorkspace.isOwner ? "Workspace Owner" : currentWorkspace.currentMember?.customRoleLabel || currentWorkspace.currentMember?.roleName || "Member"}
                  </span>
                </div>
              </div>
            </div>

            <div role="group" aria-label="Workspace settings sections" className={`${settingsCard} flex flex-wrap items-center gap-1 p-1`}>
              {availableTabs.map(({ id, label, icon: Icon, count }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  aria-pressed={activeTab === id}
                  className="inline-flex min-h-10 min-w-0 items-center gap-1.5 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-indigo-600 aria-pressed:bg-indigo-50 aria-pressed:text-indigo-700 sm:gap-2 sm:px-3"
                >
                  <Icon size={15} className="shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                  {Boolean(count) && (
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-600">{count}</span>
                  )}
                </button>
              ))}
            </div>
          </header>

          {!workspaceDataCurrent && (
            workspaceDataError ? (
              <div className={`${settingsCard} flex flex-wrap items-center justify-between gap-3 p-4`} role="alert">
                <p className="text-sm text-rose-700">Workspace settings could not be loaded.</p>
                <button type="button" onClick={() => void loadWorkspaceData()} className="rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  Retry
                </button>
              </div>
            ) : isLoadingWorkspaceData ? <SettingsLoading label="Loading workspace settings" /> : (
              <p className={`${settingsCard} p-4 text-sm text-slate-600`} role="status">Workspace settings are unavailable.</p>
            )
          )}

          {workspaceDataCurrent && activeTab === "roles" && (
            <section className="space-y-3">
              <div className={`${settingsCard} p-4`}>
                <SettingsPanelHeading
                  icon={Shield}
                  title="Roles & permissions"
                  description="Create roles and choose what members can do in this workspace."
                  action={canManageRoles && (
                    <button type="button" onClick={() => handleOpenRoleModal()} className={settingsAction}>
                      <Plus size={15} aria-hidden="true" />
                      Create Custom Role
                    </button>
                  )}
                />
              </div>

              {workspaceRoles.length === 0 && (
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_270px]">
                  <SettingsEmpty
                    icon={Shield}
                    title="No roles yet"
                    description="Start with a role such as Manager or Team Lead, then assign it to members."
                  />
                  <aside className="rounded-xl border border-violet-200/60 bg-violet-50/70 p-4 shadow-2xs">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900">
                      <Lock size={15} className="text-violet-600" aria-hidden="true" />
                      Default access
                    </h3>
                    <dl className="mt-3 space-y-2 text-xs">
                      <div className="rounded-lg border border-violet-100 bg-white/85 p-2.5">
                        <dt className="font-semibold text-gray-900">Workspace owner</dt>
                        <dd className="mt-0.5 text-slate-600">Full workspace access</dd>
                      </div>
                      <div className="rounded-lg border border-violet-100 bg-white/85 p-2.5">
                        <dt className="font-semibold text-gray-900">Members without a role</dt>
                        <dd className="mt-0.5 text-slate-600">Chat and assigned work</dd>
                      </div>
                    </dl>
                  </aside>
                </div>
              )}
              {workspaceRoles.length > 0 && (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {workspaceRoles.map((role) => {
                    const permCount = role.permissions?.length || 0;

                    return (
                      <div
                        key={role.id}
                        className={`${settingsCard} flex flex-col justify-between p-4 transition-colors hover:border-indigo-200`}
                      >
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="min-w-0 break-words text-sm font-bold text-gray-900">{role.name}</h3>
                            <span className="rounded-md bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700">
                              {permCount} {permCount === 1 ? "permission" : "permissions"}
                            </span>
                          </div>
                          {role.description && (
                            <p className="mt-2 break-words text-xs leading-relaxed text-slate-600">{role.description}</p>
                          )}
                          <div className="mt-3 border-t border-gray-100 pt-3">
                            <div className="flex flex-wrap gap-1">
                              {role.permissions?.slice(0, 4).map((p) => (
                                <span
                                  key={p}
                                  className="inline-flex items-center rounded-md bg-gray-50 border border-gray-200/70 px-2 py-0.5 text-[10.5px] font-semibold text-gray-700"
                                >
                                  {permissionsList.find(({ key }) => key === p)?.label ?? p.replace(":", " → ")}
                                </span>
                              ))}
                              {permCount > 4 && (
                                <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                                  +{permCount - 4} more
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="mt-5 pt-3 border-t border-gray-100 flex items-center justify-between">
                          <button
                            onClick={() => handleOpenRoleModal(role)}
                            className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors cursor-pointer"
                          >
                            <Edit3 size={13} />
                            <span>{canManageRoles ? "Edit Role" : "View Matrix"}</span>
                          </button>

                          {canManageRoles && (
                            <button
                              onClick={() => handleDeleteRole(role)}
                              className="flex items-center gap-1 text-xs font-bold text-rose-500 hover:text-rose-700 transition-colors cursor-pointer p-1 rounded-lg hover:bg-rose-50"
                              title="Delete custom role"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {workspaceDataCurrent && activeTab === "members" && (
            <div className="space-y-3">
              <div className={`${settingsCard} space-y-3 p-4`}>
                <SettingsPanelHeading
                  icon={Users}
                  title="Workspace Members"
                  description="Find members and manage their workspace roles."
                  action={canInvite && (
                    <button type="button" onClick={handleOpenInviteModal} className={settingsAction}>
                      <Mail size={15} aria-hidden="true" />
                      Invite New Member
                    </button>
                  )}
                />

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-gray-100">
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter members by role">
                    <button
                      type="button"
                      onClick={() => setRoleFilter("all")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                        roleFilter === "all"
                          ? "bg-indigo-50 text-indigo-700"
                          : "bg-gray-100/80 text-gray-600 hover:bg-gray-200/70 hover:text-gray-900"
                      }`}
                    >
                      <span>All</span>
                      <span className={`text-[10px] font-extrabold ${roleFilter === "all" ? "text-indigo-600" : "text-slate-500"}`}>
                        {workspaceMembers.length}
                      </span>
                    </button>

                    {orderedFilterRoles.map((r) => {
                      const count = roleCounts.get(r.id) || 0;
                      const isActive = roleFilter === String(r.id);
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setRoleFilter(String(r.id))}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                            isActive
                              ? "bg-indigo-50 text-indigo-700"
                              : "bg-gray-100/80 text-gray-600 hover:bg-gray-200/70 hover:text-gray-900"
                          }`}
                        >
                          <span>{r.name}</span>
                          <span className={`text-[10px] font-extrabold ${isActive ? "text-indigo-600" : "text-slate-500"}`}>
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="relative w-full lg:w-64 shrink-0">
                    <Search
                      size={14}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"
                    />
                    <input
                      type="text"
                      aria-label="Search members by name or email"
                      placeholder="Search name or email..."
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 bg-gray-50/50 py-2 pl-9 pr-8 text-xs font-medium text-gray-800 placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                    />
                    {memberSearch && (
                      <button
                        type="button"
                        aria-label="Clear member search"
                        onClick={() => setMemberSearch("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5 cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div role="region" aria-label="Workspace members list" tabIndex={0} className={`${settingsCard} overflow-x-auto focus-visible:outline-indigo-600`}>
                {filteredMembers.length === 0 ? (
                  <div className="p-12 text-center">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-gray-100 text-gray-400 mb-3">
                      <Users size={20} />
                    </div>
                    <h3 className="text-sm font-bold text-gray-900">No members match your filter</h3>
                    <p className="text-xs text-gray-500 mt-1">
                      Try clearing your search or selecting All roles.
                    </p>
                    {(memberSearch || roleFilter !== "all") && (
                      <button
                        type="button"
                        onClick={() => {
                          setMemberSearch("");
                          setRoleFilter("all");
                        }}
                        className="mt-3 rounded-xl bg-gray-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-gray-800 transition-colors cursor-pointer"
                      >
                        Reset Filters
                      </button>
                    )}
                  </div>
                ) : (
                  <table className="w-full min-w-[570px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50/80 text-[11px] font-black uppercase tracking-wider text-gray-400">
                        <th className="py-3 px-5 w-[44%]">Member</th>
                        <th className="py-3 px-5 w-[24%]">Assigned Role</th>
                        <th className="py-3 px-5 w-[18%]">Status</th>
                        <th className="py-3 px-5 w-[14%] text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-xs">
                      {filteredMembers.map((m) => {
                        // The owner row and your own row can't be managed here; the
                        // server additionally enforces permission-subset rules.
                        const isOwnerRow = m.userId === currentWorkspace.ownerId;
                        const isMe = m.userId === currentUserId;
                        const canManageThisMember =
                          !isOwnerRow && !isMe && (isOwner || canAssignRoles || canRemoveMembers);
                        const canChangeRole = canAssignRoles && canManageThisMember;
                        const canRemoveThisMember = canManageThisMember && canRemoveMembers;

                        const displayRole = isOwnerRow ? "Owner" : m.roleName || "Member";
                        const initials = (m.name || m.email || "U")
                          .trim()
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((part) => part[0]?.toUpperCase() || "")
                          .join("");

                        const avatarGradient = isOwnerRow
                          ? "from-indigo-600 to-violet-600"
                          : "from-teal-500 to-emerald-600";

                        const roleBadgeStyle = isOwnerRow
                          ? "bg-indigo-50 text-indigo-700 border-indigo-200/80"
                          : "bg-teal-50 text-teal-700 border-teal-200/80";

                        return (
                          <tr key={m.memberId} className="group hover:bg-indigo-50/25 transition-colors">
                            <td className="py-3.5 px-5">
                              <div className="flex items-center gap-3.5">
                                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr ${avatarGradient} text-[11px] font-black text-white shadow-xs`}>
                                  {initials || "U"}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-bold text-gray-900 flex items-center gap-1.5">
                                    <span className="truncate">{m.name}</span>
                                    {isOwnerRow && (
                                      <span className="rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100 px-1.5 py-0.5 text-[9.5px] font-extrabold leading-none">
                                        Owner
                                      </span>
                                    )}
                                    {isMe && !isOwnerRow && (
                                      <span className="rounded-md bg-gray-100 text-gray-600 border border-gray-200 px-1.5 py-0.5 text-[9.5px] font-extrabold leading-none">
                                        You
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-gray-400 font-medium truncate">
                                    {m.email}
                                    {m.username ? <span className="text-gray-500"> · @{m.username}</span> : null}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3.5 px-5">
                              <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${roleBadgeStyle}`}>
                                {isOwnerRow ? (
                                  <Shield size={12} className="text-indigo-600 shrink-0" />
                                ) : !canChangeRole ? (
                                  <Lock size={11} className="opacity-60 shrink-0" />
                                ) : null}
                                <span>{displayRole}</span>
                              </span>
                            </td>

                            <td className="py-3.5 px-5">
                              {m.status === "active" ? (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 text-[10.5px] font-bold text-emerald-700">
                                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                  Active
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 border border-gray-200 px-2.5 py-0.5 text-[10.5px] font-bold text-gray-600">
                                  <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
                                  Inactive
                                </span>
                              )}
                            </td>

                            <td className="py-3.5 px-5 text-right">
                              {canChangeRole || canRemoveThisMember ? (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {canChangeRole && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingMember(m);
                                        setEditingMemberRoleId(m.roleId || "");
                                      }}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600 transition-colors cursor-pointer"
                                      title="Edit role"
                                      aria-label={`Edit role for ${m.name}`}
                                    >
                                      <Edit3 size={14} />
                                    </button>
                                  )}
                                  {canRemoveThisMember && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveMember(m.userId, m.name)}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-rose-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer"
                                      title="Remove member"
                                      aria-label={`Remove ${m.name}`}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-gray-300 text-xs">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {workspaceDataCurrent && activeTab === "teams" && (
            <TeamsTab members={workspaceMembers} />
          )}

          {workspaceDataCurrent && activeTab === "invites" && (
            <div className="space-y-3">
              <div className={`${settingsCard} p-4`}>
                <SettingsPanelHeading
                  icon={Mail}
                  title="Pending Workspace Invitations"
                  description="Invite people by email and choose their workspace role."
                  action={canInvite && (
                    <button type="button" onClick={handleOpenInviteModal} className={settingsAction}>
                      <Plus size={15} aria-hidden="true" />
                      Send New Invitation
                    </button>
                  )}
                />
              </div>

              {pendingInvites.length === 0 ? (
                <SettingsEmpty
                  icon={Mail}
                  title="No pending invitations"
                  description="New invitations will appear here until they are accepted, revoked, or expired."
                />
              ) : (
                <div role="region" aria-label="Pending invitations list" tabIndex={0} className={`${settingsCard} overflow-x-auto focus-visible:outline-indigo-600`}>
                  <table className="w-full min-w-[650px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50/70 text-[11px] font-black uppercase tracking-wider text-gray-400">
                        <th className="py-3 px-5">Recipient Email</th>
                        <th className="py-3 px-5">Assigned Role</th>
                        <th className="py-3 px-5">Custom Label</th>
                        <th className="py-3 px-5">Sent Date</th>
                        <th className="py-3 px-5">Expires</th>
                        <th className="py-3 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-xs">
                      {pendingInvites.map((inv) => (
                        <tr key={inv.id} className="hover:bg-gray-50/70 transition-colors">
                          <td className="py-3.5 px-5 font-bold text-gray-900">{inv.email}</td>
                          <td className="py-3.5 px-5">
                            <span className="rounded-md bg-indigo-50 border border-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-700">
                              {inv.roleName || "Member"}
                            </span>
                          </td>
                          <td className="py-3.5 px-5 text-gray-600 font-medium">
                            {inv.customRoleLabel || "—"}
                          </td>
                          <td className="py-3.5 px-5 text-gray-400">
                            {new Date(inv.createdAt).toLocaleDateString()}
                          </td>
                          <td className="py-3.5 px-5 text-gray-500">
                            Expires {new Date(inv.expiresAt).toLocaleDateString()}
                          </td>
                          <td className="py-3.5 px-5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={() => handleCopyInviteLink(inv.token)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-bold text-gray-700 hover:bg-gray-50 shadow-2xs transition-colors cursor-pointer"
                              >
                                <Copy size={12} className="text-gray-400" />
                                <span>Copy Link</span>
                              </button>
                              <button
                                onClick={() => handleRevokeInvite(inv.id, inv.email)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50 transition-colors"
                              >
                                Revoke
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {workspaceDataCurrent && activeTab === "general" && (
            <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.65fr)]">
              <section className={`${settingsCard} p-4 sm:p-5`}>
                <SettingsPanelHeading
                  icon={SettingsIcon}
                  title="General Workspace Details"
                  description="Manage the workspace name and description."
                />

                <form onSubmit={handleSaveGeneral} className="mt-6 space-y-5">
                  <div>
                    <label htmlFor="workspace-name" className="block text-xs font-bold text-gray-700 mb-1.5">
                      Workspace Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="workspace-name"
                      required
                      disabled={!canManageWorkspace}
                      value={wsName}
                      onChange={(e) => setWsName(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-60 transition-all font-semibold"
                    />
                  </div>

                  <div>
                    <label htmlFor="workspace-slug" className="block text-xs font-bold text-gray-700 mb-1.5">
                      Workspace Slug <span className="text-gray-400 font-normal">(Read-only)</span>
                    </label>
                    <input
                      type="text"
                      id="workspace-slug"
                      readOnly
                      value={currentWorkspace.slug}
                      className="w-full rounded-xl border border-gray-200 bg-gray-100 px-3.5 py-2.5 text-sm text-gray-500 cursor-not-allowed font-mono"
                    />
                  </div>

                  <div>
                    <label htmlFor="workspace-description" className="block text-xs font-bold text-gray-700 mb-1.5">
                      Description
                    </label>
                    <textarea
                      rows={3}
                      id="workspace-description"
                      disabled={!canManageWorkspace}
                      value={wsDesc}
                      onChange={(e) => setWsDesc(e.target.value)}
                      placeholder="Briefly describe this workspace's purpose..."
                      className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-60 transition-all resize-none"
                    />
                  </div>

                  {canManageWorkspace ? (
                    <div className="pt-4 border-t border-gray-100 flex justify-end">
                      <button
                        type="submit"
                        disabled={isSavingGeneral || !wsName.trim()}
                        className="rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 transition-all cursor-pointer flex items-center gap-2"
                      >
                        {isSavingGeneral ? "Saving Changes..." : "Save Changes"}
                      </button>
                    </div>
                  ) : (
                    <div className="pt-4 border-t border-gray-100 text-xs text-gray-500 font-medium">
                      Only workspace managers can edit workspace settings.
                    </div>
                  )}
                </form>
              </section>
              <div className="space-y-3">
                {currentWorkspace.isOwner && (
                  <div className={`${settingsCard} p-4 sm:p-5`}>
                    <h3 className="text-sm font-black text-gray-900 tracking-tight flex items-center gap-2">
                      <UserCheck size={16} className="text-indigo-600" /> Transfer ownership
                    </h3>
                    <p className="text-xs text-gray-500 font-medium mt-1">
                      Hand this workspace to another active member. You&apos;ll stay on as an Admin.
                    </p>
                    {(() => {
                      const candidates = workspaceMembers.filter((m) => m.status === "active" && m.userId !== currentUserId);
                      return candidates.length === 0 ? (
                        <p className="mt-3 text-xs text-gray-400 font-medium">
                          Invite a member before transferring ownership.
                        </p>
                      ) : (
                        <div className="mt-3 flex flex-col sm:flex-row gap-2">
                          <select
                            value={newOwnerId}
                            onChange={(e) => setNewOwnerId(e.target.value ? Number(e.target.value) : "")}
                            aria-label="New owner"
                            className="flex-1 min-w-0 rounded-xl border border-gray-200 bg-gray-50/50 px-3 py-2 text-xs font-semibold text-gray-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                          >
                            <option value="">Choose the new owner…</option>
                            {candidates.map((m) => (
                              <option key={m.userId} value={m.userId}>
                                {m.name} ({m.email})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={handleTransferOwnership}
                            disabled={newOwnerId === "" || isTransferring}
                            className="shrink-0 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 transition-all cursor-pointer"
                          >
                            {isTransferring ? "Transferring…" : "Transfer ownership"}
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {!currentWorkspace.isOwner && (
                  <div className={`${settingsCard} p-4 sm:p-5`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-rose-50/60 border border-rose-200">
                      <div>
                        <div className="text-xs font-bold text-gray-900">Leave this workspace</div>
                        <div className="text-[11px] text-gray-500">You&apos;ll lose access until someone invites you again.</div>
                      </div>
                      <button
                        type="button"
                        onClick={handleLeaveWorkspace}
                        className="shrink-0 px-4 py-2 rounded-xl bg-white border border-rose-300 text-rose-600 hover:bg-rose-100 text-xs font-bold transition-all cursor-pointer"
                      >
                        Leave workspace
                      </button>
                    </div>
                  </div>
                )}

                {currentWorkspace.isOwner && (
                  <div className={`${settingsCard} p-4 sm:p-5`}>
                    <h3 className="text-sm font-black text-rose-600 tracking-tight flex items-center gap-2">
                      <Trash2 size={16} /> Danger Zone
                    </h3>
                    <p className="text-xs text-gray-500 font-medium mt-1">
                      Permanently delete this workspace and all associated projects, tasks, sprints, channels, and team files. This action cannot be undone.
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-100 bg-rose-50/60 p-3">
                      <div>
                        <div className="text-xs font-bold text-gray-900">Delete this workspace</div>
                      </div>
                      <button
                        type="button"
                        onClick={handleDeleteWorkspace}
                        className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
                      >
                        <Trash2 size={14} />
                        <span>Delete Workspace</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {workspaceDataCurrent && isRoleModalOpen && (
        <div className="fixed inset-0 z-50 flex justify-center overflow-y-auto bg-slate-950/35 p-3 backdrop-blur-xs sm:p-4">
          <div ref={roleModalRef} role="dialog" aria-modal="true" aria-labelledby="workspace-role-dialog-title" tabIndex={-1} className="w-full max-w-3xl rounded-2xl bg-white p-4 sm:p-6 shadow-xl animate-in fade-in zoom-in-95 duration-200 border border-gray-100 my-auto shrink-0">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 shadow-xs">
                  <Shield size={20} />
                </span>
                <div>
                  <h3 id="workspace-role-dialog-title" className="text-lg font-black text-gray-900 tracking-tight">
                    {editingRole
                      ? canManageRoles
                        ? `Edit Role: ${editingRole.name}`
                        : `View Role Matrix: ${editingRole.name}`
                      : "Create Custom Role"}
                  </h3>
                  <p className="text-xs text-gray-500 font-medium">
                    {canManageRoles
                      ? "Configure granular capabilities and assign permission checkboxes."
                      : "View capabilities and permissions assigned to this role."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close role dialog"
                onClick={() => setIsRoleModalOpen(false)}
                className="p-2 text-gray-400 hover:text-gray-600 rounded-xl hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveRole} className="mt-5 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="workspace-role-name" className="block text-xs font-bold text-gray-700 mb-1.5">
                    Role Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    id="workspace-role-name"
                    required
                    disabled={!canManageRoles}
                    placeholder="e.g. Tech Lead, QA Lead"
                    value={roleName}
                    onChange={(e) => setRoleName(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-60 transition-all font-semibold"
                  />
                </div>

                <div>
                  <label htmlFor="workspace-role-description" className="block text-xs font-bold text-gray-700 mb-1.5">
                    Description <span className="text-gray-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    id="workspace-role-description"
                    disabled={!canManageRoles}
                    placeholder="Brief summary of duties..."
                    value={roleDesc}
                    onChange={(e) => setRoleDesc(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-60 transition-all"
                  />
                </div>
              </div>

              {canManageRoles && (
                <div className="rounded-2xl bg-indigo-50/50 border border-indigo-100/70 p-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                    <Layers size={14} className="text-indigo-600" />
                    <span>Quick Templates:</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleApplyTemplate("all")}
                      className="rounded-lg bg-white border border-indigo-200/80 px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-600 hover:text-white transition-all cursor-pointer shadow-2xs"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyTemplate("clear")}
                      className="rounded-lg bg-white border border-gray-200 px-2.5 py-1 text-[11px] font-bold text-gray-600 hover:bg-gray-100 transition-all cursor-pointer shadow-2xs"
                    >
                      Clear All
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-gray-100">
                {permissionGroups.map((grp) => (
                  <button
                    type="button"
                    key={grp}
                    onClick={() => setPermissionGroupFilter(grp)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer ${
                      permissionGroupFilter === grp
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "text-gray-500 hover:bg-gray-100 hover:text-gray-800"
                    }`}
                  >
                    {grp}
                  </button>
                ))}
              </div>

              <div className="max-h-72 overflow-y-auto pr-1 space-y-4">
                {Object.entries(groupedPermissions)
                  .filter(
                    ([group]) =>
                      permissionGroupFilter === "All" || permissionGroupFilter === group
                  )
                  .map(([group, perms]) => (
                    <div key={group} className="rounded-2xl border border-gray-200 bg-white p-3.5">
                      <div className="text-[11px] font-black uppercase tracking-wider text-indigo-600 mb-2 flex items-center justify-between">
                        <span>{group} Permissions</span>
                        <span className="text-[10px] text-gray-400 font-semibold">
                          {perms.filter((p) => selectedPermissions.includes(p.key)).length} of{" "}
                          {perms.length} selected
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {perms.map((p) => {
                          const isChecked = selectedPermissions.includes(p.key);
                          return (
                            <label
                              key={p.key}
                              className={`flex items-start gap-2.5 p-2 rounded-xl border transition-all ${
                                !canManageRoles ? "cursor-default opacity-80" : "cursor-pointer"
                              } select-none ${
                                isChecked
                                  ? "bg-indigo-50/60 border-indigo-200 text-indigo-950 font-bold"
                                  : "border-gray-100 bg-gray-50/40 text-gray-700 hover:bg-gray-50"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={!canManageRoles}
                                onChange={(e) => {
                                  if (!canManageRoles) return;
                                  if (e.target.checked) {
                                    setSelectedPermissions([...selectedPermissions, p.key]);
                                  } else {
                                    setSelectedPermissions(
                                      selectedPermissions.filter((k) => k !== p.key)
                                    );
                                  }
                                }}
                                className="mt-0.5 h-4 w-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer disabled:cursor-not-allowed"
                              />
                              <div className="text-left">
                                <div className="text-xs">{p.label}</div>
                                {p.description && (
                                  <div className="text-[10px] text-gray-400 font-normal leading-tight mt-0.5">
                                    {p.description}
                                  </div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-gray-100">
                <span className="text-xs text-gray-500 font-bold">
                  {selectedPermissions.length} permissions assigned to this role
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsRoleModalOpen(false)}
                    className="rounded-xl px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                  >
                    {canManageRoles ? "Cancel" : "Close"}
                  </button>
                  {canManageRoles && (
                    <button
                      type="submit"
                      disabled={isSubmittingRole || !roleName.trim()}
                      className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 transition-all cursor-pointer"
                    >
                      {isSubmittingRole ? "Saving..." : "Save Role Matrix"}
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {workspaceDataCurrent && editingMember && (
        <div className="fixed inset-0 z-50 flex justify-center overflow-y-auto bg-slate-950/35 p-3 backdrop-blur-xs sm:p-4">
          <div
            ref={editMemberModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-edit-member-role-title"
            tabIndex={-1}
            className="my-auto w-full max-w-md rounded-2xl bg-white p-4 sm:p-6 shadow-xl animate-in fade-in zoom-in-95 duration-200 border border-gray-100"
          >
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Edit3 size={18} />
                </span>
                <div>
                  <h3 id="workspace-edit-member-role-title" className="text-base font-black text-gray-900 tracking-tight">
                    Edit Member Role
                  </h3>
                  <p className="text-xs text-gray-500 font-medium">
                    Update assigned role for {editingMember.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close edit role dialog"
                onClick={() => setEditingMember(null)}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveMemberRole} className="mt-4 space-y-4">
              <div className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-gray-50/70 p-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-indigo-500 to-violet-500 text-xs font-black text-white shadow-xs">
                  {editingMember.name ? editingMember.name[0].toUpperCase() : "U"}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-gray-900">{editingMember.name}</div>
                  <div className="truncate text-[11px] font-medium text-gray-400">{editingMember.email}</div>
                </div>
              </div>

              <div>
                <label htmlFor="workspace-edit-member-role-select" className="block text-xs font-bold text-gray-700 mb-1.5">
                  Assigned Role <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  id="workspace-edit-member-role-select"
                  value={editingMemberRoleId}
                  onChange={(e) => setEditingMemberRoleId(e.target.value ? Number(e.target.value) : "")}
                  className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-xs font-bold text-gray-800 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all cursor-pointer"
                >
                  <option value="">No role</option>
                  {(() => {
                    const assignableRoles = workspaceRoles.filter((role) =>
                      canGrantRole(role),
                    );
                    return (
                      <>
                        {editingMember.roleId &&
                          !assignableRoles.some((r) => r.id === editingMember.roleId) && (
                            <option value={editingMember.roleId}>
                              {editingMember.roleName || "Current Role"}
                            </option>
                          )}
                        {assignableRoles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </>
                    );
                  })()}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="rounded-xl px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isUpdatingMemberRole ||
                    !editingMemberRoleId ||
                    editingMemberRoleId === editingMember.roleId
                  }
                  className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isUpdatingMemberRole ? "Saving..." : "Save Role"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {workspaceDataCurrent && isInviteModalOpen && (
        <div className="fixed inset-0 z-50 flex justify-center overflow-y-auto bg-slate-950/35 p-3 backdrop-blur-xs sm:p-4">
          <div ref={inviteModalRef} role="dialog" aria-modal="true" aria-labelledby="workspace-invite-dialog-title" tabIndex={-1} className="my-auto w-full max-w-md rounded-2xl bg-white p-4 sm:p-6 shadow-xl animate-in fade-in zoom-in-95 duration-200 border border-gray-100">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Mail size={18} />
                </span>
                <div>
                  <h3 id="workspace-invite-dialog-title" className="text-base font-black text-gray-900 tracking-tight">
                    Invite to Workspace
                  </h3>
                  <p className="text-xs text-gray-500 font-medium">
                    Grant workspace access with a predefined role
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close invitation dialog"
                onClick={() => setIsInviteModalOpen(false)}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSendInvite} className="mt-4 space-y-4">
              <div>
                <label htmlFor="workspace-invite-email" className="block text-xs font-bold text-gray-700 mb-1.5">
                  Colleague Email <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  id="workspace-invite-email"
                  required
                  placeholder="colleague@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all font-semibold"
                />
              </div>

              <div>
                <label htmlFor="workspace-invite-role" className="block text-xs font-bold text-gray-700 mb-1.5">
                  Assigned Workspace Role{" "}
                  <span className="text-gray-400 font-normal">(optional — choose before sending)</span>
                </label>
                <select
                  id="workspace-invite-role"
                  value={inviteRoleId}
                  onChange={(e) =>
                    setInviteRoleId(e.target.value ? Number(e.target.value) : "")
                  }
                  className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-xs font-bold text-gray-800 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all cursor-pointer"
                >
                  <option value="">No role yet — assign one later</option>
                  {workspaceRoles.filter(canGrantRole).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="workspace-invite-label" className="block text-xs font-bold text-gray-700 mb-1.5">
                  Custom Role Display Label{" "}
                  <span className="text-gray-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  id="workspace-invite-label"
                  placeholder="e.g. Senior Tech Lead, Field Coordinator"
                  value={inviteCustomLabel}
                  onChange={(e) => setInviteCustomLabel(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsInviteModalOpen(false)}
                  className="rounded-xl px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingInvite || !inviteEmail.trim()}
                  className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isSubmittingInvite ? "Sending..." : "Send Invitation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
