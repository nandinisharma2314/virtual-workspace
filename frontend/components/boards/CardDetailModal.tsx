"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  X,
  CheckSquare,
  Plus,
  Trash2,
  MessageSquare,
  Check,
  Send,
  FileText,
  AtSign,
  Users,
} from "lucide-react";
import { API_URL, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { confirmDialog, toast } from "@/lib/toast";
import { TASK_STATUSES, normalizeTaskStatus, statusForListTitle, statusLabel } from "@/lib/tasks";
import { useWorkspace } from "@/lib/WorkspaceContext";

interface CardDetailModalProps {
  taskId: number | null;
  isOpen: boolean;
  onClose: () => void;
  onTaskUpdated?: () => void;
  workspaceMembers?: { id: number; name: string; avatar?: string | null; email: string }[];
  lists?: { id: number; title: string }[];
  showBoardLink?: boolean;
}

const ISSUE_TYPES = [
  { value: "task", label: "Task", color: "bg-blue-500", text: "text-blue-700" },
  { value: "story", label: "Story", color: "bg-emerald-500", text: "text-emerald-700" },
  { value: "bug", label: "Bug", color: "bg-rose-500", text: "text-rose-700" },
  { value: "epic", label: "Epic", color: "bg-purple-500", text: "text-purple-700" },
];

const STORY_POINTS = [1, 2, 3, 5, 8, 13, 21];

type TaskChecklist = { id: number; title: string; items: { id: number; title: string; isCompleted: boolean }[] };
type TaskComment = { id: number; userName?: string | null; content: string; createdAt: string };
type TaskActivity = { id: number; action: string; details?: Record<string, unknown> | null; userName?: string | null; createdAt: string };
type TaskModalMember = { id: number; name: string; avatar?: string | null; email: string };
type WorkspaceTeamOption = {
  id: number;
  name: string;
  leadId?: number | null;
  members?: { userId?: number }[];
};

function isWorkspaceMember(value: unknown): value is { userId: number; name: string; email: string; avatar?: string | null } {
  return typeof value === "object" && value !== null &&
    "userId" in value && Number.isInteger(value.userId) &&
    "name" in value && typeof value.name === "string" &&
    "email" in value && typeof value.email === "string" &&
    (!("avatar" in value) || value.avatar === null || typeof value.avatar === "string");
}

function describeActivity(activity: TaskActivity) {
  const details = activity.details || {};
  switch (activity.action) {
    case "created":
      return "created this card";
    case "status_changed":
      return `changed the status from ${statusLabel(details.from)} to ${statusLabel(details.to)}`;
    case "assigned":
      return details.to ? "changed the assignee" : "removed the assignee";
    case "team_assigned":
      return details.to ? "assigned this card to a team" : "removed team assignment";
    case "moved_list":
      return `moved this card to ${details.targetListTitle || "another column"}`;
    case "commented":
      return "commented";
    default:
      return activity.action.replace(/_/g, " ");
  }
}

const COVER_COLORS = [
  "bg-blue-600",
  "bg-emerald-600",
  "bg-amber-500",
  "bg-rose-500",
  "bg-purple-600",
  "bg-indigo-600",
  "bg-slate-700",
];

export default function CardDetailModal(props: CardDetailModalProps) {
  if (!props.isOpen || !props.taskId) return null;
  return <OpenCardDetailModal key={props.taskId} {...props} />;
}

function OpenCardDetailModal({
  taskId,
  isOpen,
  onClose,
  onTaskUpdated,
  workspaceMembers = [],
  lists = [],
  showBoardLink = false,
}: CardDetailModalProps) {
  const { can, currentWorkspace } = useWorkspace();
  const currentUserId = decodeToken(getAuthToken())?.sub ?? null;
  const isManagerOrAdmin = can("teams:manage");
  const [task, setTask] = useState<{
    title: string;
    description?: string | null;
    boardId?: number | null;
    boardListId?: number | null;
    creatorId?: number;
    assigneeId?: number | null;
    teamId?: number | null;
    teamName?: string | null;
    isCommon?: boolean;
    creatorIsManagerOrAdmin?: boolean;
  } | null>(null);
  // Mirrors the backend's getEditableTask rule for checklist edits.
  const canEditTask = Boolean(
    task &&
      (can("tasks:edit_all") ||
        (task.assigneeId === currentUserId && can("tasks:edit_assigned")) ||
        (task.creatorId === currentUserId && can("tasks:create"))),
  );
  const [loading, setLoading] = useState(true);
  const [loadedWorkspaceMembers, setLoadedWorkspaceMembers] = useState<TaskModalMember[]>([]);
  const [loadedMembersWorkspaceId, setLoadedMembersWorkspaceId] = useState<number | null>(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [membersAttempt, setMembersAttempt] = useState(0);
  const [workspaceTeams, setWorkspaceTeams] = useState<WorkspaceTeamOption[]>([]);
  const [ledTeamMemberIds, setLedTeamMemberIds] = useState<number[]>([]);
  const [loadedTeamsKey, setLoadedTeamsKey] = useState<string | null>(null);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const commentInputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Form states
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState("todo");
  const [priority, setPriority] = useState("medium");
  const [issueType, setIssueType] = useState("task");
  const [storyPoints, setStoryPoints] = useState<number | null>(null);
  const [coverColor, setCoverColor] = useState<string | null>(null);
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [teamId, setTeamId] = useState<number | null>(null);
  const [isCommon, setIsCommon] = useState(false);
  const [dueDate, setDueDate] = useState<string>("");
  const [mentionedUserIds, setMentionedUserIds] = useState<number[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Checklists and comments
  const [checklists, setChecklists] = useState<TaskChecklist[]>([]);
  const [newChecklistTitle, setNewChecklistTitle] = useState("");
  const [addingChecklist, setAddingChecklist] = useState(false);
  const [newItemText, setNewItemText] = useState<Record<number, string>>({});

  const [comments, setComments] = useState<TaskComment[]>([]);
  const [newComment, setNewComment] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);
  const [activities, setActivities] = useState<TaskActivity[]>([]);
  const availableWorkspaceMembers: TaskModalMember[] = workspaceMembers.length > 0
    ? workspaceMembers
    : loadedMembersWorkspaceId === currentWorkspace?.id ? loadedWorkspaceMembers : [];

  useEffect(() => {
    const workspaceId = currentWorkspace?.id;
    if (!isOpen || !workspaceId || workspaceMembers.length > 0) return;
    const controller = new AbortController();
    const loadWorkspaceMembers = async () => {
      setMembersLoading(true);
      setMembersError(null);
      try {
        const response = await fetch(`${API_URL}/workspaces/${workspaceId}/members`, {
          headers: getAuthHeaders(),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(await readApiError(response, "Workspace members could not be loaded."));
        const data: unknown = await response.json();
        if (!Array.isArray(data) || !data.every(isWorkspaceMember)) {
          throw new Error("Workspace members could not be loaded because the response was invalid.");
        }
        if (!controller.signal.aborted) {
          setLoadedMembersWorkspaceId(workspaceId);
          setLoadedWorkspaceMembers(data.map((member) => ({
            id: member.userId,
            name: member.name,
            email: member.email,
            avatar: member.avatar,
          })));
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setLoadedWorkspaceMembers([]);
          setMembersError(error instanceof Error ? error.message : "Workspace members could not be loaded.");
        }
      } finally {
        if (!controller.signal.aborted) setMembersLoading(false);
      }
    };
    void loadWorkspaceMembers();
    return () => controller.abort();
  }, [isOpen, currentWorkspace?.id, workspaceMembers.length, membersAttempt]);

  const expectedTeamsKey =
    isOpen && currentWorkspace?.id
      ? `${currentWorkspace.id}:${currentUserId ?? "anon"}`
      : null;

  useEffect(() => {
    if (!expectedTeamsKey) return;
    const controller = new AbortController();
    const loadWorkspaceTeams = async () => {
      setTeamsLoading(true);
      try {
        const res = await fetch(`${API_URL}/teams`, {
          headers: getAuthHeaders(),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error("Failed to load teams");
        const teams: unknown = await res.json();
        if (!Array.isArray(teams)) return;
        const parsedTeams = teams.filter(
          (t): t is WorkspaceTeamOption =>
            Boolean(t && typeof t === "object" && "id" in t && "name" in t),
        );
        const memberIds = new Set<number>();
        if (currentUserId) {
          for (const team of parsedTeams) {
            if (team.leadId === currentUserId && Array.isArray(team.members)) {
              for (const member of team.members) {
                if (typeof member?.userId === "number") {
                  memberIds.add(member.userId);
                }
              }
            }
          }
        }
        if (!controller.signal.aborted) {
          setLoadedTeamsKey(expectedTeamsKey);
          setWorkspaceTeams(parsedTeams);
          setLedTeamMemberIds(Array.from(memberIds));
        }
      } catch {
        if (!controller.signal.aborted) {
          setLoadedTeamsKey(expectedTeamsKey);
          setWorkspaceTeams([]);
          setLedTeamMemberIds([]);
        }
      } finally {
        if (!controller.signal.aborted) setTeamsLoading(false);
      }
    };
    void loadWorkspaceTeams();
    return () => controller.abort();
  }, [expectedTeamsKey, currentUserId]);

  const fetchTaskDetails = () => {
    setRefreshTick((t) => t + 1);
  };

  useEffect(() => {
    if (!isOpen || !taskId) return;
    const controller = new AbortController();
    fetch(`${API_URL}/tasks/${taskId}/full`, {
      headers: getAuthHeaders(),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.ok && !controller.signal.aborted) {
          const data = await res.json();
          setTask(data);
          setTitle(data.title || "");
          setDescription(data.description || "");
          setStatus(normalizeTaskStatus(data.status));
          setPriority(data.priority || "medium");
          setIssueType(data.issueType || "task");
          setStoryPoints(data.storyPoints || null);
          setCoverColor(data.coverColor || null);
          setAssigneeId(data.assigneeId || null);
          setTeamId(data.teamId || null);
          setIsCommon(Boolean(data.isCommon));
          setDueDate(data.dueDate ? new Date(data.dueDate).toISOString().split("T")[0] : "");
          setChecklists(data.checklists || []);
          setComments(data.comments || []);
          setActivities(data.activities || []);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          console.error("Failed to load task details:", e);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [isOpen, taskId, refreshTick]);

  useEffect(() => {
    if (isOpen && taskId) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      titleInputRef.current?.focus();
    }
    return () => {
      const opener = openerRef.current?.isConnected
        ? openerRef.current
        : document.querySelector<HTMLElement>(`[data-task-card-id="${taskId}"]`);
      opener?.focus();
      openerRef.current = null;
    };
  }, [isOpen, taskId]);

  if (!isOpen || !taskId) return null;

  /** Saves fields; on failure the server's values are reloaded so the form never shows unsaved data. */
  const handleSaveField = async (fieldsToUpdate: Record<string, unknown>) => {
    try {
      const res = await fetch(`${API_URL}/tasks/${taskId}`, {
        method: "PATCH",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(fieldsToUpdate),
      });
      if (res.ok) {
        onTaskUpdated?.();
        fetchTaskDetails();
      } else {
        toast.error(await readApiError(res, "The change could not be saved"));
        fetchTaskDetails();
      }
    } catch (e) {
      console.error("Failed to update task:", e);
      toast.error("The change could not be saved");
      fetchTaskDetails();
    }
  };

  /** Checklist and comment calls: report failures and resync with the server. */
  const runTaskRequest = async (url: string, init: RequestInit, failure: string) => {
    try {
      const res = await fetch(url, init);
      if (!res.ok) {
        toast.error(await readApiError(res, failure));
        fetchTaskDetails();
        return null;
      }
      return res;
    } catch {
      toast.error(failure);
      fetchTaskDetails();
      return null;
    }
  };

  const handleAddChecklist = async () => {
    if (!newChecklistTitle.trim()) return;
    const res = await runTaskRequest(
      `${API_URL}/tasks/${taskId}/checklists`,
      {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ title: newChecklistTitle.trim() }),
      },
      "The checklist could not be added",
    );
    if (res) {
      const cl = await res.json();
      setChecklists((prev) => [...prev, cl]);
      setNewChecklistTitle("");
      setAddingChecklist(false);
      onTaskUpdated?.();
    }
  };

  const handleAddChecklistItem = async (clId: number) => {
    const text = newItemText[clId];
    if (!text || !text.trim()) return;
    const res = await runTaskRequest(
      `${API_URL}/tasks/${taskId}/checklists/${clId}/items`,
      {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ title: text.trim() }),
      },
      "The item could not be added",
    );
    if (res) {
      const item = await res.json();
      setChecklists((prev) =>
        prev.map((cl) => (cl.id === clId ? { ...cl, items: [...(cl.items || []), item] } : cl))
      );
      setNewItemText((prev) => ({ ...prev, [clId]: "" }));
      onTaskUpdated?.();
    }
  };

  const handleToggleItem = async (clId: number, itemId: number, currentCompleted: boolean) => {
    try {
      const nextCompleted = !currentCompleted;
      setChecklists((prev) =>
        prev.map((cl) =>
          cl.id === clId
            ? {
                ...cl,
                items: cl.items.map((i) =>
                  i.id === itemId ? { ...i, isCompleted: nextCompleted } : i
                ),
              }
            : cl
        )
      );

      const res = await runTaskRequest(
        `${API_URL}/tasks/${taskId}/checklists/${clId}/items/${itemId}`,
        {
          method: "PATCH",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ isCompleted: nextCompleted }),
        },
        "The item could not be updated",
      );
      if (res) onTaskUpdated?.();
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteItem = async (clId: number, itemId: number) => {
    try {
      setChecklists((prev) =>
        prev.map((cl) =>
          cl.id === clId
            ? { ...cl, items: cl.items.filter((i) => i.id !== itemId) }
            : cl
        )
      );
      const res = await runTaskRequest(
        `${API_URL}/tasks/${taskId}/checklists/${clId}/items/${itemId}`,
        { method: "DELETE", headers: getAuthHeaders() },
        "The item could not be deleted",
      );
      if (res) onTaskUpdated?.();
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteChecklist = async (clId: number) => {
    try {
      setChecklists((prev) => prev.filter((cl) => cl.id !== clId));
      const res = await runTaskRequest(
        `${API_URL}/tasks/${taskId}/checklists/${clId}`,
        { method: "DELETE", headers: getAuthHeaders() },
        "The checklist could not be deleted",
      );
      if (res) onTaskUpdated?.();
    } catch (e) {
      console.error(e);
    }
  };

  const handleCommentInputChange = (val: string) => {
    setNewComment(val);
    const match = /(?:^|\s)@([^\s@]{0,40})$/.exec(val);
    setMentionQuery(match ? match[1] : null);
  };

  const handleInsertMention = (member: TaskModalMember) => {
    setNewComment((prev) => {
      if (/(?:^|\s)@([^\s@]{0,40})$/.test(prev)) {
        return prev.replace(/(^|\s)@([^\s@]{0,40})$/, `$1@${member.name} `);
      }
      const sep = prev && !prev.endsWith(" ") ? " " : "";
      return `${prev}${sep}@${member.name} `;
    });
    setMentionedUserIds((prev) => (prev.includes(member.id) ? prev : [...prev, member.id]));
    setMentionQuery(null);
    queueMicrotask(() => commentInputRef.current?.focus());
  };

  const mentionMatches =
    mentionQuery !== null && availableWorkspaceMembers.length > 0
      ? availableWorkspaceMembers
          .filter((m) => {
            const q = mentionQuery.trim().toLowerCase();
            return (
              m.id !== currentUserId &&
              (!q ||
                m.name.toLowerCase().includes(q) ||
                m.email.toLowerCase().includes(q))
            );
          })
          .slice(0, 6)
      : [];

  const renderCommentText = (text: string) => {
    const names = availableWorkspaceMembers
      .map((m) => m.name.trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    if (names.length === 0) return text;
    const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const regex = new RegExp(`(@(?:${escaped.join("|")}))`, "gi");
    const parts = text.split(regex);
    return parts.map((part, idx) =>
      part.startsWith("@") ? (
        <span
          key={idx}
          className="inline-block rounded-md bg-indigo-50 px-1.5 py-0.2 font-semibold text-indigo-700"
        >
          {part}
        </span>
      ) : (
        <React.Fragment key={idx}>{part}</React.Fragment>
      ),
    );
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;
    setSubmittingComment(true);
    try {
      const lower = newComment.toLowerCase();
      const activeMentionIds = mentionedUserIds.filter((id) => {
        const m = availableWorkspaceMembers.find((mem) => mem.id === id);
        return m && lower.includes(`@${m.name.trim().toLowerCase()}`);
      });
      const res = await runTaskRequest(
        `${API_URL}/tasks/${taskId}/comments`,
        {
          method: "POST",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            content: newComment.trim(),
            mentionedUserIds: activeMentionIds.length > 0 ? activeMentionIds : undefined,
          }),
        },
        "The comment could not be posted",
      );
      if (res) {
        setNewComment("");
        setMentionedUserIds([]);
        setMentionQuery(null);
        onTaskUpdated?.();
        fetchTaskDetails();
      }
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteTask = () => {
    if (!taskId || !task) return;
    confirmDialog({
      title: "Delete task",
      message: `“${task.title}” and its task history will be permanently deleted.`,
      variant: "danger",
      confirmText: "Delete task",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/tasks/${taskId}`, { method: "DELETE", headers: getAuthHeaders() });
          if (!res.ok) {
            toast.error(await readApiError(res, "The task could not be deleted"));
            return;
          }
          toast.success("Task deleted");
          onTaskUpdated?.();
          onClose();
        } catch {
          toast.error("The task could not be deleted");
        }
      },
    });
  };

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((control) => control.getClientRects().length > 0);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
      <div role="dialog" aria-modal="true" aria-label={task ? `Task details: ${task.title}` : "Task details"} tabIndex={-1} onKeyDown={handleDialogKeyDown} className="w-full max-w-4xl max-h-[92vh] flex flex-col bg-white rounded-3xl shadow-2xl overflow-hidden border border-gray-100">
        {/* Cover Banner */}
        {coverColor && <div className={`h-16 w-full ${coverColor} shrink-0 transition-colors duration-300`} />}

        {/* Modal Header */}
        <div className="flex items-center justify-between px-7 py-4 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-3">
            <span
              className={`px-2.5 py-1 text-xs font-bold rounded-lg uppercase tracking-wider text-white ${
                ISSUE_TYPES.find((t) => t.value === issueType)?.color || "bg-blue-500"
              }`}
            >
              {issueType}
            </span>
            <span className="text-xs text-gray-400 font-medium">#{taskId}</span>
            {showBoardLink && task?.boardId && (can("boards:read_all") || can("boards:read_assigned")) && (
              <Link href={`/boards?id=${task.boardId}`} className="text-xs font-semibold text-indigo-700 hover:underline">Open board</Link>
            )}
            {(can("tasks:delete") || task?.creatorId === currentUserId) && (
              <button type="button" onClick={handleDeleteTask} className="text-xs font-bold text-rose-600 hover:text-rose-800" aria-label="Delete task">
                Delete task
              </button>
            )}
          </div>

          <button
            type="button"
            aria-label="Close task details"
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-full transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {loading && !task && (
          <div className="px-7 py-10 text-center text-sm font-semibold text-gray-400">Loading card…</div>
        )}

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto px-7 py-6 grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left Column: Details, Checklists, Comments */}
          <div className="lg:col-span-2 space-y-7">
            {/* Title */}
            <div>
              <input
                ref={titleInputRef}
                type="text"
                aria-label="Task title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => {
                  const trimmed = title.trim();
                  if (!trimmed) {
                    toast.error("A card needs a title");
                    setTitle(task?.title || "");
                    return;
                  }
                  if (trimmed !== task?.title) handleSaveField({ title: trimmed });
                }}
                className="w-full text-xl font-bold text-gray-900 border-none hover:bg-gray-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 rounded-xl px-3 py-1.5 transition-all outline-none"
                placeholder="Card title..."
              />
            </div>

            {/* Description */}
            <div className="space-y-2">
              <label htmlFor="task-detail-description" className="text-xs font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
                <FileText size={14} /> Description
              </label>
              <textarea
                id="task-detail-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onBlur={() => {
                  if (description !== (task?.description || "")) handleSaveField({ description });
                }}
                rows={3}
                placeholder="Add more detailed notes or requirements..."
                className="w-full text-sm text-gray-700 bg-gray-50 hover:bg-gray-100/70 focus:bg-white focus:ring-2 focus:ring-indigo-500 rounded-2xl p-4 border border-transparent focus:border-indigo-400 outline-none transition-all resize-y"
              />
            </div>

            {/* Checklists Section */}
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
                  <CheckSquare size={14} /> Checklists
                </label>
                {!addingChecklist && (
                  <button
                    onClick={() => setAddingChecklist(true)}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                  >
                    <Plus size={14} /> Add Checklist
                  </button>
                )}
              </div>

              {addingChecklist && (
                <div className="p-3 bg-gray-50 rounded-2xl border border-gray-200/80 space-y-3">
                  <input
                    type="text"
                    aria-label="Checklist title"
                    value={newChecklistTitle}
                    onChange={(e) => setNewChecklistTitle(e.target.value)}
                    placeholder="Checklist title (e.g. Acceptance Criteria)"
                    className="w-full text-sm px-3 py-2 bg-white rounded-xl border border-gray-200 outline-none focus:ring-2 focus:ring-indigo-500"
                    autoFocus
                  />
                  <div className="flex gap-2">
                      <button
                        type="button"
                      onClick={handleAddChecklist}
                      className="px-4 py-1.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition"
                    >
                      Create Checklist
                    </button>
                    <button
                        type="button"
                      onClick={() => setAddingChecklist(false)}
                      className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {checklists.map((cl) => {
                const total = cl.items?.length || 0;
                const completed = cl.items?.filter((i) => i.isCompleted).length || 0;
                const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

                return (
                  <div key={cl.id} className="p-4 bg-gray-50/70 rounded-2xl border border-gray-100 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-gray-800">{cl.title}</span>
                      {canEditTask && (
                        <button
                          type="button"
                          aria-label={`Delete checklist ${cl.title}`}
                          onClick={() => handleDeleteChecklist(cl.id)}
                          className="text-gray-400 hover:text-rose-500 transition p-1"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-semibold text-gray-500">
                        <span>{percent}% Completed</span>
                        <span>
                          {completed}/{total}
                        </span>
                      </div>
                      <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>

                    {/* Checklist Items */}
                    <div className="space-y-1.5 pt-1">
                      {cl.items?.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between group p-2 hover:bg-white rounded-xl transition"
                        >
                          <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                            aria-label={item.title}
                              checked={item.isCompleted}
                              disabled={!canEditTask}
                              onChange={() => handleToggleItem(cl.id, item.id, item.isCompleted)}
                              className="h-4 w-4 rounded text-indigo-600 focus:ring-indigo-500 border-gray-300 cursor-pointer"
                            />
                            <span
                              className={`text-sm truncate ${
                                item.isCompleted ? "line-through text-gray-400" : "text-gray-700"
                              }`}
                            >
                              {item.title}
                            </span>
                          </label>
                          {canEditTask && (
                            <button
                              type="button"
                              aria-label={`Delete checklist item ${item.title}`}
                              onClick={() => handleDeleteItem(cl.id, item.id)}
                              className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-rose-500 p-1 transition"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Add Item Input */}
                    {canEditTask && (
                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        aria-label={`New item for ${cl.title}`}
                        value={newItemText[cl.id] || ""}
                        onChange={(e) =>
                          setNewItemText((prev) => ({ ...prev, [cl.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleAddChecklistItem(cl.id);
                        }}
                        placeholder="Add an item..."
                        className="flex-1 text-xs px-3 py-2 bg-white rounded-xl border border-gray-200 outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <button
                        type="button"
                        aria-label={`Add item to ${cl.title}`}
                        onClick={() => handleAddChecklistItem(cl.id)}
                        className="px-3 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 text-xs font-bold rounded-xl transition"
                      >
                        Add
                      </button>
                    </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Comments & Activity Section */}
            <div className="space-y-4 pt-4 border-t border-gray-100">
              <label className="text-xs font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
                <MessageSquare size={14} /> Comments & Activity
              </label>

              {/* Add Comment Input with @Mention picker */}
              <div className="relative">
                <form onSubmit={handleAddComment} className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      ref={commentInputRef}
                      type="text"
                      aria-label="Write a comment"
                      value={newComment}
                      onChange={(e) => handleCommentInputChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape" && mentionQuery !== null) {
                          setMentionQuery(null);
                        }
                      }}
                      placeholder="Write a comment or type @ to mention someone..."
                      className="w-full text-sm px-4 py-2.5 pr-10 bg-gray-50 border border-gray-200 rounded-2xl outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition"
                    />
                    <button
                      type="button"
                      onClick={() => setMentionQuery((q) => (q === null ? "" : null))}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 transition"
                      title="Mention a teammate"
                      aria-label="Mention a teammate"
                    >
                      <AtSign size={15} />
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={submittingComment || !newComment.trim()}
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs rounded-2xl flex items-center gap-1.5 shadow-md transition"
                  >
                    <Send size={14} /> Post
                  </button>
                </form>

                {mentionMatches.length > 0 && (
                  <div className="absolute left-0 right-20 bottom-full mb-1.5 z-30 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-xl">
                    <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      Mention teammate
                    </p>
                    <div className="max-h-44 overflow-y-auto divide-y divide-gray-50">
                      {mentionMatches.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleInsertMention(m)}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-indigo-50/70 transition"
                        >
                          <span className="text-xs font-bold text-gray-900 truncate">{m.name}</span>
                          <span className="text-[11px] text-gray-400 truncate">{m.email}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {activities.length > 0 && (
                <ul className="space-y-1.5 border-l-2 border-gray-100 pl-3">
                  {activities.map((a) => (
                    <li key={a.id} className="text-[11.5px] text-gray-500">
                      <span className="font-semibold text-gray-700">{a.userName || "Someone"}</span>{" "}
                      {describeActivity(a)}
                      <span className="text-gray-400">
                        {" · "}
                        {new Date(a.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Comments List */}
              <div className="space-y-3 pt-2">
                {comments.map((c) => (
                  <div key={c.id} className="flex gap-3 p-3 bg-gray-50/60 rounded-2xl border border-gray-100">
                    <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center text-xs shrink-0">
                      {c.userName?.slice(0, 2).toUpperCase() || "U"}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-900">{c.userName}</span>
                        <span className="text-[10px] text-gray-400">
                          {new Date(c.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                        </span>
                      </div>
                      <p className="text-xs text-gray-700 mt-1 whitespace-pre-wrap">{renderCommentText(c.content)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Properties Sidebar */}
          <div className="space-y-6 bg-gray-50/50 p-5 rounded-2xl border border-gray-100">
            {/* Status */}
            <div className="space-y-1.5">
              <label htmlFor="task-detail-status" className="text-xs font-bold text-gray-400 uppercase tracking-wider">Status</label>
              <select
                id="task-detail-status"
                value={status}
                onChange={(e) => {
                  const next = e.target.value;
                  setStatus(next);
                  // On a board, the card moves to the column for that status (if there is one).
                  const column = task?.boardId ? lists.find((l) => statusForListTitle(l.title) === next) : undefined;
                  handleSaveField(
                    column && column.id !== task?.boardListId ? { status: next, boardListId: column.id } : { status: next },
                  );
                }}
                className="w-full text-xs font-semibold px-3 py-2 bg-white rounded-xl border border-gray-200 text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {TASK_STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>

            {/* Issue Type */}
            <div className="space-y-1.5">
              <label htmlFor="task-detail-issue-type" className="text-xs font-bold text-gray-400 uppercase tracking-wider">Issue Type</label>
              <select
                id="task-detail-issue-type"
                value={issueType}
                onChange={(e) => {
                  setIssueType(e.target.value);
                  handleSaveField({ issueType: e.target.value });
                }}
                className="w-full text-xs font-semibold px-3 py-2 bg-white rounded-xl border border-gray-200 text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {ISSUE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Story Points */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Story Points</label>
              <div className="flex flex-wrap gap-1.5">
                {STORY_POINTS.map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() => {
                      const nextPts = storyPoints === pts ? null : pts;
                      setStoryPoints(nextPts);
                      handleSaveField({ storyPoints: nextPts });
                    }}
                    className={`px-3 py-1 text-xs font-bold rounded-lg border transition ${
                      storyPoints === pts
                        ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                        : "bg-white text-gray-600 border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    {pts}
                  </button>
                ))}
              </div>
            </div>

            {/* Assigned Team */}
            <div className="space-y-1.5">
              <label htmlFor="task-detail-team" className="text-xs font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
                <Users size={12} /> Assigned Team
              </label>
              {isManagerOrAdmin ? (
                <select
                  id="task-detail-team"
                  value={teamId || ""}
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : null;
                    setTeamId(val);
                    handleSaveField({ teamId: val });
                  }}
                  disabled={Boolean(expectedTeamsKey && teamsLoading)}
                  className="w-full text-xs font-semibold px-3 py-2 bg-white rounded-xl border border-gray-200 text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">No team assigned</option>
                  {workspaceTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="w-full text-xs font-semibold px-3 py-2 bg-white rounded-xl border border-gray-200 text-gray-700">
                  {teamId
                    ? workspaceTeams.find((t) => t.id === teamId)?.name ||
                      task?.teamName ||
                      `Team #${teamId}`
                    : "No team assigned"}
                </div>
              )}
            </div>

            {/* Assignee */}
            {(() => {
              const canAssignAnyMember = Boolean(
                isCommon ||
                  (task?.creatorIsManagerOrAdmin &&
                    (task?.assigneeId === null ||
                      task?.assigneeId === undefined ||
                      task?.assigneeId === currentUserId))
              );
              const effectiveLedTeamMemberIds =
                expectedTeamsKey && loadedTeamsKey === expectedTeamsKey
                  ? ledTeamMemberIds
                  : [];
              const isTeamLeadViewer =
                !isManagerOrAdmin && effectiveLedTeamMemberIds.length > 0;
              const allowedIds = new Set<number>(effectiveLedTeamMemberIds);
              if (currentUserId) allowedIds.add(currentUserId);
              if (assigneeId) allowedIds.add(assigneeId);
              const selectableAssigneeMembers =
                !isTeamLeadViewer || canAssignAnyMember
                  ? availableWorkspaceMembers
                  : availableWorkspaceMembers.filter((m) => allowedIds.has(m.id));
              return (
                <div className="space-y-1.5">
                  <label htmlFor="task-detail-assignee" className="text-xs font-bold text-gray-400 uppercase tracking-wider">Assignee</label>
                  <select
                    id="task-detail-assignee"
                    value={assigneeId || ""}
                    onChange={(e) => {
                      const val = e.target.value ? Number(e.target.value) : null;
                      setAssigneeId(val);
                      handleSaveField({ assigneeId: val });
                    }}
                    className="w-full text-xs font-semibold px-3 py-2 bg-white rounded-xl border border-gray-200 text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
                    disabled={
                      membersLoading ||
                      Boolean(expectedTeamsKey && teamsLoading) ||
                      Boolean(membersError)
                    }
                  >
                    <option value="">Unassigned</option>
                    {selectableAssigneeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  {isTeamLeadViewer && (
                    <p className="text-[11px] text-gray-500">
                      {canAssignAnyMember
                        ? "Common manager task: you can assign this to any workspace member."
                        : "You lead a team, so you can assign this task only to yourself or members of teams you lead."}
                    </p>
                  )}
                  {isManagerOrAdmin ? (
                    <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
                      <input
                        id="task-detail-is-common"
                        type="checkbox"
                        checked={isCommon}
                        onChange={(e) => {
                          const nextVal = e.target.checked;
                          setIsCommon(nextVal);
                          handleSaveField({ isCommon: nextVal });
                        }}
                        className="mt-0.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="text-[11px] font-medium text-gray-600">
                        Common task (team leads can assign to any member)
                      </span>
                    </label>
                  ) : (
                    isCommon && (
                      <p className="text-[11px] font-medium text-indigo-600">
                        Common task
                      </p>
                    )
                  )}
                  {membersLoading && <p role="status" className="text-xs text-gray-500">Loading workspace members…</p>}
                  {membersError && (
                    <div role="alert" className="flex items-center justify-between gap-2 text-xs text-rose-700">
                      <span>{membersError}</span>
                      <button type="button" className="font-bold underline" onClick={() => setMembersAttempt((attempt) => attempt + 1)}>Retry</button>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Priority */}
            <div className="space-y-1.5">
              <label htmlFor="task-detail-priority" className="text-xs font-bold text-gray-400 uppercase tracking-wider">Priority</label>
              <select
                id="task-detail-priority"
                value={priority}
                onChange={(e) => {
                  setPriority(e.target.value);
                  handleSaveField({ priority: e.target.value });
                }}
                className="w-full text-xs font-semibold px-3 py-2 bg-white rounded-xl border border-gray-200 text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            {/* Due Date */}
            <div className="space-y-1.5">
              <label htmlFor="task-detail-due-date" className="text-xs font-bold text-gray-400 uppercase tracking-wider">Due Date</label>
              <input
                id="task-detail-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  handleSaveField({ dueDate: e.target.value || null });
                }}
                className="w-full text-xs font-semibold px-3 py-2 bg-white rounded-xl border border-gray-200 text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            {/* Card Cover Color */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Card Cover</label>
              <div className="flex flex-wrap gap-2">
                {COVER_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`Set ${color.replace("bg-", "").replace(/-\d+$/, "")} cover`}
                    onClick={() => {
                      const nextColor = coverColor === color ? null : color;
                      setCoverColor(nextColor);
                      handleSaveField({ coverColor: nextColor });
                    }}
                    className={`w-6 h-6 rounded-full ${color} transition transform hover:scale-110 flex items-center justify-center text-white ${
                      coverColor === color ? "ring-2 ring-offset-2 ring-indigo-500" : ""
                    }`}
                  >
                    {coverColor === color && <Check size={12} />}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
