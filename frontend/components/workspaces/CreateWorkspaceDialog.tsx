"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";

export default function CreateWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const { createWorkspace } = useWorkspace();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const description = String(form.get("description") ?? "").trim();
    if (!name) {
      setError("Enter a workspace name.");
      return;
    }

    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const workspace = await createWorkspace(name, description || undefined);
      toast.success(`Created ${workspace.name}`);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error && !(failure instanceof TypeError) ? failure.message : "Could not create the workspace. Check your connection and try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} aria-labelledby="create-workspace-title" onCancel={(event) => {
      event.preventDefault();
      if (!pending.current) onClose();
    }} className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="create-workspace-title" className="text-lg font-bold">Create workspace</h2>
        <button type="button" aria-label="Close workspace form" onClick={onClose} disabled={busy} className="grid size-10 place-items-center rounded-lg hover:bg-slate-100"><X size={18} /></button>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-sm font-semibold">Workspace name
          <input name="name" maxLength={255} required disabled={busy} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-semibold">Description (optional)
          <textarea name="description" rows={3} maxLength={2000} disabled={busy} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
        </label>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <button type="submit" disabled={busy} className="min-h-11 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Creating…" : "Create workspace"}</button>
      </form>
    </dialog>
  );
}
