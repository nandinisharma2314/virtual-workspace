export type InboxCategory = "Messages" | "Tasks" | "Meetings" | "Files" | "Channels" | "System";

/** A notification as shown in the inbox. Everything here comes from the notification itself. */
export type InboxItem = {
  id: string;
  category: InboxCategory;
  title: string;
  content: string;
  createdAt: string;
  /** Local time of day, e.g. "10:42 AM" */
  time: string;
  /** "Today", "Yesterday" or a short local date */
  dateLabel: string;
  dateGroup: "Today" | "Yesterday" | "Earlier";
  unread: boolean;
  workspaceId: number | null;
  /** Where the notification can be followed up */
  link?: { href: string; label: string };
};

export type DbNotification = {
  id: number;
  type?: string | null;
  content?: string | null;
  isRead?: boolean;
  createdAt: string;
  workspaceId?: number | null;
};

export const categoryStyles: Record<InboxCategory, { bg: string; text: string; border: string }> = {
  Messages: { bg: "bg-violet-50", text: "text-violet-700", border: "border-violet-200/60" },
  Tasks: { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200/60" },
  Meetings: { bg: "bg-indigo-50", text: "text-indigo-600", border: "border-indigo-200/60" },
  Files: { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200/60" },
  Channels: { bg: "bg-blue-50", text: "text-blue-600", border: "border-blue-200/60" },
  System: { bg: "bg-gray-100", text: "text-gray-700", border: "border-gray-200/60" },
};

const TYPE_INFO: Record<string, { category: InboxCategory; title: string; link?: InboxItem["link"] }> = {
  message: { category: "Messages", title: "New direct message", link: { href: "/chat", label: "Open chat" } },
  channel_message: { category: "Channels", title: "New group message", link: { href: "/chat", label: "Open chat" } },
  task: { category: "Tasks", title: "Task notification", link: { href: "/boards", label: "Open boards" } },
  task_mention: { category: "Tasks", title: "Mentioned in a task", link: { href: "/boards", label: "Open boards" } },
  meeting: { category: "Meetings", title: "Meeting invitation", link: { href: "/meetings", label: "Open meetings" } },
  file: { category: "Files", title: "New file shared", link: { href: "/files", label: "Open files" } },
  channel_invite: { category: "Channels", title: "Channel invitation", link: { href: "/chat", label: "Respond in chat" } },
  channel_removal: { category: "Channels", title: "Removed from a channel", link: { href: "/chat", label: "Open chat" } },
};

export function toInboxItem(n: DbNotification): InboxItem {
  const created = new Date(n.createdAt);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const dateGroup: InboxItem["dateGroup"] =
    created.toDateString() === now.toDateString()
      ? "Today"
      : created.toDateString() === yesterday.toDateString()
        ? "Yesterday"
        : "Earlier";
  const info = TYPE_INFO[(n.type || "").toLowerCase()] ?? { category: "System" as const, title: "Notification" };

  return {
    id: String(n.id),
    category: info.category,
    title: info.title,
    content: n.content || "",
    createdAt: created.toISOString(),
    time: created.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    dateLabel:
      dateGroup === "Earlier"
        ? created.toLocaleDateString(undefined, { month: "short", day: "numeric" })
        : dateGroup,
    dateGroup,
    unread: !n.isRead,
    workspaceId: n.workspaceId ?? null,
    link: info.link,
  };
}

export const inboxCategories = [
  { key: "All", label: "All", icon: "Inbox" },
  { key: "Unread", label: "Unread", icon: "Mail" },
  { key: "Messages", label: "Messages", icon: "MessageSquare" },
  { key: "Tasks", label: "Tasks", icon: "CheckSquare" },
  { key: "Meetings", label: "Meetings", icon: "Calendar" },
  { key: "Files", label: "Files", icon: "FileText" },
  { key: "Channels", label: "Channels", icon: "Hash" },
  { key: "System", label: "System", icon: "Settings" },
] as const;

export type InboxTab = (typeof inboxCategories)[number]["key"];

export function matchesTab(item: InboxItem, tab: InboxTab): boolean {
  if (tab === "All") return true;
  if (tab === "Unread") return item.unread;
  return item.category === tab;
}
