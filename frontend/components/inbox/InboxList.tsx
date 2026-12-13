"use client";

import { InboxItem, InboxTab, categoryStyles, inboxCategories } from "@/lib/inboxTypes";
import { CheckCircle2, Calendar, FileText, Hash, Bell, MessageSquare } from "lucide-react";

type Props = {
  items: InboxItem[];
  isLoaded: boolean;
  selectedItemId: string;
  onSelectItem: (id: string) => void;
  selectedTab: InboxTab;
  onSelectTab: (tab: InboxTab) => void;
  unreadCount: number;
  onMarkAllRead: () => void;
  /** On small screens the list gives way to the open notification. */
  hidden?: boolean;
};

const categoryIcon: Record<InboxItem["category"], { icon: React.ElementType; className: string }> = {
  Messages: { icon: MessageSquare, className: "bg-violet-50 border border-violet-200/60 text-violet-600" },
  Tasks: { icon: CheckCircle2, className: "bg-emerald-500 text-white" },
  Meetings: { icon: Calendar, className: "bg-indigo-50 border border-indigo-100 text-indigo-600" },
  Files: { icon: FileText, className: "bg-amber-50 border border-amber-200/60 text-amber-600" },
  Channels: { icon: Hash, className: "bg-blue-50 border border-blue-100 text-blue-600" },
  System: { icon: Bell, className: "bg-gray-900 text-white" },
};

export default function InboxList({
  items,
  isLoaded,
  selectedItemId,
  onSelectItem,
  selectedTab,
  onSelectTab,
  unreadCount,
  onMarkAllRead,
  hidden = false,
}: Props) {
  const groups: [string, InboxItem[]][] = [
    ["Today", items.filter((i) => i.dateGroup === "Today")],
    ["Yesterday", items.filter((i) => i.dateGroup === "Yesterday")],
    ["Earlier", items.filter((i) => i.dateGroup === "Earlier")],
  ];

  return (
    <div className={`${hidden ? "hidden lg:flex" : "flex"} flex-1 min-w-0 border-r border-gray-200/80 bg-white flex-col h-full overflow-hidden`}>
      <div className="h-11 shrink-0 border-b border-gray-200/80 px-4 flex items-center justify-between gap-3 bg-white z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          {/* The category picker lives in the sidebar on larger screens. */}
          <select
            value={selectedTab}
            onChange={(e) => onSelectTab(e.target.value as InboxTab)}
            className="md:hidden rounded-lg border border-gray-200 bg-white px-2 py-1 text-[13px] font-bold text-gray-900"
            aria-label="Category"
          >
            {inboxCategories.map((c) => (
              <option key={c.key} value={c.key}>{c.label}</option>
            ))}
          </select>
          <span className="hidden md:inline font-extrabold text-[15px] text-gray-900 shrink-0">{selectedTab}</span>
          <span className="text-[11.5px] font-semibold text-gray-400 truncate hidden sm:inline-block">
            {items.length} {items.length === 1 ? "item" : "items"} · Newest first
          </span>
        </div>

        <button
          onClick={onMarkAllRead}
          disabled={unreadCount === 0}
          className="flex items-center gap-1 rounded-lg border border-gray-200/80 bg-white px-2.5 py-1 text-[11.5px] font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50 shadow-2xs transition-all shrink-0"
        >
          <CheckCircle2 size={13} className="text-emerald-500" strokeWidth={2.4} />
          <span>Mark all read</span>
        </button>
      </div>

      <div className="flex-1 min-h-0 px-3 sm:px-4 py-2.5 bg-[#FAFBFC]/50 overflow-y-auto">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center py-12 text-gray-400">
            <CheckCircle2 size={36} className="mb-2 text-gray-300" strokeWidth={1.5} />
            <p className="text-sm font-bold text-gray-700">{isLoaded ? "You're all caught up" : "Loading…"}</p>
            {isLoaded && <p className="text-xs text-gray-400 mt-0.5">There are no notifications in this category.</p>}
          </div>
        ) : (
          groups.map(([title, groupItems]) =>
            groupItems.length === 0 ? null : (
              <section key={title} className="mb-3 last:mb-0">
                <h3 className="text-[11.5px] font-black uppercase text-gray-400 tracking-wider mb-1.5 px-1">{title}</h3>
                <ul className="space-y-2">
                  {groupItems.map((item) => {
                    const isSelected = item.id === selectedItemId;
                    const { icon: Icon, className } = categoryIcon[item.category];
                    const style = categoryStyles[item.category];
                    return (
                      <li key={item.id}>
                        <button
                          onClick={() => onSelectItem(item.id)}
                          className={`w-full text-left group flex items-center gap-3 sm:gap-4 px-3.5 py-3 rounded-2xl transition-all border relative ${
                            isSelected
                              ? "bg-blue-50/60 border-blue-200 shadow-sm ring-1 ring-blue-500/20"
                              : item.unread
                                ? "bg-white border-gray-200 shadow-2xs hover:border-gray-300 hover:shadow-sm"
                                : "bg-gray-50/50 border-transparent hover:bg-white hover:border-gray-200 hover:shadow-2xs"
                          }`}
                        >
                          {item.unread && !isSelected && (
                            <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-8 bg-blue-500 rounded-r-md" aria-hidden="true" />
                          )}
                          <span className={`h-8 w-8 shrink-0 rounded-full flex items-center justify-center shadow-2xs ${className}`}>
                            <Icon size={15} strokeWidth={2.3} />
                          </span>
                          <span className="flex-1 min-w-0 pr-2">
                            <span className={`block text-[13.5px] leading-tight truncate ${item.unread ? "font-black text-gray-900" : "font-extrabold text-gray-700"}`}>
                              {item.title}
                            </span>
                            <span className="block text-[12px] text-gray-500 line-clamp-2 font-medium mt-1">{item.content}</span>
                          </span>
                          <span className="flex flex-col items-end justify-center shrink-0 gap-2">
                            <span className={`${style.bg} ${style.text} border ${style.border} px-2 py-0.5 rounded-md text-[10.5px] font-extrabold tracking-wide`}>
                              {item.category}
                            </span>
                            <span className="flex items-center gap-1.5">
                              <span className="text-[11px] font-bold text-gray-400">
                                {item.dateGroup === "Earlier" ? item.dateLabel : item.time}
                              </span>
                              {item.unread && <span className="h-2 w-2 rounded-full bg-blue-600 shadow-xs shrink-0" aria-label="Unread" />}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ),
          )
        )}
      </div>
    </div>
  );
}
