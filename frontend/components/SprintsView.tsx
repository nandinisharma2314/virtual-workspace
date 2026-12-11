"use client";

import { useState, useEffect, useCallback } from "react";
import { Plus, Play, CheckCircle2, Zap, LayoutGrid, List as ListIcon, X } from "lucide-react";
import Avatar from "./Avatar";
import { API_URL, NETWORK_ERROR_MESSAGE, getAuthHeaders, readApiError } from "@/lib/apis";
import ErrorState from "./ErrorState";
import { useWorkspaceTaskChanges } from "@/lib/workspaceTaskChanges";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";
import { TASK_STATUSES, TaskRecord, TaskStatus, normalizeTaskStatus, updateTaskStatus } from "@/lib/tasks";
import { toDateInputValue } from "./meetings/MeetingFormModal";
import CardDetailModal from "./boards/CardDetailModal";

type SprintRecord = {
  id: number;
  name: string;
  status: string;
  goal?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  completedPoints: number;
  totalPoints: number;
};
type SprintTask = TaskRecord & { sprintId?: number | null; storyPoints?: number | null; issueType?: string | null };

const columns = TASK_STATUSES.map((s) => ({ key: s.id, title: s.label, accent: s.dotClass }));

/** Sprint dates are calendar dates stored at UTC midnight. */
const formatSprintDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) : null;

const points = (t: { storyPoints?: number | null }) => t.storyPoints ?? 0;

export default function SprintsView() {
  const { currentWorkspace, can } = useWorkspace();
  const canManageSprints = can("sprints:manage");
  const canCreateTask = can("tasks:create");
  const canMoveTasks = can("tasks:edit_all") || can("tasks:edit_assigned");
  const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);

  const [sprints, setSprints] = useState<SprintRecord[]>([]);
  const [activeSprintId, setActiveSprintId] = useState<string>("");
  const [workspaceTasks, setWorkspaceTasks] = useState<SprintTask[]>([]);
  const [backlogTasks, setBacklogTasks] = useState<SprintTask[]>([]);
  const [activeTab, setActiveTab] = useState<"board" | "backlog">("board");

  // Modals
  const [isCreateSprintModalOpen, setIsCreateSprintModalOpen] = useState(false);
  const [isStartSprintModalOpen, setIsStartSprintModalOpen] = useState(false);
  const [isCompleteSprintModalOpen, setIsCompleteSprintModalOpen] = useState(false);
  const [sprintToStart, setSprintToStart] = useState<SprintRecord | null>(null);

  // Forms
  const [newSprintName, setNewSprintName] = useState("");
  const [newSprintGoal, setNewSprintGoal] = useState("");
  const [startSprintGoal, setStartSprintGoal] = useState("");
  const [startSprintStartDate, setStartSprintStartDate] = useState(() => toDateInputValue(new Date()));
  const [startSprintEndDate, setStartSprintEndDate] = useState(() => toDateInputValue(new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)));
  const [completeSprintRollover, setCompleteSprintRollover] = useState<string>("backlog");

  // Quick Issue Creation
  const [quickTitle, setQuickTitle] = useState("");
  const [quickSprintTarget, setQuickSprintTarget] = useState<string | null>(null);

  // Card modal
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [isCardModalOpen, setIsCardModalOpen] = useState(false);

  // Team members
  const [teamMembers, setTeamMembers] = useState<{ id: number; name: string; avatar?: string; email: string }[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadSprintsAndTasks = useCallback(async () => {
    const wsId = currentWorkspace?.id;
    if (!wsId) return;
    const headers = getAuthHeaders();

    return Promise.all([
        fetch(`${API_URL}/workspaces/${wsId}/members`, { headers }).then((r) => (r.ok ? r.json() : [])),
        fetch(`${API_URL}/sprints`, { headers }),
        fetch(`${API_URL}/tasks`, { headers }).then((r) => (r.ok ? r.json() : [])),
        fetch(`${API_URL}/sprints/backlog`, { headers }).then((r) => (r.ok ? r.json() : [])),
      ])
      .then(async ([membersRes, sprintsResponse, tasksRes, backlogRes]) => {
        // Without the sprint list the page would wrongly say there are no sprints.
        if (!sprintsResponse.ok) {
          setLoadError(await readApiError(sprintsResponse, "Sprints could not be loaded."));
          return;
        }
        const sprintsRes = await sprintsResponse.json();
        setLoadError(null);

        const normalizedMembers = Array.isArray(membersRes)
          ? membersRes.map((m: { id?: number; userId: number; name: string; avatar?: string; email: string }) => ({
              id: m.userId ?? m.id,
              name: m.name,
              avatar: m.avatar,
              email: m.email,
            }))
          : [];
        setTeamMembers(normalizedMembers);

        if (Array.isArray(sprintsRes)) {
          setSprints(sprintsRes);
          // Keep the sprint the user is looking at; otherwise show the running sprint, or the next planned one.
          setActiveSprintId((current) => {
            if (current && sprintsRes.some((s: SprintRecord) => String(s.id) === current)) return current;
            const preferred =
              sprintsRes.find((s: SprintRecord) => s.status === "active") ?? sprintsRes.find((s: SprintRecord) => s.status === "planned");
            return preferred ? String(preferred.id) : "";
          });
        }

        if (Array.isArray(tasksRes)) {
          setWorkspaceTasks(tasksRes);
        }

        if (Array.isArray(backlogRes)) {
          setBacklogTasks(backlogRes);
        }
      })
      .catch((e) => {
        console.error("Failed to load sprints and tasks:", e);
        setLoadError(NETWORK_ERROR_MESSAGE);
      });
  }, [currentWorkspace?.id]);

  useEffect(() => {
    loadSprintsAndTasks();
  }, [loadSprintsAndTasks]);
  useWorkspaceTaskChanges(currentWorkspace?.id, loadSprintsAndTasks);

  const activeSprint = sprints.find((s) => String(s.id) === activeSprintId);

  // Filter tasks for active sprint board
  const activeSprintTasks = workspaceTasks.filter(
    (t) => activeSprint && t.sprintId === activeSprint.id
  );

  const boardColumns = columns.map((col) => {
    const tasks = activeSprintTasks.filter((t) => normalizeTaskStatus(t.status) === col.key);
    return {
      ...col,
      tasks,
    };
  });

  const handleCreateSprint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSprintName.trim()) return;
    try {
      const res = await fetch(`${API_URL}/sprints`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: newSprintName.trim(),
          goal: newSprintGoal.trim() || undefined,
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The sprint could not be created"));
        return;
      }
      const created = await res.json();
      setIsCreateSprintModalOpen(false);
      setNewSprintName("");
      setNewSprintGoal("");
      setActiveSprintId(String(created.id));
      loadSprintsAndTasks();
    } catch (e) {
      console.error(e);
      toast.error("The sprint could not be created");
    }
  };

  const handleStartSprint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sprintToStart) return;
    try {
      const res = await fetch(`${API_URL}/sprints/${sprintToStart.id}/start`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          startDate: startSprintStartDate,
          endDate: startSprintEndDate,
          goal: startSprintGoal.trim(),
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The sprint could not be started"));
        return;
      }
      setIsStartSprintModalOpen(false);
      setActiveSprintId(String(sprintToStart.id));
      setSprintToStart(null);
      setActiveTab("board");
      loadSprintsAndTasks();
    } catch (e) {
      console.error(e);
      toast.error("The sprint could not be started");
    }
  };

  const handleCompleteSprint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSprint) return;
    try {
      const rolloverTarget = completeSprintRollover === "backlog" ? undefined : Number(completeSprintRollover);
      const res = await fetch(`${API_URL}/sprints/${activeSprint.id}/complete`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          rolloverToSprintId: rolloverTarget,
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The sprint could not be completed"));
        return;
      }
      setIsCompleteSprintModalOpen(false);
      toast.success(`${activeSprint.name} completed`);
      setActiveSprintId("");
      loadSprintsAndTasks();
    } catch (e) {
      console.error(e);
      toast.error("The sprint could not be completed");
    }
  };

  const handleAssignTaskToSprint = async (taskId: number, sprintId: number | null) => {
    try {
      // Sprint 0 means "move back to the backlog".
      const res = await fetch(`${API_URL}/sprints/${sprintId || 0}/tasks`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ taskIds: [taskId] }),
      });
      if (!res.ok) toast.error(await readApiError(res, "The issue could not be moved"));
      loadSprintsAndTasks();
    } catch (e) {
      console.error(e);
      toast.error("The issue could not be moved");
    }
  };

  const moveTaskToStatus = async (taskId: number, status: TaskStatus) => {
    const task = workspaceTasks.find((t) => t.id === taskId);
    if (!task || normalizeTaskStatus(task.status) === status) return;
    const previous = task.status;
    setWorkspaceTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status } : t)));
    const failure = await updateTaskStatus(taskId, status);
    if (failure) {
      setWorkspaceTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: previous } : t)));
      toast.error(failure);
    } else {
      loadSprintsAndTasks();
    }
  };

  const handleQuickCreateIssue = async (targetSprintId: number | null) => {
    if (!quickTitle.trim()) {
      setQuickSprintTarget(null);
      return;
    }
    try {
      const res = await fetch(`${API_URL}/tasks`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: quickTitle.trim(),
          sprintId: targetSprintId || undefined,
          issueType: "story",
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The issue could not be created"));
        return;
      }
      setQuickTitle("");
      setQuickSprintTarget(null);
      loadSprintsAndTasks();
    } catch (e) {
      console.error(e);
      toast.error("The issue could not be created");
    }
  };

  return (
    <div className="w-full h-full flex flex-col bg-white overflow-hidden p-5">
      {/* Top Header: Title, Active Sprint Selector, Tabs, Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5 shrink-0 border-b border-gray-100 pb-4">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
              <Zap size={18} />
            </div>
            <div>
              <h2 className="text-base font-black text-gray-900 tracking-tight">Sprints</h2>
              <p className="text-[11px] text-gray-400 font-medium">Plan sprints and manage the backlog</p>
            </div>
          </div>

          {/* Primary View Toggle (Board vs Backlog) */}
          <div className="flex items-center bg-gray-100/80 p-0.5 rounded-xl ml-4">
            <button
              onClick={() => setActiveTab("board")}
              className={`flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg transition ${
                activeTab === "board" ? "bg-white text-gray-900 shadow-xs" : "text-gray-500 hover:text-gray-900"
              }`}
            >
              <LayoutGrid size={13} /> Sprint Board
            </button>
            <button
              onClick={() => setActiveTab("backlog")}
              className={`flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg transition ${
                activeTab === "backlog" ? "bg-white text-gray-900 shadow-xs" : "text-gray-500 hover:text-gray-900"
              }`}
            >
              <ListIcon size={13} /> Backlog
            </button>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2.5">
          {canManageSprints && activeTab === "board" && activeSprint?.status === "active" && (
            <button
              onClick={() => setIsCompleteSprintModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
            >
              <CheckCircle2 size={14} /> Complete Sprint
            </button>
          )}

          {canManageSprints && (
            <button
              onClick={() => setIsCreateSprintModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
            >
              <Plus size={14} /> Create Sprint
            </button>
          )}
        </div>
      </div>

      {/* View Mode 1: Active Sprint Board */}
      {loadError && (
        <ErrorState message={loadError} onRetry={loadSprintsAndTasks} className="flex-1 rounded-2xl border border-gray-200/80" />
      )}

      {!loadError && activeTab === "board" && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Sprint Summary Banner */}
          {activeSprint ? (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50/50 border border-indigo-100/80 rounded-2xl px-4 py-2.5 mb-4 shrink-0">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={activeSprintId}
                  onChange={(e) => setActiveSprintId(e.target.value)}
                  aria-label="Sprint"
                  className="rounded-lg border border-indigo-200 bg-white px-2 py-1 text-xs font-extrabold text-indigo-900"
                >
                  {sprints.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.status})
                    </option>
                  ))}
                </select>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                    activeSprint.status === "active" ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-600"
                  }`}
                >
                  {activeSprint.status}
                </span>
                {activeSprint.goal && (
                  <span className="text-xs text-gray-500 italic max-w-md truncate">
                    Goal: &quot;{activeSprint.goal}&quot;
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 text-xs font-semibold text-gray-500">
                {(activeSprint.startDate || activeSprint.endDate) && (
                  <span>
                    {formatSprintDate(activeSprint.startDate) ?? "?"} – {formatSprintDate(activeSprint.endDate) ?? "?"}
                  </span>
                )}
                <span>Points: {activeSprint.completedPoints || 0} / {activeSprint.totalPoints || 0} done</span>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center bg-gray-50 rounded-2xl border border-gray-100 mb-4">
              <p className="text-sm font-bold text-gray-600">No sprint selected.</p>
              <p className="text-xs text-gray-400 mt-1">
                {sprints.length > 0 ? "Open the Backlog tab to start a planned sprint." : "Create a sprint to plan your next iteration."}
              </p>
            </div>
          )}

          {/* Kanban Columns */}
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 overflow-x-auto pb-2">
            {boardColumns.map((col) => (
              <div
                key={col.key}
                onDragOver={(e) => {
                  if (draggedTaskId !== null) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedTaskId !== null) moveTaskToStatus(draggedTaskId, col.key);
                  setDraggedTaskId(null);
                }}
                className="bg-gray-50/80 rounded-2xl p-3 border border-gray-100 flex flex-col justify-between min-h-[200px] lg:min-h-0"
              >
                {/* Column Header */}
                <div className="flex items-center justify-between px-1 mb-2.5 shrink-0">
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${col.accent}`} />
                    <span className="text-xs font-bold text-gray-800">{col.title}</span>
                    <span className="text-[10px] font-bold text-gray-400 bg-white px-2 py-0.5 rounded-full border border-gray-100">
                      {col.tasks.length}
                    </span>
                  </div>
                </div>

                {/* Cards */}
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
                  {col.tasks.map((task) => (
                    <div
                      key={task.id}
                      draggable={canMoveTasks}
                      onDragStart={() => setDraggedTaskId(task.id)}
                      onDragEnd={() => setDraggedTaskId(null)}
                      onClick={() => {
                        setSelectedTaskId(task.id);
                        setIsCardModalOpen(true);
                      }}
                      className="bg-white rounded-xl p-3 border border-gray-200/80 shadow-2xs hover:shadow-md hover:border-indigo-300 transition-all cursor-pointer space-y-2 group"
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                            task.issueType === "bug"
                              ? "bg-rose-100 text-rose-700"
                              : task.issueType === "story"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-blue-100 text-blue-700"
                          }`}
                        >
                          {task.issueType || "story"}
                        </span>
                        {task.storyPoints != null && (
                          <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                            {task.storyPoints} pts
                          </span>
                        )}
                      </div>

                      <p className="text-xs font-bold text-gray-800 leading-snug group-hover:text-indigo-600 transition-colors">
                        {task.title}
                      </p>

                      <div className="flex items-center justify-between pt-1 border-t border-gray-50 text-[10px] text-gray-400">
                        <span>#{task.id}</span>
                        {task.assigneeName && (
                          <span title={task.assigneeName}>
                            <Avatar name={task.assigneeName} avatar={task.assigneeAvatar ?? undefined} size={20} />
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* View Mode 2: Jira Backlog View */}
      {!loadError && activeTab === "backlog" && (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-6 pr-1">
          {/* Sprints List (Planned & Active Sprints) */}
          {sprints.map((sprint) => {
            const sprintTasks = workspaceTasks.filter((t) => t.sprintId === sprint.id);
            const sprintPoints = sprintTasks.reduce((acc, t) => acc + points(t), 0);

            return (
              <div key={sprint.id} className="bg-white border border-gray-200/90 rounded-2xl p-4 shadow-2xs space-y-3">
                {/* Sprint Header */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-extrabold text-gray-900">{sprint.name}</h3>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        sprint.status === "active"
                          ? "bg-emerald-100 text-emerald-700"
                          : sprint.status === "completed"
                          ? "bg-gray-100 text-gray-500"
                          : "bg-blue-100 text-blue-700"
                      }`}
                    >
                      {sprint.status}
                    </span>
                    <span className="text-xs font-bold text-gray-400">
                      ({sprintTasks.length} issues · {sprintPoints} points)
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {canManageSprints && sprint.status === "planned" && (
                      <button
                        onClick={() => {
                          setSprintToStart(sprint);
                          setStartSprintGoal(sprint.goal || "");
                          setIsStartSprintModalOpen(true);
                        }}
                        className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs transition"
                      >
                        <Play size={12} /> Start Sprint
                      </button>
                    )}
                  </div>
                </div>

                {/* Sprint Issues List */}
                <div className="space-y-1.5 border-t border-gray-100 pt-2">
                  {sprintTasks.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => {
                        setSelectedTaskId(t.id);
                        setIsCardModalOpen(true);
                      }}
                      className="flex items-center justify-between p-2.5 bg-gray-50 hover:bg-indigo-50/50 rounded-xl border border-gray-100 transition cursor-pointer group"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                            t.issueType === "bug"
                              ? "bg-rose-100 text-rose-700"
                              : t.issueType === "story"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-blue-100 text-blue-700"
                          }`}
                        >
                          {t.issueType || "story"}
                        </span>
                        <span className="text-xs font-bold text-gray-800 group-hover:text-indigo-600 transition-colors">
                          {t.title}
                        </span>
                      </div>

                      <div className="flex items-center gap-3">
                        {canManageSprints && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAssignTaskToSprint(t.id, null);
                            }}
                            className="opacity-0 group-hover:opacity-100 text-[10px] font-bold text-gray-400 hover:text-rose-600 transition"
                          >
                            Move to Backlog
                          </button>
                        )}
                        <span className="text-[10px] font-bold text-gray-500 bg-white px-2 py-0.5 rounded-md border border-gray-200">
                          {t.storyPoints || 0} pts
                        </span>
                        {t.assigneeName && (
                          <span title={t.assigneeName}>
                            <Avatar name={t.assigneeName} avatar={t.assigneeAvatar ?? undefined} size={20} />
                          </span>
                        )}
                      </div>
                    </div>
                  ))}

                  {/* Quick Add Issue into this Sprint */}
                  {canCreateTask && (
                    quickSprintTarget === String(sprint.id) ? (
                      <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-xl border border-indigo-200">
                        <input
                          type="text"
                          autoFocus
                          placeholder="What needs to be done?"
                          value={quickTitle}
                          onChange={(e) => setQuickTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleQuickCreateIssue(sprint.id);
                            if (e.key === "Escape") setQuickSprintTarget(null);
                          }}
                          className="flex-1 text-xs px-2 py-1 bg-white rounded-lg border border-gray-200 outline-none"
                        />
                        <button
                          onClick={() => handleQuickCreateIssue(sprint.id)}
                          className="px-3 py-1 bg-indigo-600 text-white rounded-lg text-xs font-bold"
                        >
                          Create
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => {
                          setQuickSprintTarget(String(sprint.id));
                          setQuickTitle("");
                        }}
                        className="w-full text-left py-2 px-3 text-xs font-bold text-gray-400 hover:text-indigo-600 flex items-center gap-1.5 transition"
                      >
                        <Plus size={13} /> Create issue in {sprint.name}
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}

          {/* Backlog Container */}
          <div className="bg-white border border-gray-200/90 rounded-2xl p-4 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-extrabold text-gray-900">Backlog</h3>
                <span className="text-xs font-bold text-gray-400">
                  ({backlogTasks.length} issues ·{" "}
                  {backlogTasks.reduce((acc, t) => acc + points(t), 0)} points)
                </span>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-gray-100 pt-2">
              {backlogTasks.map((t) => (
                <div
                  key={t.id}
                  onClick={() => {
                    setSelectedTaskId(t.id);
                    setIsCardModalOpen(true);
                  }}
                  className="flex items-center justify-between p-2.5 bg-gray-50 hover:bg-indigo-50/50 rounded-xl border border-gray-100 transition cursor-pointer group"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                        t.issueType === "bug"
                          ? "bg-rose-100 text-rose-700"
                          : t.issueType === "story"
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-blue-100 text-blue-700"
                      }`}
                    >
                      {t.issueType || "story"}
                    </span>
                    <span className="text-xs font-bold text-gray-800 group-hover:text-indigo-600 transition-colors">
                      {t.title}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    {/* Move to Sprint dropdown */}
                    {canManageSprints && sprints.length > 0 && (
                      <select
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          if (e.target.value) {
                            handleAssignTaskToSprint(t.id, Number(e.target.value));
                          }
                        }}
                        defaultValue=""
                        className="opacity-0 group-hover:opacity-100 text-[10px] font-bold bg-white border border-gray-200 rounded-lg px-2 py-1 text-gray-600 hover:text-indigo-600 transition"
                      >
                        <option value="" disabled>
                          Move to Sprint...
                        </option>
                        {sprints
                          .filter((s) => s.status !== "completed")
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                    )}

                    <span className="text-[10px] font-bold text-gray-500 bg-white px-2 py-0.5 rounded-md border border-gray-200">
                      {t.storyPoints || 0} pts
                    </span>
                  </div>
                </div>
              ))}

              {/* Quick Add Issue into Backlog */}
              {quickSprintTarget === "backlog" ? (
                <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-xl border border-indigo-200">
                  <input
                    type="text"
                    autoFocus
                    placeholder="What needs to be done in backlog?"
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleQuickCreateIssue(null);
                      if (e.key === "Escape") setQuickSprintTarget(null);
                    }}
                    className="flex-1 text-xs px-2 py-1 bg-white rounded-lg border border-gray-200 outline-none"
                  />
                  <button
                    onClick={() => handleQuickCreateIssue(null)}
                    className="px-3 py-1 bg-indigo-600 text-white rounded-lg text-xs font-bold"
                  >
                    Create
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setQuickSprintTarget("backlog");
                    setQuickTitle("");
                  }}
                  className="w-full text-left py-2 px-3 text-xs font-bold text-gray-400 hover:text-indigo-600 flex items-center gap-1.5 transition"
                >
                  <Plus size={13} /> Create issue in Backlog
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create Sprint */}
      {isCreateSprintModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <form
            onSubmit={handleCreateSprint}
            className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-gray-100 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-sm font-black text-gray-900">Create New Sprint</h3>
              <button
                type="button"
                onClick={() => setIsCreateSprintModalOpen(false)}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-500">Sprint Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Sprint 1 - Core Auth & Onboarding"
                value={newSprintName}
                onChange={(e) => setNewSprintName(e.target.value)}
                className="w-full text-xs font-semibold px-3 py-2 bg-gray-50 rounded-xl border border-gray-200 outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-500">Sprint Goal</label>
              <textarea
                placeholder="What is this sprint's key objective?"
                value={newSprintGoal}
                onChange={(e) => setNewSprintGoal(e.target.value)}
                rows={2}
                className="w-full text-xs font-medium px-3 py-2 bg-gray-50 rounded-xl border border-gray-200 outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setIsCreateSprintModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs"
              >
                Create Sprint
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Start Sprint */}
      {isStartSprintModalOpen && sprintToStart && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <form
            onSubmit={handleStartSprint}
            className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-gray-100 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-sm font-black text-gray-900">Start Sprint: {sprintToStart.name}</h3>
              <button
                type="button"
                onClick={() => setIsStartSprintModalOpen(false)}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-500">Sprint Goal</label>
              <textarea
                placeholder="Define this sprint's deliverable goal..."
                value={startSprintGoal}
                onChange={(e) => setStartSprintGoal(e.target.value)}
                rows={2}
                className="w-full text-xs font-medium px-3 py-2 bg-gray-50 rounded-xl border border-gray-200 outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-gray-500">Start Date</label>
                <input
                  type="date"
                  value={startSprintStartDate}
                  onChange={(e) => setStartSprintStartDate(e.target.value)}
                  className="w-full text-xs font-semibold px-3 py-2 bg-gray-50 rounded-xl border border-gray-200 outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-gray-500">End Date</label>
                <input
                  type="date"
                  value={startSprintEndDate}
                  onChange={(e) => setStartSprintEndDate(e.target.value)}
                  className="w-full text-xs font-semibold px-3 py-2 bg-gray-50 rounded-xl border border-gray-200 outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setIsStartSprintModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs"
              >
                Start Sprint
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Complete Sprint */}
      {isCompleteSprintModalOpen && activeSprint && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <form
            onSubmit={handleCompleteSprint}
            className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-gray-100 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-sm font-black text-gray-900">Complete Sprint: {activeSprint.name}</h3>
              <button
                type="button"
                onClick={() => setIsCompleteSprintModalOpen(false)}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-gray-600 leading-relaxed">
              This sprint contains{" "}
              <strong>{activeSprintTasks.filter((t) => normalizeTaskStatus(t.status) === "done").length}</strong> completed
              issues and{" "}
              <strong>{activeSprintTasks.filter((t) => normalizeTaskStatus(t.status) !== "done").length}</strong> open
              issues.
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-500">Move open issues to:</label>
              <select
                value={completeSprintRollover}
                onChange={(e) => setCompleteSprintRollover(e.target.value)}
                className="w-full text-xs font-semibold px-3 py-2 bg-gray-50 rounded-xl border border-gray-200 outline-none"
              >
                <option value="backlog">Backlog</option>
                {sprints
                  .filter((s) => s.id !== activeSprint.id && s.status === "planned")
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setIsCompleteSprintModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs"
              >
                Complete Sprint
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Card Detail Modal */}
      <CardDetailModal
        taskId={selectedTaskId}
        isOpen={isCardModalOpen}
        onClose={() => setIsCardModalOpen(false)}
        onTaskUpdated={() => loadSprintsAndTasks()}
        workspaceMembers={teamMembers}
      />
    </div>
  );
}
