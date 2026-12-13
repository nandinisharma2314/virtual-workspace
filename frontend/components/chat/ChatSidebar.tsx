"use client";

import type { ChatChannel, ChatMember } from "@/lib/chatTypes";
import Avatar from "@/components/Avatar";
import Link from "next/link";
import { Plus, SquarePen, Hash, Lock, Check, X, Mail, Search, Users } from "lucide-react";
import { useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import CreateChannelModal from "./CreateChannelModal";
import { API_URL, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";
import { openSocket } from "@/lib/socket";

type Props = {
  selectedChannelId: string;
  onSelectChannel: (id: string) => void;
  selectedDMId: string | null;
  onSelectDM: (id: string | null) => void;
  /** False while the selected conversation is hidden (the phone layout shows the list alone). */
  conversationVisible?: boolean;
};

const cleanChannelName = (name: string) => (name || "").replace(/^#\s*/, "");
const unreadKey = (workspaceId: number | null, channelId: string) => `${workspaceId ?? "none"}:${channelId}`;

function isChatChannel(value: unknown): value is ChatChannel {
  if (typeof value !== "object" || value === null || !("id" in value) || !("name" in value)) return false;
  return typeof value.id === "string" && typeof value.name === "string" &&
    (!("unreadCount" in value) || typeof value.unreadCount === "number") &&
    (!("isPrivate" in value) || typeof value.isPrivate === "boolean") &&
    (!("isGeneral" in value) || typeof value.isGeneral === "boolean");
}

type ConversationActivity = {
  channelId: string;
  senderId: number;
  isDirect: boolean;
  isThreadReply: boolean;
  workspaceId: number | null;
  createdAt?: string;
};

/** Small count shown next to a conversation with unread messages. */
function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="ml-1 shrink-0 rounded-full bg-[#2563EB] px-1.5 py-[1px] text-[10px] font-black leading-4 text-white" aria-label={`${count} unread`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}

export default function ChatSidebar({
  selectedChannelId,
  onSelectChannel,
  selectedDMId,
  onSelectDM,
  conversationVisible = true,
}: Props) {
  const searchParams = useSearchParams();
  const { currentWorkspace, can } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;
  const [users, setUsers] = useState<(ChatMember & { dmChannelId?: string; unreadCount?: number; lastMessageAt?: string | null })[]>([]);
  const [usersWorkspaceId, setUsersWorkspaceId] = useState<number | null>(null);
  const [teams, setTeams] = useState<{ id: number; name: string }[]>([]);
  const [teamsWorkspaceId, setTeamsWorkspaceId] = useState<number | null>(null);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [channelsList, setChannelsList] = useState<ChatChannel[]>([]);
  const [channelsWorkspaceId, setChannelsWorkspaceId] = useState<number | null>(null);
  const [channelLoadError, setChannelLoadError] = useState<string | null>(null);
  const [channelErrorWorkspaceId, setChannelErrorWorkspaceId] = useState<number | null>(null);
  const channelsRequestId = useRef(0);
  const channelsController = useRef<AbortController | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [pendingInvitations, setPendingInvitations] = useState<{ channelId: string; channelName: string; workspaceId: number; inviterName?: string }[]>([]);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [presenceMap, setPresenceMap] = useState<Record<number, string>>({});
  const [isDMPickerOpen, setIsDMPickerOpen] = useState(false);
  const [dmSearch, setDmSearch] = useState("");
  // Unread messages per conversation id (channel id or dm-<a>-<b>).
  const [unread, setUnread] = useState<Record<string, number>>({});
  // Latest message timestamp per conversation id so active/unread chats bubble to the top.
  const [lastActivity, setLastActivity] = useState<Record<string, string>>({});

  // The latest selection/callbacks, so that data loading doesn't restart on every selection.
  const selectionRef = useRef({ selectedChannelId, selectedDMId, onSelectChannel, workspaceId, conversationVisible });
  useEffect(() => {
    selectionRef.current = { selectedChannelId, selectedDMId, onSelectChannel, workspaceId, conversationVisible };
  }, [selectedChannelId, selectedDMId, onSelectChannel, workspaceId, conversationVisible]);

  // The chat view reports conversations it has marked as read or just sent to.
  useEffect(() => {
    const onRead = (e: Event) => {
      const channelId = (e as CustomEvent<{ channelId: string }>).detail?.channelId;
      const activeWorkspaceId = selectionRef.current.workspaceId;
      const key = channelId ? unreadKey(channelId.startsWith("dm-") ? null : activeWorkspaceId, channelId) : null;
      if (key) setUnread((prev) => (prev[key] ? { ...prev, [key]: 0 } : prev));
    };
    const onLocalActivity = (e: Event) => {
      const detail = (e as CustomEvent<{ channelId?: string; createdAt?: string }>).detail;
      const channelId = detail?.channelId;
      if (!channelId) return;
      const activeWorkspaceId = selectionRef.current.workspaceId;
      const key = unreadKey(channelId.startsWith("dm-") ? null : activeWorkspaceId, channelId);
      setLastActivity((prev) => ({
        ...prev,
        [key]: detail?.createdAt || new Date().toISOString(),
      }));
    };
    window.addEventListener("conversation-read", onRead);
    window.addEventListener("conversation-activity-local", onLocalActivity);
    return () => {
      window.removeEventListener("conversation-read", onRead);
      window.removeEventListener("conversation-activity-local", onLocalActivity);
    };
  }, []);

  // Total unread in the browser tab title while chat is open.
  const unreadPrefix = `${workspaceId ?? "none"}:`;
  const totalUnread = Object.entries(unread)
    .filter(([key]) => key.startsWith(unreadPrefix) || key.startsWith("none:"))
    .reduce((sum, [, count]) => sum + count, 0);
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\) /, "");
    document.title = totalUnread > 0 ? `(${totalUnread > 99 ? "99+" : totalUnread}) ${base}` : base;
    return () => {
      document.title = base;
    };
  }, [totalUnread]);

  const canCreateChannels = can("channels:create");
  const canManageTeams = can("teams:manage");
  const visibleUsers = usersWorkspaceId === workspaceId ? users : [];
  const visibleTeams = teamsWorkspaceId === workspaceId ? teams : [];
  const visibleChannels = channelsWorkspaceId === workspaceId ? channelsList : [];
  const visibleChannelError = channelErrorWorkspaceId === workspaceId ? channelLoadError : null;

  useEffect(() => {
    const token = getAuthToken();
    if (!token) return;
    const socket = openSocket();

    socket.on("presence_snapshot", (snapshot: Record<number, string>) => {
      if (snapshot && typeof snapshot === "object") {
        setPresenceMap(snapshot);
      }
    });

    socket.on("user_presence", ({ userId, status }: { userId: number; status: string }) => {
      setPresenceMap((prev) => ({ ...prev, [userId]: status }));
    });

    // New messages in conversations that aren't open here become unread, and update recency.
    socket.on("conversation_activity", (activity: ConversationActivity) => {
      if (activity.isThreadReply) return;
      const { selectedChannelId: channel, selectedDMId: dm, workspaceId: ws, conversationVisible: visible } = selectionRef.current;
      if (!activity.isDirect && activity.workspaceId !== ws) return;
      const key = unreadKey(activity.isDirect ? null : ws, activity.channelId);
      setLastActivity((prev) => ({
        ...prev,
        [key]: activity.createdAt || new Date().toISOString(),
      }));
      const isOpen = visible && activity.channelId === (dm ?? channel);
      if (isOpen && document.visibilityState === "visible") return;
      setUnread((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    fetch(`${API_URL}/auth/me`, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.id) setCurrentUserId(Number(data.id));
      })
      .catch(() => undefined);
  }, []);

  const fetchChannels = useCallback(async () => {
    if (!workspaceId) return;
    const requestWorkspaceId = workspaceId;
    const requestId = ++channelsRequestId.current;
    channelsController.current?.abort();
    const controller = new AbortController();
    channelsController.current = controller;
    try {
      const res = await fetch(`${API_URL}/chat/channels`, { headers: getAuthHeaders(), signal: controller.signal });
      if (!res.ok) throw new Error(await readApiError(res, "Channels could not be loaded."));
      const data: unknown = await res.json();
      if (!Array.isArray(data)) {
        throw new Error("Channels returned an invalid response.");
      }
      const channelData = data.map((value: unknown) => {
        if (!isChatChannel(value)) throw new Error("Channels returned an invalid response.");
        return value;
      });
      if (requestId !== channelsRequestId.current || selectionRef.current.workspaceId !== requestWorkspaceId) return;
      setChannelsList(channelData);
      setChannelsWorkspaceId(requestWorkspaceId);
      setChannelLoadError(null);
      setChannelErrorWorkspaceId(null);
      setUnread((prev) => ({
        ...prev,
              ...Object.fromEntries(channelData.map((channel) => [unreadKey(channel.id.startsWith("dm-") ? null : requestWorkspaceId, channel.id), channel.unreadCount ?? 0])),
      }));
      setLastActivity((prev) => ({
        ...prev,
        ...Object.fromEntries(
          channelData
            .filter((channel) => (channel as ChatChannel & { latestMessage?: { createdAt?: string } }).latestMessage?.createdAt)
            .map((channel) => [
              unreadKey(channel.id.startsWith("dm-") ? null : requestWorkspaceId, channel.id),
              (channel as ChatChannel & { latestMessage?: { createdAt?: string } }).latestMessage!.createdAt!,
            ]),
        ),
      }));
      // A channel the user can no longer see (left, removed, deleted) falls back to #general.
      const { selectedChannelId: current, selectedDMId: dm, onSelectChannel: select } = selectionRef.current;
      if (!dm && current && channelData.length > 0 && !channelData.some((channel) => channel.id === current)) {
        select((channelData.find((channel) => channel.isGeneral) ?? channelData[0]).id);
      }
    } catch (error) {
      if (controller.signal.aborted || requestId !== channelsRequestId.current || selectionRef.current.workspaceId !== requestWorkspaceId) return;
      setChannelLoadError(error instanceof Error && error.message ? error.message : "Channels could not be loaded.");
      setChannelErrorWorkspaceId(requestWorkspaceId);
    }
  }, [workspaceId]);

  const fetchInvitations = useCallback(() => {
    return fetch(`${API_URL}/chat/invitations`, { headers: getAuthHeaders() })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (Array.isArray(data)) setPendingInvitations(data);
      })
      .catch(() => {
        // Network errors during polling are retried on the next tick.
      });
  }, []);

  // Listen for global open-create-channel event or URL param
  useEffect(() => {
    const handleOpenModal = () => setIsCreateModalOpen(true);
    const handleRefresh = () => {
      fetchChannels();
      fetchInvitations();
    };

    window.addEventListener("open-create-channel", handleOpenModal);
    window.addEventListener("refresh-chat-channels", handleRefresh);

    return () => {
      window.removeEventListener("open-create-channel", handleOpenModal);
      window.removeEventListener("refresh-chat-channels", handleRefresh);
    };
  }, [fetchChannels, fetchInvitations]);

  const createRequested = searchParams?.get("create") === "true";
  const [handledCreateParam, setHandledCreateParam] = useState(false);
  if (createRequested && !handledCreateParam) {
    setHandledCreateParam(true);
    setIsCreateModalOpen(true);
  }

  // Everything in the sidebar belongs to the current workspace.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      void fetchChannels();
      void fetchInvitations();
    });

    if (!workspaceId) return () => { cancelled = true; };
    fetch(`${API_URL}/chat/direct-message-users`, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setUsers(list);
        setUsersWorkspaceId(workspaceId);
        setUnread((prev) => ({
          ...prev,
          ...Object.fromEntries(
            list
              .filter((u: { dmChannelId?: string | null }) => u.dmChannelId)
              .map((u: { dmChannelId: string; unreadCount?: number }) => [unreadKey(null, u.dmChannelId), u.unreadCount ?? 0]),
          ),
        }));
        setLastActivity((prev) => ({
          ...prev,
          ...Object.fromEntries(
            list
              .filter((u: { dmChannelId?: string | null; lastMessageAt?: string | null }) => u.dmChannelId && u.lastMessageAt)
              .map((u: { dmChannelId: string; lastMessageAt: string }) => [unreadKey(null, u.dmChannelId), u.lastMessageAt]),
          ),
        }));
      })
      .catch(console.error);

    fetch(`${API_URL}/teams`, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) {
          setTeams(Array.isArray(data) ? data : []);
          setTeamsWorkspaceId(workspaceId);
        }
      })
      .catch(console.error);

    const timer = setInterval(fetchInvitations, 15000);
    return () => {
      cancelled = true;
      channelsController.current?.abort();
      clearInterval(timer);
    };
  }, [workspaceId, fetchChannels, fetchInvitations]);

  const handleChannelCreated = (newChannel: ChatChannel) => {
    setChannelsList(prev => [newChannel, ...prev.filter(c => c.id !== newChannel.id)]);
    setChannelsWorkspaceId(workspaceId);
    onSelectChannel(newChannel.id);
    onSelectDM(null);
  };

  const respondToInvite = async (channelId: string, action: "accept" | "decline") => {
    setActionLoading(channelId);
    try {
      const res = await fetch(`${API_URL}/chat/invitations/${encodeURIComponent(channelId)}/${action}`, {
        method: "POST",
        headers: getAuthHeaders()
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "This invitation is no longer available."));
        await fetchInvitations();
        return;
      }
      setPendingInvitations(prev => prev.filter(inv => inv.channelId !== channelId));
      if (action === "accept") {
        await fetchChannels();
        onSelectChannel(channelId);
        onSelectDM(null);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setActionLoading(null);
    }
  };

  const getCanonicalDMId = (targetUserId: number) => {
    if (!currentUserId) return `dm-${targetUserId}`;
    return `dm-${Math.min(currentUserId, targetUserId)}-${Math.max(currentUserId, targetUserId)}`;
  };

  const isDMActive = (targetUserId: number) =>
    Boolean(selectedDMId) && (selectedDMId === getCanonicalDMId(targetUserId) || selectedDMId === `dm-${targetUserId}`);

  // Unread conversations come on top, followed by most recent activity, then alphabetical.
  const otherUsers = visibleUsers
    .filter(u => !currentUserId || u.id !== currentUserId)
    .sort((a, b) => {
      const dmA = getCanonicalDMId(a.id);
      const dmB = getCanonicalDMId(b.id);
      const unreadA = unread[unreadKey(null, dmA)] ?? 0;
      const unreadB = unread[unreadKey(null, dmB)] ?? 0;
      if ((unreadA > 0) !== (unreadB > 0)) return unreadA > 0 ? -1 : 1;
      const timeA = lastActivity[unreadKey(null, dmA)] ?? a.lastMessageAt ?? "";
      const timeB = lastActivity[unreadKey(null, dmB)] ?? b.lastMessageAt ?? "";
      if (timeA !== timeB) return timeB.localeCompare(timeA);
      if (unreadA !== unreadB) return unreadB - unreadA;
      return (a.name ?? "").localeCompare(b.name ?? "");
    });

  const orderedChannels = [...visibleChannels].sort((a, b) => {
    const keyA = unreadKey(a.id.startsWith("dm-") ? null : workspaceId, a.id);
    const keyB = unreadKey(b.id.startsWith("dm-") ? null : workspaceId, b.id);
    const unreadA = unread[keyA] ?? 0;
    const unreadB = unread[keyB] ?? 0;
    if ((unreadA > 0) !== (unreadB > 0)) return unreadA > 0 ? -1 : 1;
    const genA = Boolean(a.isGeneral || (workspaceId && a.id === `c-general-ws-${workspaceId}`));
    const genB = Boolean(b.isGeneral || (workspaceId && b.id === `c-general-ws-${workspaceId}`));
    if (genA !== genB) return genA ? -1 : 1;
    const timeA = lastActivity[keyA] ?? "";
    const timeB = lastActivity[keyB] ?? "";
    if (timeA !== timeB) return timeB.localeCompare(timeA);
    return cleanChannelName(a.name).localeCompare(cleanChannelName(b.name));
  });
  const workspaceInvitations = pendingInvitations.filter(inv => !workspaceId || inv.workspaceId === workspaceId);
  const dmCandidates = otherUsers.filter(u => {
    const q = dmSearch.trim().toLowerCase();
    return !q || u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q);
  });

  const openDM = (userId: number) => {
    onSelectDM(getCanonicalDMId(userId));
    setIsDMPickerOpen(false);
    setDmSearch("");
  };

  return (
    <div className="w-full md:w-[230px] lg:w-[240px] shrink-0 border-r border-gray-200/80 bg-white flex flex-col h-full overflow-hidden select-none relative">
      {/* Header */}
      <div className="h-12 shrink-0 border-b border-gray-200/80 px-4 flex items-center justify-between">
        <h2 className="text-[17px] font-black tracking-tight text-gray-900">
          Chat
        </h2>
        <div className="flex items-center gap-1.5">
          {canCreateChannels && (
            <button
              onClick={() => setIsCreateModalOpen(true)}
              className="flex items-center gap-1 text-[11.5px] font-bold text-blue-600 bg-blue-50/80 hover:bg-blue-100 px-2 py-1 rounded-lg transition-colors border border-blue-200/60 shadow-2xs"
              title="Create New Channel"
            >
              <Plus size={13} strokeWidth={2.5} />
              <span>Channel</span>
            </button>
          )}
          <button
            onClick={() => setIsDMPickerOpen((open) => !open)}
            className="text-gray-400 hover:text-gray-700 p-1 rounded-lg hover:bg-gray-50 transition-colors"
            title="New direct message"
            aria-label="New direct message"
          >
            <SquarePen size={16} strokeWidth={2.2} />
          </button>
        </div>
      </div>

      {/* New direct message picker */}
      {isDMPickerOpen && (
        <div className="absolute left-2 right-2 top-12 z-30 rounded-xl border border-gray-200 bg-white shadow-xl p-2">
          <div className="flex items-center gap-2 rounded-lg border border-gray-200 px-2 py-1.5 mb-2">
            <Search size={13} className="text-gray-400 shrink-0" />
            <input
              autoFocus
              value={dmSearch}
              onChange={(e) => setDmSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setIsDMPickerOpen(false)}
              placeholder="Find a teammate"
              aria-label="Find a teammate"
              className="w-full bg-transparent text-[12.5px] text-gray-900 focus:outline-none"
            />
            <button onClick={() => setIsDMPickerOpen(false)} className="text-gray-400 hover:text-gray-700" aria-label="Close">
              <X size={13} />
            </button>
          </div>
          <div className="max-h-60 overflow-y-auto space-y-[1px]">
            {dmCandidates.length === 0 ? (
              <p className="px-2 py-2 text-[12px] text-gray-400">
                {otherUsers.length === 0 ? "No one else is in this workspace yet." : "No matching teammates."}
              </p>
            ) : (
              dmCandidates.map((u) => (
                <button
                  key={u.id}
                  onClick={() => openDM(u.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-50"
                >
                  <Avatar person={u.name?.split(" ")[0]?.toLowerCase()} name={u.name} avatar={u.avatar} size={22} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-bold text-gray-900">{u.name}</span>
                        {u.role && (
                          <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[9.5px] font-bold text-gray-600">
                            {u.role}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[11px] text-gray-400">{u.email}</span>
                    </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 px-2.5 py-2 flex flex-col gap-1.5 overflow-y-auto">
        {/* Channels Section */}
        <div className="shrink-0">
          {workspaceInvitations.length > 0 && (
            <div className="mb-2 bg-gradient-to-br from-indigo-50 via-blue-50 to-purple-50 rounded-xl p-2.5 border border-indigo-200/70 shadow-xs">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-indigo-700 flex items-center gap-1">
                  <Mail size={12} className="text-indigo-600" />
                  Invitations ({workspaceInvitations.length})
                </span>
              </div>
              <div className="space-y-2 max-h-32 overflow-y-auto">
                {workspaceInvitations.map((inv) => (
                  <div key={inv.channelId} className="bg-white/90 backdrop-blur-xs rounded-lg p-2 border border-indigo-100 shadow-2xs">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-[12px] font-extrabold text-gray-900 truncate">
                        #{cleanChannelName(inv.channelName)}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-gray-500 mb-2 leading-tight truncate">
                      Invited by {inv.inviterName || "a teammate"}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => respondToInvite(inv.channelId, "accept")}
                        disabled={actionLoading === inv.channelId}
                        className="flex-1 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-md py-1 text-[11px] font-extrabold flex items-center justify-center gap-1 transition-colors shadow-2xs disabled:opacity-50"
                        title="Accept invitation"
                      >
                        <Check size={12} strokeWidth={3} />
                        <span>Accept</span>
                      </button>
                      <button
                        onClick={() => respondToInvite(inv.channelId, "decline")}
                        disabled={actionLoading === inv.channelId}
                        className="px-2 bg-gray-100 hover:bg-rose-50 hover:text-rose-600 text-gray-600 rounded-md py-1 text-[11px] font-bold flex items-center justify-center transition-colors disabled:opacity-50"
                        title="Decline invitation"
                        aria-label="Decline invitation"
                      >
                        <X size={12} strokeWidth={2.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between px-2 mb-1">
            <span className="text-[12px] font-black uppercase tracking-wider text-gray-400">
              Channels
            </span>
            {canCreateChannels && (
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="text-gray-400 hover:text-blue-600 hover:bg-blue-50 p-1 rounded-md transition-colors"
                title="Create channel"
                aria-label="Create channel"
              >
                <Plus size={15} strokeWidth={2.4} />
              </button>
            )}
          </div>
          {visibleChannelError && (
            <div role="alert" className="mx-2 mb-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-800">
              <p>{visibleChannelError}</p>
              <button onClick={() => void fetchChannels()} className="mt-1 rounded px-2 py-1 font-bold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-700">
                Retry channel list
              </button>
            </div>
          )}
          <div className="space-y-[1px] max-h-52 overflow-y-auto">
            {orderedChannels.map((c) => {
              const isActive = selectedChannelId === c.id && !selectedDMId;
              const isOpen = isActive && conversationVisible;
              const isGeneral = Boolean(c.isGeneral || (workspaceId && c.id === `c-general-ws-${workspaceId}`));
              const ChannelIcon = isGeneral ? Users : c.isPrivate ? Lock : Hash;
              const displayName = isGeneral ? "Common Group" : cleanChannelName(c.name);
              return (
                <button
                  key={c.id}
                  onClick={() => {
                    onSelectChannel(c.id);
                    onSelectDM(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-[12.5px] font-semibold transition-all ${
                    isActive
                      ? "bg-blue-50/90 text-[#2563EB] font-extrabold shadow-2xs"
                      : "text-gray-700 hover:bg-gray-50/80 hover:text-gray-900"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <ChannelIcon
                      size={isGeneral ? 14 : c.isPrivate ? 13 : 15}
                      strokeWidth={isActive ? 2.5 : 2}
                      className={isActive ? "text-[#2563EB] shrink-0" : "text-gray-400 shrink-0"}
                    />
                    <span className={`truncate ${!isOpen && unread[unreadKey(c.id.startsWith("dm-") ? null : workspaceId, c.id)] ? "font-extrabold text-gray-900" : ""}`}>{displayName}</span>
                  </span>
                  {!isOpen && <UnreadBadge count={unread[unreadKey(c.id.startsWith("dm-") ? null : workspaceId, c.id)] ?? 0} />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Direct Messages Section */}
        <div className="shrink-0 pt-1.5 border-t border-gray-100">
          <div className="flex items-center justify-between px-2 mb-1">
            <span className="text-[12px] font-black uppercase tracking-wider text-gray-400">
              Direct Messages
            </span>
            <button
              onClick={() => setIsDMPickerOpen(true)}
              className="text-gray-400 hover:text-gray-700 p-0.5 rounded transition-colors"
              title="Start a direct message"
              aria-label="Start a direct message"
            >
              <Plus size={15} strokeWidth={2.2} />
            </button>
          </div>
          <div className="space-y-[1px]">
            {otherUsers.map((u) => {
              const dmId = getCanonicalDMId(u.id);
              const dmUnread = unread[unreadKey(null, dmId)] ?? 0;
              const isActive = isDMActive(u.id);
              const isOpen = isActive && conversationVisible;
              const hasUnread = !isOpen && dmUnread > 0;
              const presence = presenceMap[u.id] || "offline";
              return (
                <button
                  key={dmId}
                  onClick={() => onSelectDM(dmId)}
                  className={`flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-[12.5px] font-semibold transition-all ${
                    isActive
                      ? "bg-blue-50/90 text-[#2563EB] font-extrabold shadow-2xs"
                      : hasUnread
                        ? "bg-blue-50/50 text-gray-900 font-bold hover:bg-blue-50/80"
                        : "text-gray-700 hover:bg-gray-50/80 hover:text-gray-900"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="relative shrink-0">
                      <Avatar person={u.name?.split(" ")[0]?.toLowerCase()} name={u.name} avatar={u.avatar} size={24} />
                      <span
                        className={`absolute bottom-0 right-0 h-2 w-2 rounded-full ring-1 ring-white ${
                          presence === "online" ? "bg-emerald-500" : presence === "away" ? "bg-amber-500" : presence === "dnd" ? "bg-rose-500" : "bg-gray-300"
                        }`}
                        title={presence}
                      />
                    </span>
                    <span className="min-w-0 text-left">
                      <span className={`block truncate leading-tight ${hasUnread ? "font-extrabold text-gray-950" : ""}`}>{u.name}</span>
                      {u.role && (
                        <span className={`block truncate text-[10px] font-semibold leading-tight ${isActive ? "text-blue-600/80" : "text-gray-400"}`}>
                          {u.role}
                        </span>
                      )}
                    </span>
                  </span>
                  {!isOpen && <UnreadBadge count={dmUnread} />}
                </button>
              );
            })}
            {otherUsers.length === 0 && (
              <div className="px-2 py-1 text-[11.5px] text-gray-400">No teammates yet</div>
            )}
          </div>
        </div>

        {/* Teams Section */}
        <div className="shrink-0 pt-1.5 border-t border-gray-100">
          <div className="flex items-center justify-between px-2 mb-1">
            <span className="text-[12px] font-black uppercase tracking-wider text-gray-400">
              Teams
            </span>
            {canManageTeams && (
              <Link
                href="/teams"
                className="text-gray-400 hover:text-gray-700 p-0.5 rounded transition-colors"
                title="Manage teams"
                aria-label="Manage teams"
              >
                <Plus size={15} strokeWidth={2.2} />
              </Link>
            )}
          </div>
          <div className="space-y-[1px] pb-0.5">
            {visibleTeams.length > 0 ? (
              visibleTeams.map((team) => (
                <Link
                  key={team.id}
                  href="/teams"
                  className="flex w-full items-center justify-between rounded-xl px-2 py-1 text-[12.5px] font-semibold text-gray-700 hover:bg-gray-50/80 hover:text-gray-900 transition-all"
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <span className="h-5 w-5 rounded-md bg-indigo-600 text-white flex items-center justify-center text-[9px] font-black shrink-0 shadow-2xs">
                      {team.name ? team.name.slice(0, 2).toUpperCase() : "TM"}
                    </span>
                    <span className="truncate">{team.name}</span>
                  </span>
                </Link>
              ))
            ) : (
              <div className="px-2 py-1 text-[11.5px] text-gray-400">No teams yet</div>
            )}
          </div>
        </div>
      </div>

      <CreateChannelModal
        key={workspaceId ?? "no-workspace"}
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onChannelCreated={handleChannelCreated}
      />
    </div>
  );
}
