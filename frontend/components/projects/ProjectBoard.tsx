"use client";

import { useEffect, useRef, useState } from "react";
import Avatar from "@/components/Avatar";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";
import {
  TASK_STATUSES,
  TaskStatus,
  formatDueDate,
  normalizeTaskStatus,
  updateTaskStatus,
  useProjectTasks,
} from "@/lib/tasks";
import CardDetailModal from "@/components/boards/CardDetailModal";
import ProjectTaskLoadError from "@/components/projects/ProjectTaskLoadError";
import { Plus, Calendar, CheckCircle2, X, CheckSquare } from "lucide-react";

export default function ProjectBoard({ projectId }: { projectId?: string }) {
  const { can, currentWorkspace } = useWorkspace();
  const roleName = currentWorkspace?.currentMember?.roleName?.toLowerCase() ?? "";
  const isManagerOrAdmin = Boolean(
    currentWorkspace?.isOwner || roleName === "admin" || roleName === "manager"
  );
  const canCreateTask = can("tasks:create");
  const canMoveTasks = can("tasks:edit_all") || can("tasks:edit_assigned");
  const { tasks, setTasks, loading, error, reload } = useProjectTasks(projectId);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [targetStatus, setTargetStatus] = useState<TaskStatus>("todo");
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newPriority, setNewPriority] = useState("medium");
  const [newTeamId, setNewTeamId] = useState<number | "">("");
  const [workspaceTeams, setWorkspaceTeams] = useState<{ id: number; name: string }[]>([]);
  const [newIsCommon, setNewIsCommon] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);
  const addTaskDialogRef = useRef<HTMLDivElement>(null);
  const addTaskTitleRef = useRef<HTMLInputElement>(null);
  const addTaskOpenerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isAddModalOpen) return;
    addTaskTitleRef.current?.focus();
    if (isManagerOrAdmin && currentWorkspace?.id) {
      fetch(`${API_URL}/teams`, { headers: getAuthHeaders() })
        .then((res) => (res.ok ? res.json() : []))
        .then((data) => {
          if (Array.isArray(data)) {
            setWorkspaceTeams(
              data.filter(
                (t): t is { id: number; name: string } =>
                  Boolean(t && typeof t === "object" && "id" in t && "name" in t),
              ),
            );
          }
        })
        .catch(() => {});
    }
    return () => {
      if (addTaskOpenerRef.current?.isConnected) addTaskOpenerRef.current.focus();
      addTaskOpenerRef.current = null;
    };
  }, [isAddModalOpen, isManagerOrAdmin, currentWorkspace?.id]);

  const handleAddTaskDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && !submitting) {
      event.preventDefault();
      setIsAddModalOpen(false);
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const controls = dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/tasks`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDescription.trim() || undefined,
          status: targetStatus,
          priority: newPriority,
          teamId: isManagerOrAdmin && newTeamId ? Number(newTeamId) : undefined,
          isCommon: isManagerOrAdmin ? newIsCommon : undefined,
          projectId: projectId ? parseInt(projectId, 10) : undefined,
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The task could not be created"));
        return;
      }
      setNewTitle("");
      setNewDescription("");
      setNewTeamId("");
      setNewIsCommon(false);
      setIsAddModalOpen(false);
      reload();
    } catch (err) {
      console.error("Failed to create task:", err);
      toast.error("The task could not be created");
    } finally {
      setSubmitting(false);
    }
  };

  const moveTask = async (taskId: number, status: TaskStatus) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task || normalizeTaskStatus(task.status) === status) return;
    const previous = task.status;
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status } : t)));
    const failure = await updateTaskStatus(taskId, status);
    if (failure) {
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: previous } : t)));
      toast.error(failure);
    }
  };

  const openAddTask = (status: TaskStatus) => {
    if (!canCreateTask) return;
    addTaskOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTargetStatus(status);
    setIsAddModalOpen(true);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFBFC] overflow-hidden select-none w-full">
      {/* Board Toolbar */}
      <div className="h-12 border-b border-gray-100 px-5 bg-white flex items-center justify-between shrink-0">
        {canCreateTask ? (
          <button
            onClick={() => openAddTask("todo")}
            className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-[11.5px] font-bold text-indigo-600 shadow-sm hover:bg-indigo-50 transition-colors"
          >
            <Plus size={14} strokeWidth={2.5} />
            Add Task
          </button>
        ) : (
          <span />
        )}
        {canMoveTasks && <span className="hidden sm:inline text-[11.5px] font-medium text-gray-600">Drag cards between columns to change their status</span>}
      </div>

      {loading ? (
        <div className="flex-1 flex justify-center items-center">
          <div className="h-7 w-7 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : error ? (
        <ProjectTaskLoadError message={error} onRetry={() => void reload()} />
      ) : (
        <div className="flex-1 min-h-0 p-3.5 sm:p-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 overflow-y-auto xl:overflow-hidden">
          {TASK_STATUSES.map((col) => {
            const colTasks = tasks.filter((t) => normalizeTaskStatus(t.status) === col.id);
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  if (draggedTaskId !== null) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedTaskId !== null) moveTask(draggedTaskId, col.id);
                  setDraggedTaskId(null);
                }}
                className="flex flex-col justify-between rounded-2xl border border-gray-200/80 bg-[#F4F6F8]/60 p-2.5 sm:p-3 shadow-2xs overflow-hidden min-h-[240px] xl:h-full xl:min-h-0"
              >
                {/* Column Header */}
                <div className="flex items-center justify-between shrink-0 mb-2 px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${col.dotClass}`} />
                    <h3 className="text-[13.5px] font-black text-gray-900 truncate">{col.label}</h3>
                    <span className="text-[12px] font-bold text-gray-600 ml-0.5">{colTasks.length}</span>
                  </div>
                  {canCreateTask && (
                    <button
                      onClick={() => openAddTask(col.id)}
                      className="p-1 text-gray-600 hover:text-gray-700 rounded-lg hover:bg-gray-200/50 transition-colors"
                      title="Add task to column"
                      aria-label={`Add task to ${col.label}`}
                    >
                      <Plus size={15} strokeWidth={2.4} />
                    </button>
                  )}
                </div>

                {/* Column Tasks Container */}
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2 p-0.5">
                  {colTasks.length > 0 ? (
                    colTasks.map((task) => (
                      <div
                        key={task.id}
                        data-task-card-id={task.id}
                        role="button"
                        tabIndex={0}
                        draggable={canMoveTasks}
                        onDragStart={() => setDraggedTaskId(task.id)}
                        onDragEnd={() => setDraggedTaskId(null)}
                        onClick={() => setOpenTaskId(task.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setOpenTaskId(task.id);
                          }
                        }}
                        className={`group relative rounded-xl border border-gray-200/90 bg-white p-2.5 shadow-2xs hover:shadow-sm hover:border-gray-300 transition-all shrink-0 flex flex-col justify-between gap-2 cursor-pointer ${draggedTaskId === task.id ? "opacity-50" : ""}`}
                      >
                        <div className="flex items-start gap-1.5 min-w-0">
                          {col.id === "done" && (
                            <CheckCircle2 size={16} className="text-emerald-700 shrink-0 mt-0.5" strokeWidth={2.5} />
                          )}
                          <h4 className="text-[12.5px] font-bold text-[#111827] leading-snug line-clamp-2">{task.title}</h4>
                        </div>

                        {task.description && <p className="text-[11.5px] text-gray-500 line-clamp-2">{task.description}</p>}

                        {task.priority && (
                          <div className="flex items-center">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10.5px] font-extrabold tracking-wide uppercase ${
                                task.priority === "urgent"
                                  ? "bg-rose-50 text-rose-700"
                                  : task.priority === "high"
                                    ? "bg-amber-50 text-amber-700"
                                    : "bg-blue-50 text-blue-700"
                              }`}
                            >
                              {task.priority}
                            </span>
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-1 border-t border-gray-100 text-gray-600 text-[11px] font-semibold">
                          <div className="flex items-center gap-1.5 text-gray-700 font-bold truncate">
                            {task.assigneeName ? (
                              <>
                                <Avatar name={task.assigneeName} avatar={task.assigneeAvatar ?? undefined} size={20} />
                                <span className="truncate">{task.assigneeName}</span>
                              </>
                            ) : (
                              <span className="text-gray-600 font-semibold">Unassigned</span>
                            )}
                          </div>
                          {task.dueDate && (
                            <div className="flex items-center gap-1" title="Due date">
                              <Calendar size={12} strokeWidth={2.2} />
                              <span>{formatDueDate(task.dueDate)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-center p-4 text-gray-600">
                      <CheckSquare size={18} className="mb-1 text-gray-300" />
                      <p className="text-[11px]">No tasks</p>
                    </div>
                  )}
                </div>

                {canCreateTask && (
                  <div className="shrink-0 pt-1">
                    <button
                      onClick={() => openAddTask(col.id)}
                      className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-[12px] font-bold text-gray-500 hover:text-gray-900 hover:bg-white/80 transition-all text-left cursor-pointer"
                    >
                      <Plus size={15} strokeWidth={2.4} className="text-gray-600" />
                      <span>Add task</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <CardDetailModal
        taskId={openTaskId}
        isOpen={openTaskId !== null}
        onClose={() => setOpenTaskId(null)}
        onTaskUpdated={reload}
      />

      {/* Add Task Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div ref={addTaskDialogRef} role="dialog" aria-modal="true" aria-labelledby="project-add-task-dialog-title" tabIndex={-1} onKeyDown={handleAddTaskDialogKeyDown} className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center p-5 border-b border-gray-100">
              <h2 id="project-add-task-dialog-title" className="text-lg font-bold text-gray-900">Add New Task</h2>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 rounded-md text-gray-600 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateTask} className="p-5 space-y-4">
              <div>
                <label htmlFor="project-task-title" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Task Title</label>
                <input
                  ref={addTaskTitleRef}
                  id="project-task-title"
                  type="text"
                  required
                  maxLength={255}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Implement user authentication"
                  className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-800 placeholder:text-gray-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                />
              </div>

              <div>
                <label htmlFor="project-task-description" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Description</label>
                <textarea
                  id="project-task-description"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Task description or acceptance criteria..."
                  rows={2}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-800 placeholder:text-gray-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="project-task-status" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Status</label>
                  <select
                    id="project-task-status"
                    value={targetStatus}
                    onChange={(e) => setTargetStatus(e.target.value as TaskStatus)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                  >
                    {TASK_STATUSES.map((s) => (
                      <option key={s.id} value={s.id}>{s.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="project-task-priority" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Priority</label>
                  <select
                    id="project-task-priority"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              {isManagerOrAdmin && (
                <>
                  <div>
                    <label htmlFor="project-task-team" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                      Assign to Team (Optional)
                    </label>
                    <select
                      id="project-task-team"
                      value={newTeamId}
                      onChange={(e) => setNewTeamId(e.target.value ? Number(e.target.value) : "")}
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
                    >
                      <option value="">No team assigned</option>
                      {workspaceTeams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex items-start gap-2.5 cursor-pointer select-none rounded-xl border border-gray-200 bg-gray-50/70 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={newIsCommon}
                    onChange={(e) => setNewIsCommon(e.target.checked)}
                    className="mt-0.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div>
                    <span className="block text-xs font-semibold text-gray-800">
                      Common task
                    </span>
                    <span className="block text-[11px] text-gray-500">
                      Allows Team Leads to assign this task to any workspace member, not just their own team.
                    </span>
                  </div>
                </label>
                </>
              )}

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !newTitle.trim()}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl shadow-xs transition-colors"
                >
                  {submitting ? "Adding..." : "Add Task"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
