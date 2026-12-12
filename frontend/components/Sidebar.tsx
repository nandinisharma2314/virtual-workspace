"use client";

import {
  Home,
  Inbox,
  MessageSquare,
  Users,
  FolderKanban,
  LayoutGrid,
  Zap,
  Calendar,
  Video,
  FileText,
  Folder,
  BarChart3,
  Plus,
  Layers,
  X,
} from "lucide-react";
import { sidebarPrimary } from "@/lib/uiConstants";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Image from "next/image";
import type { ChatChannel } from "@/lib/chatTypes";
import { API_URL, getAuthHeaders } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";

const iconMap: Record<string, React.ElementType> = {
  home: Home,
  layers: Layers,
  inbox: Inbox,
  chat: MessageSquare,
  users: Users,
  folder: FolderKanban,
  layout: LayoutGrid,
  zap: Zap,
  calendar: Calendar,
  video: Video,
  "file-text": FileText,
  "folder-open": Folder,
  "bar-chart": BarChart3,
};

const routes: Record<string, string> = {
  Home: "/",
  Inbox: "/inbox",
  Chat: "/chat",
  Teams: "/teams",
  Projects: "/projects",
  Boards: "/boards",
  Sprints: "/sprints",
  Calendar: "/calendar",
  Meetings: "/meetings",
  Files: "/files",
  Documents: "/documents",
  Reports: "/reports",
};

/** Opens the navigation drawer on screens narrower than the desktop sidebar breakpoint. */
export function toggleMobileSidebar() {
  window.dispatchEvent(new CustomEvent("toggle-sidebar"));
}

export default function Sidebar() {
  const pathname = usePathname();
  const [channelList, setChannelList] = useState<{ workspaceId: number; channels: ChatChannel[] }>();
  const [channelUnread, setChannelUnread] = useState<{ workspaceId: number; counts: Record<string, number> }>();
  const [directUnread, setDirectUnread] = useState<Record<string, number>>({});
  const seenMessageIds = useRef(new Set<string>());
  const [openPath, setOpenPath] = useState<string | null>(null);
  const mobileOpen = openPath === pathname;
  const closeMobile = () => setOpenPath(null);
  const { currentWorkspace, can } = useWorkspace();

  useEffect(() => {
    const toggle = () => setOpenPath((open) => open === pathname ? null : pathname);
    window.addEventListener("toggle-sidebar", toggle);
    return () => window.removeEventListener("toggle-sidebar", toggle);
  }, [pathname]);

  const workspaceId = currentWorkspace?.id;
  const channels = channelList && channelList.workspaceId === workspaceId ? channelList.channels : [];
  const channelUnreadCounts = channelUnread && channelUnread.workspaceId === workspaceId ? channelUnread.counts : {};
  const totalChatUnread = Object.values(channelUnreadCounts).reduce((total, count) => total + count, 0) +
    Object.values(directUnread).reduce((total, count) => total + count, 0);

  useEffect(() => {
    const onActivity = (event: Event) => {
      const activity = (event as CustomEvent<{
        channelId?: string;
        workspaceId?: number | null;
        messageId?: string;
        isDirect?: boolean;
        isThreadReply?: boolean;
      }>).detail;
      if (!activity?.channelId || activity.isThreadReply) return;
      const channelId = activity.channelId;
      if (activity.messageId) {
        if (seenMessageIds.current.has(activity.messageId)) return;
        seenMessageIds.current.add(activity.messageId);
        if (seenMessageIds.current.size > 500) {
          const oldest = seenMessageIds.current.values().next().value;
          if (oldest) seenMessageIds.current.delete(oldest);
        }
      }
      if (activity.isDirect) {
        setDirectUnread((previous) => ({ ...previous, [channelId]: (previous[channelId] ?? 0) + 1 }));
      } else if (workspaceId && activity.workspaceId === workspaceId) {
        setChannelUnread((previous) => {
          const counts = previous?.workspaceId === workspaceId ? previous.counts : {};
          return { workspaceId, counts: { ...counts, [channelId]: (counts[channelId] ?? 0) + 1 } };
        });
      }
    };
    const onRead = (event: Event) => {
      const channelId = (event as CustomEvent<{ channelId?: string }>).detail?.channelId;
      if (!channelId) return;
      setDirectUnread((previous) => previous[channelId] ? { ...previous, [channelId]: 0 } : previous);
      setChannelUnread((previous) => {
        if (!previous || previous.workspaceId !== workspaceId || !previous.counts[channelId]) return previous;
        return { workspaceId: previous.workspaceId, counts: { ...previous.counts, [channelId]: 0 } };
      });
    };
    window.addEventListener("conversation-activity", onActivity);
    window.addEventListener("conversation-read", onRead);
    return () => {
      window.removeEventListener("conversation-activity", onActivity);
      window.removeEventListener("conversation-read", onRead);
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    fetch(`${API_URL}/chat/channels`, { headers: getAuthHeaders(), signal: controller.signal })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!controller.signal.aborted) {
          setChannelList({ workspaceId, channels: Array.isArray(data) ? data.slice(0, 5) : [] });
          if (Array.isArray(data)) {
            setChannelUnread({
              workspaceId,
              counts: Object.fromEntries(data.map((channel: ChatChannel) => [channel.id, channel.unreadCount ?? 0])),
            });
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setChannelList({ workspaceId, channels: [] });
          setChannelUnread({ workspaceId, counts: {} });
        }
      });
    return () => controller.abort();
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    fetch(`${API_URL}/chat/direct-message-users`, { headers: getAuthHeaders() })
      .then((response) => response.ok ? response.json() : [])
      .then((data) => {
        if (!cancelled && Array.isArray(data)) {
          setDirectUnread(Object.fromEntries(data
            .filter((person: { dmChannelId?: string | null }) => person.dmChannelId)
            .map((person: { dmChannelId: string; unreadCount?: number }) => [person.dmChannelId, person.unreadCount ?? 0])));
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [workspaceId]);

  // Pages anyone in the workspace can open; the API enforces what they may change there.
  const visibleSidebarPrimary = sidebarPrimary.filter((item) => {
    if (item.label === "Reports") return can("reports:view");
    if (item.label === "Boards") return can("boards:read_all") || can("boards:read_assigned") || can("boards:create");
    if (item.label === "Projects") {
      return can("projects:read_all") || can("projects:read_assigned") || can("projects:create");
    }
    if (item.label === "Sprints") return can("sprints:manage") || can("tasks:read_all") || can("tasks:read_assigned");
    return true;
  });

  const hasWorkspaceAdmin =
    can("roles:manage") || can("members:assign_role") || can("members:remove") || can("members:invite") || can("workspace:manage");
  const hrefFor = (label: string) =>
    label === "Workspaces" ? (hasWorkspaceAdmin ? "/workspaces/settings" : "/workspaces") : routes[label] ?? "/";
  const isActive = (label: string) => {
    const href = label === "Workspaces" ? "/workspaces" : routes[label];
    if (!href) return false;
    return href === "/" ? pathname === "/" : pathname?.startsWith(href);
  };

  // On mobile the drawer is always expanded; on desktop labels appear when hovering.
  const labelClass = mobileOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100";

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 lg:hidden"
          onClick={closeMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`group shrink-0 flex-col border-r border-gray-200/80 bg-white h-screen overflow-hidden z-50 transition-[width] duration-300 ease-in-out ${
          mobileOpen
            ? "fixed inset-y-0 left-0 flex w-[240px] shadow-xl lg:relative lg:shadow-none"
            : "hidden lg:flex relative w-[72px] hover:w-[240px]"
        }`}
      >
        <div className="w-[240px] flex flex-col h-full pt-4 pb-8 px-3">
          <div className="flex shrink-0 items-center justify-between px-2 pb-2.5 mb-1 h-11 overflow-hidden">
            <Link href="/" className="flex items-center gap-2 select-none group/logo">
              <div className="relative w-7 h-7 shrink-0 flex items-center justify-center">
                <Image
                  src="/nannex-icon.png"
                  alt="nannex"
                  width={28}
                  height={28}
                  className="w-7 h-7 object-contain shrink-0 group-hover/logo:scale-105 transition-transform duration-200"
                  priority
                />
              </div>
              <div className={`flex items-center shrink-0 transition-opacity duration-300 ${labelClass}`}>
                <Image
                  src="/nannex-wordmark.png"
                  alt="nannex"
                  width={100}
                  height={18}
                  className="h-[18px] w-auto object-contain"
                  priority
                />
              </div>
            </Link>
            {mobileOpen && (
              <button
                onClick={closeMobile}
                className="lg:hidden rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                aria-label="Close navigation"
              >
                <X size={18} />
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col justify-start">
            <nav className="shrink-0 mb-3" aria-label="Main">
              <ul className="space-y-0.5">
                {visibleSidebarPrimary.map((item) => {
                  const Icon = iconMap[item.icon];
                  const active = isActive(item.label);
                  return (
                    <li key={item.label}>
                      <Link
                        href={hrefFor(item.label)}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-semibold transition-all ${
                          active ? "bg-[#EEE8FF] text-indigo-600 font-extrabold shadow-2xs" : "text-[#111827] hover:bg-gray-50"
                        }`}
                      >
                        <span className="flex items-center gap-3 truncate">
                          <span className="relative flex items-center justify-center shrink-0">
                            <Icon
                              size={18}
                              strokeWidth={active ? 2.3 : 1.9}
                              className={active ? "text-indigo-600" : "text-gray-600"}
                            />
                          </span>
                          <span className={`truncate transition-opacity duration-300 ${labelClass}`}>{item.label}</span>
                        </span>
                        {item.label === "Chat" && totalChatUnread > 0 && (
                          <span
                            className="ml-2 shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-black leading-4 text-white"
                            aria-label={`${totalChatUnread} unread chat messages`}
                          >
                            {totalChatUnread > 99 ? "99+" : totalChatUnread}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="shrink-0 border-t border-gray-100 pt-2.5">
              <div className={`mb-1.5 flex w-[216px] items-center justify-between px-2.5 transition-opacity duration-300 ${labelClass}`}>
                <span className="text-[13px] font-extrabold text-[#111827]">Channels</span>
                {can("channels:create") && (
                  <Link
                    href="/chat?create=true"
                    title="Create Channel"
                    className="text-gray-500 hover:text-gray-800 p-0.5 rounded transition-colors"
                  >
                    <Plus size={16} strokeWidth={2.2} />
                  </Link>
                )}
              </div>
              {channels.length > 0 ? (
                <ul className="space-y-0.5 w-[216px]">
                  {channels.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={`/chat?channel=${encodeURIComponent(c.id)}`}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-1 sm:py-1.5 text-[12.5px] font-semibold text-gray-700 hover:bg-gray-50 hover:text-gray-900 transition-colors truncate"
                      >
                        <span className="text-gray-400 font-bold text-xs shrink-0">#</span>
                        <span className={`truncate transition-opacity duration-300 ${labelClass}`}>{c.name}</span>
                        {(channelUnreadCounts[c.id] ?? c.unreadCount ?? 0) > 0 && (
                          <span
                            className="ml-auto shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-black leading-4 text-white"
                            aria-label={`${channelUnreadCounts[c.id] ?? c.unreadCount} unread`}
                          >
                            {(channelUnreadCounts[c.id] ?? c.unreadCount ?? 0) > 99 ? "99+" : channelUnreadCounts[c.id] ?? c.unreadCount}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className={`px-3 py-1 text-[11px] text-gray-400 transition-opacity duration-300 ${labelClass}`}>
                  No channels yet
                </div>
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
