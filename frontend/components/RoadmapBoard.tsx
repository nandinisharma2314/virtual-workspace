"use client";

import { useState, useEffect, useId, useRef } from "react";
import {
  MessageSquare,
  Plus,
  Filter,
  LayoutGrid,
  List,
  Milestone,
  GanttChartSquare,
  X,
  Trash2,
  CheckSquare,
  Users,
  AtSign,
  Check,
} from "lucide-react";
import { API_URL, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";
import { useDashboardRoadmap } from "@/lib/useDashboardRoadmap";
import { readDashboardPreference, writeDashboardPreference } from "@/lib/dashboardPreferences";
import type { DashboardRoadmapColumn, DashboardScope } from "@/lib/dashboardTypes";
import type { BoardList, BoardRecord } from "@/lib/boardTypes";
import { statusForListTitle } from "@/lib/tasks";
import { motion, AnimatePresence } from "framer-motion";
import dynamic from "next/dynamic";
import CardDetailModal from "./boards/CardDetailModal";

const GanttChartView = dynamic(() => import("./boards/GanttChartView"));

const tabs = [
  { key: "board", label: "Board", icon: LayoutGrid },
  { key: "list", label: "List", icon: List },
  { key: "timeline", label: "Timeline", icon: Milestone },
  { key: "gantt", label: "Gantt", icon: GanttChartSquare },
];

export default function RoadmapBoard({
  board,
  roadmap,
  roadmapWorkspaceId,
  roadmapScope,
  compactRoadmap = false,
  preferenceKey,
  onOpenTask,
  boardTitle = "Kanban Board",
  bgGradient,
  onBoardUpdated,
}: {
  board?: BoardRecord | null;
  roadmap?: DashboardRoadmapColumn[];
  roadmapWorkspaceId?: string;
  roadmapScope?: DashboardScope;
  compactRoadmap?: boolean;
  preferenceKey?: string;
  onOpenTask?: (id: number) => void;
  boardTitle?: string;
  bgGradient?: string;
  onBoardUpdated?: () => void;
}) {
  const { currentWorkspace, can } = useWorkspace();
  // Without a real board (e.g. the dashboard's roadmap preview) the board is read-only.
  const isInteractive = Boolean(board?.id);
  const canOpenTask = isInteractive || Boolean(onOpenTask);
  const roleLower = (currentWorkspace?.currentMember?.roleName ?? "").toLowerCase();
  const isManagerOrAdmin = Boolean(currentWorkspace?.isOwner) || roleLower === "admin" || roleLower === "manager";
  const isTeamLead = !isManagerOrAdmin && (roleLower === "team lead" || roleLower === "team_lead" || roleLower === "supervisor");
  const currentUserId = decodeToken(getAuthToken())?.sub ?? null;
  const canEditBoard = isInteractive && can("boards:edit");
  const canCreateTask = isInteractive && can("tasks:create");
  const canMoveCards = isInteractive && (can("boards:edit") || can("tasks:edit_all") || can("tasks:edit_assigned"));

  const filterButtonId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const columnsViewport = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState(() => {
    const savedTab = preferenceKey && readDashboardPreference(`${preferenceKey}:roadmap-view`);
    return tabs.find(({ key }) => key === savedTab)?.key ?? "board";
  });
  const [filterQuery, setFilterQuery] = useState(() =>
    preferenceKey ? readDashboardPreference(`${preferenceKey}:roadmap-filter`) ?? "" : "",
  );
  const selectTab = (value: string) => {
    setTab(value);
    if (preferenceKey) writeDashboardPreference(`${preferenceKey}:roadmap-view`, value);
  };
  const changeFilter = (value: string) => {
    setFilterQuery(value);
    if (preferenceKey) writeDashboardPreference(`${preferenceKey}:roadmap-filter`, value);
  };
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const closeFilter = () => {
    setIsFilterOpen(false);
    document.getElementById(filterButtonId)?.focus();
  };

  // New list creation
  const [isAddingList, setIsAddingList] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");
  const [isCreatingList, setIsCreatingList] = useState(false);
  const addListTrigger = useRef<HTMLButtonElement>(null);

  // New task creation inside column
  const [addingTaskColId, setAddingTaskColId] = useState<number | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskTeamId, setNewTaskTeamId] = useState("");
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState("");
  const [newTaskMentionIds, setNewTaskMentionIds] = useState<number[]>([]);
  const [cardMentionOpen, setCardMentionOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Card detail modal
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [isCardModalOpen, setIsCardModalOpen] = useState(false);

  // Drag and drop state
  const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);

  // Workspace members & teams for assignment / mentions
  const [workspaceMembers, setWorkspaceMembers] = useState<{ id: number; name: string; email: string; avatar?: string | null }[]>([]);
  const [workspaceTeams, setWorkspaceTeams] = useState<{ id: number; name: string; leadId?: number | null; members?: { userId?: number }[] }[]>([]);

  useEffect(() => {
    const wsId = currentWorkspace?.id;
    if (wsId && isInteractive) {
      fetch(`${API_URL}/workspaces/${wsId}/members`, {
        headers: getAuthHeaders(),
      })
        .then((res) => (res.ok ? res.json() : []))
        .then((data) => {
          if (Array.isArray(data)) {
            setWorkspaceMembers(data.map((m: { userId?: number; id: number; name: string; email: string; avatar?: string | null }) => ({
              id: m.userId || m.id,
              name: m.name,
              avatar: m.avatar,
              email: m.email,
            })));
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
    }
  }, [currentWorkspace?.id, isInteractive]);

  const assignableMembers = (() => {
    if (!isTeamLead || !currentUserId) return workspaceMembers;
    const myId = String(currentUserId);
    const ledTeams = workspaceTeams.filter((t) => String(t.leadId ?? "") === myId);
    if (ledTeams.length === 0) {
      return workspaceMembers.filter((m) => String(m.id) === myId);
    }
    const allowedIds = new Set<string>([myId]);
    for (const t of ledTeams) {
      for (const m of t.members ?? []) {
        if (m.userId) allowedIds.add(String(m.userId));
      }
    }
    return workspaceMembers.filter((m) => allowedIds.has(String(m.id)));
  })();

  const switchingWorkspace = Boolean(roadmapWorkspaceId && currentWorkspace && String(currentWorkspace.id) !== roadmapWorkspaceId);
  const paging = useDashboardRoadmap(switchingWorkspace ? undefined : roadmap, roadmapWorkspaceId, filterQuery, roadmapScope);
  const rawLists: BoardList[] = board?.lists ?? (switchingWorkspace ? [] : paging.columns) ?? [
    { id: 1, title: "To Do", accent: "bg-gray-400", tasks: [] },
    { id: 2, title: "In Progress", accent: "bg-blue-500", tasks: [] },
    { id: 3, title: "In Review", accent: "bg-amber-500", tasks: [] },
    { id: 4, title: "Done", accent: "bg-emerald-500", tasks: [] },
  ];
  const lists = rawLists.map((list) => ({
    ...list,
    tasks: (list.tasks ?? []).map((task) => ({
      ...task,
      status: task.status ?? statusForListTitle(list.title),
    })),
  }));

  const handleAddList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListTitle.trim() || !board?.id || isCreatingList) return;
    setIsCreatingList(true);
    try {
      const res = await fetch(`${API_URL}/boards/${board.id}/lists`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: newListTitle.trim(),
          accent: "bg-indigo-500",
        }),
      });
      if (res.ok) {
        setNewListTitle("");
        setIsAddingList(false);
        onBoardUpdated?.();
      } else {
        toast.error(await readApiError(res, "The column could not be created"));
      }
    } catch {
      toast.error("The column could not be created. Check your connection and try again.");
    } finally {
      setIsCreatingList(false);
    }
  };

  const openTask = (taskId: number) => {
    if (onOpenTask) {
      onOpenTask(taskId);
      return;
    }
    if (!isInteractive) return;
    setSelectedTaskId(taskId);
    setIsCardModalOpen(true);
  };

  const handleDeleteList = (list: (typeof lists)[number]) => {
    if (!board?.id) return;
    const fallback = lists.find((l) => l.id !== list.id);
    confirmDialog({
      title: "Delete column",
      message:
        list.tasks?.length > 0
          ? fallback
            ? `"${list.title}" will be deleted and its ${list.tasks.length} card(s) moved to "${fallback.title}".`
            : `"${list.title}" will be deleted and its cards removed from this board (the tasks are kept).`
          : `"${list.title}" will be deleted.`,
      variant: "danger",
      confirmText: "Delete column",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/boards/${board.id}/lists/${list.id}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (!res.ok) {
            toast.error(await readApiError(res, "The column could not be deleted"));
            return;
          }
          onBoardUpdated?.();
        } catch {
          toast.error("The column could not be deleted");
        }
      },
    });
  };

  const resetNewCardForm = () => {
    setAddingTaskColId(null);
    setNewTaskTitle("");
    setNewTaskTeamId("");
    setNewTaskAssigneeId("");
    setNewTaskMentionIds([]);
    setCardMentionOpen(false);
  };

  const handleCreateTask = async (list: BoardList) => {
    if (!newTaskTitle.trim() || !board?.id) {
      resetNewCardForm();
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/tasks`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          status: statusForListTitle(list.title),
          boardId: board.id,
          boardListId: list.id,
          ...(newTaskAssigneeId ? { assigneeId: Number(newTaskAssigneeId) } : {}),
          ...(isManagerOrAdmin && newTaskTeamId ? { teamId: Number(newTaskTeamId) } : {}),
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The card could not be created"));
        return;
      }
      const created = await res.json();
      if (newTaskMentionIds.length > 0 && created?.id) {
        const mentionedNames = newTaskMentionIds
          .map((id) => workspaceMembers.find((m) => m.id === id)?.name)
          .filter((name): name is string => Boolean(name));
        const content =
          mentionedNames.length > 0
            ? `${mentionedNames.map((n) => `@${n}`).join(" ")} — mentioned on this task.`
            : "Mentioned on task creation.";
        await fetch(`${API_URL}/tasks/${created.id}/comments`, {
          method: "POST",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            content,
            mentionedUserIds: newTaskMentionIds,
          }),
        }).catch(() => {});
      }
      resetNewCardForm();
      onBoardUpdated?.();
    } catch (e) {
      console.error(e);
      toast.error("The card could not be created");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMoveCard = async (taskId: number, targetListId: number) => {
    if (!board?.id) return;
    const targetList = lists.find((l) => l.id === targetListId);
    const sourceList = lists.find((l) => l.tasks.some((t) => t.id === taskId));
    if (!targetList || sourceList?.id === targetListId) return;
    // Dropped cards go to the end of the target column.
    const lastOrder = Math.max(-1, ...targetList.tasks.map((t) => Number(t.order) || 0));
    try {
      const res = await fetch(`${API_URL}/boards/${board.id}/cards/move`, {
        method: "PATCH",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ taskId, targetListId, newOrder: lastOrder + 1 }),
      });
      if (!res.ok) toast.error(await readApiError(res, "The card could not be moved"));
      onBoardUpdated?.();
    } catch (e) {
      console.error("Failed to move card:", e);
      toast.error("The card could not be moved");
    }
  };

  // Drag and Drop handlers
  const handleDragStart = (e: React.DragEvent, taskId: number) => {
    e.dataTransfer.setData("text/plain", String(taskId));
    setDraggedTaskId(taskId);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent, targetListId: number) => {
    e.preventDefault();
    const idStr = e.dataTransfer.getData("text/plain");
    const taskId = idStr ? Number(idStr) : draggedTaskId;
    if (taskId) {
      handleMoveCard(taskId, targetListId);
    }
    setDraggedTaskId(null);
  };

  // Filter tasks
  const filteredLists = lists.map((list) => {
    const tasks = (list.tasks || []).filter((t) => {
      if (roadmap || !filterQuery) return true;
      const q = filterQuery.toLowerCase();
      return (
        t.title?.toLowerCase().includes(q) ||
        t.issueType?.toLowerCase().includes(q) ||
        t.assigneeName?.toLowerCase().includes(q)
      );
    });
    return {
      ...list,
      tasks,
    };
  });

  const roadmapTotal = (list: BoardList) =>
    paging.columns?.find(({ id }) => id === list.id)?.count ?? list.tasks?.length ?? 0;

  const loadMore = (column: DashboardRoadmapColumn | undefined) => {
    if (!column?.hasMore) return null;
    const loading = paging.active?.busy.includes(column.id);
    const error = paging.active?.errors[column.id];
    return (
      <div key={column.id} className="shrink-0">
        {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        <button type="button" disabled={loading}
          onClick={() => void paging.requestPage(column)}
          aria-label={`Load more cards in ${column.title}`}
          className={`w-full rounded-lg px-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-indigo-600 disabled:opacity-50 ${compactRoadmap ? "py-1" : "mt-1 min-h-9 border border-indigo-200 bg-white"}`}>
          {loading ? "Loading cards…" : error ? "Retry page" : compactRoadmap ? "Load more" : `Load more · ${column.tasks.length} of ${column.count}`}
        </button>
      </div>
    );
  };

  const searchError = paging.active?.errors[0];
  const retrySearch = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const trigger = event.currentTarget;
    await paging.requestPage();
    if (document.activeElement !== trigger && document.activeElement !== document.body) return;
    (searchInput.current ?? document.getElementById(filterButtonId))?.focus();
  };

  return (
    <div className="w-full h-full flex-1 flex flex-col justify-between rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm overflow-hidden min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0 mb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {bgGradient && (
              <div className={`w-4 h-4 rounded-md bg-gradient-to-tr ${bgGradient} shrink-0 shadow-xs`} />
            )}
            <h3 className="max-w-[45vw] truncate text-sm font-black text-gray-900 tracking-tight sm:max-w-xs" title={boardTitle}>
              {boardTitle}
            </h3>
          </div>

          <div role="group" aria-label="Roadmap view" className="flex shrink-0 items-center gap-0.5 rounded-xl bg-gray-100/80 p-0.5">
            {tabs.map((t) => {
              const Icon = t.icon;
              const isActive = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={isActive}
                  aria-label={t.label}
                  onClick={() => selectTab(t.key)}
                  className={`flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-indigo-600 sm:gap-1.5 sm:px-2.5 ${isActive ? "bg-white text-gray-900 shadow-xs" : "text-gray-700 hover:text-gray-900"
                    }`}
                >
                  <Icon size={13} />
                  <span className="hidden sm:inline">{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              onClick={() => setIsFilterOpen(!isFilterOpen)}
              aria-expanded={isFilterOpen}
              aria-controls={`${filterButtonId}-panel`}
              id={filterButtonId}
              type="button"
              className="flex items-center gap-1.5 rounded-xl border border-gray-200/80 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition"
            >
              <Filter size={13} className={filterQuery ? "text-indigo-600" : "text-gray-400"} />
              Filter {filterQuery && <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 ml-0.5" />}
            </button>
            {isFilterOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsFilterOpen(false)} />
                <div
                  id={`${filterButtonId}-panel`}
                  role="group"
                  aria-label="Filter board cards"
                  className="absolute right-0 top-full mt-2 w-56 bg-white border border-gray-100 rounded-2xl shadow-xl z-50 p-3 flex flex-col gap-2"
                >
                  <input
                    ref={searchInput}
                    type="text"
                    autoFocus
                    placeholder="Search cards..."
                    aria-label="Search cards"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") closeFilter();
                    }}
                    value={filterQuery}
                    onChange={(e) => changeFilter(e.target.value)}
                    className="w-full text-xs font-medium text-gray-800 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500"
                  />
                  {filterQuery && (
                    <button
                      onClick={() => {
                        changeFilter("");
                        closeFilter();
                      }}
                      className="text-xs font-bold text-gray-500 hover:text-rose-500 text-left px-1 transition"
                    >
                      Clear filter
                    </button>
                  )}
                  {searchError && (
                    <button type="button" onClick={retrySearch} className="self-start text-xs text-indigo-700 underline">Retry</button>
                  )}
                </div>
              </>
            )}
          </div>

          {canEditBoard && (
            <button
              ref={addListTrigger}
              type="button"
              onClick={() => setIsAddingList(true)}
              aria-expanded={isAddingList}
              className="flex items-center gap-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 px-3 py-1.5 text-xs font-bold text-gray-700 transition"
            >
              <Plus size={14} /> Add Column
            </button>
          )}
        </div>
      </div>

      {isAddingList && (
        <form
          onSubmit={handleAddList}
          aria-label="Add board column"
          className="mb-3 p-3 bg-indigo-50/60 border border-indigo-100 rounded-2xl flex items-center gap-3 shrink-0"
        >
          <input
            type="text"
            aria-label="New column title"
            autoFocus
            placeholder="New column title (e.g. QA, Backlog, Released)..."
            value={newListTitle}
            onChange={(e) => setNewListTitle(e.target.value)}
            className="flex-1 text-xs px-3 py-2 bg-white rounded-xl border border-gray-200 outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isCreatingList || !newListTitle.trim()}
              className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition shadow-xs"
            >
              {isCreatingList ? "Adding…" : "Add Column"}
            </button>
            <button
              type="button"
              aria-label="Cancel adding column"
              onClick={() => {
                setIsAddingList(false);
                setNewListTitle("");
                addListTrigger.current?.focus();
              }}
              className="p-2 text-gray-400 hover:text-gray-700 rounded-lg"
            >
              <X size={16} />
            </button>
          </div>
        </form>
      )}

      {roadmap && !compactRoadmap && tab === "board" && filteredLists.length > 1 && (
        <div role="group" aria-label="Jump to roadmap column" className="mb-2 flex shrink-0 flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-semibold text-slate-600">Jump to</span>
          {filteredLists.map((list) => (
            <button
              key={list.id} type="button"
              onClick={() => {
                const viewport = columnsViewport.current;
                const column = viewport?.querySelector<HTMLDivElement>(`[data-roadmap-column="${list.id}"]`);
                if (viewport && column) viewport.scrollTo({ left: column.offsetLeft });
                column?.focus({ preventScroll: true });
              }}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-700 hover:bg-indigo-50 focus-visible:outline-indigo-600"
            >
              {list.title} <span className="text-slate-500">{roadmapTotal(list)}</span>
            </button>
          ))}
        </div>
      )}
      {tab === "board" && (
        <div ref={columnsViewport} className="relative flex-1 min-h-0 overflow-x-auto overflow-y-hidden flex gap-4 pb-2">
          {filteredLists.map((list, listIdx) => (
            <div
              key={list.id || `col-${listIdx}`}
              role="group"
              aria-label={list.title}
              data-roadmap-column={roadmap ? list.id : undefined}
              tabIndex={roadmap ? -1 : undefined}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, list.id)}
              className={`${roadmap ? "w-[min(20rem,100%)] focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600" : "w-80"} shrink-0 bg-gray-50/80 rounded-2xl p-3 border border-gray-100 flex flex-col justify-between min-h-0 max-h-full`}
            >
              <div className="flex items-center justify-between px-1 mb-2.5 shrink-0">
                <div className="flex min-w-0 items-center gap-2">
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${list.accent || "bg-gray-400"}`} />
                  <span className="truncate text-xs font-bold text-gray-900" title={list.title}>{list.title}</span>
                  <span className="shrink-0 text-[10px] font-bold text-gray-400 bg-white px-2 py-0.5 rounded-full border border-gray-100">
                    {roadmapTotal(list)}
                  </span>
                </div>

                {canEditBoard && (
                  <button
                    onClick={() => handleDeleteList(list)}
                    aria-label={`Delete column ${list.title}`}
                    className="p-1 text-gray-400 hover:text-rose-500 rounded transition"
                    title="Delete column"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
                <AnimatePresence mode="popLayout">
                  {list.tasks?.map((task, taskIdx: number) => (
                    <motion.div
                      layout
                      key={task.id || `card-${list.id}-${taskIdx}`}
                      role={canOpenTask ? "button" : undefined}
                      tabIndex={canOpenTask ? 0 : undefined}
                      data-task-card-id={task.id}
                      aria-label={canOpenTask ? `Open task: ${task.title}` : undefined}
                      draggable={canMoveCards}
                      onDragStartCapture={(e) => {
                        if (!canMoveCards) return;
                        handleDragStart(e, task.id);
                      }}
                      onClick={() => openTask(task.id)}
                      onKeyDown={(event) => {
                        if (!canOpenTask || (event.key !== "Enter" && event.key !== " ")) return;
                        event.preventDefault();
                        openTask(task.id);
                      }}
                      className="bg-white rounded-xl p-3 border border-gray-200/80 shadow-2xs hover:shadow-md hover:border-indigo-300 transition-all cursor-pointer group space-y-2.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600"
                    >
                      {task.coverColor && <div className={`h-2 w-full rounded-full ${task.coverColor}`} />}

                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${task.issueType === "bug"
                            ? "bg-rose-100 text-rose-700"
                            : task.issueType === "story"
                              ? "bg-emerald-100 text-emerald-700"
                              : task.issueType === "epic"
                                ? "bg-purple-100 text-purple-700"
                                : "bg-blue-100 text-blue-700"
                            }`}
                        >
                          {task.issueType || "task"}
                        </span>

                        {task.storyPoints !== undefined && task.storyPoints !== null && (
                          <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded-md">
                            {task.storyPoints} pts
                          </span>
                        )}
                      </div>

                      <p className="text-xs font-bold text-gray-800 leading-snug break-words line-clamp-3 group-hover:text-indigo-600 transition-colors" title={task.title}>
                        {task.title}
                      </p>

                      {task.teamName && (
                        <div className="flex flex-wrap gap-1">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                            <Users size={10} />
                            {task.teamName}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-1 border-t border-gray-50 text-[11px] text-gray-400">
                        <div className="flex items-center gap-2.5">
                          {(task.checklistTotal ?? 0) > 0 && (
                            <span className="flex items-center gap-1 text-[10px] font-semibold text-gray-500">
                              <CheckSquare size={12} className={task.checklistCompleted === task.checklistTotal ? "text-emerald-500" : ""} />
                              {task.checklistCompleted}/{task.checklistTotal}
                            </span>
                          )}

                          {(task.commentsCount ?? 0) > 0 && (
                            <span className="flex items-center gap-1 text-[10px] font-semibold text-gray-500">
                              <MessageSquare size={12} />
                              {task.commentsCount}
                            </span>
                          )}
                        </div>

                        {task.assigneeName && (
                          <div
                            className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center text-[9px]"
                            title={task.assigneeName}
                          >
                            {task.assigneeName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>

              {addingTaskColId === list.id ? (
                <div className="mt-2.5 p-2 bg-white rounded-xl border border-indigo-200 shadow-xs space-y-2 shrink-0">
                  <input
                    type="text"
                    aria-label={`New card title in ${list.title}`}
                    autoFocus
                    placeholder="Enter card title..."
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleCreateTask(list);
                      }
                      if (e.key === "Escape") {
                        resetNewCardForm();
                      }
                    }}
                    className="w-full text-xs font-semibold px-2 py-1 outline-none text-gray-800"
                  />

                  <div className="space-y-1.5 px-1">
                    {isManagerOrAdmin && (
                      <select
                        aria-label={`Assign team for card in ${list.title}`}
                        value={newTaskTeamId}
                        onChange={(e) => setNewTaskTeamId(e.target.value)}
                        className="w-full text-[11px] font-semibold bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 text-gray-700 outline-none focus:border-indigo-400"
                      >
                        <option value="">Assign to Team (optional)</option>
                        {workspaceTeams.map((t) => (
                          <option key={t.id} value={String(t.id)}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <select
                      aria-label={`Assign person for card in ${list.title}`}
                      value={newTaskAssigneeId}
                      onChange={(e) => setNewTaskAssigneeId(e.target.value)}
                      className="w-full text-[11px] font-semibold bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 text-gray-700 outline-none focus:border-indigo-400"
                    >
                      <option value="">Assignee (optional)</option>
                      {assignableMembers.map((m) => (
                        <option key={m.id} value={String(m.id)}>
                          {m.name}
                        </option>
                      ))}
                    </select>

                    <div>
                      <button
                        type="button"
                        onClick={() => setCardMentionOpen((prev) => !prev)}
                        className="w-full flex items-center justify-between text-[11px] font-semibold bg-gray-50 hover:bg-indigo-50/50 border border-gray-200 rounded-lg px-2 py-1 text-gray-700 transition"
                      >
                        <span className="flex items-center gap-1 truncate">
                          <AtSign size={11} className="text-indigo-600 shrink-0" />
                          {newTaskMentionIds.length > 0
                            ? `${newTaskMentionIds.length} mentioned`
                            : "Mention teammates (@)"}
                        </span>
                        <span className="text-[10px] text-indigo-600 font-bold">
                          {cardMentionOpen ? "Hide" : "Pick"}
                        </span>
                      </button>

                      {newTaskMentionIds.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {newTaskMentionIds.map((id) => {
                            const member = workspaceMembers.find((m) => m.id === id);
                            if (!member) return null;
                            return (
                              <span
                                key={id}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold"
                              >
                                @{member.name}
                                <button
                                  type="button"
                                  onClick={() => setNewTaskMentionIds((prev) => prev.filter((item) => item !== id))}
                                  className="hover:text-indigo-900"
                                >
                                  <X size={10} />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {cardMentionOpen && (
                        <div className="mt-1 max-h-28 overflow-y-auto border border-gray-200 rounded-lg bg-white p-1 space-y-0.5">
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
                                className={`w-full flex items-center justify-between px-2 py-1 rounded text-left text-[11px] font-medium ${
                                  selected ? "bg-indigo-50 text-indigo-700 font-bold" : "text-gray-700 hover:bg-gray-50"
                                }`}
                              >
                                <span className="truncate">{m.name}</span>
                                {selected && <Check size={11} />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      aria-label={`Cancel adding card in ${list.title}`}
                      onClick={resetNewCardForm}
                      className="p-1 text-gray-400 hover:text-gray-700"
                    >
                      <X size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting || !newTaskTitle.trim()}
                      onClick={() => handleCreateTask(list)}
                      className="px-3 py-1 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 transition"
                    >
                      Add
                    </button>
                  </div>
                </div>
              ) : canCreateTask ? (
                <button
                  onClick={() => {
                    resetNewCardForm();
                    setAddingTaskColId(list.id);
                  }}
                  className="mt-2.5 w-full flex items-center justify-center gap-1.5 py-1.5 text-xs font-bold text-gray-500 hover:text-gray-800 hover:bg-white rounded-xl border border-transparent hover:border-gray-200 transition shrink-0"
                >
                  <Plus size={13} /> Add Card
                </button>
              ) : loadMore(paging.columns?.find(({ id }) => id === list.id))}
            </div>
          ))}
        </div>
      )}

      {roadmap && filterQuery && (!paging.active || paging.active.busy.includes(0)) && (
        <p role="status" className="text-xs text-gray-600">Filtering roadmap…</p>
      )}
      {searchError && (
        <div className="flex gap-2 text-xs">
          <p role="alert" className="text-red-700">{searchError}</p>
          {!isFilterOpen && <button type="button" onClick={retrySearch} className="text-indigo-700 underline">Retry</button>}
        </div>
      )}
      {(tab === "timeline" || tab === "gantt") && (
        <div className="flex shrink-0 gap-2">{paging.columns?.map(loadMore)}</div>
      )}

      {tab === "list" && (
        <div className="flex-1 min-h-0 overflow-y-auto bg-gray-50/50 rounded-2xl p-4 space-y-4">
          {filteredLists.map((list, listIdx) => (
            <div key={list.id || `list-col-${listIdx}`} className="space-y-2">
              <h4 className="text-xs font-bold text-gray-800 flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${list.accent}`} /> {list.title} (
                {roadmapTotal(list)})
              </h4>
              <div className="space-y-1.5">
                {list.tasks?.map((task, taskIdx: number) => (
                  <button
                    type="button"
                    key={task.id || `task-row-${list.id}-${taskIdx}`}
                    aria-label={canOpenTask ? `Open task: ${task.title}` : undefined}
                    disabled={!canOpenTask}
                    onClick={() => openTask(task.id)}
                    className="w-full flex items-center justify-between p-3 bg-white rounded-xl border border-gray-200/80 hover:border-indigo-300 transition text-left disabled:cursor-default"
                  >
                    <span className="text-xs font-bold text-gray-800">{task.title}</span>
                    <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                      {task.issueType || "task"}
                    </span>
                  </button>
                ))}
                {loadMore(paging.columns?.find(({ id }) => id === list.id))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "timeline" && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 bg-gray-50/30 rounded-2xl">
          <div className="relative border-l-2 border-indigo-200 ml-4 space-y-4">
            {filteredLists
              .flatMap((l) => l.tasks || [])
              .map((task, idx: number) => (
                <div key={task.id || idx} className="relative pl-6">
                  <div className="absolute w-3 h-3 bg-indigo-600 rounded-full border-2 border-white -left-[7px] top-1.5" />
                  <button
                    type="button"
                    aria-label={canOpenTask ? `Open task: ${task.title}` : undefined}
                    disabled={!canOpenTask}
                    onClick={() => openTask(task.id)}
                    className="w-full p-3 bg-white border border-gray-100 rounded-xl hover:border-indigo-300 shadow-2xs transition cursor-pointer text-left disabled:cursor-default"
                  >
                    <span className="text-xs font-bold text-gray-800">{task.title}</span>
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {tab === "gantt" && (
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <GanttChartView
            columns={filteredLists.map((list) => ({ ...list, total: roadmapTotal(list) }))}
            onOpenTask={canOpenTask ? openTask : undefined}
          />
        </div>
      )}

      <CardDetailModal
        taskId={selectedTaskId}
        isOpen={isCardModalOpen}
        onClose={() => setIsCardModalOpen(false)}
        onTaskUpdated={() => {
          onBoardUpdated?.();
        }}
        workspaceMembers={workspaceMembers}
        lists={lists.map((l) => ({ id: l.id, title: l.title }))}
      />
    </div>
  );
}
