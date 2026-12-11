"use client";

import { useState, useMemo, useEffect, useCallback } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus, Search, Calendar as CalendarIcon, X, Video, Clock, Users, AlertCircle } from "lucide-react";
import { calendarWeekdays } from "@/lib/uiConstants";
import { API_URL, NETWORK_ERROR_MESSAGE, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";
import MeetingFormModal, { MeetingRecord, toDateInputValue } from "./meetings/MeetingFormModal";

const eventTypes = [
  { id: "meetings", label: "Meetings", color: "bg-indigo-500" },
  { id: "deadlines", label: "Task deadlines", color: "bg-amber-500" },
] as const;

type EventType = (typeof eventTypes)[number]["id"];

interface CalendarEvent {
  key: string;
  type: EventType;
  /** yyyy-mm-dd of the day the event is shown on */
  dateKey: string;
  title: string;
  time: string;
  color: string;
  meeting?: MeetingRecord;
}

const pad = (n: number) => String(n).padStart(2, "0");
const formatClock = (date: Date) => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const meetingColors = ["bg-indigo-500", "bg-purple-500", "bg-blue-500", "bg-emerald-500", "bg-rose-500"];

/** Due dates are calendar dates stored at UTC midnight, so their day is read in UTC. */
const dueDateKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export default function CalendarView() {
  const { currentWorkspace, can } = useWorkspace();
  const canScheduleMeetings = can("meetings:create") || can("meetings:manage");
  const [activeFilters, setActiveFilters] = useState<Set<EventType>>(new Set(eventTypes.map(e => e.id)));
  const [searchQuery, setSearchQuery] = useState("");
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tasks, setTasks] = useState<{ id: number; title: string; dueDate: string | null; status: string }[]>([]);
  const [formState, setFormState] = useState<{ open: boolean; meeting: MeetingRecord | null; date?: string }>({ open: false, meeting: null });
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingRecord | null>(null);

  const [currentDate, setCurrentDate] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });

  const prevMonth = () => setCurrentDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  const nextMonth = () => setCurrentDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  const handleToday = () => {
    const today = new Date();
    setCurrentDate(new Date(today.getFullYear(), today.getMonth(), 1));
  };

  const monthYearLabel = currentDate.toLocaleString(undefined, { month: "long", year: "numeric" });

  /** Weeks (Monday first) covering the visible month, as local dates. */
  const gridWeeks = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const startOffset = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;

    const cells = Array.from({ length: totalCells }, (_, i) => {
      const date = new Date(year, month, 1 - startOffset + i);
      return { date, key: toDateInputValue(date), isOutside: date.getMonth() !== month };
    });
    const weeks: (typeof cells)[] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  }, [currentDate]);

  const rangeStart = gridWeeks[0][0].date;
  const lastCell = gridWeeks[gridWeeks.length - 1][6].date;

  const fetchMeetings = useCallback(async () => {
    if (!currentWorkspace?.id) return;
    const from = rangeStart.toISOString();
    const to = new Date(lastCell.getFullYear(), lastCell.getMonth(), lastCell.getDate() + 1).toISOString();
    return fetch(`${API_URL}/meetings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
        headers: getAuthHeaders(),
      })
      .then(async (res) => {
        if (!res.ok) {
          setLoadError(await readApiError(res, "Meetings could not be loaded."));
          return;
        }
        const data = await res.json();
        setMeetings(Array.isArray(data) ? data : []);
        setLoadError(null);
      })
      .catch(() => {
        setLoadError(NETWORK_ERROR_MESSAGE);
      });
  }, [currentWorkspace?.id, rangeStart, lastCell]);

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  // Deadlines in the visible weeks only. Due dates are calendar days, so the range is padded
  // by a day on each side to cover every time zone; days are matched by date below.
  useEffect(() => {
    if (!currentWorkspace?.id) return;
    const dayMs = 24 * 60 * 60 * 1000;
    const params = new URLSearchParams({
      dueFrom: new Date(rangeStart.getTime() - dayMs).toISOString(),
      dueTo: new Date(lastCell.getTime() + 2 * dayMs).toISOString(),
    });
    let cancelled = false;
    fetch(`${API_URL}/tasks?${params.toString()}`, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) setTasks(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setTasks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentWorkspace?.id, rangeStart, lastCell]);

  const events = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: CalendarEvent[] = [];
    if (activeFilters.has("meetings")) {
      meetings.forEach((m, i) => {
        const start = new Date(m.startTime);
        list.push({
          key: `m-${m.id}`,
          type: "meetings",
          dateKey: toDateInputValue(start),
          title: m.title,
          time: `${formatClock(start)} – ${formatClock(new Date(m.endTime))}`,
          color: meetingColors[i % meetingColors.length],
          meeting: m,
        });
      });
    }
    if (activeFilters.has("deadlines")) {
      tasks
        .filter((t) => t.dueDate)
        .forEach((t) =>
          list.push({
            key: `t-${t.id}`,
            type: "deadlines",
            dateKey: dueDateKey(t.dueDate!),
            title: t.title,
            time: t.status === "done" ? "Done" : "Due",
            color: t.status === "done" ? "bg-gray-400" : "bg-amber-500",
          }),
        );
    }
    return q ? list.filter((e) => e.title.toLowerCase().includes(q)) : list;
  }, [meetings, tasks, activeFilters, searchQuery]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of events) {
      const list = map.get(e.dateKey) ?? [];
      list.push(e);
      map.set(e.dateKey, list);
    }
    return map;
  }, [events]);

  const toggleFilter = (id: EventType) => {
    const next = new Set(activeFilters);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setActiveFilters(next);
  };

  const todayKey = toDateInputValue(new Date());

  const deleteMeeting = (meeting: MeetingRecord) => {
    confirmDialog({
      title: "Delete meeting",
      message: `"${meeting.title}" will be removed for everyone invited.`,
      variant: "danger",
      confirmText: "Delete",
      onConfirm: async () => {
        const res = await fetch(`${API_URL}/meetings/${meeting.id}`, { method: "DELETE", headers: getAuthHeaders() });
        if (!res.ok) {
          toast.error(await readApiError(res, "The meeting could not be deleted"));
          return;
        }
        toast.success("Meeting deleted");
        setSelectedMeeting(null);
        fetchMeetings();
      },
    });
  };

  return (
    <div className="flex-1 min-h-0 bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden flex select-none">

      {/* Sidebar */}
      <div className="hidden md:flex w-[220px] shrink-0 border-r border-gray-200/80 bg-[#FAFBFC] flex-col">
        {canScheduleMeetings && (
          <div className="p-4 border-b border-gray-200/80">
            <button
              onClick={() => setFormState({ open: true, meeting: null })}
              className="w-full flex justify-center items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl py-2 px-3 text-[13px] font-black shadow-md shadow-indigo-500/20 transition-all cursor-pointer"
            >
              <Plus size={16} strokeWidth={2.5} />
              <span>Schedule Meeting</span>
            </button>
          </div>
        )}

        <div className="p-4 flex-1 overflow-y-auto">
          {/* Mini calendar */}
          <div className="mb-6">
            <div className="flex items-center justify-between mb-3 text-gray-800 font-black text-[13px]">
              <span>{monthYearLabel}</span>
              <div className="flex items-center gap-1">
                <button onClick={prevMonth} className="text-gray-400 hover:text-gray-900 transition-colors" aria-label="Previous month"><ChevronLeft size={16} /></button>
                <button onClick={nextMonth} className="text-gray-400 hover:text-gray-900 transition-colors" aria-label="Next month"><ChevronRight size={16} /></button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center mb-1">
              {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
                <span key={i} className="text-[10px] font-bold text-gray-400">{d}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-1 gap-x-1 text-center">
              {gridWeeks.flat().map((cell) => (
                <span
                  key={cell.key}
                  className={`text-[11px] font-bold rounded-full w-6 h-6 flex items-center justify-center ${
                    cell.key === todayKey ? "bg-indigo-600 text-white" : cell.isOutside ? "text-gray-300" : "text-gray-700"
                  } ${eventsByDay.has(cell.key) && cell.key !== todayKey ? "underline decoration-indigo-400 decoration-2 underline-offset-2" : ""}`}
                >
                  {cell.date.getDate()}
                </span>
              ))}
            </div>
          </div>

          <h4 className="text-[11.5px] font-black text-gray-400 uppercase tracking-wider mb-2.5">Show</h4>
          <div className="space-y-1.5">
            {eventTypes.map(type => (
              <label key={type.id} className="flex items-center gap-2.5 cursor-pointer group px-2 py-1 -mx-2 rounded-lg hover:bg-gray-100/80 transition-colors">
                <input
                  type="checkbox"
                  className="sr-only peer"
                  checked={activeFilters.has(type.id)}
                  onChange={() => toggleFilter(type.id)}
                />
                <div className={`w-4 h-4 rounded-[5px] border-2 flex items-center justify-center transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-400 ${activeFilters.has(type.id) ? type.color + " border-transparent" : "border-gray-300 bg-white group-hover:border-gray-400"}`}>
                  {activeFilters.has(type.id) && (
                    <svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </div>
                <span className="text-[12.5px] font-semibold text-gray-700">{type.label}</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* Main Calendar Area */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0 bg-white">

        {/* Header Toolbar */}
        <div className="min-h-[60px] border-b border-gray-100 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 sm:gap-4">
            <h2 className="text-[17px] sm:text-[20px] font-black text-gray-900 flex items-center gap-2">
              <CalendarIcon size={22} className="text-indigo-600 hidden sm:block" />
              {monthYearLabel}
            </h2>
            <div className="flex items-center gap-1">
              <button onClick={handleToday} className="px-3 py-1.5 text-[12px] font-bold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200/80 rounded-lg shadow-2xs transition-colors cursor-pointer">
                Today
              </button>
              <button onClick={prevMonth} className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-50 rounded-lg transition-colors cursor-pointer" aria-label="Previous month">
                <ChevronLeft size={18} strokeWidth={2.5} />
              </button>
              <button onClick={nextMonth} className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-50 rounded-lg transition-colors cursor-pointer" aria-label="Next month">
                <ChevronRight size={18} strokeWidth={2.5} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex items-center w-40 sm:w-56">
              <Search size={14} className="absolute left-3 text-gray-400 pointer-events-none" strokeWidth={2.2} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search events..."
                aria-label="Search events"
                className="h-8 w-full rounded-xl border border-gray-200/80 bg-gray-50/50 pl-9 pr-4 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all font-medium"
              />
            </div>
            {canScheduleMeetings && (
              <button
                onClick={() => setFormState({ open: true, meeting: null })}
                className="md:hidden flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-[12px] font-bold text-white"
              >
                <Plus size={14} /> New
              </button>
            )}
          </div>
        </div>

        {/* Days of Week Header */}
        <div className="grid grid-cols-7 border-b border-gray-100 bg-gray-50/30 shrink-0">
          {calendarWeekdays.map(day => (
            <div key={day} className="py-2.5 text-center text-[10px] sm:text-[12px] font-black text-gray-500 border-r border-gray-100 last:border-r-0 uppercase tracking-wider">
              {day}
            </div>
          ))}
        </div>

        {loadError && (
          <div role="alert" className="flex items-center gap-2 border-b border-rose-100 bg-rose-50 px-4 py-2 text-[12px] font-semibold text-rose-700 shrink-0">
            <AlertCircle size={14} className="shrink-0" />
            <span className="flex-1">{loadError}</span>
            <button onClick={fetchMeetings} className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-bold hover:bg-rose-100">
              Try again
            </button>
          </div>
        )}

        {/* Grid */}
        <div className="flex-1 min-h-0 grid grid-cols-7 bg-gray-50/50 overflow-y-auto" style={{ gridTemplateRows: `repeat(${gridWeeks.length}, minmax(90px, 1fr))` }}>
          {gridWeeks.flat().map((cell) => {
            const isToday = cell.key === todayKey;
            const dayEvents = eventsByDay.get(cell.key) ?? [];

            return (
              <div key={cell.key} className={`border-r border-b border-gray-100 last:border-r-0 p-1 sm:p-1.5 flex flex-col group min-h-0 ${cell.isOutside ? "bg-gray-50/50" : "bg-white"}`}>
                <div className="flex justify-between items-start mb-1 shrink-0 px-0.5 sm:px-1 pt-0.5">
                  <span className={`text-[12px] font-bold w-6 h-6 flex items-center justify-center rounded-full ${isToday ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/30" : cell.isOutside ? "text-gray-300" : "text-gray-700"}`}>
                    {cell.date.getDate()}
                  </span>
                  {canScheduleMeetings && (
                    <button
                      onClick={() => setFormState({ open: true, meeting: null, date: cell.key })}
                      className="text-gray-400 hover:text-indigo-600 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity p-0.5 rounded-md hover:bg-indigo-50"
                      aria-label={`Schedule a meeting on ${cell.date.toLocaleDateString()}`}
                    >
                      <Plus size={14} strokeWidth={2.5} />
                    </button>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
                  {dayEvents.map((evt) => (
                    <button
                      key={evt.key}
                      type="button"
                      onClick={() => evt.meeting && setSelectedMeeting(evt.meeting)}
                      title={`${evt.title} · ${evt.time}`}
                      className={`w-full text-left text-[10.5px] font-bold px-1.5 py-1 rounded truncate flex flex-col gap-0.5 ${evt.color} text-white shadow-sm opacity-90 hover:opacity-100 ${evt.meeting ? "cursor-pointer" : "cursor-default"}`}
                    >
                      <span className="truncate w-full">{evt.title}</span>
                      <span className="hidden sm:block text-[9px] font-semibold opacity-80 uppercase tracking-wide truncate w-full">{evt.time}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Meeting details */}
      {selectedMeeting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/30 backdrop-blur-sm p-4" onClick={() => setSelectedMeeting(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-[18px] font-black text-gray-900 break-words">{selectedMeeting.title}</h3>
              <button onClick={() => setSelectedMeeting(null)} className="rounded-full p-1.5 text-gray-400 hover:bg-gray-100" aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <p className="mt-2 flex items-center gap-2 text-[13px] font-semibold text-gray-600">
              <Clock size={14} className="text-gray-400" />
              {new Date(selectedMeeting.startTime).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })},{" "}
              {formatClock(new Date(selectedMeeting.startTime))} – {formatClock(new Date(selectedMeeting.endTime))}
            </p>
            {selectedMeeting.description && <p className="mt-3 text-[13px] text-gray-600 whitespace-pre-wrap">{selectedMeeting.description}</p>}
            {(selectedMeeting.attendees?.length ?? 0) > 0 && (
              <div className="mt-4">
                <p className="mb-1.5 flex items-center gap-1.5 text-[12px] font-bold text-gray-500"><Users size={13} /> Invited</p>
                <ul className="space-y-1">
                  {selectedMeeting.attendees!.map((a) => (
                    <li key={a.userId} className="flex items-center justify-between text-[13px]">
                      <span className="text-gray-800">{a.name || a.email}</span>
                      <span className="text-[11px] font-semibold capitalize text-gray-400">{a.status || "pending"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              {selectedMeeting.canManage && (
                <>
                  <button
                    onClick={() => deleteMeeting(selectedMeeting)}
                    className="rounded-xl px-4 py-2 text-[13px] font-bold text-red-600 hover:bg-red-50"
                  >
                    Delete
                  </button>
                  <button
                    onClick={() => {
                      setFormState({ open: true, meeting: selectedMeeting });
                      setSelectedMeeting(null);
                    }}
                    className="rounded-xl border border-gray-200 px-4 py-2 text-[13px] font-bold text-gray-700 hover:bg-gray-50"
                  >
                    Edit
                  </button>
                </>
              )}
              <Link
                href={`/meetings/join/${selectedMeeting.id}`}
                className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-indigo-700"
              >
                <Video size={14} /> Join
              </Link>
            </div>
          </div>
        </div>
      )}

      <MeetingFormModal
        isOpen={formState.open}
        meeting={formState.meeting}
        initialDate={formState.date}
        onClose={() => setFormState({ open: false, meeting: null })}
        onSaved={() => {
          toast.success(formState.meeting ? "Meeting updated" : "Meeting scheduled");
          fetchMeetings();
        }}
      />
    </div>
  );
}
