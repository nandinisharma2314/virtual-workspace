"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Mail, RefreshCw } from "lucide-react";
import { subscribeToProfileChanges } from "@/lib/apis";
import { useWorkspaceResource } from "@/lib/useWorkspaceResource";

type Invitation = { token: string; workspaceName: string; roleName: string; expiresAt: string };
const retryStyle = "rounded-lg px-2 py-1 text-sm font-semibold text-indigo-700 hover:bg-indigo-50";

export default function WorkspaceAccessActivity() {
  const invites = useWorkspaceResource<Invitation[]>("/workspaces/invites/mine", "Invitations could not be loaded.");
  const reloadInvites = invites.reload;

  useEffect(() => {
    const reload = () => { void reloadInvites(); };
    const unsubscribe = subscribeToProfileChanges(reload);
    window.addEventListener("focus", reload);
    return () => { unsubscribe(); window.removeEventListener("focus", reload); };
  }, [reloadInvites]);

  return (
    <section aria-labelledby="workspace-access-heading" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="workspace-access-heading" className="text-lg font-bold">Incoming invitations</h2>
        <button type="button" aria-label="Refresh invitations" title="Refresh invitations"
          className="grid size-10 shrink-0 place-items-center rounded-xl text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          disabled={invites.loading} onClick={() => void reloadInvites()}>
          <RefreshCw size={17} aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-2">
        {invites.error && <p role="alert" className="text-sm text-rose-700">{invites.error} <button type="button" className={retryStyle} onClick={() => void reloadInvites()}>Retry</button></p>}
        {invites.loading && !invites.data && <p role="status" className="text-sm text-slate-600">Loading invitations…</p>}
        {invites.data?.length ? (
          <ul className="divide-y divide-slate-100">
            {invites.data.map((invite) => (
              <li key={invite.token} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 break-words text-sm font-semibold"><Mail size={14} aria-hidden="true" />{invite.workspaceName}</p>
                  <p className="text-xs text-slate-600">{invite.roleName} · Expires <time dateTime={invite.expiresAt}>{new Date(invite.expiresAt).toLocaleDateString()}</time></p>
                </div>
                <Link prefetch={false} className={retryStyle} href={`/invite/${encodeURIComponent(invite.token)}`}>Review invitation</Link>
              </li>
            ))}
          </ul>
        ) : invites.data && !invites.error ? <p className="text-sm text-slate-600">No pending invitations.</p> : null}
      </div>

    </section>
  );
}
