"use client";

import React, { useCallback, useEffect, useState } from "react";
import AdminTopbar from "@/components/AdminTopbar";
import { useAdminSession } from "@/components/AdminAuthGuard";
import { AdminSessionChangedError, adminFetch, readAdminJson, adminGet, readApiError, type ApiResult } from "@/lib/apis";
import { toast, confirmDialog } from "@/lib/toast";
import { Users, Search, RefreshCw, Loader2, AlertCircle, ChevronLeft, ChevronRight } from "lucide-react";

/** Platform roles understood by the API. Workspace roles are managed inside each workspace. */
const PLATFORM_ROLES = ["Admin", "Member"] as const;
type PlatformRole = (typeof PLATFORM_ROLES)[number];

type WorkspaceRoleSummary = {
  workspaceId: number;
  workspaceName: string;
  roleName: string;
  customRoleLabel?: string | null;
  isOwner?: boolean;
  status: string;
};

type AdminUserRow = {
  id: number;
  name: string;
  email: string;
  role: string | null;
  department: string | null;
  status: string | null;
  createdAt?: string;
  workspaceRoles?: WorkspaceRoleSummary[];
};

const platformRole = (role: string | null): PlatformRole => (role?.toLowerCase() === "admin" ? "Admin" : "Member");
const isActiveStatus = (status: string | null) => (status || "Active").toLowerCase() === "active";

type UserPage = { items: AdminUserRow[]; total: number; page: number; pageSize: number };

const PAGE_SIZE = 50;

/** One page of the directory; the server searches name, email and department. */
const fetchUsers = (search: string, page: number) => {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (search) params.set("search", search);
  return adminGet<UserPage>(`/admin/users?${params.toString()}`, "The user directory could not be loaded.");
};

export default function AdminUsersPage() {
  const { user: currentUser } = useAdminSession();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  // The search sent to the server, a moment after typing stops.
  const [query, setQuery] = useState("");
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const applyUsers = useCallback((result: ApiResult<UserPage>) => {
    if (result.ok) {
      setUsers(Array.isArray(result.data.items) ? result.data.items : []);
      setTotal(Number(result.data.total) || 0);
      setLoadError("");
    } else {
      setLoadError(result.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    void fetchUsers(query, page).then((result) => {
      if (!cancelled) applyUsers(result);
    });
    return () => {
      cancelled = true;
    };
  }, [applyUsers, query, page, reloadKey]);

  const refresh = () => {
    setLoading(true);
    setLoadError("");
    setReloadKey((k) => k + 1);
  };

  const goToPage = (next: number) => {
    setLoading(true);
    setPage(next);
  };

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const updateUser = async (target: AdminUserRow, changes: { role?: PlatformRole; status?: "Active" | "Suspended" }, success: string) => {
    setUpdatingId(target.id);
    try {
      const res = await adminFetch(`/admin/users/${target.id}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The user could not be updated."));
        return;
      }
      const updated = await readAdminJson(res);
      if (!updated || typeof updated !== "object" || !("role" in updated) || !("status" in updated) ||
          (updated.role !== null && typeof updated.role !== "string") ||
          (updated.status !== null && typeof updated.status !== "string")) {
        throw new Error("Invalid user response");
      }
      const { role, status } = updated;
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, role, status } : u)));
      toast.success(success);
    } catch (error) {
      if (error instanceof AdminSessionChangedError) return;
      toast.error("Network error while updating the user.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleRoleChange = (target: AdminUserRow, role: PlatformRole) => {
    if (role === platformRole(target.role)) return;
    const label = target.name || target.email;
    if (role === "Admin") {
      confirmDialog({
        title: "Make platform admin?",
        message: `${label} will be able to use this console: manage every user account, themes and templates, and see platform-wide statistics.`,
        type: "warning",
        confirmText: "Make admin",
        onConfirm: () => updateUser(target, { role }, `${label} is now a platform admin.`),
      });
      return;
    }
    confirmDialog({
      title: "Remove platform admin?",
      message: `${label} will lose access to this console. Their workspace memberships are not affected.`,
      type: "warning",
      confirmText: "Remove admin",
      onConfirm: () => updateUser(target, { role }, `${label} is now a member.`),
    });
  };

  const handleToggleStatus = (target: AdminUserRow) => {
    const label = target.name || target.email;
    if (!isActiveStatus(target.status)) {
      void updateUser(target, { status: "Active" }, `${label} can sign in again.`);
      return;
    }
    confirmDialog({
      title: "Suspend account?",
      message: `${label} will be signed out and won't be able to sign in until the account is reactivated.`,
      type: "danger",
      confirmText: "Suspend",
      onConfirm: () => updateUser(target, { status: "Suspended" }, `${label} has been suspended.`),
    });
  };


  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <AdminTopbar title="Users" subtitle="Platform roles and account access" />

      <div className="flex-1 overflow-y-auto p-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div className="relative max-w-sm w-full">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, email or department..."
              aria-label="Search users"
              className="w-full bg-white border border-gray-200/80 rounded-xl pl-9 pr-3.5 py-2 text-xs font-semibold text-gray-900 focus:outline-none focus:border-indigo-500 shadow-2xs"
            />
          </div>

          <button
            onClick={refresh}
            disabled={loading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-gray-200/80 text-xs font-bold text-gray-700 hover:bg-gray-50 shadow-2xs transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>

        <p className="text-[11.5px] font-medium text-gray-500">
          Platform admins can use this console. Access inside a workspace always comes from that workspace&apos;s own
          roles, for admins and members alike.
        </p>

        {loadError && (
          <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs font-semibold text-rose-700" role="alert">
            <AlertCircle size={16} className="shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        <div className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-x-auto" aria-busy={loading}>
          {loading && users.length === 0 ? (
            <div className="py-24 flex items-center justify-center text-gray-600 gap-2">
              <Loader2 className="animate-spin" size={20} />
              <span className="text-sm font-semibold">Loading users...</span>
            </div>
          ) : loadError && users.length === 0 ? (
            <div className="py-16 text-center text-gray-600">
              <AlertCircle size={32} className="mx-auto mb-2 text-gray-500" />
              <p className="text-sm font-bold">User list unavailable.</p>
            </div>
          ) : users.length === 0 ? (
            <div className="py-16 text-center text-gray-600">
              <Users size={32} className="mx-auto mb-2 text-gray-500" />
              <p className="text-sm font-bold text-gray-700">No users found</p>
              {query && <p className="text-xs text-gray-600 mt-0.5">Try a different search term.</p>}
            </div>
          ) : (
            <table className="w-full min-w-[720px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50 text-[11.5px] font-bold text-gray-500 uppercase tracking-wider">
                  <th className="py-3 px-5">User</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Workspace Role</th>
                  <th className="py-3 px-4">Platform role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {users.map((u) => {
                  const isActive = isActiveStatus(u.status);
                  const isUpdating = updatingId === u.id;
                  const isSelf = u.id === currentUser.id;

                  return (
                    <tr key={u.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-500 to-purple-500 flex items-center justify-center text-white font-black text-xs shadow-2xs">
                            {(u.name || u.email || "U").charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-extrabold text-gray-900 text-xs">
                              {u.name}
                              {isSelf && <span className="ml-1.5 text-[10px] font-bold text-indigo-600">(you)</span>}
                            </p>
                            <p className="text-[11px] text-gray-600 font-medium">{u.email}</p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-semibold text-gray-600">{u.department || "—"}</td>

                      <td className="py-3.5 px-4">
                        {u.workspaceRoles && u.workspaceRoles.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {u.workspaceRoles.map((ws) => (
                              <span
                                key={`${u.id}-${ws.workspaceId}`}
                                className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 border border-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-800"
                                title={ws.workspaceName}
                              >
                                <span className="text-indigo-800 font-semibold truncate max-w-[110px]">
                                  {ws.workspaceName}:
                                </span>
                                <span>{ws.roleName}</span>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <select
                          value={platformRole(u.role)}
                          onChange={(e) => handleRoleChange(u, e.target.value as PlatformRole)}
                          disabled={isUpdating || isSelf}
                          title={isSelf ? "You can't change your own role" : undefined}
                          aria-label={`Platform role for ${u.name || u.email}`}
                          className="bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1 text-xs font-bold text-gray-800 focus:outline-none focus:border-indigo-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {PLATFORM_ROLES.map((role) => (
                            <option key={role} value={role}>
                              {role}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-black uppercase tracking-wide ${
                            isActive
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-rose-50 text-rose-700 border border-rose-200"
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${isActive ? "bg-emerald-500" : "bg-rose-500"}`} />
                          {isActive ? "Active" : u.status}
                        </span>
                      </td>

                      <td className="py-3.5 px-5 text-right">
                        {isSelf ? (
                          <span className="text-[11px] font-semibold text-gray-600">—</span>
                        ) : (
                          <button
                            onClick={() => handleToggleStatus(u)}
                            disabled={isUpdating}
                            className={`px-3 py-1.5 rounded-xl font-bold text-[11px] transition-all cursor-pointer disabled:opacity-60 ${
                              isActive
                                ? "bg-rose-50 hover:bg-rose-100 text-rose-700"
                                : "bg-emerald-50 hover:bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {isUpdating ? "Updating..." : isActive ? "Suspend" : "Reactivate"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {total > 0 && (
          <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
            <span>
              {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} users
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => goToPage(page - 1)}
                disabled={page <= 1 || loading}
                className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
              >
                <ChevronLeft size={13} /> Previous
              </button>
              <span>
                Page {page} of {pageCount}
              </span>
              <button
                onClick={() => goToPage(page + 1)}
                disabled={page >= pageCount || loading}
                className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
              >
                Next <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
