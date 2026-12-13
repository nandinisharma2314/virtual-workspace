"use client";

import {
  Inbox as InboxIcon,
  Mail,
  MessageSquare,
  CheckSquare,
  Calendar,
  FileText,
  Hash,
  SlidersHorizontal,
} from "lucide-react";
import { inboxCategories, InboxTab } from "@/lib/inboxTypes";

const iconMap: Record<string, React.ElementType> = {
  Inbox: InboxIcon,
  Mail,
  MessageSquare,
  CheckSquare,
  Calendar,
  FileText,
  Hash,
  Settings: SlidersHorizontal,
};

type Props = {
  selectedTab: InboxTab;
  onSelectTab: (tab: InboxTab) => void;
  counts: Record<InboxTab, number>;
};

export default function InboxSidebar({ selectedTab, onSelectTab, counts }: Props) {
  return (
    <div className="hidden md:flex w-[210px] lg:w-[235px] shrink-0 border-r border-gray-200/80 bg-white flex-col h-full overflow-hidden select-none">
      <div className="h-11 shrink-0 border-b border-gray-200/80 px-3.5 flex items-center">
        <h2 className="text-[17px] font-black tracking-tight text-gray-900">Inbox</h2>
      </div>

      <nav className="flex-1 min-h-0 px-2.5 py-2 overflow-y-auto" aria-label="Inbox categories">
        <div className="space-y-[1px]">
          {inboxCategories.map((cat) => {
            const Icon = iconMap[cat.icon] || InboxIcon;
            const isActive = selectedTab === cat.key;
            return (
              <button
                key={cat.key}
                onClick={() => onSelectTab(cat.key)}
                aria-current={isActive ? "page" : undefined}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-[12.5px] font-semibold transition-all ${
                  isActive
                    ? "bg-blue-50/90 text-blue-600 font-extrabold shadow-2xs"
                    : "text-gray-700 hover:bg-gray-50/80 hover:text-gray-900"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    size={16}
                    strokeWidth={isActive ? 2.4 : 1.9}
                    className={isActive ? "text-blue-600 shrink-0" : "text-gray-500 shrink-0"}
                  />
                  <span className="truncate">{cat.label}</span>
                </span>
                {counts[cat.key] > 0 && (
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded-md font-extrabold ${
                      isActive ? "bg-blue-100/90 text-blue-700" : "text-gray-600"
                    }`}
                  >
                    {counts[cat.key]}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
