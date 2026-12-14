"use client";

import { useState, useRef, useEffect } from "react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import {
  ChevronDown,
  Check,
  Plus,
  Shield,
  LogOut,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast, confirmDialog } from "@/lib/toast";
import { workspaceLogoSrc } from "@/lib/emailFlow";
import CreateWorkspaceDialog from "./workspaces/CreateWorkspaceDialog";

export default function WorkspaceSwitcher() {
  const {
    workspaces,
    currentWorkspace,
    currentMember,
    isLoading,
    setCurrentWorkspaceId,
    leaveWorkspace,
  } = useWorkspace();

  const [isOpen, setIsOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSelectWorkspace = (id: number) => {
    setCurrentWorkspaceId(id);
    setIsOpen(false);
    toast.success("Switched workspace");
  };

  const handleLeave = () => {
    const ws = currentWorkspace;
    if (!ws) return;
    setIsOpen(false);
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

  const roleLabel = currentWorkspace?.isOwner
    ? "Owner"
    : currentMember?.customRoleLabel || currentMember?.roleName || "Member";

  const creationDialog = isModalOpen && <CreateWorkspaceDialog onClose={() => setIsModalOpen(false)} />;

  if (!currentWorkspace && !isLoading) {
    return (
      <div className="shrink-0">
        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700"
        >
          <Plus size={14} />
          Create workspace
        </button>
        {creationDialog}
      </div>
    );
  }

  return (
    <div className="relative min-w-0 shrink" ref={dropdownRef}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex max-w-full items-center gap-2 rounded-xl border border-gray-200/90 bg-white px-2 sm:px-2.5 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50 shadow-2xs hover:border-gray-300 transition-all cursor-pointer group"
      >
        {currentWorkspace && workspaceLogoSrc(currentWorkspace) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={workspaceLogoSrc(currentWorkspace) ?? undefined}
            alt=""
            className="h-5 w-5 shrink-0 rounded-lg object-cover shadow-xs"
          />
        ) : (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-lg bg-gradient-to-tr from-indigo-600 to-violet-600 text-[10px] font-black text-white shadow-xs">
            {currentWorkspace?.name ? currentWorkspace.name[0].toUpperCase() : "W"}
          </span>
        )}
        <span className="min-w-0 max-w-[130px] truncate text-gray-900 font-bold">
          {currentWorkspace?.name || "Select Workspace"}
        </span>
        <span className="hidden sm:inline shrink-0 whitespace-nowrap rounded-md bg-indigo-50 border border-indigo-100/80 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 tracking-tight">
          {roleLabel}
        </span>
        <ChevronDown
          size={13}
          className={`shrink-0 text-gray-400 group-hover:text-gray-600 transition-transform duration-150 ${
            isOpen ? "rotate-180 text-indigo-600" : ""
          }`}
        />
      </button>

      {isOpen && (
        <div className="fixed left-3 right-3 top-14 sm:absolute sm:left-0 sm:right-auto sm:top-[calc(100%+8px)] sm:w-72 rounded-2xl border border-gray-200 bg-white p-2 shadow-xl z-50 animate-in fade-in zoom-in-95 duration-150">
          <div className="px-3 py-2 border-b border-gray-100">
            <div className="text-[10px] font-black uppercase tracking-wider text-gray-400">
              Active Workspace
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-gray-900">
                {currentWorkspace?.name}
              </span>
              <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
                {roleLabel}
              </span>
            </div>
          </div>

          <div className="my-1.5 max-h-52 overflow-y-auto space-y-0.5">
            <div className="px-3 py-1 text-[10px] font-black uppercase tracking-wider text-gray-400">
              Your Workspaces ({workspaces.length})
            </div>
            {workspaces.map((ws) => {
              const isSelected = ws.id === currentWorkspace?.id;
              const wsRole = ws.isOwner
                ? "Owner"
                : ws.currentMember?.customRoleLabel || ws.currentMember?.roleName || "Member";

              return (
                <button
                  key={ws.id}
                  onClick={() => handleSelectWorkspace(ws.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-indigo-50/80 text-indigo-950 font-bold"
                      : "text-gray-700 hover:bg-gray-50"
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    {workspaceLogoSrc(ws) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={workspaceLogoSrc(ws) ?? undefined}
                        alt=""
                        className="h-6 w-6 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-xs font-black ${
                          isSelected
                            ? "bg-indigo-600 text-white"
                            : "bg-gray-100 text-gray-700 border border-gray-200"
                        }`}
                      >
                        {ws.name[0].toUpperCase()}
                      </span>
                    )}
                    <div className="truncate">
                      <div className="truncate font-semibold text-gray-900">{ws.name}</div>
                      <div className="text-[10px] text-gray-400 font-medium">{wsRole}</div>
                    </div>
                  </div>
                  {isSelected && <Check size={14} className="text-indigo-600 shrink-0 ml-2" />}
                </button>
              );
            })}
          </div>

          <div className="pt-1.5 border-t border-gray-100 space-y-0.5">
            <button
              onClick={() => {
                setIsOpen(false);
                router.push("/workspaces/settings");
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-indigo-50/60 hover:text-indigo-700 transition-colors cursor-pointer"
            >
              <Shield size={14} className="text-indigo-600" />
              <span>Roles, Permissions & Members</span>
            </button>

            <button
              onClick={() => {
                setIsOpen(false);
                setIsModalOpen(true);
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
            >
              <Plus size={14} />
              <span>Create New Workspace</span>
            </button>

            {currentWorkspace && !currentWorkspace.isOwner && (
              <button
                onClick={handleLeave}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <LogOut size={14} />
                <span>Leave this workspace</span>
              </button>
            )}
          </div>
        </div>
      )}

      {creationDialog}
    </div>
  );
}
