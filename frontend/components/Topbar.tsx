"use client";

import { useState, useEffect, useId, useRef } from "react";
import Link from "next/link";
import {
  Search, Plus, Bell, ChevronDown, Folder, Users, FileText, CheckCircle2, Command, Settings, LogOut, Hash, Menu, RotateCcw,
  Home, Inbox, MessageSquare, LayoutGrid, Zap, Calendar, Video, FolderOpen, BarChart3, Layers,
} from "lucide-react";
import Avatar from "./Avatar";
import { useRouter } from "next/navigation";
import { publishWorkspaceMeetingChange, publishWorkspaceTaskChange } from "@/lib/workspaceTaskChanges";
import { invalidateDashboardResources } from "@/lib/useDashboardResource";
import { openSocket } from "@/lib/socket";
import { API_URL, getAuthHeaders, getAuthToken, logout, subscribeToProfileChanges } from "@/lib/apis";
import { toggleMobileSidebar } from "./Sidebar";
import { toast } from "@/lib/toast";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import AccountNotices from "./AccountNotices";
import { useWorkspaceTutorial } from "./onboarding/WorkspaceOnboarding";
import { useWorkspace } from "@/lib/WorkspaceContext";

import type { DbNotification } from "@/lib/inboxTypes";

type NavigationAction = { name: string; path: string; icon: typeof Plus; isChannel?: boolean };

const profileMenuItems = [
  { name: "Account Settings", icon: Settings, path: "/settings" },
  { name: "Log out", icon: LogOut, action: logout, textClass: "text-rose-600 hover:text-rose-700", bgClass: "group-hover:bg-rose-50", iconClass: "text-rose-500 group-hover:text-rose-600" },
];

const createMenuItems: NavigationAction[] = [
  { name: "New Task", icon: CheckCircle2, path: "/boards" },
  { name: "New Project", icon: Folder, path: "/projects" },
  { name: "New Channel", icon: Hash, isChannel: true, path: "/chat?create=true" },
  { name: "Invite Member", icon: Users, path: "/teams" },
];

type TopbarUser = {
  id: number;
  name: string;
  email: string;
  role?: string;
  avatar?: string;
  emailVerified?: boolean;
  pushNotifications?: boolean | null;
  inAppNotifications?: boolean | null;
};

export default function Topbar({ user }: { user?: TopbarUser | null }) {
  const { currentWorkspace, currentMember, can } = useWorkspace();
  const restartTutorial = useWorkspaceTutorial();
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<DbNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentUser, setCurrentUser] = useState<TopbarUser | null | undefined>(user);
  // Latest desktop-alert preference for the notification socket (which is not recreated on change).
  const desktopAlertsRef = useRef(true);
  const searchRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLDivElement>(null);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const profileButton = useRef<HTMLButtonElement>(null);
  const profilePanelId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  // Load the profile when the page didn't provide it, and again whenever Settings changes it.
  useEffect(() => {
    let pending: AbortController | undefined;
    const loadProfile = () => {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const token = getAuthToken();
      if (!token) return;
      fetch(`${API_URL}/auth/me`, {
        headers: getAuthHeaders(),
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      })
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (data && !request.signal.aborted && getAuthToken() === token) setCurrentUser(data);
        })
        .catch(() => {});
    };
    if (!user) loadProfile();
    const unsubscribe = subscribeToProfileChanges(loadProfile);
    return () => {
      unsubscribe();
      pending?.abort();
    };
  }, [user]);

  useEffect(() => {
    desktopAlertsRef.current = currentUser?.pushNotifications !== false;
  }, [currentUser?.pushNotifications]);
  const showUnreadBadge = currentUser?.inAppNotifications !== false;

  // Workspace owners hold every permission, so can() covers them too.

  // Pages the user can open (the same rules as the sidebar).
  const visiblePages = [
    { name: "Home", icon: Home, path: "/" },
    { name: "Inbox", icon: Inbox, path: "/inbox" },
    { name: "Chat", icon: MessageSquare, path: "/chat" },
    { name: "Teams", icon: Users, path: "/teams" },
    ...(can("projects:read_all") || can("projects:read_assigned") || can("projects:create") ? [{ name: "Projects", icon: Folder, path: "/projects" }] : []),
    ...(can("boards:read_all") || can("boards:read_assigned") || can("boards:create") ? [{ name: "Boards", icon: LayoutGrid, path: "/boards" }] : []),
    ...(can("sprints:manage") || can("tasks:read_all") || can("tasks:read_assigned") ? [{ name: "Sprints", icon: Zap, path: "/sprints" }] : []),
    { name: "Calendar", icon: Calendar, path: "/calendar" },
    { name: "Meetings", icon: Video, path: "/meetings" },
    { name: "Files", icon: FolderOpen, path: "/files" },
    { name: "Documents", icon: FileText, path: "/documents" },
    ...(can("reports:view") ? [{ name: "Reports", icon: BarChart3, path: "/reports" }] : []),
    { name: "Workspaces", icon: Layers, path: "/workspaces" },
    { name: "Settings", icon: Settings, path: "/settings" },
  ];

  const visibleQuickActions = [
    ...(can("tasks:create") ? [{ name: "Create New Task", icon: CheckCircle2, path: "/boards" }] : []),
    ...(can("channels:create") ? [{ name: "Create New Channel", icon: Hash, isChannel: true, path: "/chat?create=true" }] : []),
    ...(can("members:invite") ? [{ name: "Add Team Member", icon: Plus, path: "/teams" }] : []),
  ];

  const visibleSearchResults = [
    ...(visiblePages.length > 0 ? [{ type: "Pages", items: visiblePages }] : []),
    ...(visibleQuickActions.length > 0 ? [{ type: "Quick Actions", items: visibleQuickActions }] : []),
  ];

  const visibleCreateMenuItems = createMenuItems.filter((item) => {
    if (item.name === "New Task") return can("tasks:create");
    if (item.name === "New Project") return can("projects:create");
    if (item.name === "New Channel") return can("channels:create");
    if (item.name === "Invite Member") return can("members:invite");
    return false;
  });

  // Handle Cmd+K and Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setIsSearchOpen(true);
      }
      if (e.key === "Escape") {
        setIsSearchOpen(false);
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    const workspaceId = currentWorkspace?.id;
    // Personal notifications (no workspace) show everywhere; others only in their workspace.
    const belongsHere = (n: DbNotification) => !n.workspaceId || n.workspaceId === workspaceId;
    const fetchNotifications = async () => {
      try {
        const res = await fetch(`${API_URL}/user-notifications?_t=${Date.now()}`, {
          headers: getAuthHeaders(),
        });
        if (res.ok) {
          const data: DbNotification[] = await res.json();
          setNotifications(data);
          setUnreadCount(data.filter((n: DbNotification) => !n.isRead).length);
        }
      } catch (e) {
        console.warn("Failed to fetch notifications (backend might be restarting)", e);
      }
    };
    fetchNotifications();
    // Poll every 30 seconds as fallback
    const interval = setInterval(fetchNotifications, 30000);
    
    // Real-time notifications; the server identifies the user from the token.
    const socket = openSocket();
    let hasConnected = false;
    socket.on("connect", () => {
      // The task refresh also reloads the calendar after a reconnect.
      if (hasConnected && workspaceId) {
        invalidateDashboardResources();
        publishWorkspaceTaskChange(workspaceId);
      }
      hasConnected = true;
    });
    socket.on("task_changed", (change: { workspaceId: number }) => {
      publishWorkspaceTaskChange(change.workspaceId);
    });
    socket.on("meeting_changed", (change: { workspaceId: number }) => {
      publishWorkspaceMeetingChange(change.workspaceId);
    });
    socket.on("new_notification", (notification) => {
      if (!belongsHere(notification)) return;
      setNotifications(prev => [notification, ...prev]);
      setUnreadCount(prev => prev + 1);
      // Desktop alert while the app is in the background (if the user allowed it).
      if (
        desktopAlertsRef.current &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted" &&
        document.hidden
      ) {
        try {
          new Notification("nannex", { body: String(notification.content ?? "New notification") });
        } catch {
          // Some browsers only allow notifications from a service worker.
        }
      }
    });

    // Share minimal message activity with the persistent sidebar for unread chat badges.
    socket.on("conversation_activity", (activity: { channelId?: string; workspaceId?: number | null; messageId?: string; isDirect?: boolean; isThreadReply?: boolean; senderName?: string; channelName?: string | null; preview?: string; createdAt?: string }) => {
      window.dispatchEvent(new CustomEvent("conversation-activity", {
        detail: {
          channelId: activity.channelId,
          workspaceId: activity.workspaceId,
          messageId: activity.messageId,
          isDirect: activity.isDirect,
          isThreadReply: activity.isThreadReply,
        },
      }));
      if (activity.isThreadReply || window.location.pathname.startsWith("/chat")) return;
      if (!activity.isDirect && workspaceId && activity.workspaceId !== workspaceId) return;
      const channelTag =
        activity.channelName === "general"
          ? "Common Group"
          : activity.channelName
            ? `#${activity.channelName}`
            : "";
      const prefix = activity.isDirect
        ? `${activity.senderName || "Someone"}`
        : `${activity.senderName || "Someone"} in ${channelTag || "a group"}`;
      const text = `${prefix}: ${activity.preview || "sent a message"}`;
      toast.info(text.length > 120 ? `${text.slice(0, 117)}…` : text, 5000);
      if (
        desktopAlertsRef.current &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted" &&
        document.hidden
      ) {
        try {
          new Notification(activity.senderName || "New message", { body: activity.preview || "" });
        } catch {
          // Some browsers only allow notifications from a service worker.
        }
      }
    });

    return () => {
      clearInterval(interval);
      socket.disconnect();
    };
  }, [currentWorkspace?.id]);

  const markAllAsRead = async () => {
    try {
      const res = await fetch(`${API_URL}/user-notifications/mark-all-read`, {
        method: "PATCH",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error(String(res.status));
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      toast.error("Notifications could not be updated");
    }
  };

  const markAsRead = async (id: number) => {
    try {
      const res = await fetch(`${API_URL}/user-notifications/${id}/read`, {
        method: "PATCH",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error(String(res.status));
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch {
      toast.error("Notification could not be updated");
    }
  };

  // Handle outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setIsSearchOpen(false);
      }
      if (createRef.current && !createRef.current.contains(event.target as Node)) {
        setIsCreateOpen(false);
      }
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setIsNotificationsOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setIsProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <>
    <header className="flex h-12 shrink-0 items-center gap-3 sm:gap-4 border-b border-gray-200/80 bg-white px-3 sm:px-5 z-20 shadow-2xs">
      <button
        onClick={toggleMobileSidebar}
        className="lg:hidden rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-800"
        aria-label="Open navigation"
      >
        <Menu size={18} />
      </button>
      <WorkspaceSwitcher />

      <div className="relative max-w-sm w-full shrink hidden md:block" ref={searchRef}>
        <Search
          size={14}
          className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 transition-colors ${isSearchOpen ? "text-indigo-500" : "text-gray-400"}`}
        />
        <input
          ref={inputRef}
          type="text"
          placeholder="Go to page (⌘ + K)"
          aria-label="Go to page"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onFocus={() => setIsSearchOpen(true)}
          className="w-full rounded-lg border border-transparent bg-gray-100/70 py-1.5 pl-8 pr-12 text-xs text-gray-800 placeholder:text-gray-400 focus:border-indigo-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
        />
        {!isSearchOpen && (
          <div className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5 text-[9px] font-bold text-gray-400 border border-gray-200 bg-white px-1.5 py-0.5 rounded">
            <Command size={10} />
            <span>K</span>
          </div>
        )}

        {isSearchOpen && (
          <div className="absolute left-0 top-[calc(100%+8px)] w-[400px] rounded-xl border border-gray-200 bg-white shadow-xl overflow-hidden z-50">
            <div className="max-h-[320px] overflow-y-auto p-2">
              {visibleSearchResults.map((section, idx) => (
                <div key={idx} className="mb-2 last:mb-0">
                  <div className="px-2 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-gray-400">
                    {section.type}
                  </div>
                  {section.items.filter(item => item.name.toLowerCase().includes(searchQuery.toLowerCase())).map((item, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        router.push(item.path);
                        setIsSearchOpen(false);
                        setSearchQuery("");
                      }}
                      className="w-full flex items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-gray-50 transition-colors group"
                    >
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gray-100 text-gray-500 group-hover:bg-white group-hover:text-indigo-600 group-hover:shadow-xs transition-all">
                        <item.icon size={14} />
                      </div>
                      <span className="text-[13px] font-semibold text-gray-700 group-hover:text-gray-900">
                        {item.name}
                      </span>
                    </button>
                  ))}
                </div>
              ))}
              
              {searchQuery && !visibleSearchResults.some(section => section.items.some(item => item.name.toLowerCase().includes(searchQuery.toLowerCase()))) && (
                <div className="py-8 text-center text-[13px] font-medium text-gray-500">
                  No pages or actions match &ldquo;{searchQuery}&rdquo;
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="ml-auto flex items-center gap-1 sm:gap-2 shrink-0">
        {visibleCreateMenuItems.length > 0 && (
          <div className="relative" ref={createRef}>
            <button
              onClick={() => setIsCreateOpen(!isCreateOpen)}
              aria-label="Create"
              className="flex items-center gap-1 rounded-lg bg-indigo-600 px-2 sm:px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 transition-all"
            >
              <Plus size={14} strokeWidth={2.5} />
              <span className="hidden sm:inline">Create</span>
            </button>
            
            {isCreateOpen && (
              <div className="absolute right-0 top-[calc(100%+8px)] w-48 rounded-xl border border-gray-200 bg-white shadow-xl overflow-hidden z-50">
                <div className="p-1.5">
                  {visibleCreateMenuItems.map((item) => (
                    <button
                      key={item.name}
                      onClick={() => {
                        if (item.isChannel) {
                          window.dispatchEvent(new CustomEvent('open-create-channel'));
                          router.push('/chat?create=true');
                        } else if (item.path) {
                          router.push(item.path);
                        }
                        setIsCreateOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-gray-50 transition-colors group"
                    >
                      <item.icon size={15} className="text-gray-400 group-hover:text-indigo-600 transition-colors" />
                      <span className="text-[13px] font-semibold text-gray-700 group-hover:text-gray-900">
                        {item.name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <div className="relative" ref={notificationsRef}>
          <button 
            onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
            aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
            className={`relative rounded-lg p-1.5 transition-colors ${isNotificationsOpen ? "bg-indigo-50 text-indigo-600" : "text-gray-400 hover:bg-gray-50 hover:text-gray-600"}`}
          >
            <Bell size={16} />
            {showUnreadBadge && unreadCount > 0 && (
              <span className="absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-rose-500 text-[9px] font-bold text-white ring-2 ring-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
          
          {isNotificationsOpen && (
            <div className="absolute right-0 top-[calc(100%+8px)] w-80 rounded-xl border border-gray-200 bg-white shadow-xl overflow-hidden z-50 flex flex-col">
              <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
                <h3 className="text-[13px] font-extrabold text-gray-900">
                  Notifications {unreadCount > 0 && <span className="ml-1 text-gray-400 font-medium">({unreadCount})</span>}
                </h3>
                {notifications.length > 0 && (
                  <button onClick={markAllAsRead} className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 transition-colors">
                    Mark all as read
                  </button>
                )}
              </div>
              <div className="max-h-[360px] overflow-y-auto">
                {notifications.length === 0 ? (
                  <div className="p-8 text-center text-gray-500 text-[13px]">No notifications yet</div>
                ) : notifications.map((notification) => (
                  <div key={notification.id} onClick={() => !notification.isRead && markAsRead(notification.id)} className={`relative flex items-start gap-3 p-4 hover:bg-gray-50 transition-colors border-b border-gray-50 last:border-0 cursor-pointer ${notification.isRead ? 'opacity-70' : ''}`}>
                    {!notification.isRead && (
                      <div className="absolute left-2 top-5 h-1.5 w-1.5 rounded-full bg-indigo-600"></div>
                    )}
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-bold text-indigo-700">
                      <Bell size={14} />
                    </div>
                    <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                      <p className="text-[13px] text-gray-800 leading-tight">
                        {notification.content}
                      </p>
                      <span className="text-[11px] font-semibold text-gray-400">
                        {new Date(notification.createdAt).toLocaleDateString()} {new Date(notification.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {notification.type === 'channel_invite' && (
                        <div className="mt-1.5 flex items-center gap-2">
                          <Link
                            href="/chat"
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsNotificationsOpen(false);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 text-white text-[11px] font-bold hover:bg-blue-700 transition-colors shadow-2xs"
                          >
                            <span>Respond in Chat</span>
                            <span>→</span>
                          </Link>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="p-2 border-t border-gray-100">
                <Link href="/inbox" onClick={() => setIsNotificationsOpen(false)} className="block text-center w-full rounded-lg py-2 text-[12px] font-bold text-gray-600 hover:bg-gray-50 transition-colors">
                  View all notifications
                </Link>
              </div>
            </div>
          )}
        </div>
        <div className="h-5 w-px bg-gray-200/80 mx-1 hidden sm:block" />
        <div className="relative" ref={profileRef} onKeyDown={(event) => {
          if (isProfileOpen && event.key === "Escape") {
            event.preventDefault();
            setIsProfileOpen(false);
            profileButton.current?.focus();
          }
        }}>
          <button 
            ref={profileButton}
            onClick={() => setIsProfileOpen(!isProfileOpen)}
            aria-label="Your profile"
            aria-expanded={isProfileOpen}
            aria-controls={isProfileOpen ? profilePanelId : undefined}
            className={`flex items-center gap-2.5 rounded-xl py-0.5 sm:pl-1 sm:pr-2 transition-colors ${isProfileOpen ? "bg-gray-100" : "hover:bg-gray-50"}`}
          >
            <Avatar name={currentUser?.name || "User"} avatar={currentUser?.avatar} size={32} />
            <span className="hidden text-left leading-tight sm:block">
              <span className="block text-[13.5px] sm:text-[14px] font-extrabold text-[#111827]">{currentUser?.name || "Loading..."}</span>
              <span className="block text-[11px] font-medium text-[#6B7280] mt-0.5">
                {!currentWorkspace
                  ? "No workspace yet"
                  : currentWorkspace.isOwner
                    ? "Workspace Owner"
                    : (currentMember?.customRoleLabel || currentMember?.roleName || "Member")}
              </span>
            </span>
            <ChevronDown size={14} className="hidden text-gray-500 sm:block ml-1" strokeWidth={2.2} />
          </button>
          
          {isProfileOpen && (
            <div id={profilePanelId} className="absolute right-0 top-[calc(100%+8px)] w-56 rounded-xl border border-gray-200 bg-white shadow-xl overflow-hidden z-50">
              <div className="p-3 border-b border-gray-100 bg-gray-50/50">
                <div className="flex items-center gap-3">
                  <Avatar name={currentUser?.name || "User"} avatar={currentUser?.avatar} size={40} />
                  <div>
                    <div className="text-[14px] font-extrabold text-gray-900 truncate max-w-[150px]">{currentUser?.name || "Loading..."}</div>
                    <div className="text-[12px] font-medium text-gray-500 truncate max-w-[150px]">{currentUser?.email || "..."}</div>
                  </div>
                </div>
              </div>
              <div className="p-1.5">
                {profileMenuItems.map((item) => (
                  <button
                    key={item.name}
                    onClick={() => {
                      if (item.action) {
                        item.action();
                      } else if (item.path) {
                        router.push(item.path);
                      }
                      setIsProfileOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-gray-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600 transition-colors group`}
                  >
                    <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gray-100 group-hover:bg-white group-hover:shadow-xs transition-all ${item.bgClass || ""}`}>
                      <item.icon size={14} className={`text-gray-500 transition-colors ${item.iconClass || "group-hover:text-indigo-600"}`} />
                    </div>
                    <span className={`text-[13px] font-semibold text-gray-700 transition-colors ${item.textClass || "group-hover:text-gray-900"}`}>
                      {item.name}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    restartTutorial();
                    setIsProfileOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-gray-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600 transition-colors group"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gray-100 group-hover:bg-white group-hover:shadow-xs transition-all">
                    <RotateCcw size={14} className="text-gray-500 group-hover:text-indigo-600" />
                  </div>
                  <span className="text-[13px] font-semibold text-gray-700 transition-colors group-hover:text-gray-900">
                    Restart tutorial
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
    <AccountNotices key={currentUser?.id} userId={currentUser?.id} email={currentUser?.email} emailVerified={currentUser?.emailVerified} />
    </>
  );
}
