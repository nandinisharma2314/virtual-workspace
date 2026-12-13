"use client";

import type { ChatInfo, ChatMember, ChatTask } from "@/lib/chatTypes";
import Avatar from "@/components/Avatar";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import { toast, confirmDialog } from "@/lib/toast";
import {
  X,
  Pencil,
  UserPlus,
  Users,
  Search,
  FileText,
  Link,
  LogOut,
  MoreVertical,
  Lock,
  Trash2,
  CheckCircle2,
  RotateCcw,
  Clock,
  Mic,
} from "lucide-react";

import { useCallback, useEffect, useState } from "react";

type Props = {
  onClose?: () => void;
  channelId: string;
  onUpdate?: () => void; // Optional callback if parent wants to refresh
};

const cleanName = (name?: string) => (name || "").replace(/^#\s*/, "");

/** Due dates are calendar dates stored at UTC midnight; format them without shifting the day. */
const formatDueDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

const isVoiceNoteName = (name: string) => /^Voice message \(\d+s\)\.(m4a|webm)$/i.test(name);

export default function ChatInfoPanel({ onClose, channelId, onUpdate }: Props) {
  const [info, setInfo] = useState<ChatInfo | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [isSavingInfo, setIsSavingInfo] = useState(false);

  const [isAddingMember, setIsAddingMember] = useState(false);
  const [memberEmail, setMemberEmail] = useState("");
  const [groupNameInput, setGroupNameInput] = useState("");
  const [dmMemberSearch, setDmMemberSearch] = useState("");
  const [addMemberError, setAddMemberError] = useState("");
  const [addMemberSuccess, setAddMemberSuccess] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [resendingEmail, setResendingEmail] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [allUsers, setAllUsers] = useState<ChatMember[]>([]);

  const [activeMemberMenu, setActiveMemberMenu] = useState<number | null>(null);
  const [memberActionLoading, setMemberActionLoading] = useState<number | null>(null);

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showMore, setShowMore] = useState(false);
  const [viewAllMembers, setViewAllMembers] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const isDirectMessage = channelId.startsWith("dm-");
  const isGeneralChannel = Boolean(info?.isGeneral);
  const isTeamGroup = Boolean(info?.teamId);
  const canManage = Boolean(info?.canManage);
  const isCreator = Boolean(currentUserId && info?.creatorId === currentUserId);
  const canLeave = !isDirectMessage && !isGeneralChannel && Boolean(info) && !isCreator;
  const canInvite = isDirectMessage || (!isGeneralChannel && canManage);

  useEffect(() => {
    fetch(`${API_URL}/auth/me`, { headers: getAuthHeaders() })
      .then(res => (res.ok ? res.json() : null))
      .then(user => { if (user?.id) setCurrentUserId(Number(user.id)); })
      .catch(() => {});
  }, []);

  const handleCopyLink = async () => {
    // A plain link to the channel; it never contains session details.
    const url = `${window.location.origin}/chat?channel=${encodeURIComponent(channelId)}`;
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy the link.");
    }
  };

  const fetchInfo = useCallback(async () => {
    return fetch(`${API_URL}/chat/info/${encodeURIComponent(channelId)}`, {
        headers: getAuthHeaders()
      })
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          setInfo(data);
          setEditName(cleanName(data.name));
          setEditDesc(data.description || "");
        }

        const usersRes = await fetch(`${API_URL}/chat/direct-message-users`, { headers: getAuthHeaders() });
        if (usersRes.ok) {
          const data = await usersRes.json();
          if (Array.isArray(data)) setAllUsers(data);
        }
      })
      .catch((e) => {
        console.error(e);
      });
  }, [channelId]);

  useEffect(() => {
    fetchInfo();
  }, [fetchInfo]);

  const handleCreatePersonalGroup = async (thirdUserId: number) => {
    const existingOtherIds = (info?.members ?? [])
      .map((m) => m.id)
      .filter((id) => id !== currentUserId);
    const participantIds = Array.from(new Set([...existingOtherIds, thirdUserId]));
    if (participantIds.length < 2) return;

    setIsAdding(true);
    setAddMemberError("");
    setAddMemberSuccess("");
    try {
      const res = await fetch(`${API_URL}/chat/direct-group`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          participantIds,
          name: groupNameInput.trim() || undefined,
        }),
      });
      if (!res.ok) {
        setAddMemberError(await readApiError(res, "Failed to create group chat"));
        return;
      }
      const created = await res.json();
      toast.success(`Group "${created.name}" created!`);
      setIsAddingMember(false);
      setGroupNameInput("");
      setDmMemberSearch("");
      window.dispatchEvent(new CustomEvent("refresh-chat-channels"));
      window.dispatchEvent(new CustomEvent("select-chat-channel", { detail: { channelId: created.id } }));
    } catch {
      setAddMemberError("Failed to create group chat");
    } finally {
      setIsAdding(false);
    }
  };

  const handleAddMember = async (targetEmail?: string) => {
    const emailToUse = (targetEmail || memberEmail).trim();
    if (!emailToUse) return;
    setIsAdding(true);
    setAddMemberError("");
    setAddMemberSuccess("");
    try {
      const res = await fetch(`${API_URL}/chat/members/${encodeURIComponent(channelId)}`, {
        method: "POST",
        headers: getAuthHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({ email: emailToUse })
      });
      if (!res.ok) {
        setAddMemberError(await readApiError(res, "Failed to invite member"));
        return;
      }
      const data = await res.json();
      setMemberEmail("");
      setAddMemberSuccess(data.message || "Invitation sent");
      setTimeout(() => setAddMemberSuccess(""), 4000);
      fetchInfo();
      window.dispatchEvent(new CustomEvent("refresh-chat-channels"));
    } catch {
      setAddMemberError("An error occurred");
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveMember = (memberId: number, memberName: string) => {
    confirmDialog({
      title: "Remove Member",
      message: `Are you sure you want to remove ${memberName} from this channel?`,
      variant: "danger",
      confirmText: "Remove Member",
      onConfirm: async () => {
        setMemberActionLoading(memberId);
        try {
          const res = await fetch(`${API_URL}/chat/channels/${encodeURIComponent(channelId)}/members/${memberId}`, {
            method: "DELETE",
            headers: getAuthHeaders()
          });
          if (res.ok) {
            setActiveMemberMenu(null);
            toast.success(`${memberName} removed from channel.`);
            await fetchInfo();
            window.dispatchEvent(new CustomEvent("refresh-chat-channels"));
          } else {
            toast.error(await readApiError(res, "Failed to remove member"));
          }
        } catch (e) {
          console.error(e);
          toast.error("Error removing member");
        } finally {
          setMemberActionLoading(null);
        }
      }
    });
  };

  const handleLeaveChannel = () => {
    setShowMore(false);
    confirmDialog({
      title: "Leave Channel",
      message: `You will stop receiving messages from #${cleanName(info?.name)}. You can rejoin if someone invites you again.`,
      variant: "danger",
      confirmText: "Leave Channel",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/chat/channels/${encodeURIComponent(channelId)}/leave`, {
            method: "POST",
            headers: getAuthHeaders(),
          });
          if (!res.ok) {
            toast.error(await readApiError(res, "Couldn't leave the channel"));
            return;
          }
          toast.success(`You left #${cleanName(info?.name)}.`);
          // The sidebar reloads its channels and moves back to #general.
          window.dispatchEvent(new CustomEvent("refresh-chat-channels"));
        } catch {
          toast.error("Couldn't leave the channel");
        }
      },
    });
  };

  const handleRevokeInvitation = async (targetUserId: number) => {
    try {
      const res = await fetch(`${API_URL}/chat/channels/${encodeURIComponent(channelId)}/invitations/${targetUserId}`, {
        method: "DELETE",
        headers: getAuthHeaders()
      });
      if (res.ok) {
        await fetchInfo();
      } else {
        toast.error(await readApiError(res, "Couldn't cancel the invitation"));
      }
    } catch (e) {
      console.error(e);
      toast.error("Couldn't cancel the invitation");
    }
  };

  const handleResendInvitation = async (email: string) => {
    setResendingEmail(email);
    try {
      const res = await fetch(`${API_URL}/chat/members/${encodeURIComponent(channelId)}`, {
        method: "POST",
        headers: getAuthHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({ email })
      });
      if (res.ok) {
        const data = await res.json();
        toast.success(data.message || `Invitation sent to ${email}`);
        await fetchInfo();
      } else {
        toast.error(await readApiError(res, "Failed to resend invitation"));
      }
    } catch {
      toast.error("Failed to resend invitation");
    } finally {
      setResendingEmail(null);
    }
  };

  const handleSaveInfo = async () => {
    const name = cleanName(editName).trim();
    if (!name) {
      toast.error("Channel name can't be empty");
      return;
    }
    setIsSavingInfo(true);
    try {
      const res = await fetch(`${API_URL}/chat/info/${encodeURIComponent(channelId)}`, {
        method: "PATCH",
        headers: getAuthHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({ name, description: editDesc.trim() })
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "Couldn't save the channel details"));
        return;
      }
      setIsEditing(false);
      await fetchInfo();
      window.dispatchEvent(new CustomEvent("refresh-chat-channels"));
      onUpdate?.(); // Reloads the conversation header
    } catch (e) {
      console.error("Failed to save", e);
      toast.error("Couldn't save the channel details");
    } finally {
      setIsSavingInfo(false);
    }
  };

  const toggleTask = async (task: ChatTask) => {
    const previousStatus = task.status;
    const newStatus = task.status === "done" ? "todo" : "done";
    const setStatus = (status: string) =>
      setInfo((prev) => prev ? {
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === task.id ? { ...t, status } : t)),
      } : prev);
    setStatus(newStatus);
    try {
      const res = await fetch(`${API_URL}/tasks/${task.id}`, {
        method: "PATCH",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: newStatus }),
      });
      if (!res.ok) {
        setStatus(previousStatus);
        toast.error(await readApiError(res, "The task could not be updated"));
      }
    } catch {
      setStatus(previousStatus);
      toast.error("The task could not be updated");
    }
  };

  const showTab = (tab: string) => window.dispatchEvent(new CustomEvent("switch-chat-tab", { detail: { tab } }));

  const members = info?.members ?? [];
  const sortedMembers = [...members].sort((a, b) => {
    if (a.id === currentUserId) return -1;
    if (b.id === currentUserId) return 1;
    return a.name.localeCompare(b.name);
  });
  const visibleMembers = sortedMembers.filter((m) => m.name.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="fixed inset-y-0 right-0 z-40 w-full max-w-[340px] shadow-2xl lg:shadow-none lg:static lg:z-auto lg:w-[325px] xl:w-[340px] shrink-0 bg-[#FAFBFC] flex flex-col h-full overflow-hidden border-l border-gray-200/80 text-[#111827] select-none">
      {/* Header Bar */}
      <div className="h-12 shrink-0 border-b border-gray-200/80 px-4 flex items-center justify-between bg-white z-10">
        <h2 className="text-[14px] font-bold text-gray-900">
          {isDirectMessage ? "Conversation info" : "Channel info"}
        </h2>
        <button
          onClick={onClose}
          className="p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-50 rounded-lg transition-colors"
          title="Close panel"
          aria-label="Close panel"
        >
          <X size={17} strokeWidth={2.2} />
        </button>
      </div>

      <div className="flex-1 min-h-0 px-3.5 py-3.5 flex flex-col overflow-y-auto gap-3">

        {/* Channel / Profile Card */}
        {isEditing ? (
          <div className="shrink-0 flex flex-col gap-2 p-3.5 bg-white rounded-2xl border border-gray-200/90 shadow-2xs">
            <input
              value={editName}
              onChange={e => setEditName(e.target.value)}
              maxLength={80}
              className="w-full bg-gray-50/50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-[13px] font-extrabold text-gray-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
              placeholder="Channel name"
              aria-label="Channel name"
            />
            <textarea
              value={editDesc}
              onChange={e => setEditDesc(e.target.value)}
              maxLength={1000}
              className="w-full bg-gray-50/50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-[11.5px] font-medium text-gray-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 resize-none h-16"
              placeholder="What is this channel about?"
              aria-label="Channel description"
            />
            <div className="flex justify-end gap-1.5 mt-1">
              <button
                onClick={() => {
                  setIsEditing(false);
                  setEditName(cleanName(info?.name));
                  setEditDesc(info?.description || "");
                }}
                className="px-3 py-1.5 text-[11px] font-bold text-gray-500 hover:bg-gray-100 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveInfo}
                disabled={isSavingInfo}
                className="px-3 py-1.5 text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors shadow-2xs"
              >
                {isSavingInfo ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        ) : (
          <div className="shrink-0 rounded-2xl border border-gray-200/80 bg-white p-3.5 shadow-2xs">
            <div className="flex items-start gap-3">
              {isDirectMessage ? (
                <Avatar person={cleanName(info?.name).replace(/^@/, "")} name={cleanName(info?.name).replace(/^@/, "")} avatar={info?.avatar} size={44} />
              ) : isGeneralChannel ? (
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-violet-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Users size={20} strokeWidth={2.2} />
                </div>
              ) : (
                <div className={`w-11 h-11 rounded-2xl ${info?.bgGradient && info.bgGradient !== "white" && info.bgGradient.startsWith("from-") ? `bg-gradient-to-br ${info.bgGradient} text-white` : "bg-amber-50 text-amber-700 border border-amber-200/70"} font-black text-2xl flex items-center justify-center shrink-0 shadow-2xs`}>
                  <Lock size={19} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[14.5px] font-extrabold text-gray-900 truncate">
                    {info
                      ? isDirectMessage
                        ? info.name.replace(/^@/, "")
                        : isGeneralChannel
                          ? "Common Group"
                          : `#${cleanName(info.name)}`
                      : ""}
                  </span>
                  {isDirectMessage && info?.role && (
                    <span className="rounded-md bg-indigo-50 border border-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                      {info.role}
                    </span>
                  )}
                  {canManage && !isDirectMessage && (
                    <button
                      onClick={() => setIsEditing(true)}
                      className="text-gray-400 hover:text-indigo-600 p-1 rounded-lg hover:bg-indigo-50 transition-colors"
                      title="Edit channel details"
                      aria-label="Edit channel details"
                    >
                      <Pencil size={12.5} strokeWidth={2.2} />
                    </button>
                  )}
                </div>
                {!isDirectMessage && info?.description && (
                  <p className="text-[11.5px] font-medium text-gray-500 mt-1 leading-snug break-words">
                    {info.description}
                  </p>
                )}
                {isDirectMessage && info?.members && (() => {
                  const other = info.members.find((m) => m.id !== currentUserId) || info.members[0];
                  return other?.email ? (
                    <p className="text-[11.5px] font-medium text-gray-500 mt-0.5 truncate">{other.email}</p>
                  ) : null;
                })()}
                {!isGeneralChannel && !isDirectMessage && info && (
                  <div className="inline-flex items-center gap-1 mt-1.5 text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200/60">
                    <Lock size={10} strokeWidth={2.5} />
                    <span>{isTeamGroup ? "Assigned team group" : "Personal group"}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Action Toolbar Row */}
            <div className="mt-3 pt-3 border-t border-gray-100 grid grid-flow-col auto-cols-fr gap-1.5">
              {canInvite && (
                <button
                  onClick={() => setIsAddingMember(!isAddingMember)}
                  className={`flex flex-col items-center gap-1 rounded-xl py-2 px-1 text-[11px] font-bold transition-all cursor-pointer ${
                    isAddingMember
                      ? "bg-indigo-50 text-indigo-700"
                      : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                  }`}
                  title={isDirectMessage ? "Add person to create group chat" : "Add people to channel"}
                  aria-label={isDirectMessage ? "Add person to create group chat" : "Add people to channel"}
                >
                  <UserPlus size={15} strokeWidth={2.1} />
                  <span>{isDirectMessage ? "Add to group" : "Add"}</span>
                </button>
              )}
              <button
                onClick={() => setViewAllMembers(!viewAllMembers)}
                className={`flex flex-col items-center gap-1 rounded-xl py-2 px-1 text-[11px] font-bold transition-all cursor-pointer ${
                  viewAllMembers
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                }`}
                aria-label="Show members"
              >
                <Users size={15} strokeWidth={2.1} />
                <span>Members</span>
              </button>
              <button
                onClick={() => setShowSearch(!showSearch)}
                className={`flex flex-col items-center gap-1 rounded-xl py-2 px-1 text-[11px] font-bold transition-all cursor-pointer ${
                  showSearch
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                }`}
                aria-label="Search members"
              >
                <Search size={15} strokeWidth={2.1} />
                <span>Search</span>
              </button>
              {!isDirectMessage && (
                <div className="relative flex">
                  <button
                    onClick={() => setShowMore(!showMore)}
                    className={`w-full flex flex-col items-center gap-1 rounded-xl py-2 px-1 text-[11px] font-bold transition-all cursor-pointer ${
                      showMore
                        ? "bg-gray-100 text-gray-900"
                        : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                    }`}
                    aria-label="More actions"
                  >
                    <MoreVertical size={15} strokeWidth={2.1} />
                    <span>More</span>
                  </button>

                  {showMore && (
                    <div className="absolute top-12 right-0 w-44 bg-white rounded-xl shadow-lg border border-gray-100 py-1 z-50 overflow-hidden">
                      <button
                        onClick={handleCopyLink}
                        className="w-full px-3 py-2 text-[12px] font-semibold text-gray-700 flex items-center gap-2 hover:bg-gray-50 transition-colors"
                      >
                        <Link size={14} className={linkCopied ? "text-green-500" : "text-gray-400"} />
                        {linkCopied ? "Copied!" : "Copy link"}
                      </button>
                      {canLeave && (
                        <>
                          <div className="h-px bg-gray-100 w-full my-0.5" />
                          <button
                            onClick={handleLeaveChannel}
                            className="w-full px-3 py-2 text-[12px] font-semibold text-red-600 flex items-center gap-2 hover:bg-red-50 transition-colors"
                          >
                            <LogOut size={14} className="text-red-500" />
                            Leave channel
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Add Member Section (Personal DMs -> create group chat, Personal Group -> add member, Team Group -> Admin/Manager only) */}
        {isAddingMember && canInvite && (
          <div className="shrink-0 bg-white p-3.5 border border-indigo-200/80 rounded-2xl flex flex-col gap-2.5 shadow-2xs">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-bold text-gray-900 flex items-center gap-1.5">
                <UserPlus size={14} className="text-indigo-600" />
                <span>
                  {isDirectMessage
                    ? "Add teammate to create group"
                    : `Add people to #${cleanName(info?.name)}`}
                </span>
              </label>
              <button
                onClick={() => setIsAddingMember(false)}
                className="text-gray-400 hover:text-gray-600 p-0.5 rounded transition-colors"
                aria-label="Close"
              >
                <X size={14} />
              </button>
            </div>

            {isDirectMessage ? (
              <>
                <input
                  type="text"
                  value={groupNameInput}
                  onChange={e => setGroupNameInput(e.target.value)}
                  placeholder="Group name (optional)"
                  aria-label="Group name"
                  className="w-full bg-gray-50/70 border border-gray-200 rounded-xl px-2.5 py-1.5 text-[12px] focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <input
                  type="text"
                  value={dmMemberSearch}
                  onChange={e => setDmMemberSearch(e.target.value)}
                  placeholder="Search teammate..."
                  aria-label="Search teammate"
                  className="w-full bg-gray-50/70 border border-gray-200 rounded-xl px-2.5 py-1.5 text-[12px] focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              </>
            ) : (
              <div className="flex gap-1.5">
                <input
                  type="email"
                  value={memberEmail}
                  onChange={e => setMemberEmail(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddMember(); }}
                  placeholder="name@company.com"
                  aria-label="Email address"
                  className="flex-1 min-w-0 bg-gray-50/70 border border-gray-200 rounded-xl px-2.5 py-1.5 text-[12px] focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <button
                  onClick={() => handleAddMember()}
                  disabled={isAdding || !memberEmail.trim()}
                  className="bg-indigo-600 text-white px-3 py-1.5 rounded-xl text-[12px] font-bold hover:bg-indigo-700 disabled:opacity-50 transition-colors shrink-0 cursor-pointer"
                >
                  {isAdding ? "Adding..." : "Add"}
                </button>
              </div>
            )}

            {addMemberError && (
              <p className="text-[11px] text-red-500 font-medium">{addMemberError}</p>
            )}

            {addMemberSuccess && (
              <p className="text-[11px] text-emerald-600 font-bold flex items-center gap-1">
                <CheckCircle2 size={13} />
                <span>{addMemberSuccess}</span>
              </p>
            )}

            {(() => {
              const memberIds = new Set(members.map((m) => m.id));
              const pendingIds = new Set((info?.pendingMembers ?? []).map((m) => m.id));
              const q = dmMemberSearch.trim().toLowerCase();
              const nonMembers = allUsers.filter(
                (u) =>
                  !memberIds.has(u.id) &&
                  !pendingIds.has(u.id) &&
                  (!isDirectMessage || !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)),
              );
              if (nonMembers.length === 0) return null;

              return (
                <div className="mt-0.5">
                  <span className="text-[10.5px] font-bold text-gray-500 uppercase tracking-wider block mb-1.5">
                    Workspace teammates
                  </span>
                  <div className="max-h-36 overflow-y-auto divide-y divide-gray-100 bg-gray-50/40 rounded-xl border border-gray-200/80">
                    {nonMembers.map(u => (
                      <div key={u.id} className="flex items-center justify-between p-1.5 px-2.5 hover:bg-white transition-colors">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar person={u.name.split(' ')[0].toLowerCase()} name={u.name} avatar={u.avatar} size={22} />
                          <div className="truncate">
                            <p className="text-[11.5px] font-bold text-gray-800 truncate leading-tight">{u.name}</p>
                            <p className="text-[10px] text-gray-600 truncate">{u.role || u.email}</p>
                          </div>
                        </div>
                        <button
                          onClick={() =>
                            isDirectMessage
                              ? handleCreatePersonalGroup(u.id)
                              : handleAddMember(u.email)
                          }
                          disabled={isAdding}
                          className="px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-extrabold transition-colors shrink-0 ml-1 cursor-pointer"
                        >
                          {isDirectMessage ? "+ Group" : "+ Invite"}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* Members Section */}
        <div className="shrink-0 rounded-2xl border border-gray-200/80 bg-white p-3.5 flex flex-col gap-2 shadow-2xs">
          {showSearch && (
            <div className="pb-1">
              <input
                type="text"
                placeholder="Search members..."
                aria-label="Search members"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              />
            </div>
          )}
          <div className="flex items-center justify-between mb-1">
            <span className="text-[12px] font-bold text-gray-900">
              Members ({members.length})
            </span>
            <button
              onClick={() => {
                setViewAllMembers(!viewAllMembers);
                if (showSearch) setShowSearch(false);
              }}
              className="text-[11.5px] font-bold text-[#2563EB] hover:underline"
            >
              {viewAllMembers || showSearch ? "Show less" : "View all"}
            </button>
          </div>

          {members.length > 0 ? (
            viewAllMembers || showSearch ? (
              <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
                {visibleMembers.map((m) => {
                  const isYou = m.id === currentUserId;
                  return (
                    <div key={m.id} className="flex items-center justify-between group py-1 relative">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar person={m.avatarPerson} name={m.name} avatar={m.avatar} size={32} ring />
                        <div className="flex flex-col min-w-0">
                          <span className="text-[13px] font-semibold text-gray-900 leading-tight truncate">
                            {m.name} {isYou && <span className="text-gray-500 font-normal">(You)</span>}
                          </span>
                          <span className="text-[11px] text-gray-500 leading-tight mt-0.5">
                            {info?.creatorId === m.id
                              ? `${m.role || "Member"} · Channel creator`
                              : m.role || "Member"}
                          </span>
                        </div>
                      </div>
                      {canManage && !isYou && !isGeneralChannel && !isDirectMessage && info?.creatorId !== m.id && (
                        <div className="relative">
                          <button
                            onClick={() => setActiveMemberMenu(activeMemberMenu === m.id ? null : m.id)}
                            className="text-gray-400 hover:text-gray-700 p-1.5 rounded-full hover:bg-gray-100 transition-colors"
                            title="Member actions"
                            aria-label={`Actions for ${m.name}`}
                          >
                            <MoreVertical size={16} strokeWidth={2.2} />
                          </button>
                          {activeMemberMenu === m.id && (
                            <div className="absolute right-0 top-7 w-44 bg-white rounded-xl shadow-xl border border-gray-200 py-1 z-40 overflow-hidden">
                              <button
                                onClick={() => handleRemoveMember(m.id, m.name)}
                                disabled={memberActionLoading === m.id}
                                className="w-full px-3 py-2 text-[12px] font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 transition-colors disabled:opacity-50"
                              >
                                <Trash2 size={13} className="text-rose-500 shrink-0" />
                                <span>Remove from channel</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {visibleMembers.length === 0 && (
                  <div className="text-[11.5px] text-gray-500 text-center py-2">No members found.</div>
                )}
              </div>
            ) : (
              <div className="flex items-center -space-x-1.5 overflow-hidden">
                {sortedMembers.slice(0, 6).map((m) => (
                  <Avatar key={m.id} person={m.avatarPerson} name={m.name} avatar={m.avatar} size={26} ring />
                ))}
                {members.length > 6 && (
                  <button
                    className="flex h-[26px] items-center justify-center rounded-full bg-blue-50 text-blue-600 font-black px-2 text-[11px] ring-2 ring-white shadow-2xs"
                    onClick={() => setViewAllMembers(true)}
                  >
                    +{members.length - 6}
                  </button>
                )}
              </div>
            )
          ) : (
            <div className="text-[12px] text-gray-500 italic py-1">No members yet.</div>
          )}

          {canManage && info?.pendingMembers && info.pendingMembers.length > 0 && (
            <div className="mt-2 pt-2 border-t border-gray-100">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-bold text-amber-800 flex items-center gap-1">
                  <Clock size={12} className="text-amber-600" />
                  Pending Invitations ({info.pendingMembers.length})
                </span>
              </div>

              <div className="space-y-1 max-h-28 overflow-y-auto">
                {info.pendingMembers.map((pm) => (
                  <div key={pm.id} className="flex items-center justify-between p-1.5 px-2 bg-amber-50/60 rounded-lg border border-amber-200/50">
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar person={pm.avatarPerson} name={pm.name} avatar={pm.avatar} size={22} ring />
                      <div className="truncate">
                        <p className="text-[11px] font-bold text-gray-800 truncate leading-tight">{pm.name}</p>
                        <p className="text-[9.5px] text-amber-700 font-medium truncate">{pm.email}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleResendInvitation(pm.email)}
                        disabled={resendingEmail === pm.email}
                        className="text-[10px] font-bold text-blue-600 hover:text-blue-700 hover:bg-blue-50 px-1.5 py-0.5 rounded transition-colors disabled:opacity-50 flex items-center gap-1"
                        title="Resend invitation email"
                      >
                        {resendingEmail === pm.email ? (
                          <span>Sending...</span>
                        ) : (
                          <>
                            <RotateCcw size={10} strokeWidth={2.5} />
                            <span>Resend</span>
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => handleRevokeInvitation(pm.id)}
                        className="text-[10px] font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 px-1.5 py-0.5 rounded transition-colors"
                        title="Cancel invitation"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Tasks Section */}
        {!isDirectMessage && (
          <div className="shrink-0 rounded-2xl border border-gray-200/80 bg-white p-3.5 shadow-2xs">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[12px] font-bold text-gray-900">
                  Tasks
                </span>
                <button
                  onClick={() => showTab("Tasks")}
                  className="text-[11.5px] font-bold text-[#2563EB] hover:underline cursor-pointer"
                >
                  View all
                </button>
              </div>
              <ul className="space-y-1">
                {info && info.tasks.length > 0 ? info.tasks.slice(0, 5).map((t) => (
                  <li key={t.id} className="flex items-center gap-2.5 p-1 rounded-lg hover:bg-gray-50/80 transition-colors">
                    <input
                      type="checkbox"
                      checked={t.status === 'done'}
                      onChange={() => toggleTask(t)}
                      aria-label={`Mark ${t.title} as ${t.status === 'done' ? 'not done' : 'done'}`}
                      className="h-3.5 w-3.5 mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                    />
                    <div className="min-w-0 flex-1 flex items-baseline justify-between gap-1">
                      <span className={`text-[12px] font-bold truncate ${t.status === 'done' ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                        {t.title}
                      </span>
                      <span className={`text-[10.5px] font-extrabold ${t.color} shrink-0`}>
                        {t.priority}
                        {t.dueDate && <span className="text-gray-400 font-medium"> • {formatDueDate(t.dueDate)}</span>}
                      </span>
                    </div>
                  </li>
                )) : (
                  <li className="list-none text-[12px] text-gray-600 text-center py-2">No tasks for this channel</li>
                )}
              </ul>
            </div>
        )}

        {/* Files Section */}
        <div className="shrink-0 rounded-2xl border border-gray-200/80 bg-white p-3.5 shadow-2xs pb-3">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[12px] font-bold text-gray-900">
              Shared Files
            </span>
            <button
              onClick={() => showTab("Files")}
              className="text-[11.5px] font-bold text-[#2563EB] hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>
          <ul className="space-y-1">
            {info?.files && info.files.length > 0 ? (
              info.files.map((file, i: number) => (
                <li key={`${file.fileId ?? file.name}-${i}`}>
                  <button
                    className="w-full flex items-center gap-2.5 p-1 rounded-lg hover:bg-gray-50/80 transition-colors text-left"
                    onClick={() => showTab("Files")}
                  >
                    <div className="h-8 w-8 rounded-lg flex items-center justify-center shrink-0 bg-blue-100 text-blue-600">
                      {isVoiceNoteName(file.name) ? <Mic size={14} /> : <FileText size={14} />}
                    </div>
                    <div className="min-w-0 flex-1 flex flex-col">
                      <span className="text-[12px] font-bold text-gray-800 truncate">
                        {file.name}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px] text-gray-500 font-medium truncate">
                        <span>{file.meta}</span>
                        {file.createdAt && (
                          <>
                            <span>•</span>
                            <span>{new Date(file.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                          </>
                        )}
                        {file.pinnedBy && (
                          <>
                            <span>•</span>
                            <span className="truncate">{file.pinnedBy}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                </li>
              ))
            ) : (
              <li className="list-none text-[12px] text-gray-600 py-1">No files shared yet</li>
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}
