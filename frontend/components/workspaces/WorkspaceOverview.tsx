"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Clock3, Hash, LayoutGrid, MessageSquare, Plus, Settings, UserPlus, Users, X } from "lucide-react";
import type { Socket } from "socket.io-client";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import type { BoardRecord } from "@/lib/boardTypes";
import { openSocket } from "@/lib/socket";
import { toast } from "@/lib/toast";
import { useWorkspaceResource } from "@/lib/useWorkspaceResource";
import type { Workspace } from "@/lib/WorkspaceContext";
import { getWorkspaceHistory, saveWorkspaceHistory } from "@/lib/workspaceHistory";
import CreateBoardModal from "@/components/boards/CreateBoardModal";

type Channel = {
  id: string;
  name: string;
  description: string | null;
  unreadCount: number;
  canInvite: boolean;
  latestMessage: { text: string; senderName: string; createdAt: string } | null;
};

const button = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-700 hover:border-indigo-300 hover:text-indigo-800 disabled:opacity-50";
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const link = "font-semibold text-indigo-700 hover:underline";
const field = "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm";

function readCache(key: string): unknown {
  try { return JSON.parse(sessionStorage.getItem(key) ?? "null"); } catch { return null; }
}

function writeCache(key: string, value: unknown) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Drafts still stay in this view. */ }
}

function SectionError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-100 bg-rose-50 p-3 text-sm text-rose-800">
      <p>{message}</p>
      <button type="button" className={button} onClick={retry}>Retry</button>
    </div>
  );
}

type Action = { kind: "create" } | { kind: "invite"; channel: Channel };

function ChannelActionDialog({ action, workspaceId, onClose, onSaved }: {
  action: Action;
  workspaceId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      pending.current?.abort();
      element?.close();
    };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const invite = action.kind === "invite";
    const name = String(form.get("name") ?? "").trim();
    if (!invite && !name) {
      setError("Enter a channel name.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");

    const headers = new Headers(getAuthHeaders({ "Content-Type": "application/json" }));
    headers.set("x-workspace-id", String(workspaceId));
    const current = () => !controller.signal.aborted;
    try {
      const path = invite ? `/chat/members/${encodeURIComponent(action.channel.id)}` : "/chat/channels";
      const response = await fetch(API_URL + path, {
        method: "POST", headers,
        body: JSON.stringify(invite
          ? { email: String(form.get("email") ?? "").trim(), workspaceMembersOnly: true }
          : { name, description: String(form.get("description") ?? "").trim() }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) throw new Error(await readApiError(response, invite ? "Could not invite this member." : "Could not create the channel."));
      const data: { success?: boolean; message?: string } = await response.json();
      if (data.success === false) throw new Error(data.message ?? "Could not invite this member.");
      if (current()) {
        toast.success(invite ? "Channel invitation sent." : "Channel created.");
        onSaved();
      }
    } catch (failure) {
      if (current()) setError(failure instanceof Error && failure.name === "Error" ? failure.message : "Check your connection and try again.");
    } finally {
      pending.current = null;
      if (current()) setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} aria-labelledby="workspace-channel-action-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }} className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="workspace-channel-action-title" className="text-lg font-bold">{action.kind === "invite" ? `Invite to #${action.channel.name}` : "Create channel"}</h2>
        <button type="button" aria-label="Close channel form" onClick={onClose} disabled={busy} className="grid size-10 place-items-center rounded-lg hover:bg-slate-100"><X size={18} /></button>
      </div>
      <form onSubmit={submit} className="space-y-4">
        {action.kind === "invite" ? (
          <label className="block text-sm font-semibold">Workspace member’s email
            <input name="email" type="email" autoComplete="email" maxLength={255} required disabled={busy} className={field} />
          </label>
        ) : (
          <>
            <label className="block text-sm font-semibold">Channel name
              <input name="name" maxLength={80} required disabled={busy} className={field} />
            </label>
            <label className="block text-sm font-semibold">Description (optional)
              <textarea name="description" rows={3} maxLength={1000} disabled={busy} className={field} />
            </label>
          </>
        )}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <button type="submit" disabled={busy} className={primary}>{busy ? "Saving…" : action.kind === "invite" ? "Send channel invitation" : "Create channel"}</button>
      </form>
    </dialog>
  );
}

export default function WorkspaceOverview({ workspace, userId }: { workspace: Workspace; userId: number }) {
  const { id: workspaceId } = workspace;
  const channels = useWorkspaceResource<Channel[]>("/chat/channels", "Channels could not be loaded.", workspaceId);
  const boards = useWorkspaceResource<BoardRecord[]>("/boards", "Boards could not be loaded.", workspaceId);
  const reloadChannels = channels.reload;
  const reloadBoards = boards.reload;
  const key = `nannex:workspace-overview:${userId}:${workspaceId}`;
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [hidden, setHidden] = useState(() => {
    const cached = readCache(`${key}:hidden`);
    return Array.isArray(cached) ? cached.filter((item): item is string => typeof item === "string") : [];
  });
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const cached = readCache(`${key}:drafts`);
    if (!cached || typeof cached !== "object" || Array.isArray(cached)) return {};
    return Object.fromEntries(Object.entries(cached).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  });
  const draftRef = useRef(drafts);
  const [activeReply, setActiveReply] = useState<string>();
  const replyField = useRef<HTMLTextAreaElement>(null);
  const [replyStatus, setReplyStatus] = useState<{ channelId: string; error: boolean; message: string }>();
  const [sending, setSending] = useState<string>();
  const sendingRef = useRef<string | null>(null);
  const [action, setAction] = useState<Action>();
  const [createBoard, setCreateBoard] = useState(false);
  const socket = useRef<Socket | null>(null);

  useEffect(() => {
    if (activeReply) replyField.current?.focus();
  }, [activeReply]);

  useEffect(() => {
    const connection = openSocket();
    socket.current = connection;
    let readTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshChannels = () => {
      clearTimeout(readTimer);
      readTimer = setTimeout(reloadChannels, 250);
    };
    const onActivity = (event: { workspaceId: number; isDirect?: boolean }) => {
      if (event.workspaceId === workspaceId && !event.isDirect) refreshChannels();
    };
    const onBoardChange = (event: { workspaceId: number }) => {
      if (event.workspaceId === workspaceId) void reloadBoards();
    };
    connection.on("conversation_activity", onActivity);
    connection.on("board_changed", onBoardChange);
    window.addEventListener("focus", refreshChannels);
    window.addEventListener("conversation-read", refreshChannels);
    return () => {
      socket.current = null;
      clearTimeout(readTimer);
      connection.disconnect();
      window.removeEventListener("focus", refreshChannels);
      window.removeEventListener("conversation-read", refreshChannels);
    };
  }, [reloadBoards, reloadChannels, workspaceId]);

  const [history] = useState(() => getWorkspaceHistory(userId, workspaceId));
  const verifiedChannels = channels.data;
  const verifiedBoards = boards.data;
  useEffect(() => {
    const accessible = history.filter((entry) => entry.kind === "channel"
      ? !verifiedChannels || verifiedChannels.some((channel) => channel.id === entry.id)
      : !verifiedBoards || verifiedBoards.some((board) => String(board.id) === entry.id));
    if (accessible.length < history.length) saveWorkspaceHistory(userId, workspaceId, accessible);
  }, [history, userId, verifiedBoards, verifiedChannels, workspaceId]);

  const updateDraft = (id: string, value: string) => {
    const next = { ...draftRef.current };
    if (value) next[id] = value;
    else delete next[id];
    draftRef.current = next;
    writeCache(`${key}:drafts`, next);
    setDrafts(next);
  };

  const send = async (event: FormEvent<HTMLFormElement>, channelId: string) => {
    event.preventDefault();
    const draft = draftRef.current[channelId]?.trim();
    if (!draft || sendingRef.current) return;
    const connection = socket.current;
    if (!connection?.connected) {
      setReplyStatus({ channelId, error: true, message: "Chat is reconnecting. Your reply is kept here. Try again." });
      return;
    }

    sendingRef.current = channelId;
    setSending(channelId);
    setReplyStatus(undefined);
    const current = () => socket.current === connection;
    try {
      const result: { ok?: boolean; error?: string; channelId?: string } = await connection.timeout(10_000).emitWithAck("send_message", { channelId, text: draft });
      if (!current()) return;
      if (result?.ok === false || result?.channelId !== channelId) {
        setReplyStatus({ channelId, error: true, message: result?.error ?? "The reply could not be sent." });
        return;
      }
      updateDraft(channelId, "");
      setReplyStatus({ channelId, error: false, message: "Reply sent." });
      void reloadChannels();
    } catch {
      if (current()) setReplyStatus({ channelId, error: true, message: "Delivery could not be confirmed. Your reply is kept here." });
    } finally {
      sendingRef.current = null;
      if (current()) setSending(undefined);
    }
  };

  const permitted = (permission: string) => Boolean(workspace.isOwner || workspace.currentMember?.permissions.includes(permission));
  const canManage = permitted("workspace:manage");
  const canInvite = permitted("members:invite");
  const canViewMembers = canInvite || permitted("roles:manage") || permitted("members:assign_role") || permitted("members:remove");
  const allChannels = channels.data ?? [];
  const hiddenCount = allChannels.filter((channel) => hidden.includes(channel.id)).length;
  const availableChannels = allChannels.filter((channel) => !hidden.includes(channel.id) && (!unreadOnly || channel.unreadCount > 0));
  const recent = history.flatMap((entry) => {
    if (entry.kind === "channel") {
      const channel = confirmedChannel(entry.id);
      return channel ? [{ ...entry, title: `#${channel.name}`, href: channelHref(channel.id) }] : [];
    }
    const board = boards.data?.find(({ id }) => String(id) === entry.id);
    return board ? [{ ...entry, title: board.title, href: `/boards?id=${board.id}` }] : [];
  });

  function confirmedChannel(id: string) {
    return channels.data?.find((channel) => channel.id === id);
  }

  function channelHref(id: string) {
    return `/chat?channel=${encodeURIComponent(id)}`;
  }

  const updateHidden = (value: string[]) => {
    setHidden(value);
    writeCache(`${key}:hidden`, value);
  };

  return (
    <section aria-labelledby="workspace-overview-heading" className="space-y-4">
      <header className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="workspace-overview-heading" className="break-words text-xl font-bold">{workspace.name}</h2>
            {workspace.description && <p className="mt-1 break-words text-sm text-slate-600">{workspace.description}</p>}
          </div>
          <nav aria-label="Active workspace actions" className="flex flex-wrap gap-2">
            {canViewMembers && <Link className={button} href="/workspaces/settings#members"><Users size={15} /> Members</Link>}
            {canInvite && <Link className={button} href="/workspaces/settings#invite"><UserPlus size={15} /> Invite to workspace</Link>}
            {(canManage || canViewMembers || permitted("teams:manage")) && <Link className={button} href={canManage ? "/workspaces/settings#general" : "/workspaces/settings"}><Settings size={15} /> Workspace settings</Link>}
            <Link className={button} href="/projects">Projects</Link>
            <Link className={button} href="/templates">Templates</Link>
          </nav>
        </div>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(15rem,1fr)]">
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="channels-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 id="channels-heading" className="text-base font-bold">Channel activity</h3>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setUnreadOnly((value) => !value)} aria-pressed={unreadOnly}
                className={`${button} aria-pressed:border-indigo-300 aria-pressed:bg-indigo-50 aria-pressed:text-indigo-800`}>Unread only</button>
              {permitted("channels:create") && <button type="button" className={button} onClick={() => setAction({ kind: "create" })}><Plus size={15} /> Create channel</button>}
            </div>
          </div>
          {hiddenCount > 0 && <button type="button" className={link} onClick={() => updateHidden([])}>Restore {hiddenCount} hidden {hiddenCount === 1 ? "preview" : "previews"}</button>}
          {channels.error && <SectionError message={channels.error} retry={() => void reloadChannels()} />}
          {channels.loading && !channels.data && <p role="status" className="text-sm text-slate-600">Loading channels…</p>}
          {channels.data && !availableChannels.length && <p className="py-3 text-sm text-slate-600">{unreadOnly ? "No unread previews." : hiddenCount ? "Your channel previews are hidden." : "No channels to show yet."}</p>}
          {availableChannels.map((channel) => {
            const replying = activeReply === channel.id;
            const status = replyStatus?.channelId === channel.id ? replyStatus : undefined;
            const draft = drafts[channel.id] ?? "";
            return (
              <article key={channel.id} className="space-y-3 rounded-xl border border-slate-200 p-3 sm:p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={channelHref(channel.id)} className={`flex min-w-0 items-center gap-2 break-all text-sm ${link}`}><Hash size={16} className="shrink-0" />{channel.name}</Link>
                  {channel.unreadCount > 0 && <span className="shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-800">{channel.unreadCount} unread</span>}
                </div>
                {channel.description && <p className="break-words text-sm text-slate-600">{channel.description}</p>}
                {channel.latestMessage ? (
                  <div className="space-y-1 rounded-lg bg-slate-50 p-2.5">
                    <div className="flex flex-wrap gap-x-2 text-xs text-slate-600">
                      <span className="font-semibold text-slate-800">{channel.latestMessage.senderName}</span>
                      <time dateTime={channel.latestMessage.createdAt}>{new Date(channel.latestMessage.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>
                    </div>
                    <p className="line-clamp-2 break-words text-sm">{channel.latestMessage.text || "Shared an attachment"}</p>
                  </div>
                ) : <p className="text-sm text-slate-600">No messages yet.</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" aria-label={replying ? `Close quick reply in #${channel.name}` : `Reply in #${channel.name}`} aria-expanded={replying} className={button} onClick={() => setActiveReply(replying ? undefined : channel.id)}><MessageSquare size={14} /> {replying ? "Close reply" : "Reply"}</button>
                  {channel.canInvite && <button type="button" className={button} onClick={() => setAction({ kind: "invite", channel })}>Invite to channel</button>}
                  <button type="button" aria-label={`Dismiss #${channel.name} preview`} className={button} onClick={() => {
                    if (replying) setActiveReply(undefined);
                    updateHidden([...hidden, channel.id]);
                  }}>Dismiss</button>
                </div>
                {replying && (
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void send(event, channel.id)}>
                    <label className="min-w-40 flex-1 text-sm font-semibold">Quick reply in #{channel.name}
                      <textarea ref={replyField} rows={2} value={draft} maxLength={10_000} disabled={sending === channel.id} className={field} onChange={(event) => updateDraft(channel.id, event.target.value)} />
                    </label>
                    <button type="submit" className={primary} disabled={!!sending || !draft.trim()}>{sending === channel.id ? "Sending…" : "Send reply"}</button>
                  </form>
                )}
                {status && <p role={status.error ? "alert" : "status"} className={`text-sm ${status.error ? "text-rose-700" : "text-emerald-700"}`}>{status.message}</p>}
              </article>
            );
          })}
        </section>

        <aside className="min-w-0 space-y-4">
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="recent-heading">
            <h3 id="recent-heading" className="flex items-center gap-2 text-base font-bold"><Clock3 size={16} /> Recently viewed</h3>
            {recent.length ? <ul className="space-y-2">{recent.map((entry) => (
              <li key={`${entry.kind}:${entry.id}`}><Link className={`block break-words text-sm ${link}`} href={entry.href}>{entry.title}</Link></li>
            ))}</ul> : (
              <p className="text-sm text-slate-600">
                {channels.loading || boards.loading ? "Checking available history…" : channels.error || boards.error
                  ? "Some history could not be checked."
                  : "Boards and channels you open will appear here."}
              </p>
            )}
          </section>
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="boards-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="boards-heading" className="flex items-center gap-2 text-base font-bold"><LayoutGrid size={16} /> Boards</h3>
              <Link className={`text-sm ${link}`} href="/boards">View boards</Link>
            </div>
            {boards.error && <SectionError message={boards.error} retry={() => void reloadBoards()} />}
            {boards.loading && !boards.data && <p role="status" className="text-sm text-slate-600">Loading boards…</p>}
            {boards.data?.length ? <ul className="space-y-2">{boards.data.slice(0, 6).map((board) => (
              <li key={board.id}><Link href={`/boards?id=${board.id}`} className={`block break-words text-sm ${link}`}>{board.title}</Link></li>
            ))}</ul> : boards.data && <p className="text-sm text-slate-600">No boards yet.</p>}
            {permitted("boards:create") && <button type="button" className={button} onClick={() => setCreateBoard(true)}><Plus size={15} /> Create board</button>}
          </section>
        </aside>
      </div>

      {action && <ChannelActionDialog action={action} workspaceId={workspaceId} onClose={() => setAction(undefined)} onSaved={() => { setAction(undefined); void reloadChannels(); }} />}
      <CreateBoardModal isOpen={createBoard} onClose={() => setCreateBoard(false)} defaultWorkspace={workspace.name} onBoardCreated={() => void reloadBoards()} />
    </section>
  );
}
