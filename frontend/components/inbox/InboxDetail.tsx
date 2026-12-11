"use client";

import Link from "next/link";
import { InboxItem, categoryStyles } from "@/lib/inboxTypes";
import { Mail, MailOpen, Trash2, X, Clock, Link as LinkIcon, ArrowRight } from "lucide-react";
import { toast } from "@/lib/toast";

type Props = {
  item: InboxItem | null;
  onClose: () => void;
  onToggleRead: (id: string) => void;
  onDelete: (id: string) => void;
};

export default function InboxDetail({ item, onClose, onToggleRead, onDelete }: Props) {
  if (!item) {
    return (
      <div className="hidden lg:flex w-[360px] xl:w-[450px] shrink-0 bg-white flex-col items-center justify-center h-full border-l border-gray-200/80 text-center p-6 text-gray-400 select-none">
        <Mail size={38} className="mb-2 text-gray-300" strokeWidth={1.4} />
        <p className="text-sm font-bold text-gray-700">No notification selected</p>
        <p className="text-[12px] text-gray-400 mt-0.5">Select a notification to see its details.</p>
      </div>
    );
  }

  const style = categoryStyles[item.category];
  const created = new Date(item.createdAt);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/inbox?item=${item.id}`);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  return (
    <div className="flex-1 lg:flex-none lg:w-[360px] xl:w-[450px] shrink-0 bg-white flex flex-col h-full overflow-hidden border-l border-gray-200/80 text-[#111827]">
      <div className="h-12 shrink-0 px-4 sm:px-6 flex items-center justify-between border-b border-gray-100">
        <div className="flex items-center gap-3 text-gray-500">
          <button
            onClick={() => onToggleRead(item.id)}
            className="p-1 rounded hover:bg-gray-100 hover:text-gray-900 transition-colors"
            title={item.unread ? "Mark as read" : "Mark as unread"}
            aria-label={item.unread ? "Mark as read" : "Mark as unread"}
          >
            {item.unread ? <MailOpen size={17} strokeWidth={2.1} /> : <Mail size={17} strokeWidth={2.1} />}
          </button>
          <button
            onClick={() => onDelete(item.id)}
            className="p-1 rounded hover:bg-rose-50 hover:text-rose-600 transition-colors"
            title="Delete"
            aria-label="Delete notification"
          >
            <Trash2 size={17} strokeWidth={2.1} />
          </button>
          <button
            onClick={copyLink}
            className="p-1 rounded hover:bg-gray-100 hover:text-gray-900 transition-colors"
            title="Copy link"
            aria-label="Copy link to this notification"
          >
            <LinkIcon size={17} strokeWidth={2.1} />
          </button>
        </div>
        <button
          onClick={onClose}
          className="p-1 text-gray-400 hover:text-gray-700 transition-colors"
          title="Close"
          aria-label="Close notification"
        >
          <X size={18} strokeWidth={2.2} />
        </button>
      </div>

      <div className="flex-1 min-h-0 px-4 sm:px-6 py-4 overflow-y-auto">
        <span className={`${style.bg} ${style.text} border ${style.border} px-3 py-1 rounded-[8px] text-[12px] font-semibold inline-block`}>
          {item.category}
        </span>
        <h2 className="mt-3 text-[20px] font-bold tracking-tight leading-snug">{item.title}</h2>
        <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-gray-500">
          <Clock size={13} className="text-gray-400" />
          {created.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })},{" "}
          {item.time}
        </p>

        <p className="mt-5 text-[14px] leading-relaxed text-gray-800 whitespace-pre-wrap break-words">{item.content}</p>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {item.link && (
            <Link
              href={item.link.href}
              className="flex items-center gap-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white px-3.5 py-2 text-[12.5px] font-semibold shadow-xs transition-all"
            >
              <span>{item.link.label}</span>
              <ArrowRight size={14} strokeWidth={2.4} />
            </Link>
          )}
          <button
            onClick={() => onToggleRead(item.id)}
            className="flex items-center gap-2 rounded-xl border border-gray-200/90 bg-white hover:bg-gray-50 text-gray-800 px-3.5 py-2 text-[12.5px] font-semibold shadow-2xs transition-all"
          >
            {item.unread ? "Mark as read" : "Mark as unread"}
          </button>
        </div>
      </div>
    </div>
  );
}
