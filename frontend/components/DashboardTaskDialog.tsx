"use client";

import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { API_URL, getAuthHeaders, NETWORK_ERROR_MESSAGE, readApiError } from "@/lib/apis";
import type { DashboardScope, DashboardTaskFilter } from "@/lib/dashboardTypes";
import { statusLabel } from "@/lib/tasks";

function DashboardDialog({ title, onClose, busy = false, children }: {
  title: string; onClose: () => void; busy?: boolean; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={headingId} onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }} className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 id={headingId} className="text-lg font-bold">{title}</h2>
        <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-slate-100 disabled:opacity-50" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={20} /></button>
      </div>
      {children}
    </dialog>
  );
}

type TaskListPage = {
  items: { id: number; title: string; status: string; dueDate: string | null }[];
  nextCursor: number | null;
};

export function DashboardTaskList({ workspaceId, scope, filter, title, onClose, onOpenTask }: {
  workspaceId: string; scope: DashboardScope; filter: DashboardTaskFilter; title: string;
  onClose: () => void; onOpenTask: (id: number) => void;
}) {
  const [page, setPage] = useState<TaskListPage>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async (before?: number) => {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setMessage("");
    const params = new URLSearchParams({ filter, scope, tzOffset: String(-new Date().getTimezoneOffset()) });
    if (before !== undefined) params.set("before", String(before));
    const headers = new Headers(getAuthHeaders());
    headers.set("x-workspace-id", workspaceId);
    try {
      const response = await fetch(`${API_URL}/dashboard/tasks?${params}`, {
        headers, cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
      });
      if (request.signal.aborted) return;
      if (response.status === 401 || response.status === 403) setPage(undefined);
      if (!response.ok) throw new Error(await readApiError(response, "Could not load these tasks."));
      const next: TaskListPage = await response.json();
      if (request.signal.aborted) return;
      setPage((previous) => before && previous
        ? { ...next, items: [...previous.items, ...next.items] }
        : next);
    } catch (error) {
      if (!request.signal.aborted) setMessage(error instanceof Error && error.name === "Error" ? error.message : NETWORK_ERROR_MESSAGE);
    } finally {
      if (active.current === request) active.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }, [filter, scope, workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => {
      window.clearTimeout(timer);
      active.current?.abort();
      active.current = null;
    };
  }, [load]);

  return (
    <DashboardDialog title={title} onClose={onClose}>
      {page?.items.length ? (
        <ul className="divide-y divide-slate-100">
          {page.items.map((item) => (
            <li key={item.id}><button type="button" className="min-h-11 w-full rounded-xl px-3 py-2 text-left hover:bg-indigo-50" onClick={() => onOpenTask(item.id)}>
              <span className="block break-words text-sm font-semibold">{item.title}</span>
              <span className="text-xs text-slate-600">{statusLabel(item.status)}{item.dueDate ? ` · Due ${item.dueDate.slice(0, 10)}` : ""}</span>
            </button></li>
          ))}
        </ul>
      ) : page && !message ? <p className="text-sm text-slate-600">No tasks match this total.</p> : null}
      {message && <p role="alert" className="mt-3 text-sm text-rose-700">{message}</p>}
      {busy && <p role="status" className="mt-3 text-sm text-slate-600">Loading tasks…</p>}
      {!busy && (message || page?.nextCursor != null) && (
        <button type="button" className="mt-3 min-h-11 font-semibold text-indigo-700 hover:underline" onClick={() => void load(page?.nextCursor ?? undefined)}>
          {message ? "Try again" : "Load more tasks"}
        </button>
      )}
    </DashboardDialog>
  );
}

export function DashboardCreateTask({ workspaceId, onClose, onCreated }: {
  workspaceId: string; onClose: () => void; onCreated: (id: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (request.current) return;
    const values = new FormData(event.currentTarget);
    const title = String(values.get("title") ?? "").trim();
    const dueDate = String(values.get("dueDate") ?? "");
    if (!title) {
      setMessage("Enter a task title.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    const headers = new Headers(getAuthHeaders({ "Content-Type": "application/json" }));
    headers.set("x-workspace-id", workspaceId);
    try {
      const response = await fetch(`${API_URL}/tasks`, {
        method: "POST", headers, body: JSON.stringify({ title, ...(dueDate ? { dueDate } : {}) }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) throw new Error(await readApiError(response, "Could not create the task."));
      const created: { id: number } = await response.json();
      if (!controller.signal.aborted) onCreated(created.id);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error && error.name === "Error" ? error.message : NETWORK_ERROR_MESSAGE);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <DashboardDialog title="Create task" onClose={onClose} busy={busy}>
      <p className="mb-3 text-sm text-slate-600">The task will be assigned to you.</p>
      <form className="space-y-4" onSubmit={create}>
        <label className="block text-sm font-semibold">Title
          <input name="title" required maxLength={255} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-semibold">Due date (optional)
          <input name="dueDate" type="date" className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
        </label>
        {message && <p role="alert" className="text-sm text-rose-700">{message}</p>}
        <button type="submit" disabled={busy} className="min-h-11 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Creating…" : "Create task"}</button>
      </form>
    </DashboardDialog>
  );
}
