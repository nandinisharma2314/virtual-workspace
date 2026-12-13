"use client";

import type { CallOffer, ChatInfo, ChatMember, ChatTask, ChatWallpaperChange } from "@/lib/chatTypes";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { openSocket } from "@/lib/socket";
import { ChatAttachment, ChatMessage } from "@/lib/chatTypes";
import { API_URL, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { formatFileSize, getDownloadUrl, openFile, uploadFile } from "@/lib/files";
import { toast, confirmDialog } from "@/lib/toast";
import Avatar from "@/components/Avatar";
import type { Socket } from "socket.io-client";
import InviteModal from "./InviteModal";
import dynamic from "next/dynamic";
import { useWorkspace } from "@/lib/WorkspaceContext";
import {
  Video,
  Pin,
  X,
  Plus,
  Smile,
  AtSign,
  Image as ImageIcon,
  Mic,
  Paperclip,
  Palette,
  Send,
  Copy,
  Check,
  Pen,
  Trash2,
  MessageSquare,
  Play,
  Square,
  Info,
  PhoneCall,
  Layout,
  CheckSquare,
  FileText,
  ArrowLeft,
  Users,
  Lock,
} from "lucide-react";
import ChatWallpaperModal from "./ChatWallpaperModal";
import { useTemplates } from "@/lib/useTemplates";
import TemplateTabRenderer from "./templates/TemplateTabRenderer";
import CardDetailModal from "../boards/CardDetailModal";

const VideoCall = dynamic(() => import("./VideoCall"), { ssr: false });
const EmojiPicker = dynamic(() => import("emoji-picker-react"), { ssr: false });

// Audio Player Component
const AudioPlayer = ({ duration = 8, filename = "", url = "", fileId }: { duration?: number, filename?: string, url?: string, fileId?: number }) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [mediaDuration, setMediaDuration] = useState<number | null>(null);
  // Uploaded voice notes get a short-lived link the first time they are played.
  const [resolvedUrl, setResolvedUrl] = useState(url);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const togglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (resolvedUrl || !fileId) {
      setIsPlaying(true);
      return;
    }
    getDownloadUrl(fileId).then((link) => {
      if (!link) {
        toast.error("This voice message is no longer available.");
        return;
      }
      setResolvedUrl(link);
      setIsPlaying(true);
    });
  };

  const parsedDuration = parseInt(filename.match(/\((\d+)s\)/)?.[1] || `${duration}`);
  const totalSeconds = mediaDuration && Number.isFinite(mediaDuration) ? mediaDuration : parsedDuration;

  useEffect(() => {
    if (resolvedUrl) {
      const audio = new Audio(resolvedUrl);
      audioRef.current = audio;

      const onTimeUpdate = () => {
        if (audio.duration) {
          setProgress((audio.currentTime / audio.duration) * 100);
        }
      };
      const onEnded = () => {
        setIsPlaying(false);
        setProgress(0);
      };
      const onLoadedMetadata = () => setMediaDuration(audio.duration);

      audio.addEventListener('timeupdate', onTimeUpdate);
      audio.addEventListener('ended', onEnded);
      audio.addEventListener('loadedmetadata', onLoadedMetadata);

      return () => {
        audio.removeEventListener('timeupdate', onTimeUpdate);
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
        audio.pause();
      };
    }
  }, [resolvedUrl]);

  useEffect(() => {
    if (isPlaying && audioRef.current) {
      audioRef.current.play().catch(e => console.error("Audio play failed", e));
    } else if (!isPlaying && audioRef.current) {
      audioRef.current.pause();
    }
  }, [isPlaying]);

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const bounds = e.currentTarget.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width));

    if (audioRef.current && audioRef.current.duration) {
      audioRef.current.currentTime = percent * audioRef.current.duration;
    }
    setProgress(percent * 100);
  };

  const displayTime = (progress / 100) * totalSeconds;
  const formatSeconds = (value: number) =>
    `${Math.floor(value / 60)}:${Math.floor(value % 60).toString().padStart(2, '0')}`;

  return (
    <div className="mt-2 inline-flex items-center gap-3 border border-gray-200/90 rounded-3xl p-1.5 px-3 bg-white shadow-2xs w-64 hover:border-gray-300 transition-all cursor-default" onClick={e => e.stopPropagation()}>
      <button
        onClick={togglePlay}
        aria-label={isPlaying ? "Pause voice message" : "Play voice message"}
        className="h-8 w-8 rounded-full bg-[#2563EB] text-white flex items-center justify-center shrink-0 shadow-sm hover:bg-blue-700 transition-colors"
      >
        {isPlaying ? <Square size={12} fill="currentColor" /> : <Play size={13} fill="currentColor" className="ml-0.5" />}
      </button>
      <div className="flex-1 cursor-pointer py-2" onClick={handleSeek}>
        <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden pointer-events-none">
          <div className="h-full bg-[#2563EB] transition-all duration-100" style={{ width: `${progress}%` }}></div>
        </div>
      </div>
      <span className="text-[11px] font-bold text-gray-500 font-mono shrink-0">
        {formatSeconds(displayTime)} / {formatSeconds(totalSeconds)}
      </span>
    </div>
  );
};

/** Voice notes are recorded in the browser and uploaded as files (older ones were data URLs). */
const isVoiceNote = (attachment?: ChatAttachment) =>
  Boolean(
    attachment &&
      (attachment.url?.startsWith("data:audio") ||
        ((attachment.fileId || attachment.url) && /^Voice message \(\d+s\)\.(m4a|webm)$/i.test(attachment.name))),
  );

/** Only web, inline-data and local-object URLs may be opened from a message. */
const isSafeAttachmentUrl = (url: string) => /^(https?:|data:|blob:)/i.test(url);

const messageDate = (m: ChatMessage) => (m.createdAt ? new Date(m.createdAt) : null);

const formatMessageTime = (m: ChatMessage) =>
  messageDate(m)?.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) ?? "";

const formatDayLabel = (date: Date) => {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
};

/** Messages per history page (the API's default). */
const MESSAGE_PAGE_SIZE = 50;

/**
 * Records that the user has read a conversation (clears its unread count) and tells the
 * sidebar. Only while the page is visible, so background tabs don't mark messages read.
 */
const markConversationRead = (channelId: string, canonicalId: string) => {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  fetch(`${API_URL}/chat/channels/${encodeURIComponent(channelId)}/read`, {
    method: "POST",
    headers: getAuthHeaders(),
  }).catch(() => {});
  window.dispatchEvent(new CustomEvent("conversation-read", { detail: { channelId: canonicalId } }));
};

/** Direct-message ids as the server stores them: dm-<lower id>-<higher id>. */
const canonicalConversationId = (channelId: string, userId: string) => {
  const pair = /^dm-(\d+)-(\d+)$/.exec(channelId);
  if (pair) {
    const [a, b] = [Number(pair[1]), Number(pair[2])];
    return `dm-${Math.min(a, b)}-${Math.max(a, b)}`;
  }
  const single = /^dm-(\d+)$/.exec(channelId);
  if (single && userId) {
    const [a, b] = [Number(single[1]), Number(userId)];
    return `dm-${Math.min(a, b)}-${Math.max(a, b)}`;
  }
  return channelId;
};

/** "Mon, Oct 12, 10:42" for older replies, just the time for today's. */
const formatLastReply = (m: ChatMessage) => {
  const date = messageDate(m);
  if (!date) return "";
  return date.toDateString() === new Date().toDateString()
    ? formatMessageTime(m)
    : `${formatDayLabel(date)}, ${formatMessageTime(m)}`;
};

/** Due dates are calendar dates stored at UTC midnight; format them without shifting the day. */
const formatDueDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

// Errors for these events are reported by the code that sent them (via the acknowledgement).
const ACKNOWLEDGED_EVENTS = new Set([
  "join_channel",
  "send_message",
  "edit_message",
  "delete_message",
  "join_video_call",
  "end_meeting_call",
  "mute_all_participants",
  "toggle_in_call_chat",
]);

const getFileIconProps = (name: string, type?: string) => {
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  const typeLower = (type || '').toLowerCase();
  
  if (typeLower === 'pdf' || ext === 'pdf') return { label: 'PDF', bg: 'bg-rose-500' };
  if (['zip', 'rar', 'tar', 'gz', '7z'].includes(ext) || typeLower.includes('zip') || typeLower.includes('archive')) return { label: 'ZIP', bg: 'bg-emerald-500' };
  if (ext === 'fig' || typeLower === 'figma') return { label: 'FIG', bg: 'bg-fuchsia-600' };
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext) || typeLower.startsWith('image/')) return { label: 'IMG', bg: 'bg-blue-500' };
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(ext) || typeLower.startsWith('audio/')) return { label: 'AUD', bg: 'bg-violet-500' };
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'md'].includes(ext) || typeLower.includes('word') || typeLower.includes('text')) return { label: 'DOC', bg: 'bg-indigo-500' };
  
  return { label: ext ? ext.substring(0, 3).toUpperCase() : 'FILE', bg: 'bg-gray-700' };
};

export default function ChatFeed({ channelId = "c-general", refreshTrigger = 0 }: { channelId?: string, refreshTrigger?: number }) {
  const [activeTab, setActiveTab] = useState("Messages");
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [copied, setCopied] = useState(false);
  const [info, setInfo] = useState<ChatInfo | null>(null);
  const [pinnedMessage, setPinnedMessage] = useState<ChatMessage | null>(null);
  const [activeThreadMessage, setActiveThreadMessage] = useState<ChatMessage | null>(null);
  const [inlineEditMessageId, setInlineEditMessageId] = useState<string | null>(null);
  const [inlineEditText, setInlineEditText] = useState("");
  const [currentUser, setCurrentUser] = useState<(ChatMember & { sub: number; fullName?: string; username?: string }) | null>(null);
  const currentUserId = String(currentUser?.id ?? currentUser?.sub ?? '');
  const currentUserName = currentUser?.name || currentUser?.fullName || currentUser?.username || 'You';
  const [typingUsers, setTypingUsers] = useState<{ userId: string | number; userName: string }[]>([]);
  const isTypingRef = useRef(false);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Wallpaper & Template states
  const [isWallpaperModalOpen, setIsWallpaperModalOpen] = useState(false);
  // The viewer's own wallpaper for this conversation (null = use the channel's wallpaper).
  const [personalBg, setPersonalBg] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return localStorage.getItem(`chat_bg_${channelId}`);
    } catch {
      return null;
    }
  });
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem(`channel_template_${channelId}`) || null;
    }
    return null;
  });
  const dynamicTemplates = useTemplates();

  // Video Call states
  const { currentWorkspace, can } = useWorkspace();
  const [isInCall, setIsInCall] = useState(false);
  const [incomingCallOffer, setIncomingCallOffer] = useState<CallOffer | null>(null);
  const isDirectMessage = channelId.startsWith("dm-");
  const isGeneralChannel = Boolean(currentWorkspace && channelId === `c-general-ws-${currentWorkspace.id}`);
  const roleLower = (currentWorkspace?.currentMember?.roleName ?? "").toLowerCase();
  const isManagerOrAdmin = Boolean(currentWorkspace?.isOwner) || roleLower === "admin" || roleLower === "manager";
  const isTeamLead = roleLower === "team lead" || roleLower === "team_lead" || roleLower === "supervisor";
  const canManageTasks = Boolean(currentWorkspace?.isOwner) || can("tasks:edit_all");
  const canCreateTasks = Boolean(currentWorkspace?.isOwner) || can("tasks:create");
  const channelLabel = isGeneralChannel
    ? "Common Group"
    : info?.name
      ? isDirectMessage
        ? info.name.replace(/^@/, "")
        : `#${info.name}`
      : isDirectMessage
        ? "Direct message"
        : "";
  const dmPartner = isDirectMessage
    ? info?.members?.find((m) => String(m.id) !== currentUserId) || info?.members?.[0]
    : null;
  const dmRole = isDirectMessage ? info?.role || dmPartner?.role || null : null;

  // Stable props for the call overlay: new objects here would restart the call on every render.
  const callUser = useMemo(
    () => ({ id: currentUserId, sub: currentUserId, name: currentUserName, avatar: currentUser?.avatar }),
    [currentUserId, currentUserName, currentUser?.avatar],
  );
  const callMembers = useMemo(() => info?.members ?? [], [info?.members]);
  const handleCloseCall = useCallback(() => {
    setIsInCall(false);
    setIncomingCallOffer(null);
  }, []);

  // Toolbar states
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<{ name: string, size: string, url?: string, file?: File } | null>(null);

  // Task Modal states
  const [taskToEdit, setTaskToEdit] = useState<ChatTask | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState("");
  const [taskToDelete, setTaskToDelete] = useState<ChatTask | null>(null);
  const [openTaskDetailId, setOpenTaskDetailId] = useState<number | null>(null);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<"Low" | "Medium" | "High">("Medium");
  const [newTaskTeamId, setNewTaskTeamId] = useState("");
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState("");
  const [newTaskMentionIds, setNewTaskMentionIds] = useState<number[]>([]);
  const [newTaskMentionNote, setNewTaskMentionNote] = useState("");
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [workspaceMembers, setWorkspaceMembers] = useState<{ id: number; name: string; email: string; avatar?: string | null; role?: string | null }[]>([]);
  const [workspaceTeams, setWorkspaceTeams] = useState<{ id: number; name: string; leadId?: number | null; members?: { userId?: number }[] }[]>([]);
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  useEffect(() => {
    const wsId = currentWorkspace?.id;
    if (!wsId || (!isAddTaskOpen && activeTab !== "Tasks" && openTaskDetailId === null)) return;

    fetch(`${API_URL}/workspaces/${wsId}/members`, {
      headers: getAuthHeaders(),
    })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) {
          setWorkspaceMembers(
            data.map((m: { userId?: number; id: number; name: string; email: string; avatar?: string | null; roleName?: string | null; role?: string | null }) => ({
              id: m.userId || m.id,
              name: m.name,
              email: m.email,
              avatar: m.avatar,
              role: m.roleName || m.role || null,
            })),
          );
        }
      })
      .catch(console.error);

    fetch(`${API_URL}/teams`, {
      headers: getAuthHeaders(),
    })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) {
          setWorkspaceTeams(data);
        }
      })
      .catch(console.error);
  }, [currentWorkspace?.id, isAddTaskOpen, activeTab, openTaskDetailId]);

  const assignableMembers = useMemo(() => {
    if (!isTeamLead || !currentUserId) return workspaceMembers;
    const ledTeams = workspaceTeams.filter((t) => String(t.leadId ?? "") === currentUserId);
    if (ledTeams.length === 0) {
      return workspaceMembers.filter((m) => String(m.id) === currentUserId);
    }
    const allowedIds = new Set<string>([currentUserId]);
    for (const t of ledTeams) {
      for (const m of t.members ?? []) {
        if (m.userId) allowedIds.add(String(m.userId));
      }
    }
    return workspaceMembers.filter((m) => allowedIds.has(String(m.id)));
  }, [isTeamLead, currentUserId, workspaceMembers, workspaceTeams]);

  const resetAddTaskModal = () => {
    setIsAddTaskOpen(false);
    setNewTaskTitle("");
    setNewTaskPriority("Medium");
    setNewTaskTeamId("");
    setNewTaskAssigneeId("");
    setNewTaskMentionIds([]);
    setNewTaskMentionNote("");
    setMentionPickerOpen(false);
  };

  useEffect(() => {
    const handleSwitchTab = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: string }>).detail?.tab;
      if (tab) setActiveTab(tab);
    };
    window.addEventListener("switch-chat-tab", handleSwitchTab);
    return () => window.removeEventListener("switch-chat-tab", handleSwitchTab);
  }, []);

  const handleCreateTask = async () => {
    if (!newTaskTitle.trim() || isCreatingTask) return;
    setIsCreatingTask(true);
    try {
      const res = await fetch(`${API_URL}/tasks`, {
        method: "POST",
        headers: getAuthHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          priority: newTaskPriority.toLowerCase(),
          channelId: channelId,
          status: 'todo',
          ...(newTaskAssigneeId ? { assigneeId: Number(newTaskAssigneeId) } : {}),
          ...(isManagerOrAdmin && newTaskTeamId ? { teamId: Number(newTaskTeamId) } : {}),
        })
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The task could not be created"));
        return;
      }
      const created = await res.json();

      if (newTaskMentionIds.length > 0 || newTaskMentionNote.trim()) {
        const mentionedNames = newTaskMentionIds
          .map((id) => workspaceMembers.find((m) => m.id === id)?.name)
          .filter((name): name is string => Boolean(name));
        const baseNote = newTaskMentionNote.trim();
        const missingTagNames = mentionedNames.filter(
          (name) => !baseNote.toLowerCase().includes(`@${name.toLowerCase()}`),
        );
        const tagPrefix = missingTagNames.map((name) => `@${name}`).join(" ");
        const content = [tagPrefix, baseNote].filter(Boolean).join(" ").trim() || "Mentioned on task creation";

        await fetch(`${API_URL}/tasks/${created.id}/comments`, {
          method: "POST",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            content,
            mentionedUserIds: newTaskMentionIds,
          }),
        }).catch(() => {});
      }

      const assignedTeam = newTaskTeamId
        ? workspaceTeams.find((t) => String(t.id) === newTaskTeamId)
        : undefined;
      const assignedMember = newTaskAssigneeId
        ? workspaceMembers.find((m) => String(m.id) === newTaskAssigneeId)
        : undefined;

      const formatted: ChatTask = {
        id: created.id,
        title: created.title,
        status: created.status || 'todo',
        priority: newTaskPriority,
        color: newTaskPriority === 'High' ? 'text-rose-600' : newTaskPriority === 'Medium' ? 'text-amber-500' : 'text-emerald-500',
        dueDate: created.dueDate ?? null,
        teamId: assignedTeam?.id ?? created.teamId ?? null,
        teamName: assignedTeam?.name ?? created.teamName ?? null,
        assigneeName: assignedMember?.name ?? created.assigneeName ?? null,
      };
      setInfo((prev) => prev ? { ...prev, tasks: [...prev.tasks, formatted] } : prev);
      resetAddTaskModal();
    } catch (e) {
      console.error(e);
      toast.error("The task could not be created");
    } finally {
      setIsCreatingTask(false);
    }
  };

  const [activeReactionMessageId, setActiveReactionMessageId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const socketRef = useRef<Socket | null>(null);
  const [connectedSocket, setConnectedSocket] = useState<Socket | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const recordingSecondsRef = useRef(0);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const currentUserIdRef = useRef(currentUserId);
  const [threadText, setThreadText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Bumped by "Try again" to reload the conversation.
  const [reloadKey, setReloadKey] = useState(0);
  // History comes in pages; older messages load on request.
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const markReadTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  // Stop any recording (and release the microphone) when leaving the conversation.
  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    fetch(`${API_URL}/auth/me`, { headers: getAuthHeaders() })
      .then(res => res.ok ? res.json() : null)
      .then(user => {
        if (user) {
          setCurrentUser((prev) => ({ ...prev, ...user, sub: user.id }));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const token = getAuthToken();
    const conversationId = () => canonicalConversationId(channelId, currentUserIdRef.current);
    // Responses that arrive after the conversation was closed are ignored.
    let disposed = false;

    // 1. Fetch initial messages for channel
    const fetchMessages = async () => {
      try {
        if (!token) return;

        const res = await fetch(`${API_URL}/chat/messages/${encodeURIComponent(channelId)}`, {
          headers: getAuthHeaders()
        });
        if (disposed) return;
        if (res.ok) {
          const data = await res.json();
          if (disposed) return;
          setMessages(Array.isArray(data) ? data : []);
          setHasOlder(Array.isArray(data) && data.length >= MESSAGE_PAGE_SIZE);
          setLoadError(null);
          markConversationRead(channelId, conversationId());
        } else {
          setLoadError(await readApiError(res, "This conversation isn't available."));
          return;
        }

        const infoRes = await fetch(`${API_URL}/chat/info/${encodeURIComponent(channelId)}`, {
          headers: getAuthHeaders()
        });
        if (infoRes.ok) {
          const infoData = await infoRes.json();
          if (!disposed) setInfo(infoData);
        }
      } catch {
        if (disposed) return;
        setMessages([]);
        setLoadError("Messages could not be loaded. Check your connection and try again.");
      }
    };
    fetchMessages();

    // 2. Setup Socket (the server authenticates it with the session token)
    socketRef.current = openSocket();

    // Join the channel room on every (re)connect.
    socketRef.current.on("connect", () => {
      socketRef.current?.emit("join_channel", { channelId });
      setConnectedSocket(socketRef.current);
    });

    socketRef.current.on("chat_error", (data: { event?: string; message?: string }) => {
      if (!ACKNOWLEDGED_EVENTS.has(data?.event ?? "")) toast.error(data?.message || "Something went wrong");
    });

    socketRef.current.on("chat_message", (message: ChatMessage) => {
      // Only append if the message matches our current channel (safeguard)
      if (message.channelId === conversationId()) {
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
        // Seen while the conversation is open: keep it read.
        if (markReadTimerRef.current) clearTimeout(markReadTimerRef.current);
        markReadTimerRef.current = setTimeout(() => markConversationRead(channelId, conversationId()), 1500);
      }
    });

    // Coming back to the tab counts as reading what arrived meanwhile.
    const onVisible = () => {
      if (document.visibilityState === "visible") markConversationRead(channelId, conversationId());
    };
    document.addEventListener("visibilitychange", onVisible);

    socketRef.current.on("message_edited", (data: { messageId: number, text: string, isEdited: boolean }) => {
      setMessages(prev => prev.map(m => m.id === data.messageId.toString() ? { ...m, text: data.text, isEdited: data.isEdited } : m));
    });

    socketRef.current.on("message_deleted", (data: { messageId: number }) => {
      setMessages(prev => prev.filter(m => m.id !== data.messageId.toString()));
    });

    socketRef.current.on("reaction_updated", (data: { messageId: number, reactions: Record<string, number[]> }) => {
      setMessages(prev => prev.map(m => m.id === data.messageId.toString() ? { ...m, reactions: data.reactions } : m));
    });

    socketRef.current.on("user_typing_start", (data: { channelId: string; userId: string | number; userName: string }) => {
      if (data.channelId === conversationId() && String(data.userId) !== currentUserIdRef.current) {
        setTypingUsers(prev => {
          if (prev.some(u => String(u.userId) === String(data.userId))) return prev;
          return [...prev, { userId: data.userId, userName: data.userName }];
        });
      }
    });

    socketRef.current.on("user_typing_stop", (data: { channelId: string; userId: string | number }) => {
      if (data.channelId === conversationId()) {
        setTypingUsers(prev => prev.filter(u => String(u.userId) !== String(data.userId)));
      }
    });

    // A call that was ended by its host can no longer be joined from the ring banner.
    socketRef.current.on("meeting_ended", () => setIncomingCallOffer(null));

    socketRef.current.on("invite_video_call", (payload: CallOffer) => {
      const me = currentUserIdRef.current;
      if (!me || String(payload.senderId) === me) return;
      // Rings for someone else, or for another conversation, are not for this view.
      if (payload.targetId && String(payload.targetId) !== me) return;
      if (typeof payload.channelId !== "string" || canonicalConversationId(payload.channelId, me) !== conversationId()) return;
      setIncomingCallOffer(payload);
    });

    return () => {
      disposed = true;
      socketRef.current?.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (markReadTimerRef.current) clearTimeout(markReadTimerRef.current);
    };
  }, [channelId, refreshTrigger, reloadKey]);

  // Follow new messages, but stay put when older history is loaded above.
  const newestMessageId = messages.length > 0 ? messages[messages.length - 1].id : null;
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [newestMessageId]);

  // Grow the composer with its text, up to its maximum height.
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [inputText]);

  const loadOlderMessages = async () => {
    const oldest = messages.find((m) => !m.id.startsWith("m-"));
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await fetch(
        `${API_URL}/chat/messages/${encodeURIComponent(channelId)}?before=${encodeURIComponent(oldest.id)}&limit=${MESSAGE_PAGE_SIZE}`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) {
        toast.error(await readApiError(res, "Older messages could not be loaded."));
        return;
      }
      const older: ChatMessage[] = await res.json();
      setHasOlder(older.length >= MESSAGE_PAGE_SIZE);
      setMessages((prev) => [...older.filter((o) => !prev.some((p) => p.id === o.id)), ...prev]);
    } catch {
      toast.error("Older messages could not be loaded. Check your connection.");
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    const handleOpenModal = () => setIsWallpaperModalOpen(true);
    const handleUpdate = (e: Event) => {
      const detail = (e as CustomEvent<ChatWallpaperChange>).detail;
      if (detail?.channelId === channelId) {
        setPersonalBg(detail.bg || null);
        setActiveTemplateId(detail.templateId || null);
      }
    };
    window.addEventListener("open-chat-wallpaper-modal", handleOpenModal);
    window.addEventListener("chat-wallpaper-updated", handleUpdate);
    return () => {
      window.removeEventListener("open-chat-wallpaper-modal", handleOpenModal);
      window.removeEventListener("chat-wallpaper-updated", handleUpdate);
    };
  }, [channelId]);

  const channelBg =
    info?.bgGradient && info.bgGradient !== "from-indigo-600 via-indigo-700 to-purple-800" && info.bgGradient !== "white"
      ? (info.bgGradient as string)
      : "";
  const chatBg = personalBg ?? channelBg;

  const handleSelectWallpaper = async (bgUrlOrGradient: string, templateId?: string) => {
    setPersonalBg(bgUrlOrGradient);
    if (typeof window !== "undefined") {
      localStorage.setItem(`chat_bg_${channelId}`, bgUrlOrGradient);
      if (templateId) {
        localStorage.setItem(`channel_template_${channelId}`, templateId);
        setActiveTemplateId(templateId);
      } else {
        localStorage.removeItem(`channel_template_${channelId}`);
        setActiveTemplateId(null);
      }
    }
    window.dispatchEvent(
      new CustomEvent("chat-wallpaper-updated", {
        detail: { channelId, bg: bgUrlOrGradient, templateId },
      })
    );

    // Channel managers change the wallpaper for everyone; for others it stays a personal choice.
    if (!isDirectMessage && info?.canManage) {
      try {
        await fetch(`${API_URL}/chat/info/${encodeURIComponent(channelId)}`, {
          method: "PATCH",
          headers: getAuthHeaders({
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({ bgGradient: bgUrlOrGradient }),
        });
        setInfo((prev) => (prev ? { ...prev, bgGradient: bgUrlOrGradient } : prev));
      } catch (err) {
        console.error("Failed to sync channel wallpaper to backend", err);
      }
    }
  };

  const handleResetDefaultWallpaper = async () => {
    setPersonalBg(null);
    setActiveTemplateId(null);
    if (typeof window !== "undefined") {
      localStorage.removeItem(`chat_bg_${channelId}`);
      localStorage.removeItem(`channel_template_${channelId}`);
    }
    window.dispatchEvent(
      new CustomEvent("chat-wallpaper-updated", {
        detail: { channelId, bg: "", templateId: null },
      })
    );

    if (!isDirectMessage && info?.canManage) {
      try {
        await fetch(`${API_URL}/chat/info/${encodeURIComponent(channelId)}`, {
          method: "PATCH",
          headers: getAuthHeaders({
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({ bgGradient: "white" }),
        });
        setInfo((prev) => (prev ? { ...prev, bgGradient: "white" } : prev));
      } catch (err) {
        console.error("Failed to reset channel wallpaper in backend", err);
      }
    }
  };

  const isPhotoBg = Boolean(
    chatBg &&
    !chatBg.startsWith("from-") &&
    !chatBg.startsWith("bg-") &&
    chatBg !== "default" &&
    chatBg !== "white"
  );
  const isGradBg = Boolean(chatBg && (chatBg.startsWith("from-") || chatBg.startsWith("bg-")));
  const hasCustomBg = Boolean(isPhotoBg || isGradBg);

  const matchingTemplate = dynamicTemplates.find(
    (t) => t.id === activeTemplateId || t.templateConfig?.bgImage === chatBg
  );

  const topLevelMessages = useMemo(() => messages.filter((m) => !m.parentId), [messages]);
  const repliesByParent = useMemo(() => {
    const map = new Map<string, ChatMessage[]>();
    for (const m of messages) {
      if (!m.parentId) continue;
      const list = map.get(m.parentId) ?? [];
      list.push(m);
      map.set(m.parentId, list);
    }
    return map;
  }, [messages]);
  const sharedFiles = useMemo(() => messages.filter((m) => m.attachment), [messages]);

  // Tasks belong to workspace channels, so direct messages only show chat and files.
  const baseTabs = isDirectMessage ? ["Messages", "Files"] : ["Messages", "Tasks", "Files"];
  const templateTabs = matchingTemplate?.customTabs?.map((t) => t.name) || [];
  const tabs = [...baseTabs, ...templateTabs.filter((t) => !baseTabs.includes(t))];

  /** Uploads a file shared in this conversation and returns the attachment to send. */
  const uploadChatFile = async (file: File): Promise<ChatAttachment> => {
    const record = await uploadFile(file, { channelId });
    return {
      fileId: record.id,
      name: record.name,
      size: formatFileSize(record.size),
      type: record.type ?? undefined,
    };
  };

  /** Sends a message (optionally a thread reply); returns false when it couldn't be sent. */
  const sendMessage = async (text: string, attachment: typeof pendingAttachment, parentId?: string) => {
    if (!socketRef.current) return false;
    let toSend: ChatAttachment | null = null;
    if (attachment?.file) {
      try {
        toSend = await uploadChatFile(attachment.file);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Upload failed");
        return false;
      }
    } else if (attachment?.url) {
      toSend = { name: attachment.name, size: attachment.size, url: attachment.url };
    }

    const result = await socketRef.current.emitWithAck("send_message", {
      text,
      channelId,
      ...(parentId ? { parentId: parseInt(parentId) } : {}),
      attachment: toSend,
    });
    if (result && result.ok === false) {
      toast.error(result.error || "Message could not be sent");
      return false;
    }
    window.dispatchEvent(
      new CustomEvent("conversation-activity-local", {
        detail: {
          channelId: canonicalConversationId(channelId, currentUserId),
          createdAt: new Date().toISOString(),
        },
      }),
    );
    return true;
  };

  const handleSendMessage = async () => {
    if ((!inputText.trim() && !pendingAttachment) || !currentUser || isSending) return;

    if (isTypingRef.current) {
      isTypingRef.current = false;
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      socketRef.current?.emit("typing_stop", { channelId });
    }

    const text = inputText;
    const attachment = pendingAttachment;
    setInputText("");
    setPendingAttachment(null);
    setShowEmojiPicker(false);
    setIsSending(true);
    try {
      if (!(await sendMessage(text, attachment))) {
        // Put the draft back so nothing is lost.
        setInputText(text);
        setPendingAttachment(attachment);
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleSendThreadReply = async () => {
    if (!activeThreadMessage || (!threadText.trim() && !pendingAttachment) || isSending) return;
    const text = threadText;
    const attachment = pendingAttachment;
    setThreadText("");
    setPendingAttachment(null);
    setIsSending(true);
    try {
      if (!(await sendMessage(text, attachment, activeThreadMessage.id))) {
        setThreadText(text);
        setPendingAttachment(attachment);
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);

    if (!socketRef.current || !currentUserId) return;

    if (!isTypingRef.current) {
      isTypingRef.current = true;
      socketRef.current.emit("typing_start", { channelId });
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      isTypingRef.current = false;
      socketRef.current?.emit("typing_stop", { channelId });
    }, 2500);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setPendingAttachment({
        name: file.name,
        size: (file.size / 1024 / 1024).toFixed(1) + ' MB',
        file: file,
        url: URL.createObjectURL(file)
      });
    }
    // reset input
    if (e.target) e.target.value = '';
  };

  const handleVoiceRecord = async () => {
    if (isRecording) {
      // Stop recording
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    } else {
      // Start recording
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recordingStreamRef.current = stream;
        const mediaRecorder = new MediaRecorder(stream);
        mediaRecorderRef.current = mediaRecorder;
        audioChunksRef.current = [];

        mediaRecorder.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        mediaRecorder.onstop = () => {
          stream.getTracks().forEach(track => track.stop()); // release mic
          recordingStreamRef.current = null;
          const mimeType = mediaRecorder.mimeType || 'audio/webm';
          const extension = mimeType.includes('mp4') ? 'm4a' : 'webm';
          // Uploaded like any other file when sent; only a reference goes over the socket.
          const file = new File(audioChunksRef.current, `Voice message (${recordingSecondsRef.current}s).${extension}`, {
            type: mimeType.split(';')[0],
          });
          setPendingAttachment({ name: file.name, size: formatFileSize(file.size), file });
          setRecordingTime(0);
        };

        mediaRecorder.start();
        setIsRecording(true);
        setRecordingTime(0);
        recordingSecondsRef.current = 0;
        recordingTimerRef.current = setInterval(() => {
          recordingSecondsRef.current += 1;
          setRecordingTime(recordingSecondsRef.current);
        }, 1000);
      } catch {
        toast.error("Microphone access denied or not available. Please allow microphone permissions.");
      }
    }
  };

  const handleDownloadAttachment = async (attachment: ChatAttachment) => {
    if (!attachment.fileId) {
      if (attachment.url && isSafeAttachmentUrl(attachment.url)) {
        const a = document.createElement("a");
        a.href = attachment.url;
        a.download = attachment.name;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
      toast.error("This attachment can't be opened.");
      return;
    }

    const failure = await openFile(attachment.fileId);
    if (failure) toast.error(failure);
  };

  const cancelInlineEdit = () => {
    setInlineEditMessageId(null);
    setInlineEditText("");
  };

  const saveInlineEdit = async (m: ChatMessage) => {
    const newText = inlineEditText.trim();
    setInlineEditMessageId(null);
    if (!newText || newText === m.text) return;
    // Optimistic update, rolled back if the server refuses.
    setMessages(prev => prev.map(msg => msg.id === m.id ? { ...msg, text: newText, isEdited: true } : msg));
    if (m.id.startsWith("m-")) return;
    const result = await socketRef.current?.emitWithAck("edit_message", { messageId: parseInt(m.id), text: newText });
    if (result?.ok === false) {
      setMessages(prev => prev.map(msg => msg.id === m.id ? { ...msg, text: m.text, isEdited: m.isEdited } : msg));
      toast.error(result.error || "Message could not be edited");
    }
  };

  const handleEditInit = (m: ChatMessage) => {
    setInlineEditMessageId(m.id);
    setInlineEditText(m.text);
  };

  const handleDelete = (m: ChatMessage) => {
    if (!currentUser) return;
    confirmDialog({
      title: "Delete Message",
      message: "Are you sure you want to delete this message? This action cannot be undone.",
      variant: "danger",
      confirmText: "Delete",
      onConfirm: async () => {
        if (m.id.startsWith("m-")) {
          setMessages(prev => prev.filter(msg => msg.id !== m.id));
          return;
        }
        const result = await socketRef.current?.emitWithAck("delete_message", { messageId: parseInt(m.id) });
        if (result?.ok === false) {
          toast.error(result.error || "Message could not be deleted");
        } else {
          toast.success("Message deleted");
        }
      }
    });
  };

  const handleReaction = (m: ChatMessage, emoji: string) => {
    if (!currentUser) return;
    if (m.id.startsWith("m-")) {
      setMessages(prev => prev.map(msg => {
        if (msg.id === m.id) {
          const reactions = msg.reactions ? { ...msg.reactions } : {};
          let alreadyHasSameEmoji = false;

          for (const key of Object.keys(reactions)) {
            const idx = reactions[key].indexOf(currentUser.sub);
            if (idx > -1) {
              if (key === emoji) alreadyHasSameEmoji = true;
              reactions[key] = reactions[key].filter(id => id !== currentUser.sub);
              if (reactions[key].length === 0) delete reactions[key];
            }
          }

          if (!alreadyHasSameEmoji) {
            if (!reactions[emoji]) reactions[emoji] = [];
            reactions[emoji] = [...reactions[emoji], currentUser.sub];
          }
          return { ...msg, reactions };
        }
        return msg;
      }));
    } else {
      socketRef.current?.emit("add_reaction", { messageId: parseInt(m.id), emoji });
    }
  };

  const handleCopyCode = (lines?: string[]) => {
    if (!lines) return;
    navigator.clipboard?.writeText(lines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const renderMessageText = (text: string, isOwn = false) => {
    const lines = text.split("\n");
    return lines.map((line, idx) => {
      const parts = line.split(/(@\w+(?:\s+\w+)?)/g);
      return (
        <React.Fragment key={idx}>
          {parts.map((part, pIdx) => {
            if (part.startsWith("@")) {
              return (
                <span
                  key={pIdx}
                  className={`font-bold px-1.5 py-0.5 rounded-md mx-0.5 ${
                    isOwn
                      ? "bg-white/20 text-white"
                      : hasCustomBg
                        ? "bg-blue-500/30 text-blue-200 border border-blue-400/30"
                        : "bg-indigo-50 text-indigo-700"
                  }`}
                >
                  {part}
                </span>
              );
            }
            return <React.Fragment key={pIdx}>{part}</React.Fragment>;
          })}
          {idx < lines.length - 1 && <br />}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="flex-1 min-w-0 flex h-full overflow-hidden relative">

      <div className="flex-1 min-w-0 border-r border-gray-200/80 bg-white flex flex-col h-full overflow-hidden select-none">
        {/* Top Header Bar */}
        <div className="shrink-0 border-b border-gray-200/80 bg-white z-10 px-4 sm:px-6 pt-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => window.dispatchEvent(new CustomEvent("chat-show-list"))}
                className="md:hidden -ml-1 shrink-0 rounded-xl p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-800"
                aria-label="Back to conversations"
                title="Back to conversations"
              >
                <ArrowLeft size={18} />
              </button>

              {isDirectMessage ? (
                <Avatar
                  person={dmPartner?.avatarPerson || channelLabel.split(" ")[0]?.toLowerCase()}
                  name={channelLabel}
                  avatar={info?.avatar ?? dmPartner?.avatar}
                  size={38}
                />
              ) : isGeneralChannel ? (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-violet-600 text-white shadow-sm ring-1 ring-indigo-500/20">
                  <Users size={18} strokeWidth={2.3} />
                </div>
              ) : (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border bg-amber-50 border-amber-200/70 text-amber-700">
                  <Lock size={16} strokeWidth={2.4} />
                </div>
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h2
                    className={
                      isGeneralChannel
                        ? "text-[17px] font-extrabold tracking-tight bg-gradient-to-r from-gray-950 via-indigo-950 to-indigo-700 bg-clip-text text-transparent truncate"
                        : "text-[16px] font-black tracking-tight text-gray-900 truncate"
                    }
                  >
                    {channelLabel}
                  </h2>
                  {isDirectMessage && dmRole && (
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${
                        dmRole === "Admin"
                          ? "bg-indigo-50 text-indigo-700 border-indigo-200/80"
                          : dmRole === "Manager"
                            ? "bg-violet-50 text-violet-700 border-violet-200/80"
                            : dmRole === "Team Lead"
                              ? "bg-amber-50 text-amber-800 border-amber-200/80"
                              : "bg-slate-100 text-slate-700 border-slate-200"
                      }`}
                    >
                      {dmRole}
                    </span>
                  )}
                  {!isDirectMessage && !isGeneralChannel && info && (
                    <span className="shrink-0 rounded-md border border-amber-200/80 bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-800">
                      Private Group
                    </span>
                  )}
                </div>
                {isDirectMessage ? (
                  dmPartner?.email ? (
                    <p className="text-[11.5px] font-medium text-gray-500 truncate mt-0.5">
                      {dmPartner.email}
                    </p>
                  ) : null
                ) : (
                  <p className="text-[11.5px] font-medium text-gray-500 truncate mt-0.5">
                    {info?.description || `${info?.members?.length ?? 0} members`}
                  </p>
                )}
              </div>
            </div>

            {/* Right actions */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setIsWallpaperModalOpen(true)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-bold transition-colors cursor-pointer ${
                  hasCustomBg
                    ? "bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100"
                    : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50 hover:text-indigo-600"
                }`}
                title="Customize wallpaper & templates"
                aria-label="Customize wallpaper & templates"
              >
                <Palette size={14} className={hasCustomBg ? "text-indigo-600" : "text-gray-500"} />
                <span className="hidden sm:inline">Customize</span>
              </button>

              <button
                onClick={() => {
                  setIsInCall(true);
                  setIncomingCallOffer(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-[12px] font-bold text-white hover:bg-indigo-700 transition-colors shadow-xs cursor-pointer"
                aria-label="Join call"
              >
                <Video size={14} strokeWidth={2.4} />
                <span className="hidden sm:inline">Join call</span>
              </button>

              <button
                onClick={() => window.dispatchEvent(new CustomEvent("toggle-chat-info"))}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 hover:text-gray-800 transition-colors cursor-pointer"
                title="Conversation details"
                aria-label="Conversation details"
              >
                <Info size={16} />
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-5 mt-3 -mb-px overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tabs.map((tab) => {
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`pb-2.5 text-[12.5px] font-bold border-b-2 transition-all flex shrink-0 items-center gap-1.5 cursor-pointer ${
                    isActive
                      ? "border-indigo-600 text-indigo-600"
                      : "border-transparent text-gray-500 hover:text-gray-800"
                  }`}
                >
                  {tab === "Messages" ? (
                    <MessageSquare size={14} className={isActive ? "text-indigo-600" : "text-gray-400"} />
                  ) : tab === "Tasks" ? (
                    <CheckSquare size={14} className={isActive ? "text-indigo-600" : "text-gray-400"} />
                  ) : tab === "Files" ? (
                    <FileText size={14} className={isActive ? "text-indigo-600" : "text-gray-400"} />
                  ) : (
                    <Layout size={14} className={isActive ? "text-indigo-600" : "text-gray-400"} />
                  )}
                  <span>{tab === "Messages" ? "Chat" : tab}</span>
                </button>
              );
            })}
          </div>
        </div>

        {activeTab === "Messages" && (
          <div
            className={`flex-1 min-h-0 flex flex-col justify-between overflow-hidden relative transition-colors duration-300 ${
              !hasCustomBg
                ? "bg-gradient-to-br from-slate-50 via-indigo-50/45 to-sky-50/50"
                : isGradBg
                  ? `bg-gradient-to-br ${chatBg}`
                  : ""
            }`}
            style={
              isPhotoBg
                ? {
                    backgroundImage: `url('${chatBg}')`,
                    backgroundSize: "cover",
                    backgroundPosition: "center center",
                    backgroundRepeat: "no-repeat",
                  }
                : {}
            }
          >
            {/* Subtle ambient glass sheen on light mode, or dark overlay on wallpapers */}
            {!hasCustomBg ? (
              <div className="pointer-events-none absolute inset-0 overflow-hidden z-0">
                <div className="absolute -top-24 -right-24 h-72 w-72 rounded-full bg-indigo-200/35 blur-3xl" />
                <div className="absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-sky-200/35 blur-3xl" />
              </div>
            ) : (
              <div className="absolute inset-0 bg-slate-950/45 backdrop-blur-[0.4px] pointer-events-none z-0" />
            )}

            {/* Pinned Banner */}
            {pinnedMessage && (
              <div className={`shrink-0 mx-5 mt-3 border rounded-xl p-2.5 px-3.5 flex items-center justify-between shadow-2xs relative z-10 ${
                hasCustomBg
                  ? "bg-slate-900/80 border-white/20 backdrop-blur-md text-white"
                  : "bg-[#FAFBFC] border-gray-200/80"
              }`}>
                <div className="flex items-center gap-2.5 min-w-0 pr-3">
                  <Pin size={15} className={`shrink-0 rotate-45 ${hasCustomBg ? "text-white/80" : "text-gray-600"}`} strokeWidth={2.3} />
                  <div className="min-w-0">
                    <span className={`text-[12px] font-bold block truncate ${hasCustomBg ? "text-white" : "text-gray-900"}`}>
                      {pinnedMessage.attachment ? pinnedMessage.attachment.name : pinnedMessage.text}
                    </span>
                    <span className={`text-[11.5px] block truncate mt-0.5 ${hasCustomBg ? "text-white/70" : "text-gray-500"}`}>
                      From {pinnedMessage.senderName} · pinned for you
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button 
                    onClick={() => {
                      const el = document.getElementById(`message-${pinnedMessage.id}`);
                      if (el) {
                        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        el.classList.add(hasCustomBg ? 'bg-white/20' : 'bg-blue-50', 'transition-colors', 'duration-500');
                        setTimeout(() => el.classList.remove(hasCustomBg ? 'bg-white/20' : 'bg-blue-50'), 2000);
                      }
                    }}
                    className="text-[12px] font-bold text-[#2563EB] hover:underline px-2 py-0.5"
                  >
                    View
                  </button>
                  <button
                    onClick={() => setPinnedMessage(null)}
                    className={`p-1 rounded transition-colors ${hasCustomBg ? "text-white/60 hover:text-white hover:bg-white/10" : "text-gray-400 hover:text-gray-700 hover:bg-gray-100"}`}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
            )}

            {/* Messages Container */}
            <div className="flex-1 min-h-0 px-5 pt-3 pb-2 flex flex-col justify-start space-y-4 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden relative z-10">

              {/* Conversation intro (or a way to reach it) */}
              {!loadError && hasOlder ? (
                <div className="flex justify-center py-3">
                  <button
                    onClick={loadOlderMessages}
                    disabled={loadingOlder}
                    className={`rounded-full border px-4 py-1.5 text-[12px] font-bold transition-colors disabled:opacity-60 ${
                      hasCustomBg ? "border-white/25 bg-slate-900/60 text-white hover:bg-slate-900/80" : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    {loadingOlder ? "Loading…" : "Load older messages"}
                  </button>
                </div>
              ) : loadError ? (
                <div className={`mt-6 rounded-2xl border px-5 py-4 text-[13.5px] font-semibold ${
                  hasCustomBg ? "bg-slate-900/70 border-white/20 text-white" : "bg-amber-50 border-amber-200 text-amber-800"
                }`}>
                  <p>{loadError}</p>
                  <button
                    onClick={() => {
                      setLoadError(null);
                      setReloadKey((k) => k + 1);
                    }}
                    className={`mt-2 rounded-lg border px-3 py-1 text-[12px] font-bold ${
                      hasCustomBg ? "border-white/30 hover:bg-white/10" : "border-amber-300 bg-white hover:bg-amber-100"
                    }`}
                  >
                    Try again
                  </button>
                </div>
              ) : !isDirectMessage ? (
              <div className="flex flex-col gap-3 pb-4 pt-4 px-1 max-w-4xl">
                <h1 className={`text-[22px] lg:text-[24px] font-extrabold mb-1 break-words ${
                  hasCustomBg ? "text-white drop-shadow-md" : "text-gray-900"
                }`}>
                  {`Welcome to ${channelLabel || "the channel"}`}
                </h1>
                <p className={`text-[13.5px] font-medium ${
                  hasCustomBg ? "text-white/90 drop-shadow-xs font-semibold" : "text-gray-600"
                }`}>
                  {isGeneralChannel
                    ? "Everyone in the workspace is in this channel. Share announcements, files and tasks with the whole team."
                    : "This is the start of the channel. Messages, files and tasks shared here are visible to its members."}
                </p>

                <div className="flex flex-col sm:flex-row gap-4 mt-4">
                  {info?.canManage && !isGeneralChannel && (
                    <button type="button" onClick={() => setIsInviteModalOpen(true)} className={`flex-1 rounded-2xl p-5 border cursor-pointer hover:shadow-md transition-all flex flex-col text-left ${
                        hasCustomBg
                          ? "bg-slate-900/60 backdrop-blur-md border-white/15 text-white shadow-xl hover:bg-slate-900/75 hover:border-white/25"
                          : "bg-white/75 backdrop-blur-md border-pink-200/70 shadow-2xs hover:bg-white/90"
                    }`}>
                      <h3 className={`font-extrabold text-[14px] mb-1 ${hasCustomBg ? "text-white" : "text-gray-900"}`}>Invite people</h3>
                      <p className={`text-[12.5px] font-medium ${hasCustomBg ? "text-white/75" : "text-gray-600"}`}>Add teammates to this channel by email</p>
                    </button>
                  )}

                  <button type="button" onClick={() => setIsWallpaperModalOpen(true)} className={`flex-1 rounded-2xl p-5 border cursor-pointer hover:shadow-md transition-all flex flex-col text-left ${
                        hasCustomBg
                          ? "bg-slate-900/60 backdrop-blur-md border-white/15 text-white shadow-xl hover:bg-slate-900/75 hover:border-white/25"
                          : "bg-white/75 backdrop-blur-md border-amber-200/70 shadow-2xs hover:bg-white/90"
                  }`}>
                    <h3 className={`font-extrabold text-[14px] mb-1 ${hasCustomBg ? "text-white" : "text-gray-900"}`}>Browse templates</h3>
                    <p className={`text-[12.5px] font-medium ${hasCustomBg ? "text-white/75" : "text-gray-600"}`}>Explore channel templates &amp; backgrounds</p>
                  </button>
                </div>
              </div>
              ) : null}

              {topLevelMessages.map((m, index) => {
                const date = messageDate(m);
                const previousDate = index > 0 ? messageDate(topLevelMessages[index - 1]) : null;
                const showDayDivider = Boolean(date && (!previousDate || previousDate.toDateString() !== date.toDateString()));
                const isOwnMessage = currentUserId !== "" && String(m.senderId ?? "") === currentUserId;
                const replies = repliesByParent.get(m.id) ?? [];
                return (
                <React.Fragment key={m.id}>
                {showDayDivider && date && (
                  <div className="flex items-center justify-center my-2">
                    <div className={`h-px flex-1 ${hasCustomBg ? "bg-white/20" : "bg-gray-200"}`}></div>
                    <span className={`px-3 text-[11px] font-extrabold rounded-full py-0.5 mx-2 shadow-2xs ${
                      hasCustomBg
                        ? "bg-black/50 text-white/90 border border-white/20 backdrop-blur-md"
                        : "text-gray-600 bg-white border border-gray-200"
                    }`}>{formatDayLabel(date)}</span>
                    <div className={`h-px flex-1 ${hasCustomBg ? "bg-white/20" : "bg-gray-200"}`}></div>
                  </div>
                )}
                <div
                  id={`message-${m.id}`}
                  className={`group flex items-end gap-2.5 shrink-0 relative ${
                    isOwnMessage ? "flex-row-reverse" : ""
                  }`}
                >
                  <div
                    className={`absolute -top-3 ${
                      isOwnMessage ? "left-4" : "right-4"
                    } opacity-0 group-hover:opacity-100 transition-opacity bg-white/95 backdrop-blur-md border border-gray-200/90 rounded-xl shadow-md flex items-center p-0.5 z-10`}
                  >
                    <div className="group/reaction relative flex items-center">
                      <div className="absolute right-full mr-1 bg-white border border-gray-200 rounded-lg shadow-sm items-center p-0.5 hidden group-hover/reaction:flex gap-0.5">
                        {['👍', '❤️', '😂', '😮', '😢'].map(emoji => (
                          <button
                            key={emoji}
                            onClick={() => handleReaction(m, emoji)}
                            className="hover:bg-gray-100 p-1 rounded-md text-[14px] transition-colors"
                          >
                            {emoji}
                          </button>
                        ))}
                        <button
                          onClick={() => setActiveReactionMessageId(m.id)}
                          className="hover:bg-gray-100 p-1.5 rounded-md text-gray-500 transition-colors"
                          title="More emojis"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                      <button
                        className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
                        title="Add reaction"
                      >
                        <Smile size={14} />
                      </button>
                      {activeReactionMessageId === m.id && (
                        <div className="absolute top-10 right-0 z-50">
                          <div className="fixed inset-0" onClick={() => setActiveReactionMessageId(null)}></div>
                          <div className="relative shadow-xl rounded-xl overflow-hidden">
                            <EmojiPicker
                              onEmojiClick={(emojiData) => {
                                handleReaction(m, emojiData.emoji);
                                setActiveReactionMessageId(null);
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        if (activeThreadMessage?.id !== m.id) setThreadText("");
                        setActiveThreadMessage(m);
                      }}
                      className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
                      title="Reply in thread"
                    >
                      <MessageSquare size={14} />
                    </button>
                    <button
                      onClick={() => setPinnedMessage(m)}
                      className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
                      title="Pin for yourself"
                    >
                      <Pin size={14} />
                    </button>
                    {isOwnMessage && (
                      <button
                        onClick={() => handleEditInit(m)}
                        className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-gray-100 rounded-md transition-colors"
                        title="Edit message"
                      >
                        <Pen size={14} />
                      </button>
                    )}
                    {(isOwnMessage || info?.canManage) && (
                      <button
                        onClick={() => handleDelete(m)}
                        className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-gray-100 rounded-md transition-colors"
                        title="Delete message"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>

                  <div className="shrink-0 mb-0.5">
                    <Avatar person={m.senderPerson} name={m.senderName} avatar={m.senderAvatar} size={30} />
                  </div>

                  <div className={`max-w-[78%] sm:max-w-[70%] min-w-0 flex flex-col ${isOwnMessage ? "items-end" : "items-start"}`}>
                    {/* Sender Header */}
                    <div className={`flex items-baseline gap-2 mb-1 px-1 ${isOwnMessage ? "flex-row-reverse" : ""}`}>
                      <span className={`text-[12px] font-bold ${
                        hasCustomBg ? "text-white drop-shadow-sm" : "text-gray-800"
                      }`}>
                        {isOwnMessage ? "You" : m.senderName}
                      </span>
                      <span
                        className={`text-[10.5px] font-medium ${hasCustomBg ? "text-white/70" : "text-gray-400"}`}
                        title={date?.toLocaleString()}
                      >
                        {formatMessageTime(m)}
                      </span>
                      {m.isEdited && (
                        <span className={`text-[10px] font-medium ${
                          hasCustomBg ? "text-white/60" : "text-gray-400"
                        }`}>(edited)</span>
                      )}
                    </div>

                    {/* Message Bubble */}
                    {inlineEditMessageId === m.id ? (
                      <div className="mt-1 mb-2 w-full min-w-[240px]">
                        <textarea
                          value={inlineEditText}
                          onChange={(e) => setInlineEditText(e.target.value)}
                          onKeyDown={(e) => {
                            // Enter saves, Shift+Enter adds a line, Escape cancels.
                            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              void saveInlineEdit(m);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              cancelInlineEdit();
                            }
                          }}
                          aria-label="Edit message"
                          className="w-full border border-indigo-300 rounded-xl p-2.5 text-[13px] text-gray-900 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 resize-none overflow-hidden bg-white/90 backdrop-blur-md shadow-sm"
                          rows={Math.max(1, inlineEditText.split('\n').length)}
                          autoFocus
                        />
                        <div className="flex items-center gap-2 mt-2">
                          <button
                            onClick={cancelInlineEdit}
                            className="px-3 py-1.5 rounded-lg text-[12px] font-bold text-gray-600 hover:bg-gray-100 transition-colors bg-white border border-gray-200"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => void saveInlineEdit(m)}
                            className="px-3 py-1.5 rounded-lg text-[12px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors shadow-sm"
                          >
                            Save changes
                          </button>
                          <span className="text-[11px] text-gray-400">Enter to save · Esc to cancel</span>
                        </div>
                      </div>
                    ) : m.text.trim() ? (
                      <div
                        className={`text-[13.5px] leading-relaxed font-normal px-3.5 py-2.5 backdrop-blur-md border transition-all break-words ${
                          isOwnMessage
                            ? hasCustomBg
                              ? "rounded-2xl rounded-tr-sm bg-indigo-600/80 border-indigo-300/35 text-white shadow-lg"
                              : "rounded-2xl rounded-tr-sm bg-gradient-to-br from-indigo-600/95 to-indigo-700/95 border-indigo-500/40 text-white shadow-[0_4px_14px_rgba(79,70,229,0.18)]"
                            : hasCustomBg
                              ? "rounded-2xl rounded-tl-sm bg-slate-900/65 border-white/20 text-white/95 shadow-lg"
                              : "rounded-2xl rounded-tl-sm bg-white/80 border-white/90 ring-1 ring-gray-200/70 text-gray-800 shadow-[0_2px_12px_rgba(15,23,42,0.05)]"
                        }`}
                      >
                        {renderMessageText(m.text, isOwnMessage)}
                      </div>
                    ) : null}

                    {Object.entries(m.reactions ?? {}).some(([, userIds]) => userIds.length > 0) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1" aria-label="Message reactions">
                        {Object.entries(m.reactions ?? {})
                          .filter(([, userIds]) => userIds.length > 0)
                          .map(([emoji, userIds]) => {
                            const pressed = userIds.some((userId) => String(userId) === String(currentUser?.sub));
                            return (
                              <button
                                key={emoji}
                                type="button"
                                aria-label={`${emoji} reaction, ${userIds.length} ${userIds.length === 1 ? "person" : "people"}`}
                                aria-pressed={pressed}
                                onClick={() => handleReaction(m, emoji)}
                                className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2 text-[12px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                                  pressed
                                    ? "border-blue-300 bg-blue-50 text-blue-900"
                                    : "border-gray-200 bg-white text-gray-800 hover:bg-gray-50"
                                }`}
                              >
                                <span aria-hidden="true">{emoji}</span>
                                <span>{userIds.length}</span>
                              </button>
                            );
                          })}
                      </div>
                    )}

                    {/* Attachment Card if present */}
                    {m.attachment && (
                      isVoiceNote(m.attachment) ? (
                        <AudioPlayer filename={m.attachment.name} url={m.attachment.url} fileId={m.attachment.fileId} />
                      ) : (
                        <div
                          onClick={() => handleDownloadAttachment(m.attachment!)}
                          className={`mt-2 inline-flex items-center gap-3 border rounded-2xl p-2 px-3 shadow-2xs transition-all cursor-pointer group ${
                            hasCustomBg
                              ? "bg-slate-900/80 border-white/20 text-white backdrop-blur-md hover:bg-slate-900"
                              : "border-gray-200/90 bg-white hover:border-gray-300"
                          }`}
                          title="Click to download"
                        >
                          <div className={`h-9 w-9 rounded-xl text-white font-black text-[12px] flex items-center justify-center shrink-0 shadow-xs ${getFileIconProps(m.attachment.name, m.attachment.type).bg}`}>
                            {getFileIconProps(m.attachment.name, m.attachment.type).label}
                          </div>
                          <div className="min-w-0 pr-2">
                            <span className={`block text-[12.5px] font-extrabold truncate group-hover:text-blue-400 transition-colors ${
                              hasCustomBg ? "text-white" : "text-gray-900 group-hover:text-blue-600"
                            }`}>
                              {m.attachment.name}
                            </span>
                            <span className={`block text-[11px] font-medium mt-0.5 ${
                              hasCustomBg ? "text-white/60" : "text-gray-400"
                            }`}>
                              {m.attachment.size}
                            </span>
                          </div>
                        </div>
                      )
                    )}

                    {/* Code Block if present */}
                    {m.codeBlock && (
                      <div className={`mt-2 border rounded-2xl p-2.5 px-3 font-mono text-[11.5px] relative max-w-xl shadow-2xs ${
                        hasCustomBg
                          ? "bg-slate-900/85 border-white/20 text-gray-100 backdrop-blur-md"
                          : "border-gray-200/90 bg-gray-50/90 text-gray-800"
                      }`}>
                        <button
                          onClick={() => handleCopyCode(m.codeBlock?.lines)}
                          className="absolute top-2 right-2 p-1.5 rounded-lg border border-gray-200/80 bg-white text-gray-500 hover:text-gray-900 transition-all shadow-2xs"
                          title="Copy code"
                        >
                          {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                        </button>
                        <div className="overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                          {m.codeBlock.lines.map((line, lIdx) => (
                            <div key={lIdx} className="flex gap-3 leading-relaxed">
                              <span className="text-gray-400 select-none w-4 text-right">{lIdx + 1}</span>
                              <span className={hasCustomBg ? "text-gray-200 whitespace-pre" : "text-gray-800 whitespace-pre"}>{line}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Thread Reply Banner if present */}
                    {replies.length > 0 && (() => {
                      const lastReplyTime = formatLastReply(replies[replies.length - 1]);
                      return (
                        <div
                          onClick={() => setActiveThreadMessage(m)}
                          className={`mt-2 inline-flex items-center gap-2.5 py-1 px-2.5 rounded-xl text-[12px] font-semibold cursor-pointer transition-all ${
                            hasCustomBg
                              ? "bg-white/15 border border-white/25 text-white hover:bg-white/25 backdrop-blur-md"
                              : "bg-blue-50/60 border border-blue-100 text-[#2563EB] hover:bg-blue-50"
                          }`}
                        >
                          <div className="flex -space-x-1.5 overflow-hidden shrink-0">
                            {Array.from(new Map(replies.map(r => [String(r.senderId ?? r.senderName), r])).values()).slice(0, 3).map((r) => (
                              <Avatar key={String(r.senderId ?? r.senderName)} person={r.senderPerson} name={r.senderName} avatar={r.senderAvatar} size={18} ring />
                            ))}
                          </div>
                          <span className={hasCustomBg ? "text-white font-bold" : "text-[#2563EB] font-bold"}>
                            {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
                          </span>
                          <span className={`font-medium text-[11.5px] ${hasCustomBg ? "text-white/60" : "text-gray-400"}`}>
                            Last reply at {lastReplyTime}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                </div>
                </React.Fragment>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Bottom Chat Input Bar */}
            <div className="shrink-0 px-5 pb-4 pt-2 transition-colors relative z-10 bg-transparent">
              {/* Typing indicator */}
              {typingUsers.length > 0 && (
                <div className="flex items-center gap-2 mb-2 px-1 animate-in fade-in duration-200">
                  <div className="flex gap-1 items-center">
                    <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                    <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                    <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-bounce"></span>
                  </div>
                  <span className={`text-[11.5px] font-semibold ${hasCustomBg ? 'text-white/90' : 'text-gray-500'}`}>
                    {typingUsers.length === 1
                      ? `${typingUsers[0].userName} is typing...`
                      : typingUsers.length === 2
                      ? `${typingUsers[0].userName} and ${typingUsers[1].userName} are typing...`
                      : `${typingUsers[0].userName} and ${typingUsers.length - 1} others are typing...`}
                  </span>
                </div>
              )}

              <div className={`rounded-2xl p-2.5 px-3 flex flex-col justify-between gap-2.5 transition-all backdrop-blur-xl ${
                hasCustomBg
                  ? "bg-slate-900/80 border border-white/20 shadow-xl"
                  : "border border-white/90 ring-1 ring-gray-200/70 bg-white/80 shadow-[0_4px_20px_rgba(15,23,42,0.06)]"
              }`}>

                {/* Pending Attachment UI */}
                {pendingAttachment && (
                  <div className={`flex items-center gap-3 border rounded-xl p-2 px-3 shadow-2xs mb-2 ${
                    hasCustomBg ? "bg-slate-800/90 border-white/20 text-white" : "border-gray-200/90 bg-gray-50"
                  }`}>
                    <div className={`h-8 w-8 rounded-lg text-white font-black text-[10px] flex items-center justify-center shrink-0 shadow-xs ${getFileIconProps(pendingAttachment.name, pendingAttachment.file?.type).bg}`}>
                      {getFileIconProps(pendingAttachment.name, pendingAttachment.file?.type).label}
                    </div>
                    <div className="flex-1 min-w-0 pr-2">
                      <span className={`block text-[12px] font-extrabold truncate ${hasCustomBg ? "text-white" : "text-gray-900"}`}>
                        {pendingAttachment.name}
                      </span>
                      <span className={`block text-[10px] font-medium mt-0.5 ${hasCustomBg ? "text-white/60" : "text-gray-400"}`}>
                        {pendingAttachment.size}
                      </span>
                    </div>
                    <button
                      onClick={() => setPendingAttachment(null)}
                      className={`p-1 rounded transition-colors ${hasCustomBg ? "text-white/60 hover:text-white hover:bg-white/10" : "text-gray-400 hover:text-gray-700 hover:bg-gray-200"}`}
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                <div className="relative">
                  {isRecording ? (
                    <div className="w-full flex items-center justify-between bg-red-50 text-red-600 rounded-lg py-1 px-3 border border-red-200 shadow-inner my-0.5">
                      <div className="flex items-center gap-2">
                        <div className="h-2.5 w-2.5 bg-red-500 rounded-full animate-pulse shadow-sm"></div>
                        <span className="font-bold text-sm tracking-tight">Recording audio...</span>
                      </div>
                      <span className="font-mono font-bold text-sm">
                        {Math.floor(recordingTime / 60).toString().padStart(2, '0')}:{(recordingTime % 60).toString().padStart(2, '0')}
                      </span>
                    </div>
                  ) : (
                    <textarea
                      ref={composerRef}
                      rows={1}
                      value={inputText}
                      onChange={handleInputChange}
                      onKeyDown={(e) => {
                        // Enter sends; Shift+Enter starts a new line.
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleSendMessage();
                        }
                      }}
                      placeholder={channelLabel ? `Message ${channelLabel}` : "Write a message"}
                      aria-label="Message"
                      className={`w-full max-h-40 resize-none bg-transparent text-[13px] leading-5 focus:outline-none font-normal py-1 ${
                        hasCustomBg
                          ? "text-white placeholder:text-white/50"
                          : "text-gray-800 placeholder:text-gray-400"
                      }`}
                    />
                  )}

                  {/* Emoji Picker Popover */}
                  {showEmojiPicker && (
                    <div className="absolute bottom-full mb-3 right-0 shadow-2xl rounded-2xl overflow-hidden z-50">
                      <EmojiPicker
                        onEmojiClick={(emojiData) => {
                          setInputText(prev => prev + emojiData.emoji);
                          setShowEmojiPicker(false);
                        }}
                        width={320}
                        height={400}
                      />
                    </div>
                  )}
                </div>

                {/* Input Toolbar */}
                <div className={`flex items-center justify-between pt-1 border-t ${
                  hasCustomBg ? "border-white/15" : "border-gray-100"
                }`}>
                  <div className={`flex items-center gap-1 ${
                    hasCustomBg ? "text-white/70" : "text-gray-400"
                  }`}>
                    <input
                      type="file"
                      ref={fileInputRef}
                      className="hidden"
                      onChange={handleFileChange}
                    />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className={`p-1.5 rounded-lg transition-colors ${
                        hasCustomBg ? "hover:bg-white/10 hover:text-white" : "hover:bg-gray-50 hover:text-gray-700"
                      }`}
                      title="Add file"
                    >
                      <Plus size={16} strokeWidth={2.4} />
                    </button>
                    <button
                      onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                      className={`p-1.5 rounded-lg transition-colors ${
                        showEmojiPicker
                          ? (hasCustomBg ? "bg-white/20 text-white" : "bg-gray-100 text-gray-900")
                          : (hasCustomBg ? "hover:bg-white/10 hover:text-white" : "hover:bg-gray-50 hover:text-gray-700")
                      }`}
                      title="Emoji"
                    >
                      <Smile size={16} strokeWidth={2.1} />
                    </button>
                    <button
                      onClick={() => {
                        setInputText(prev => prev + (prev && !prev.endsWith(' ') ? ' @' : '@'));
                        composerRef.current?.focus();
                      }}
                      className={`p-1.5 rounded-lg transition-colors ${
                        hasCustomBg ? "hover:bg-white/10 hover:text-white" : "hover:bg-gray-50 hover:text-gray-700"
                      }`}
                      title="Mention someone"
                    >
                      <AtSign size={16} strokeWidth={2.1} />
                    </button>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className={`hidden sm:inline-flex p-1.5 rounded-lg transition-colors ${
                        hasCustomBg ? "hover:bg-white/10 hover:text-white" : "hover:bg-gray-50 hover:text-gray-700"
                      }`}
                      title="Attach image"
                      aria-label="Attach image"
                    >
                      <ImageIcon size={16} strokeWidth={2.1} />
                    </button>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className={`hidden sm:inline-flex p-1.5 rounded-lg transition-colors ${
                        hasCustomBg ? "hover:bg-white/10 hover:text-white" : "hover:bg-gray-50 hover:text-gray-700"
                      }`}
                      title="Attach file"
                    >
                      <Paperclip size={16} strokeWidth={2.1} />
                    </button>
                    <button
                      onClick={handleVoiceRecord}
                      className={`p-1.5 rounded-lg transition-colors ${
                        isRecording
                          ? "bg-red-100 text-red-600"
                          : (hasCustomBg ? "hover:bg-white/10 hover:text-white" : "hover:bg-gray-50 hover:text-gray-700")
                      }`}
                      title={isRecording ? "Stop recording" : "Record voice"}
                    >
                      <Mic size={16} strokeWidth={isRecording ? 2.6 : 2.1} className={isRecording ? "animate-pulse" : ""} />
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleSendMessage}
                      disabled={isSending}
                      aria-label="Send message"
                      className="flex items-center justify-center h-8 w-11 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white shadow-xs transition-all"
                    >
                      <Send size={14} strokeWidth={2.3} className="mr-0.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "Files" && (
          <div className="flex-1 min-h-0 px-6 py-6 bg-[#FAFBFC] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            <div className="max-w-5xl mx-auto">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-[18px] font-black tracking-tight text-gray-900">
                  {isDirectMessage ? "Shared files" : "Shared files in this channel"}
                </h2>
              </div>

              {sharedFiles.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-56 border-2 border-dashed border-gray-200/80 rounded-3xl bg-white shadow-2xs">
                  <div className="h-14 w-14 bg-gray-100 rounded-full flex items-center justify-center mb-3">
                    <Paperclip size={24} className="text-gray-400" />
                  </div>
                  <span className="text-gray-800 font-extrabold text-[15px]">No files yet</span>
                  <span className="text-gray-400 font-medium text-[13px] mt-1">Attachments you send will appear here.</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                  {sharedFiles.map(m => {
                    const file = m.attachment!;
                    const isAudio = isVoiceNote(file);
                    const icon = getFileIconProps(file.name, file.type);
                    return (
                      <div
                        key={m.id}
                        className="bg-white border border-gray-200/80 rounded-2xl p-4 hover:shadow-md hover:border-gray-300 transition-all cursor-pointer group flex flex-col shadow-2xs"
                        onClick={() => handleDownloadAttachment(file)}
                        title="Click to download"
                      >
                        <div className={`h-12 w-12 rounded-xl text-white font-black text-[13px] flex items-center justify-center shrink-0 mb-4 shadow-sm ${isAudio ? 'bg-red-500' : icon.bg}`}>
                          {isAudio ? <Mic size={22} /> : icon.label}
                        </div>
                        <span className="text-[13.5px] font-extrabold text-gray-900 truncate group-hover:text-[#2563EB] transition-colors">
                          {file.name}
                        </span>
                        <div className="flex items-center justify-between mt-auto pt-4 border-t border-gray-100 mt-4">
                          <span className="text-[11px] font-bold text-gray-400">{file.size}</span>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Avatar person={m.senderPerson} name={m.senderName} avatar={m.senderAvatar} size={16} />
                            <span className="text-[11px] font-bold text-gray-500 truncate max-w-[70px]">{m.senderName.split(' ')[0]}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "Tasks" && (
          <div className="flex-1 overflow-y-auto bg-gray-50/50 p-6 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            <div className="max-w-4xl mx-auto space-y-4">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-[20px] font-black text-gray-900 flex items-center gap-2">
                    Channel Tasks
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Shared tasks and action items for this channel — click a task to assign teams or @mention teammates
                  </p>
                </div>
                {canCreateTasks && (
                  <button
                    onClick={() => setIsAddTaskOpen(true)}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-[13px] font-bold shadow-xs transition-colors flex items-center gap-1.5"
                  >
                    <Plus size={16} strokeWidth={2.5} />
                    <span>Add Task</span>
                  </button>
                )}
              </div>
              {info && info.tasks.length > 0 ? (
                <div className="bg-white border border-gray-200/80 rounded-2xl shadow-2xs overflow-hidden">
                  <div className="divide-y divide-gray-100">
                    {info.tasks.map((t) => (
                      <div
                        key={t.id}
                        onClick={() => setOpenTaskDetailId(t.id)}
                        className="flex items-center p-4 hover:bg-gray-50/80 transition-colors group overflow-hidden cursor-pointer"
                      >
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`flex items-center justify-center shrink-0 transition-all duration-300 ease-out ${t.status === 'done' ? 'w-5 mr-4 opacity-100 translate-x-0' : 'w-0 mr-0 opacity-0 -translate-x-5 group-hover:w-5 group-hover:mr-4 group-hover:opacity-100 group-hover:translate-x-0'}`}
                        >
                          <input
                            type="checkbox"
                            checked={t.status === 'done'}
                            onChange={async () => {
                              const previousStatus = t.status;
                              const newStatus = t.status === 'done' ? 'todo' : 'done';
                              const setStatus = (status: string) =>
                                setInfo((prev) => prev ? {
                                  ...prev,
                                  tasks: prev.tasks.map((task) => (task.id === t.id ? { ...task, status } : task)),
                                } : prev);
                              setStatus(newStatus);
                              try {
                                const res = await fetch(`${API_URL}/tasks/${t.id}`, {
                                  method: "PATCH",
                                  headers: getAuthHeaders({
                                    "Content-Type": "application/json"
                                  }),
                                  body: JSON.stringify({ status: newStatus })
                                });
                                if (!res.ok) {
                                  setStatus(previousStatus);
                                  toast.error(await readApiError(res, "The task could not be updated"));
                                }
                              } catch {
                                setStatus(previousStatus);
                                toast.error("The task could not be updated");
                              }
                            }}
                            className="h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                        </div>
                        <div className="min-w-0 flex-1 pl-1">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            <span className={`text-[15px] font-bold truncate ${t.status === 'done' ? 'text-gray-400 line-through' : 'text-gray-900'}`}>
                              {t.title}
                            </span>
                            {t.priority && (
                              <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wide ${t.priority === 'High' ? 'bg-red-50 text-red-600' : t.priority === 'Medium' ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'}`}>
                                {t.priority}
                              </span>
                            )}
                            {t.teamName && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700">
                                <Users size={10} />
                                {t.teamName}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 text-[12px] font-medium text-gray-500">
                            {t.dueDate ? <span>Due {formatDueDate(t.dueDate)}</span> : <span>No due date</span>}
                            {t.assigneeName && <span>Assigned to {t.assigneeName}</span>}
                          </div>
                        </div>
                        <div onClick={(e) => e.stopPropagation()} className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => setOpenTaskDetailId(t.id)}
                            className="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                          >
                            Details / @Mention
                          </button>
                          {canManageTasks && (
                            <>
                              <button
                                onClick={() => {
                                  setTaskToEdit(t);
                                  setEditTaskTitle(t.title);
                                }}
                                className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                              >
                                <Pen size={14} strokeWidth={2.2} />
                              </button>
                              <button
                                onClick={() => setTaskToDelete(t)}
                                className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                              >
                                <Trash2 size={14} strokeWidth={2.2} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-16 bg-white border border-gray-200/80 rounded-2xl shadow-2xs">
                  <div className="h-16 w-16 bg-blue-50 rounded-2xl flex items-center justify-center mb-4">
                    <Check size={28} className="text-[#2563EB]" />
                  </div>
                  <h3 className="text-gray-900 font-black text-[16px]">No tasks for this channel</h3>
                  <p className="text-gray-400 text-[13px] font-medium mt-1">Shared tasks and action items created for this channel will appear here.</p>
                  {canCreateTasks && (
                    <button
                      onClick={() => setIsAddTaskOpen(true)}
                      className="mt-4 px-4 py-2 rounded-xl text-[13px] font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-colors flex items-center gap-1.5"
                    >
                      <Plus size={15} strokeWidth={2.5} />
                      Add Channel Task
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab !== "Messages" && activeTab !== "Files" && activeTab !== "Tasks" && (
          matchingTemplate ? (
            <div className="flex-1 min-h-0 overflow-y-auto">
              <TemplateTabRenderer
                template={matchingTemplate}
                activeTab={activeTab}
                storageScope={`ws${currentWorkspace?.id ?? 0}:${channelId}`}
                onSwitchTab={(tab) => setActiveTab(tab)}
                onBackToDashboard={() => setActiveTab("Messages")}
                onSwitchTemplate={(templateId) => {
                  const next = dynamicTemplates.find((t) => t.id === templateId);
                  if (next) handleSelectWallpaper(next.templateConfig?.bgImage || chatBg, next.id);
                }}
              />
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center bg-[#FAFBFC]">
              <div className="flex flex-col items-center">
                <div className="h-16 w-16 bg-blue-50 rounded-2xl flex items-center justify-center mb-4">
                  <Layout size={28} className="text-[#2563EB]" />
                </div>
                <h3 className="text-gray-900 font-black text-[16px]">Coming Soon</h3>
                <p className="text-gray-400 text-[13px] font-medium mt-1">The {activeTab} section is under development.</p>
              </div>
            </div>
          )
        )}
      </div>

      {activeThreadMessage && activeTab === "Messages" && (
        <div className="w-[300px] lg:w-[350px] shrink-0 border-l border-gray-200/80 bg-gray-50 flex flex-col h-full overflow-hidden select-none">
          <div className="h-12 shrink-0 border-b border-gray-200/80 px-4 flex items-center justify-between bg-white z-10">
            <h2 className="text-[15px] font-black tracking-tight text-gray-900">
              Thread
            </h2>
            <button
              onClick={() => setActiveThreadMessage(null)}
              className="text-gray-400 hover:text-gray-700 p-1 rounded-lg hover:bg-gray-100 transition-colors"
            >
              <X size={16} strokeWidth={2} />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            <div className="pb-4 border-b border-gray-200/80">
              <div className="flex items-start gap-3">
                <Avatar person={activeThreadMessage.senderPerson} name={activeThreadMessage.senderName} size={32} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2 mb-0.5">
                    <span className="text-[13px] font-bold text-gray-900">{activeThreadMessage.senderName}</span>
                    <span className="text-[11px] text-gray-400">{formatLastReply(activeThreadMessage)}</span>
                  </div>
                  <div className="text-[13px] text-gray-800 break-words">{renderMessageText(activeThreadMessage.text)}</div>
                  {activeThreadMessage.attachment && (
                    isVoiceNote(activeThreadMessage.attachment) ? (
                      <AudioPlayer filename={activeThreadMessage.attachment.name} url={activeThreadMessage.attachment.url} />
                    ) : (
                      <div
                        onClick={() => handleDownloadAttachment(activeThreadMessage.attachment!)}
                        className="mt-2 inline-flex items-center gap-2 border border-gray-200/90 rounded-xl p-1.5 px-2.5 bg-white shadow-2xs hover:border-gray-300 transition-all cursor-pointer group"
                        title="Click to download"
                      >
                        <div className={`h-7 w-7 rounded-lg text-white font-black text-[10px] flex items-center justify-center shrink-0 ${getFileIconProps(activeThreadMessage.attachment.name, activeThreadMessage.attachment.type).bg}`}>
                          {getFileIconProps(activeThreadMessage.attachment.name, activeThreadMessage.attachment.type).label}
                        </div>
                        <div className="min-w-0 pr-1">
                          <span className="block text-[11.5px] font-bold text-gray-900 truncate group-hover:text-blue-600 transition-colors">
                            {activeThreadMessage.attachment.name}
                          </span>
                          <span className="block text-[10px] font-medium text-gray-400">
                            {activeThreadMessage.attachment.size}
                          </span>
                        </div>
                      </div>
                    )
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              {(repliesByParent.get(activeThreadMessage.id) ?? []).map(m => (
                <div key={m.id} className="flex items-start gap-3">
                  <Avatar person={m.senderPerson} name={m.senderName} size={28} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2 mb-0.5">
                      <span className="text-[12px] font-bold text-gray-900">{m.senderName}</span>
                      <span className="text-[10px] text-gray-400">{formatLastReply(m)}</span>
                    </div>
                    <div className="text-[12px] text-gray-800 break-words">{renderMessageText(m.text)}</div>
                    {m.attachment && (
                      isVoiceNote(m.attachment) ? (
                        <AudioPlayer filename={m.attachment.name} url={m.attachment.url} fileId={m.attachment.fileId} />
                      ) : (
                        <div
                          onClick={() => handleDownloadAttachment(m.attachment!)}
                          className="mt-2 inline-flex items-center gap-2 border border-gray-200/90 rounded-xl p-1.5 px-2.5 bg-white shadow-2xs hover:border-gray-300 transition-all cursor-pointer group"
                          title="Click to download"
                        >
                          <div className={`h-7 w-7 rounded-lg text-white font-black text-[10px] flex items-center justify-center shrink-0 ${getFileIconProps(m.attachment.name, m.attachment.type).bg}`}>
                            {getFileIconProps(m.attachment.name, m.attachment.type).label}
                          </div>
                          <div className="min-w-0 pr-1">
                            <span className="block text-[11.5px] font-bold text-gray-900 truncate group-hover:text-blue-600 transition-colors">
                              {m.attachment.name}
                            </span>
                            <span className="block text-[10px] font-medium text-gray-400">
                              {m.attachment.size}
                            </span>
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="shrink-0 p-3 bg-white border-t border-gray-200/80">
            <div className="border border-gray-200/90 rounded-xl p-2 bg-white shadow-2xs">
              {pendingAttachment && (
                <div className="flex items-center gap-2 mb-2 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1">
                  <span className="flex-1 min-w-0 truncate text-[11.5px] font-bold text-gray-700">{pendingAttachment.name}</span>
                  <button
                    onClick={() => setPendingAttachment(null)}
                    className="p-0.5 rounded text-gray-400 hover:text-gray-700"
                    aria-label="Remove attachment"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
              <textarea
                rows={2}
                placeholder="Reply in thread..."
                aria-label="Reply in thread"
                className="w-full resize-none bg-transparent text-[12px] text-gray-800 placeholder:text-gray-400 focus:outline-none mb-2"
                value={threadText}
                onChange={(e) => setThreadText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSendThreadReply();
                  }
                }}
              />
              <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                <div className="flex items-center text-gray-400">
                  <button onClick={() => fileInputRef.current?.click()} className="p-1 rounded hover:bg-gray-50 hover:text-gray-700 transition-colors" title="Attach file">
                    <Plus size={14} strokeWidth={2.4} />
                  </button>
                </div>
                <div className="flex items-center">
                  <button
                    onClick={handleSendThreadReply}
                    disabled={isSending}
                    aria-label="Send reply"
                    className="flex items-center justify-center h-6 w-8 rounded-lg bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white shadow-xs transition-all"
                  >
                    <Send size={12} strokeWidth={2.3} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Task Edit Modal */}
      {taskToEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-[16px] font-black text-gray-900">Edit Task</h3>
              <button onClick={() => setTaskToEdit(null)} className="text-gray-400 hover:text-gray-700 transition-colors">
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
            <div className="p-5">
              <label className="block text-[12px] font-bold text-gray-700 mb-1.5">Task Title</label>
              <input
                type="text"
                value={editTaskTitle}
                onChange={(e) => setEditTaskTitle(e.target.value)}
                autoFocus
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-[14px] text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition-all shadow-2xs"
                placeholder="Enter task title"
              />
            </div>
            <div className="px-5 py-4 bg-gray-50 flex justify-end gap-2 border-t border-gray-100">
              <button
                onClick={() => setTaskToEdit(null)}
                className="px-4 py-2 rounded-xl text-[13px] font-bold text-gray-600 hover:bg-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={!editTaskTitle.trim() || editTaskTitle === taskToEdit.title}
                onClick={async () => {
                  if (editTaskTitle && editTaskTitle.trim() !== "" && editTaskTitle !== taskToEdit.title) {
                    try {
                      const res = await fetch(`${API_URL}/tasks/${taskToEdit.id}`, {
                        method: "PATCH",
                        headers: getAuthHeaders({ "Content-Type": "application/json" }),
                        body: JSON.stringify({ title: editTaskTitle.trim() })
                      });
                      if (res.ok) {
                        setInfo((prev) => prev ? { ...prev, tasks: prev.tasks.map((task) => task.id === taskToEdit.id ? { ...task, title: editTaskTitle.trim() } : task) } : prev);
                        setTaskToEdit(null);
                      } else {
                        toast.error(await readApiError(res, "The task could not be updated"));
                      }
                    } catch (e) {
                      console.error(e);
                      toast.error("The task could not be updated");
                    }
                  }
                }}
                className="px-4 py-2 rounded-xl text-[13px] font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition-colors"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task Delete Modal */}
      {taskToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-[16px] font-black text-red-600 flex items-center gap-2">
                <Trash2 size={18} strokeWidth={2.5} />
                Delete Task
              </h3>
              <button onClick={() => setTaskToDelete(null)} className="text-gray-400 hover:text-gray-700 transition-colors">
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
            <div className="p-5">
              <p className="text-[14px] text-gray-700">
                Are you sure you want to delete <span className="font-bold">&ldquo;{taskToDelete.title}&rdquo;</span>?
              </p>
              <p className="text-[12px] text-gray-500 mt-2">
                This action cannot be undone.
              </p>
            </div>
            <div className="px-5 py-4 bg-gray-50 flex justify-end gap-2 border-t border-gray-100">
              <button
                onClick={() => setTaskToDelete(null)}
                className="px-4 py-2 rounded-xl text-[13px] font-bold text-gray-600 hover:bg-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  try {
                    const res = await fetch(`${API_URL}/tasks/${taskToDelete.id}`, {
                      method: "DELETE",
                      headers: getAuthHeaders()
                    });
                    if (res.ok) {
                      setInfo((prev) => prev ? { ...prev, tasks: prev.tasks.filter((task) => task.id !== taskToDelete.id) } : prev);
                      setTaskToDelete(null);
                    } else {
                      toast.error(await readApiError(res, "The task could not be deleted"));
                    }
                  } catch (e) {
                    console.error(e);
                    toast.error("The task could not be deleted");
                  }
                }}
                className="px-4 py-2 rounded-xl text-[13px] font-bold text-white bg-red-600 hover:bg-red-700 shadow-sm transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Task Modal */}
      {isAddTaskOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-[16px] font-black text-gray-900">Add Channel Task</h3>
              <button onClick={resetAddTaskModal} className="text-gray-400 hover:text-gray-700 transition-colors">
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div>
                <label className="block text-[12px] font-bold text-gray-700 mb-1.5">Task Title</label>
                <input
                  type="text"
                  placeholder="e.g. Prepare presentation slides"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-[13px] text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  autoFocus
                  onKeyDown={async (e) => {
                    if (e.key === "Enter" && newTaskTitle.trim() && !isCreatingTask) {
                      e.preventDefault();
                      handleCreateTask();
                    }
                  }}
                />
              </div>
              <div>
                <label className="block text-[12px] font-bold text-gray-700 mb-1.5">Priority</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['Low', 'Medium', 'High'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setNewTaskPriority(p)}
                      className={`py-1.5 rounded-lg text-[12px] font-bold transition-all border ${
                        newTaskPriority === p
                          ? p === 'High'
                            ? 'bg-rose-50 border-rose-300 text-rose-700'
                            : p === 'Medium'
                            ? 'bg-amber-50 border-amber-300 text-amber-700'
                            : 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`grid gap-3 ${isManagerOrAdmin ? "grid-cols-2" : "grid-cols-1"}`}>
                {isManagerOrAdmin && (
                  <div>
                    <label className="flex items-center gap-1.5 text-[12px] font-bold text-gray-700 mb-1.5">
                      <Users size={13} className="text-indigo-600" />
                      Assign to Team
                    </label>
                    <select
                      value={newTaskTeamId}
                      onChange={(e) => setNewTaskTeamId(e.target.value)}
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-[13px] font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    >
                      <option value="">No specific team</option>
                      {workspaceTeams.map((t) => (
                        <option key={t.id} value={String(t.id)}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[12px] font-bold text-gray-700 mb-1.5">Assignee</label>
                  <select
                    value={newTaskAssigneeId}
                    onChange={(e) => setNewTaskAssigneeId(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-[13px] font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="">Unassigned</option>
                    {assignableMembers.map((m) => (
                      <option key={m.id} value={String(m.id)}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="flex items-center gap-1.5 text-[12px] font-bold text-gray-700">
                    <AtSign size={13} className="text-indigo-600" />
                    Mention Teammates
                  </label>
                  <button
                    type="button"
                    onClick={() => setMentionPickerOpen((prev) => !prev)}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700"
                  >
                    {mentionPickerOpen ? "Done" : "+ Select people"}
                  </button>
                </div>

                {newTaskMentionIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {newTaskMentionIds.map((id) => {
                      const member = workspaceMembers.find((m) => m.id === id);
                      if (!member) return null;
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-bold"
                        >
                          @{member.name}
                          <button
                            type="button"
                            onClick={() => setNewTaskMentionIds((prev) => prev.filter((item) => item !== id))}
                            className="hover:text-indigo-900"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {mentionPickerOpen && (
                  <div className="mb-2 max-h-32 overflow-y-auto border border-gray-200 rounded-xl bg-gray-50 p-1.5 space-y-0.5">
                    {workspaceMembers.map((m) => {
                      const selected = newTaskMentionIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setNewTaskMentionIds((prev) =>
                              selected ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                            )
                          }
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left text-[12px] font-semibold transition ${
                            selected ? "bg-indigo-100 text-indigo-800" : "hover:bg-white text-gray-700"
                          }`}
                        >
                          <span className="truncate">{m.name}</span>
                          {selected && <Check size={13} />}
                        </button>
                      );
                    })}
                  </div>
                )}

                <input
                  type="text"
                  placeholder="Optional note for mentioned teammates..."
                  value={newTaskMentionNote}
                  onChange={(e) => setNewTaskMentionNote(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-[12px] text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>
            <div className="px-5 py-4 bg-gray-50 flex justify-end gap-2 border-t border-gray-100">
              <button
                onClick={resetAddTaskModal}
                className="px-4 py-2 rounded-xl text-[13px] font-bold text-gray-600 hover:bg-gray-100 transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={!newTaskTitle.trim() || isCreatingTask}
                onClick={handleCreateTask}
                className="px-4 py-2 rounded-xl text-[13px] font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition-colors flex items-center gap-1.5"
              >
                {isCreatingTask ? "Adding..." : "Add Task"}
              </button>
            </div>
          </div>
        </div>
      )}
      

      {!isDirectMessage && (
        <InviteModal
          isOpen={isInviteModalOpen}
          onClose={() => setIsInviteModalOpen(false)}
          channelId={channelId}
          channelName={channelLabel}
        />
      )}

      {/* Chat Wallpaper & Template Modal */}
      <ChatWallpaperModal
        isOpen={isWallpaperModalOpen}
        onClose={() => setIsWallpaperModalOpen(false)}
        channelId={channelId}
        channelName={info?.name || ""}
        currentBg={chatBg}
        currentTemplateId={activeTemplateId}
        onSelectWallpaper={handleSelectWallpaper}
        onResetDefault={handleResetDefaultWallpaper}
      />

      {/* Incoming Call Banner */}
      {incomingCallOffer && !isInCall && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-4 animate-in slide-in-from-top-4 border border-gray-700">
          <div className="w-10 h-10 bg-indigo-500 rounded-full flex items-center justify-center animate-pulse shadow-lg shadow-indigo-500/30">
            <PhoneCall size={20} />
          </div>
          <div>
            <h4 className="text-[14px] font-bold">Incoming Video Call</h4>
            <p className="text-[12px] text-gray-400">
              {incomingCallOffer.senderName
                ? `${incomingCallOffer.senderName} is inviting you to a call`
                : `Someone is calling in ${channelLabel || "this conversation"}`}
            </p>
          </div>
          <div className="flex gap-2 ml-4">
            <button
              onClick={() => setIsInCall(true)}
              className="bg-green-500 hover:bg-green-600 text-white px-4 py-1.5 rounded-xl text-[13px] font-bold transition-colors shadow-sm"
            >
              Accept
            </button>
            <button
              onClick={() => setIncomingCallOffer(null)}
              className="bg-gray-800 hover:bg-gray-700 text-gray-300 px-4 py-1.5 rounded-xl text-[13px] font-bold transition-colors"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {/* Video Call Overlay */}
      {isInCall && (
        <VideoCall
          socket={connectedSocket}
          channelId={channelId}
          channelName={channelLabel}
          currentUser={callUser}
          initialOffer={incomingCallOffer}
          channelMembers={callMembers}
          onClose={handleCloseCall}
        />
      )}

      <CardDetailModal
        taskId={openTaskDetailId}
        isOpen={openTaskDetailId !== null}
        onClose={() => setOpenTaskDetailId(null)}
        onTaskUpdated={() => {
          fetch(`${API_URL}/chat/info/${encodeURIComponent(channelId)}`, {
            headers: getAuthHeaders(),
          })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
              if (data) setInfo(data);
            })
            .catch(() => {});
        }}
        workspaceMembers={workspaceMembers}
      />
    </div>
  );
}

