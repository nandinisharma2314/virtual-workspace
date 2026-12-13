"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { openSocket } from "@/lib/socket";
import { useRouter, useSearchParams } from "next/navigation";
import type { Socket } from "socket.io-client";
import { motion, AnimatePresence } from "framer-motion";
import VideoCall from "./chat/VideoCall";
import MeetingFormModal, { MeetingRecord } from "./meetings/MeetingFormModal";
import { API_URL, NETWORK_ERROR_MESSAGE, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";
import ErrorState from "./ErrorState";

import {
  Video,
  Calendar,
  Clock,
  MoreHorizontal,
  Search,
  Plus,
  Link as LinkIcon,
  ChevronRight,
} from "lucide-react";

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.1 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 24 },
  show: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 400, damping: 30, mass: 0.8 } },
};

const bgPalette = ["bg-emerald-700", "bg-sky-700", "bg-rose-700", "bg-indigo-700", "bg-amber-800", "bg-purple-700"];

const formatClock = (date: Date) => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

interface MeetingCard extends MeetingRecord {
  start: Date;
  end: Date;
  isNow: boolean;
  time: string;
  date: string;
  people: { initials: string; color: string; name: string; userId: number }[];
}

function toCard(m: MeetingRecord, now: Date): MeetingCard {
  const start = new Date(m.startTime);
  const end = new Date(m.endTime);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const people = (m.attendees ?? []).map((a, idx) => {
    const name = a.name || a.email || "Member";
    const parts = name.trim().split(/\s+/);
    const initials = parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : name.slice(0, 2).toUpperCase();
    return { initials, color: bgPalette[(a.userId || idx) % bgPalette.length], name, userId: a.userId };
  });
  return {
    ...m,
    start,
    end,
    isNow: start <= now && end >= now,
    time: `${formatClock(start)} – ${formatClock(end)}`,
    date:
      start.toDateString() === now.toDateString()
        ? "Today"
        : start.toDateString() === tomorrow.toDateString()
          ? "Tomorrow"
          : start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
    people,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMeetingRecord(value: unknown): value is MeetingRecord {
  return isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.title === "string" &&
    typeof value.startTime === "string" && Number.isFinite(Date.parse(value.startTime)) &&
    typeof value.endTime === "string" && Number.isFinite(Date.parse(value.endTime)) &&
    (value.organizerId === undefined || value.organizerId === null || typeof value.organizerId === "number") &&
    (value.canManage === undefined || typeof value.canManage === "boolean") &&
    (value.attendees === undefined || (Array.isArray(value.attendees) && value.attendees.every((attendee) =>
      isRecord(attendee) && typeof attendee.userId === "number" &&
      (attendee.name === undefined || attendee.name === null || typeof attendee.name === "string") &&
      (attendee.email === undefined || attendee.email === null || typeof attendee.email === "string"))));
}

export default function MeetingsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentWorkspace, can } = useWorkspace();
  // Anyone with meetings:create schedules their own; meetings:manage covers every meeting.
  const canScheduleMeetings = can("meetings:create") || can("meetings:manage");
  const [currentUser, setCurrentUser] = useState<{ id: number; name: string; avatar?: string } | null>(null);
  const [callingMeeting, setCallingMeeting] = useState<{ id: number; title: string } | null>(null);
  const workspaceId = currentWorkspace?.id ?? null;
  const [meetingData, setMeetingData] = useState<{
    workspaceId: number | null;
    meetings: MeetingRecord[];
    isLoaded: boolean;
    loadError: string | null;
  }>({ workspaceId, meetings: [], isLoaded: false, loadError: null });
  const scopedMeetingData = meetingData.workspaceId === workspaceId
    ? meetingData
    : { workspaceId, meetings: [], isLoaded: false, loadError: null };
  const { meetings, isLoaded, loadError } = scopedMeetingData;
  const requestGeneration = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [searchQuery, setSearchQuery] = useState("");
  const [formState, setFormState] = useState<{ open: boolean; meeting: MeetingRecord | null }>({ open: false, meeting: null });
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [activeMenuId, setActiveMenuId] = useState<number | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);

  // Meetings that have not ended yet, soonest first.
  const fetchMeetings = useCallback(async () => {
    if (!workspaceId) return;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const generation = ++requestGeneration.current;
    const from = new Date().toISOString();
    try {
      const res = await fetch(`${API_URL}/meetings?from=${encodeURIComponent(from)}`, {
        headers: getAuthHeaders(),
        signal: controller.signal,
      });
      if (controller.signal.aborted || generation !== requestGeneration.current) return;
      if (!res.ok) {
        const message = await readApiError(res, "Meetings could not be loaded.");
        if (controller.signal.aborted || generation !== requestGeneration.current) return;
        setMeetingData((previous) => ({
          workspaceId,
          meetings: previous.workspaceId === workspaceId ? previous.meetings : [],
          isLoaded: true,
          loadError: message,
        }));
        return;
      }
      const data: unknown = await res.json();
      if (controller.signal.aborted || generation !== requestGeneration.current) return;
      if (!Array.isArray(data) || !data.every(isMeetingRecord)) throw new Error("Meetings response was invalid.");
      setMeetingData({ workspaceId, meetings: data, isLoaded: true, loadError: null });
      setNow(new Date());
    } catch {
      if (controller.signal.aborted || generation !== requestGeneration.current) return;
      setMeetingData((previous) => ({
        workspaceId,
        meetings: previous.workspaceId === workspaceId ? previous.meetings : [],
        isLoaded: true,
        loadError: NETWORK_ERROR_MESSAGE,
      }));
    } finally {
      if (!controller.signal.aborted && generation === requestGeneration.current) {
        setMeetingData((previous) => previous.workspaceId === workspaceId ? { ...previous, isLoaded: true } : previous);
        if (activeRequest.current === controller) activeRequest.current = null;
      }
    }
  }, [workspaceId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return fetchMeetings();
      return undefined;
    });
    // Keep "live now" and the list current while the page stays open.
    const timer = setInterval(fetchMeetings, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
      requestGeneration.current += 1;
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [fetchMeetings]);

  useEffect(() => {
    fetch(`${API_URL}/auth/me`, { headers: getAuthHeaders() })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data?.id) setCurrentUser({ id: Number(data.id), name: data.name, avatar: data.avatar });
      })
      .catch(() => {});

    const client = openSocket();
    client.on("connect", () => setSocket(client));
    return () => {
      client.disconnect();
    };
  }, []);

  // Links such as /meetings/join/<id> open the call once; the server checks access.
  const joinParam = searchParams?.get("join") ?? null;
  useEffect(() => {
    if (!joinParam) return;
    let cancelled = false;
    const resolveMeeting = async () => {
      try {
        if (!/^\d+$/.test(joinParam)) {
          toast.error("This meeting isn't available");
          return;
        }
        const res = await fetch(`${API_URL}/meetings/${joinParam}`, { headers: getAuthHeaders() });
        if (cancelled) return;
        if (!res.ok) {
          toast.error(await readApiError(res, "This meeting isn't available"));
          return;
        }
        const meeting: unknown = await res.json();
        if (cancelled) return;
        if (!isMeetingRecord(meeting)) {
          toast.error("This meeting isn't available");
          return;
        }
        setCallingMeeting({ id: meeting.id, title: meeting.title });
      } catch {
        if (!cancelled) toast.error("This meeting isn't available");
      } finally {
        if (!cancelled) router.replace("/meetings");
      }
    };
    void resolveMeeting();
    return () => {
      cancelled = true;
    };
  }, [joinParam, router]);

  const handleRSVP = async (meetingId: number, status: "accepted" | "declined" | "tentative") => {
    try {
      const res = await fetch(`${API_URL}/meetings/${meetingId}/rsvp`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "Your response could not be saved"));
        return;
      }
      fetchMeetings();
    } catch {
      toast.error("Your response could not be saved");
    }
  };

  const handleDeleteMeeting = (meeting: MeetingCard) => {
    setActiveMenuId(null);
    confirmDialog({
      title: "Delete meeting",
      message: `"${meeting.title}" will be removed for everyone invited.`,
      variant: "danger",
      confirmText: "Delete",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/meetings/${meeting.id}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (!res.ok) {
            toast.error(await readApiError(res, "The meeting could not be deleted"));
            return;
          }
          toast.success("Meeting deleted");
          fetchMeetings();
        } catch {
          toast.error("The meeting could not be deleted");
        }
      },
    });
  };

  const copyLink = async (id: number) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/meetings/join/${id}`);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  const cards = useMemo(() => meetings.map((m) => toCard(m, now)).filter((m) => m.end >= now), [meetings, now]);
  const filteredCards = cards.filter(m => m.title.toLowerCase().includes(searchQuery.toLowerCase()));
  const liveCount = cards.filter((m) => m.isNow).length;
  const meetingParam = searchParams.get("meeting");
  const selectedMeeting = meetingParam ? cards.find((meeting) => String(meeting.id) === meetingParam) : undefined;
  const activeMeeting = selectedMeeting ?? (meetingParam ? undefined : cards.find((meeting) => meeting.isNow) ?? cards[0]);
  const selectedMeetingId = selectedMeeting?.id;
  const selectedHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selectedMeetingId) selectedHeading.current?.focus();
  }, [selectedMeetingId]);

  const callUser = useMemo(
    () => (currentUser ? { id: currentUser.id, sub: currentUser.id, name: currentUser.name, avatar: currentUser.avatar } : null),
    [currentUser],
  );
  const closeCall = useCallback(() => setCallingMeeting(null), []);

  const hostName = (meeting: MeetingCard) =>
    meeting.organizerId === currentUser?.id
      ? "You"
      : meeting.attendees?.find((a) => a.userId === meeting.organizerId)?.name || "Organizer";

  return (
    <div className="flex w-full h-full min-h-0 flex-col bg-[#FAFBFC] overflow-hidden relative selection:bg-indigo-500/20">

      {/* Topbar */}
      <header className="flex min-h-[72px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 bg-white/80 backdrop-blur-xl px-4 sm:px-8 py-3 z-10">
        <div className="flex items-center gap-4 sm:gap-6">
          <h1 className="text-[20px] font-bold tracking-tight text-gray-900">Meetings</h1>
          <div className="hidden sm:block h-5 w-[1px] bg-gray-200"></div>
          <div className={`hidden sm:flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-semibold border ${liveCount > 0 ? "bg-emerald-50 text-emerald-700 border-emerald-100" : "bg-gray-50 text-gray-500 border-gray-200"}`}>
            {liveCount > 0 && <div className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" aria-hidden="true"></div>}
            {liveCount > 0 ? `${liveCount} live now` : "Nothing live right now"}
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <div className="relative group">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-indigo-500 transition-colors"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search meetings..."
              aria-label="Search meetings"
              className="h-10 w-40 sm:w-72 rounded-full border border-gray-200 bg-gray-50/80 pl-10 pr-4 text-[14px] text-gray-900 outline-none transition-all placeholder:text-gray-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 shadow-sm"
            />
          </div>
          {canScheduleMeetings && (
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setFormState({ open: true, meeting: null })}
              className="flex h-10 items-center justify-center gap-2 rounded-full bg-indigo-600 px-4 sm:px-5 text-[13px] font-bold text-white transition-all shadow-md shadow-indigo-600/20 hover:bg-indigo-700"
            >
              <Plus size={16} strokeWidth={2.5} />
              <span>Schedule</span>
            </motion.button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto">
        <div className="p-4 sm:p-8 mx-auto max-w-[1400px] space-y-8 sm:space-y-10 relative z-10">

          {/* Active / Next Meeting Hero */}
          <section>
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              className="relative overflow-hidden rounded-[32px] bg-white border border-gray-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)]"
            >
              <div className="absolute inset-0 bg-gradient-to-br from-indigo-50 via-purple-50 to-pink-50 opacity-80"></div>

              {activeMeeting ? (
                <div className="relative z-10 flex flex-col lg:flex-row items-center gap-8 lg:gap-10 p-6 sm:p-10 lg:p-14">
                  <div className="flex-1 space-y-6 w-full">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className={`flex items-center gap-2 rounded-full px-3 py-1 text-[12px] font-black uppercase tracking-widest border ${activeMeeting.isNow ? "bg-rose-50 text-rose-700 border-rose-200 shadow-sm" : "bg-indigo-50 text-indigo-600 border-indigo-200"}`}>
                        {activeMeeting.isNow && <div className="w-1.5 h-1.5 rounded-full bg-rose-700 animate-pulse" aria-hidden="true"></div>}
                        {activeMeeting.isNow ? "Live Now" : selectedMeeting ? "Scheduled" : "Up Next"}
                      </div>
                      <span className="text-[14px] font-semibold text-gray-500">
                        {activeMeeting.date} · {activeMeeting.time}
                      </span>
                    </div>

                    <div>
                      <h3 ref={selectedMeeting ? selectedHeading : undefined} tabIndex={selectedMeeting ? -1 : undefined} className="text-3xl lg:text-5xl font-black text-gray-900 tracking-tight mb-4 break-words">
                        {activeMeeting.title}
                      </h3>
                      <p className="text-[16px] text-gray-600 font-medium max-w-2xl leading-relaxed">
                        {activeMeeting.description || "No description provided."}
                      </p>
                    </div>

                    <div className="flex items-center gap-6 pt-2">
                      {activeMeeting.people.length > 0 && (
                        <div className="flex -space-x-3">
                          {activeMeeting.people.slice(0, 8).map((a) => (
                            <div
                              key={a.userId}
                              title={a.name}
                              className={`flex h-10 w-10 items-center justify-center rounded-full border-2 border-white text-[11px] font-bold text-white shadow-md ${a.color}`}
                            >
                              {a.initials}
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-col">
                        <span className="text-[12px] text-gray-400 font-medium">Host</span>
                        <span className="text-[14px] text-gray-900 font-bold">{hostName(activeMeeting)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 w-full lg:w-auto flex-col items-center gap-4 bg-white/60 backdrop-blur-xl p-6 rounded-3xl border border-gray-100 shadow-sm">
                    <motion.button
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => setCallingMeeting({ id: activeMeeting.id, title: activeMeeting.title })}
                      className={`flex h-14 w-full items-center justify-center gap-3 rounded-2xl px-10 text-[15px] font-bold text-white transition-all ${activeMeeting.isNow ? "bg-[#4F46E5] shadow-[0_8px_20px_rgba(79,70,229,0.25)] hover:bg-indigo-700" : "bg-gray-800 hover:bg-gray-900 shadow-md"}`}
                    >
                      <Video size={20} strokeWidth={2.5} />
                      <span>{activeMeeting.isNow ? "Join Meeting" : "Open Meeting Room"}</span>
                    </motion.button>
                    <button
                      onClick={() => copyLink(activeMeeting.id)}
                      className="flex items-center gap-1.5 text-[13px] font-semibold text-gray-600 hover:text-gray-900"
                    >
                      <LinkIcon size={13} />
                      {copiedId === activeMeeting.id ? "Link copied" : "Copy invite link"}
                    </button>
                  </div>
                </div>
              ) : loadError && meetings.length === 0 ? (
                <ErrorState message={loadError} onRetry={fetchMeetings} className="relative z-10" />
              ) : meetingParam && isLoaded ? (
                <div className="relative z-10 space-y-2 p-8 text-center">
                  <p role="status" className="font-semibold text-gray-900">This meeting is no longer upcoming or available.</p>
                  <button type="button" className="text-sm font-semibold text-indigo-700 hover:underline" onClick={() => router.replace("/meetings")}>Show all meetings</button>
                </div>
              ) : (
                <div className="relative z-10 flex flex-col items-center justify-center p-12 text-center">
                  <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-500 mb-3">
                    <Video size={24} />
                  </div>
                  <h3 className="text-lg font-bold text-gray-900">{isLoaded ? "No Meetings Scheduled" : "Loading meetings…"}</h3>
                  {isLoaded && (
                    <p className="text-sm text-gray-500 max-w-sm mt-1 mb-4">
                      There are no upcoming or live meetings{canScheduleMeetings ? ". Schedule one to get started." : " right now."}
                    </p>
                  )}
                  {isLoaded && canScheduleMeetings && (
                    <button onClick={() => setFormState({ open: true, meeting: null })} className="flex items-center gap-2 rounded-xl bg-[#4F46E5] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-600 transition-colors">
                      <Plus size={16} /> Schedule Meeting
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          </section>

          {/* Schedule */}
          <section className="bg-gradient-to-br from-indigo-50/40 via-white to-purple-50/40 p-4 sm:p-8 rounded-[32px] border border-indigo-100/60 shadow-sm relative overflow-hidden">
            <div className="relative z-10 mb-6 sm:mb-8 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600 shadow-inner">
                  <Calendar size={18} />
                </div>
                <div>
                  <h2 className="text-[20px] font-bold text-gray-900 tracking-tight">Upcoming</h2>
                  <p className="text-[13px] font-medium text-gray-500">Live and scheduled meetings in this workspace</p>
                </div>
              </div>
              <button
                onClick={() => router.push('/calendar')}
                className="flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-[14px] font-bold text-indigo-600 shadow-sm border border-indigo-50 hover:bg-indigo-50 transition-colors"
              >
                View Calendar <ChevronRight size={16} />
              </button>
            </div>

            <motion.div
              variants={containerVariants}
              initial="hidden"
              animate="show"
              className="relative z-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5"
            >
              {filteredCards.length > 0 ? (
                filteredCards.map((meeting) => {
                  const isOrganizer = meeting.organizerId === currentUser?.id;
                  return (
                    <motion.div
                      variants={itemVariants}
                      key={meeting.id}
                      className={`group relative flex flex-col justify-between rounded-[24px] border p-6 transition-all duration-300 ${
                        meeting.isNow
                          ? "border-indigo-300 bg-gradient-to-br from-indigo-100 to-indigo-50 shadow-[0_8px_30px_rgba(79,70,229,0.15)]"
                          : "border-purple-100 bg-gradient-to-br from-purple-50/80 to-pink-50/50 hover:border-purple-300 hover:shadow-[0_12px_40px_rgba(168,85,247,0.12)]"
                      }`}
                    >
                      <div>
                        <div className="mb-4 flex items-start justify-between">
                          <div className={`flex items-center gap-2 rounded-full px-2.5 py-1 text-[12px] font-semibold ${meeting.isNow ? "bg-indigo-100 text-indigo-700" : "bg-gray-50 text-gray-500 border border-gray-100"}`}>
                            <Clock size={13} className={meeting.isNow ? "text-indigo-600" : "text-gray-400"} />
                            <span>{meeting.time}</span>
                          </div>
                          {meeting.canManage && (
                            <div className="relative">
                              <button
                                onClick={() => setActiveMenuId(activeMenuId === meeting.id ? null : meeting.id)}
                                className="text-gray-400 hover:text-gray-600 transition-colors p-1 rounded-md hover:bg-gray-100"
                                aria-label={`Actions for ${meeting.title}`}
                              >
                                <MoreHorizontal size={18} />
                              </button>
                              <AnimatePresence>
                                {activeMenuId === meeting.id && (
                                  <motion.div
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.95 }}
                                    className="absolute right-0 top-full mt-1 w-32 origin-top-right bg-white rounded-xl shadow-[0_4px_20px_rgba(0,0,0,0.1)] border border-gray-100 py-1.5 z-20"
                                  >
                                    <button
                                      onClick={() => {
                                        setActiveMenuId(null);
                                        setFormState({ open: true, meeting });
                                      }}
                                      className="w-full text-left px-4 py-2 text-[13px] font-medium text-gray-700 hover:bg-gray-50 hover:text-indigo-600 transition-colors"
                                    >
                                      Edit
                                    </button>
                                    <button onClick={() => handleDeleteMeeting(meeting)} className="w-full text-left px-4 py-2 text-[13px] font-medium text-red-600 hover:bg-red-50 transition-colors">
                                      Delete
                                    </button>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          )}
                        </div>
                        <h3 className={`text-[16px] font-bold mb-2 leading-snug break-words ${meeting.isNow ? "text-indigo-950" : "text-gray-900"}`}>
                          {meeting.title}
                        </h3>
                        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-gray-500">
                          <Calendar size={14} className="text-gray-400" />
                          <span>{meeting.date}</span>
                        </div>
                      </div>

                      <div className="mt-8 flex items-center justify-between">
                        <div className="flex -space-x-2">
                          {meeting.people.slice(0, 5).map((a) => (
                            <div
                              key={a.userId}
                              title={a.name}
                              className={`flex h-8 w-8 items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white shadow-sm ${a.color}`}
                            >
                              {a.initials}
                            </div>
                          ))}
                        </div>
                        {meeting.isNow ? (
                          <motion.button
                            whileHover={{ scale: 1.05 }}
                            whileTap={{ scale: 0.95 }}
                            onClick={() => setCallingMeeting({ id: meeting.id, title: meeting.title })}
                            className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-bold text-white shadow-md shadow-indigo-600/20 transition-all flex items-center gap-2 hover:bg-indigo-700"
                          >
                            <Video size={14} />
                            Join
                          </motion.button>
                        ) : (
                          <button
                            onClick={() => copyLink(meeting.id)}
                            className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2 text-[13px] font-semibold text-gray-700 hover:bg-gray-50 hover:text-gray-900 transition-colors active:scale-95 shadow-sm"
                          >
                            <LinkIcon size={13} />
                            {copiedId === meeting.id ? "Copied" : "Copy link"}
                          </button>
                        )}
                      </div>

                      {!isOrganizer && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-gray-100/60 mt-3">
                          <span className="text-[10px] font-bold text-gray-400 uppercase">RSVP:</span>
                          {([
                            ["accepted", "Accept", "bg-emerald-600", "hover:bg-emerald-50"],
                            ["tentative", "Maybe", "bg-amber-500", "hover:bg-amber-50"],
                            ["declined", "Decline", "bg-rose-600", "hover:bg-rose-50"],
                          ] as const).map(([status, label, active, hover]) => (
                            <button
                              key={status}
                              onClick={() => handleRSVP(meeting.id, status)}
                              aria-pressed={meeting.myRsvp === status}
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition ${meeting.myRsvp === status ? `${active} text-white` : `bg-white border border-gray-200 text-gray-600 ${hover}`}`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </motion.div>
                  );
                })
              ) : (
                <div className="col-span-full py-8 text-center text-sm font-medium text-gray-400">
                  {searchQuery ? "No meetings match your search." : "No upcoming meetings scheduled."}
                </div>
              )}
            </motion.div>
          </section>
        </div>
      </main>

      <MeetingFormModal
        isOpen={formState.open}
        meeting={formState.meeting}
        onClose={() => setFormState({ open: false, meeting: null })}
        onSaved={() => {
          toast.success(formState.meeting ? "Meeting updated" : "Meeting scheduled");
          fetchMeetings();
        }}
      />

      {callingMeeting && socket && callUser && (
        <VideoCall
          socket={socket}
          channelId={`meeting_${callingMeeting.id}`}
          channelName={callingMeeting.title}
          currentUser={callUser}
          onClose={closeCall}
        />
      )}
    </div>
  );
}
