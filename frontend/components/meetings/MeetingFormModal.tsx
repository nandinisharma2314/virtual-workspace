"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X, Search, Check } from "lucide-react";
import Avatar from "@/components/Avatar";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";

export interface MeetingAttendee {
  userId: number;
  name?: string | null;
  email?: string | null;
  avatar?: string | null;
  status?: string | null;
}

export interface MeetingRecord {
  id: number;
  title: string;
  description?: string | null;
  startTime: string;
  endTime: string;
  organizerId?: number | null;
  attendees?: MeetingAttendee[];
  myRsvp?: string | null;
  canManage?: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSaved: (meeting: MeetingRecord) => void;
  /** When set, the form edits this meeting. */
  meeting?: MeetingRecord | null;
  /** Pre-filled date (yyyy-mm-dd, local) for new meetings. */
  initialDate?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** yyyy-mm-dd in the browser's time zone (toISOString would use UTC and can shift the day). */
export const toDateInputValue = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const toTimeInputValue = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

function initialForm(meeting?: MeetingRecord | null, initialDate?: string) {
  if (meeting) {
    const start = new Date(meeting.startTime);
    const end = new Date(meeting.endTime);
    return {
      title: meeting.title,
      description: meeting.description || "",
      date: toDateInputValue(start),
      startTime: toTimeInputValue(start),
      endTime: toTimeInputValue(end),
      attendeeIds: (meeting.attendees ?? [])
        .map((a) => a.userId)
        .filter((id) => id !== meeting.organizerId),
    };
  }
  return {
    title: "",
    description: "",
    date: initialDate || toDateInputValue(new Date()),
    startTime: "",
    endTime: "",
    attendeeIds: [] as number[],
  };
}

/** Schedules or edits a meeting. Times are entered in the browser's time zone. */
export default function MeetingFormModal(props: Props) {
  if (!props.isOpen) return null;
  // Remount per meeting so the form starts from that meeting's values.
  return <MeetingForm key={props.meeting?.id ?? "new"} {...props} />;
}

function MeetingForm({ onClose, onSaved, meeting, initialDate }: Props) {
  const [form, setForm] = useState(() => initialForm(meeting, initialDate));
  const [members, setMembers] = useState<{ id: number; name: string; email: string; avatar?: string | null }[]>([]);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const saveLock = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saveLock.current) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      )];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, []);

  useEffect(() => {
    fetch(`${API_URL}/chat/direct-message-users`, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setMembers(Array.isArray(data) ? data : []))
      .catch(() => setMembers([]));
    fetch(`${API_URL}/auth/me`, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((user) => {
        if (user?.id) setCurrentUserId(Number(user.id));
      })
      .catch(() => undefined);
  }, []);

  const organizerId = meeting?.organizerId ?? currentUserId;
  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter(
      (m) =>
        m.id !== organizerId &&
        (!q || m.name?.toLowerCase().includes(q) || m.email?.toLowerCase().includes(q)),
    );
  }, [members, search, organizerId]);

  const toggleAttendee = (id: number) =>
    setForm((prev) => ({
      ...prev,
      attendeeIds: prev.attendeeIds.includes(id)
        ? prev.attendeeIds.filter((a) => a !== id)
        : [...prev.attendeeIds, id],
    }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLock.current) return;
    setError(null);
    const start = new Date(`${form.date}T${form.startTime}:00`);
    const end = new Date(`${form.date}T${form.endTime}:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setError("Please enter a valid date and time.");
      return;
    }
    if (end <= start) {
      setError("The meeting must end after it starts.");
      return;
    }

    saveLock.current = true;
    setIsSaving(true);
    try {
      const res = await fetch(meeting ? `${API_URL}/meetings/${meeting.id}` : `${API_URL}/meetings`, {
        method: meeting ? "PATCH" : "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: form.title.trim(),
          description: form.description.trim(),
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          attendeeIds: form.attendeeIds,
        }),
      });
      if (!res.ok) {
        setError(await readApiError(res, "The meeting could not be saved."));
        return;
      }
      onSaved(await res.json());
      onClose();
    } catch {
      setError("The meeting could not be saved. Check your connection and try again.");
    } finally {
      saveLock.current = false;
      setIsSaving(false);
    }
  };

  const inputClass =
    "w-full rounded-2xl border border-gray-200 bg-white px-4 py-3 text-[14px] text-gray-900 outline-none transition-all focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 shadow-sm";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/20 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-[28px] bg-white shadow-[0_20px_60px_rgba(0,0,0,0.1)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="meeting-form-title"
        aria-busy={isSaving}
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-6 sm:px-8 py-5 bg-gray-50/50 shrink-0">
          <h3 id="meeting-form-title" className="text-[18px] font-bold text-gray-900">
            {meeting ? "Edit Meeting" : "Schedule Meeting"}
          </h3>
          <button
            ref={closeButtonRef}
            onClick={onClose}
            className="rounded-full p-2 text-gray-400 hover:bg-gray-200 hover:text-gray-600 transition-colors"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5 overflow-y-auto">
          {error && (
            <div role="alert" aria-live="assertive" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-[13px] font-medium text-red-700">{error}</div>
          )}
          <div>
            <label htmlFor="meeting-title" className="mb-2 block text-[13px] font-bold text-gray-700">Meeting Title</label>
            <input
              id="meeting-title"
              type="text"
              required
              maxLength={255}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className={inputClass}
              placeholder="e.g. Design Review Sync"
            />
          </div>
          <div>
            <label htmlFor="meeting-description" className="mb-2 block text-[13px] font-bold text-gray-700">Description</label>
            <textarea
              id="meeting-description"
              rows={2}
              maxLength={5000}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className={`${inputClass} resize-none`}
              placeholder="Brief agenda..."
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label htmlFor="meeting-date" className="mb-2 block text-[13px] font-bold text-gray-700">Date</label>
              <input
                id="meeting-date"
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                className={inputClass}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="meeting-start" className="mb-2 block text-[13px] font-bold text-gray-700">Start</label>
                <input
                  id="meeting-start"
                  type="time"
                  required
                  value={form.startTime}
                  onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                  className={`${inputClass} px-3`}
                />
              </div>
              <div>
                <label htmlFor="meeting-end" className="mb-2 block text-[13px] font-bold text-gray-700">End</label>
                <input
                  id="meeting-end"
                  type="time"
                  required
                  value={form.endTime}
                  onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                  className={`${inputClass} px-3`}
                />
              </div>
            </div>
          </div>
          <p className="-mt-2 text-[11.5px] text-gray-400">
            Times are in your time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
          </p>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-bold text-gray-700">Invite people</span>
              {form.attendeeIds.length > 0 && (
                <span className="text-[12px] font-semibold text-indigo-600">{form.attendeeIds.length} invited</span>
              )}
            </div>
            <div className="relative mb-2">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search workspace members"
                aria-label="Search workspace members"
                className="w-full rounded-xl border border-gray-200 bg-gray-50/80 pl-8 pr-3 py-2 text-[13px] outline-none focus:border-indigo-500 focus:bg-white"
              />
            </div>
            <div className="max-h-44 overflow-y-auto rounded-xl border border-gray-200 divide-y divide-gray-100">
              {candidates.length === 0 ? (
                <p className="px-3 py-3 text-[12.5px] text-gray-400">
                  {members.length <= 1 ? "No other members in this workspace yet." : "No matching members."}
                </p>
              ) : (
                candidates.map((m) => {
                  const selected = form.attendeeIds.includes(m.id);
                  return (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => toggleAttendee(m.id)}
                      aria-pressed={selected}
                      className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors ${selected ? "bg-indigo-50/70" : "hover:bg-gray-50"}`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Avatar person={m.name?.split(" ")[0]?.toLowerCase()} name={m.name} avatar={m.avatar} size={26} />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-semibold text-gray-900">{m.name}</span>
                          <span className="block truncate text-[11px] text-gray-500">{m.email}</span>
                        </span>
                      </span>
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? "border-indigo-600 bg-indigo-600 text-white" : "border-gray-300 bg-white"}`}
                      >
                        {selected && <Check size={13} strokeWidth={3} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-5 py-2.5 text-[14px] font-bold text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-xl bg-indigo-600 px-6 py-2.5 text-[14px] font-bold text-white shadow-md shadow-indigo-600/20 hover:bg-indigo-700 disabled:opacity-60 transition-all"
            >
              {isSaving ? "Saving..." : meeting ? "Save Changes" : "Schedule"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
