"use client";

import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { InboxItem, InboxTab, DbNotification, inboxCategories, matchesTab, toInboxItem } from "@/lib/inboxTypes";
import InboxSidebar from "./inbox/InboxSidebar";
import InboxList from "./inbox/InboxList";
import InboxDetail from "./inbox/InboxDetail";
import { openSocket } from "@/lib/socket";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";

export default function InboxView() {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;
  const searchParams = useSearchParams();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [selectedTab, setSelectedTab] = useState<InboxTab>("All");
  // Links like /inbox?item=<id> open that notification.
  const [selectedItemId, setSelectedItemId] = useState<string | null>(() => searchParams?.get("item") ?? null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchNotifications = useCallback(async () => {
    return fetch(`${API_URL}/user-notifications`, { headers: getAuthHeaders() })
      .then(async (res) => {
        if (!res.ok) {
          setErrorMsg(await readApiError(res, "Notifications could not be loaded."));
          return;
        }
        const data: DbNotification[] = await res.json();
        setItems(Array.isArray(data) ? data.map(toInboxItem) : []);
        setErrorMsg(null);
      })
      .catch(() => {
        setErrorMsg("Notifications could not be loaded. Check your connection and try again.");
      })
      .finally(() => {
        setIsLoaded(true);
      });
  }, []);

  // Notifications are scoped to the current workspace (plus personal ones), so reload on switch.
  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications, workspaceId]);

  useEffect(() => {
    const socket = openSocket();
    socket.on("new_notification", (notification: DbNotification) => {
      if (notification.workspaceId && notification.workspaceId !== workspaceId) return;
      setItems((prev) => (prev.some((i) => i.id === String(notification.id)) ? prev : [toInboxItem(notification), ...prev]));
    });
    return () => {
      socket.disconnect();
    };
  }, [workspaceId]);

  const filteredItems = items.filter((item) => matchesTab(item, selectedTab));
  const activeItem = items.find((i) => i.id === selectedItemId) ?? null;

  const setRead = async (id: string, read: boolean) => {
    const res = await fetch(`${API_URL}/user-notifications/${id}/${read ? "read" : "unread"}`, {
      method: "PATCH",
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error(String(res.status));
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, unread: !read } : item)));
  };

  const handleSelectItem = (id: string) => {
    setSelectedItemId(id);
    if (items.find((i) => i.id === id)?.unread) {
      setRead(id, true).catch(() => toast.error("Couldn't mark the notification as read"));
    }
  };

  const handleToggleRead = (id: string) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    setRead(id, item.unread).catch(() => toast.error("Couldn't update the notification"));
  };

  const handleMarkAllRead = async () => {
    try {
      const res = await fetch(`${API_URL}/user-notifications/mark-all-read`, {
        method: "PATCH",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error(String(res.status));
      setItems((prev) => prev.map((item) => ({ ...item, unread: false })));
    } catch {
      toast.error("Couldn't mark notifications as read");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`${API_URL}/user-notifications/${id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error(String(res.status));
      setItems((prev) => prev.filter((item) => item.id !== id));
      setSelectedItemId(null);
    } catch {
      toast.error("Couldn't delete the notification");
    }
  };

  const counts = Object.fromEntries(
    inboxCategories.map((cat) => [cat.key, items.filter((i) => matchesTab(i, cat.key)).length]),
  ) as Record<InboxTab, number>;

  return (
    <div className="flex w-full h-full min-h-0 overflow-hidden bg-white relative">
      <InboxSidebar counts={counts} selectedTab={selectedTab} onSelectTab={setSelectedTab} />

      {errorMsg && (
        <div className="absolute top-0 left-1/2 -translate-x-1/2 bg-red-100 text-red-600 px-4 py-2 z-50 rounded-b-md shadow-lg text-sm font-bold border border-red-200 flex items-center gap-3" role="alert">
          <span>{errorMsg}</span>
          <button onClick={fetchNotifications} className="shrink-0 rounded-lg border border-red-200 bg-white px-2.5 py-0.5 text-xs font-bold hover:bg-red-50">
            Try again
          </button>
        </div>
      )}
      <InboxList
        items={filteredItems}
        isLoaded={isLoaded}
        selectedItemId={activeItem?.id ?? ""}
        onSelectItem={handleSelectItem}
        selectedTab={selectedTab}
        onSelectTab={setSelectedTab}
        unreadCount={counts.Unread}
        onMarkAllRead={handleMarkAllRead}
        hidden={Boolean(activeItem)}
      />

      <InboxDetail
        item={activeItem}
        onClose={() => setSelectedItemId(null)}
        onToggleRead={handleToggleRead}
        onDelete={handleDelete}
      />
    </div>
  );
}
