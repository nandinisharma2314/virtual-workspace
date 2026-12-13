"use client";

import { useState, useEffect, useCallback, useRef } from "react";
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
  const [inboxData, setInboxData] = useState<{
    workspaceId: number | null;
    items: InboxItem[];
    isLoaded: boolean;
    errorMsg: string | null;
  }>({ workspaceId, items: [], isLoaded: false, errorMsg: null });
  const scopedData = inboxData.workspaceId === workspaceId
    ? inboxData
    : { workspaceId, items: [], isLoaded: false, errorMsg: null };
  const { items, isLoaded, errorMsg } = scopedData;
  const [selectedTab, setSelectedTab] = useState<InboxTab>("All");
  // Links like /inbox?item=<id> open that notification.
  const [selection, setSelection] = useState<{ workspaceId: number | null; itemId: string | null }>(() => ({
    workspaceId,
    itemId: searchParams?.get("item") ?? null,
  }));
  const selectedItemId = selection.workspaceId === workspaceId ? selection.itemId : null;
  const requestGeneration = useRef(0);

  const fetchNotifications = useCallback(async (signal?: AbortSignal) => {
    const generation = ++requestGeneration.current;
    try {
      const res = await fetch(`${API_URL}/user-notifications`, { headers: getAuthHeaders(), signal });
      if (signal?.aborted || generation !== requestGeneration.current) return;
      if (!res.ok) {
        const message = await readApiError(res, "Notifications could not be loaded.");
        if (signal?.aborted || generation !== requestGeneration.current) return;
        setInboxData((previous) => ({
          workspaceId,
          items: previous.workspaceId === workspaceId ? previous.items : [],
          isLoaded: true,
          errorMsg: message,
        }));
        return;
      }
      const data: DbNotification[] = await res.json();
      if (signal?.aborted || generation !== requestGeneration.current) return;
      setInboxData({ workspaceId, items: Array.isArray(data) ? data.map(toInboxItem) : [], isLoaded: true, errorMsg: null });
    } catch {
      if (signal?.aborted || generation !== requestGeneration.current) return;
      setInboxData((previous) => ({
        workspaceId,
        items: previous.workspaceId === workspaceId ? previous.items : [],
        isLoaded: true,
        errorMsg: "Notifications could not be loaded. Check your connection and try again.",
      }));
    } finally {
      if (!signal?.aborted && generation === requestGeneration.current) {
        setInboxData((previous) => previous.workspaceId === workspaceId ? { ...previous, isLoaded: true } : previous);
      }
    }
  }, [workspaceId]);

  // Notifications are scoped to the current workspace (plus personal ones), so reload on switch.
  useEffect(() => {
    const controller = new AbortController();
    if (workspaceId !== null) {
      void Promise.resolve().then(() => {
        if (!controller.signal.aborted) return fetchNotifications(controller.signal);
        return undefined;
      });
    }
    return () => {
      controller.abort();
      requestGeneration.current += 1;
    };
  }, [fetchNotifications, workspaceId]);

  useEffect(() => {
    const socket = openSocket();
    let active = true;
    socket.on("new_notification", (notification: DbNotification) => {
      if (!active || (notification.workspaceId && notification.workspaceId !== workspaceId)) return;
      setInboxData((previous) => {
        const current = previous.workspaceId === workspaceId
          ? previous
          : { workspaceId, items: [], isLoaded: false, errorMsg: null };
        return current.items.some((item) => item.id === String(notification.id))
          ? current
          : { ...current, items: [toInboxItem(notification), ...current.items] };
      });
    });
    return () => {
      active = false;
      socket.disconnect();
    };
  }, [workspaceId]);

  const filteredItems = items.filter((item) => matchesTab(item, selectedTab));
  const activeItem = items.find((i) => i.id === selectedItemId) ?? null;
  const selectItem = (itemId: string | null) => setSelection({ workspaceId, itemId });
  const retryNotifications = () => { void fetchNotifications(); };

  const setRead = async (id: string, read: boolean) => {
    const res = await fetch(`${API_URL}/user-notifications/${id}/${read ? "read" : "unread"}`, {
      method: "PATCH",
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error(String(res.status));
    setInboxData((previous) => previous.workspaceId === workspaceId
      ? { ...previous, items: previous.items.map((item) => (item.id === id ? { ...item, unread: !read } : item)) }
      : previous);
  };

  const handleSelectItem = (id: string) => {
    selectItem(id);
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
      setInboxData((previous) => previous.workspaceId === workspaceId
        ? { ...previous, items: previous.items.map((item) => ({ ...item, unread: false })) }
        : previous);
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
      setInboxData((previous) => previous.workspaceId === workspaceId
        ? { ...previous, items: previous.items.filter((item) => item.id !== id) }
        : previous);
      selectItem(null);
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
          <button onClick={retryNotifications} className="shrink-0 rounded-lg border border-red-200 bg-white px-2.5 py-0.5 text-xs font-bold hover:bg-red-50">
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
        onClose={() => selectItem(null)}
        onToggleRead={handleToggleRead}
        onDelete={handleDelete}
      />
    </div>
  );
}
