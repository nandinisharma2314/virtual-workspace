"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MailCheck, UserPlus, X } from "lucide-react";
import { API_URL, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";

type PendingInvite = {
  token: string;
  workspaceId: number;
  workspaceName: string;
  roleName: string;
  inviterName: string;
};

type IncomingJoinRequest = {
  id: number;
  workspaceId: number;
  workspaceName: string;
  email: string;
  name: string | null;
  message: string | null;
};

type OutgoingJoinRequest = {
  id: number;
  workspaceName: string;
};

type WorkspaceRoleLite = { id: number; name: string };

const DISMISS_KEY = "verify_banner_dismissed";
const noSubscription = () => () => {};

function fetchMyInvites(signal: AbortSignal): Promise<PendingInvite[]> {
  return fetch(`${API_URL}/workspaces/invites/mine`, { headers: getAuthHeaders(), signal })
    .then((res) => (res.ok ? res.json() : []))
    .catch(() => []);
}

function fetchMyJoinRequests(signal: AbortSignal): Promise<{
  incoming: IncomingJoinRequest[];
  outgoing: OutgoingJoinRequest[];
}> {
  return fetch(`${API_URL}/workspaces/join-requests/mine`, { headers: getAuthHeaders(), signal })
    .then((res) =>
      res.ok
        ? res.json()
        : { incoming: [], outgoing: [] },
    )
    .catch(() => ({ incoming: [], outgoing: [] }));
}

/**
 * Notices shown under the top bar: an unverified email address, and invitations to other
 * workspaces (only listed once the address is verified).
 */
export default function AccountNotices({ userId, email, emailVerified }: { userId?: number; email?: string; emailVerified?: boolean }) {
  const { refreshWorkspaces, switchToWorkspace } = useWorkspace();
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [joinIncoming, setJoinIncoming] = useState<IncomingJoinRequest[]>([]);
  const [joinOutgoing, setJoinOutgoing] = useState<OutgoingJoinRequest[]>([]);
  const [busyToken, setBusyToken] = useState<string | null>(null);
  const [busyRequestId, setBusyRequestId] = useState<number | null>(null);
  const [rolesByWorkspace, setRolesByWorkspace] = useState<
    Record<number, WorkspaceRoleLite[]>
  >({});
  const [selectedRoleByRequest, setSelectedRoleByRequest] = useState<
    Record<number, string>
  >({});
  const [isResending, setIsResending] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => () => mutation.current?.abort(), []);
  // Dismissal lasts for the browser session; the server render always shows the notice.
  const dismissalKey = `${DISMISS_KEY}:${userId}`;
  const readDismissed = useCallback(() => {
    try {
      return userId !== undefined && sessionStorage.getItem(dismissalKey) === "1";
    } catch {
      return false;
    }
  }, [dismissalKey, userId]);
  const dismissedEarlier = useSyncExternalStore(noSubscription, readDismissed, () => false);
  const [dismissedNow, setDismissedNow] = useState(false);
  const verifyDismissed = dismissedEarlier || dismissedNow;

  useEffect(() => {
    if (!emailVerified) return;
    const request = new AbortController();
    const token = getAuthToken();
    fetchMyInvites(AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])).then((list) => {
      if (!request.signal.aborted && getAuthToken() === token) setInvites(list);
    });
    return () => request.abort();
  }, [emailVerified]);

  // Join requests you can decide (admin side) and your own pending ones (requester side).
  useEffect(() => {
    const request = new AbortController();
    const token = getAuthToken();
    if (!token) return;
    fetchMyJoinRequests(AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])).then(
      (data) => {
        if (request.signal.aborted || getAuthToken() !== token) return;
        setJoinIncoming(data.incoming ?? []);
        setJoinOutgoing(data.outgoing ?? []);
      },
    );
    return () => request.abort();
  }, [userId]);

  // Roles are chosen before approving a join request, so load each request workspace's roles.
  useEffect(() => {
    if (joinIncoming.length === 0) return;
    const token = getAuthToken();
    if (!token) return;
    const missing = Array.from(new Set(joinIncoming.map((r) => r.workspaceId))).filter(
      (id) => !(id in rolesByWorkspace),
    );
    if (missing.length === 0) return;
    const request = new AbortController();
    Promise.all(
      missing.map(async (workspaceId) => {
        try {
          const res = await fetch(`${API_URL}/workspaces/${workspaceId}/roles`, {
            headers: getAuthHeaders(),
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
          });
          const roles = (res.ok ? await res.json() : []) as WorkspaceRoleLite[];
          return [workspaceId, roles] as const;
        } catch {
          return [workspaceId, [] as WorkspaceRoleLite[]] as const;
        }
      }),
    ).then((entries) => {
      if (request.signal.aborted || getAuthToken() !== token) return;
      setRolesByWorkspace((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });
    return () => request.abort();
    // rolesByWorkspace guards refetching; joinIncoming drives which workspaces are needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joinIncoming]);

  const resend = async () => {
    const token = getAuthToken();
    if (!token || mutation.current) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && getAuthToken() === token;
    mutation.current = request;
    setIsResending(true);
    try {
      const res = await fetch(`${API_URL}/auth/resend-verification`, {
        method: "POST",
        headers: getAuthHeaders(),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      });
      if (!res.ok) {
        const message = await readApiError(res, "The email could not be sent.");
        if (current()) toast.error(message);
        return;
      }
      const data = await res.json();
      if (current()) toast.success(data.message || "Verification email sent.");
    } catch {
      if (current()) toast.error("The email could not be sent. Check your connection.");
    } finally {
      mutation.current = null;
      if (!request.signal.aborted) setIsResending(false);
    }
  };

  const dismissVerify = () => {
    setDismissedNow(true);
    try {
      if (userId !== undefined) sessionStorage.setItem(dismissalKey, "1");
    } catch {
      // private mode: dismissed for this page only
    }
  };

  const respond = useCallback(
    async (invite: PendingInvite, action: "accept" | "decline") => {
      const token = getAuthToken();
      if (!token || mutation.current) return;
      const request = new AbortController();
      const current = () => !request.signal.aborted && getAuthToken() === token;
      mutation.current = request;
      setBusyToken(invite.token);
      try {
        const res = await fetch(`${API_URL}/workspaces/invites/${action}`, {
          method: "POST",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ token: invite.token }),
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
        });
        if (!current()) return;
        if (!res.ok) {
          const message = await readApiError(res, `The invitation could not be ${action === "accept" ? "accepted" : "declined"}.`);
          if (current()) toast.error(message);
          return;
        }
        setInvites((prev) => prev.filter((i) => i.token !== invite.token));
        if (action === "accept") {
          const list = await refreshWorkspaces();
          if (!current()) return;
          const joined = list.find((w) => w.id === invite.workspaceId);
          toast.success(`You joined ${invite.workspaceName}.`);
          if (joined) switchToWorkspace(joined);
        }
      } catch {
        if (current()) toast.error("The invitation response could not be confirmed. Check your connection and try again.");
      } finally {
        mutation.current = null;
        if (!request.signal.aborted) setBusyToken(null);
      }
    },
    [refreshWorkspaces, switchToWorkspace],
  );

  /** Admin side of a join request: accepting sends the usual emailed invitation. */
  const respondJoin = useCallback(
    async (request: IncomingJoinRequest, action: "accept" | "decline") => {
      const token = getAuthToken();
      if (!token || mutation.current) return;
      const controller = new AbortController();
      const current = () => !controller.signal.aborted && getAuthToken() === token;
      mutation.current = controller;
      setBusyRequestId(request.id);
      try {
        const chosenRoleId = selectedRoleByRequest[request.id];
        const res = await fetch(
          `${API_URL}/workspaces/${request.workspaceId}/join-requests/${request.id}/${action}`,
          {
            method: "POST",
            headers: getAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(
              action === "accept" && chosenRoleId ? { roleId: Number(chosenRoleId) } : {},
            ),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
          },
        );
        if (!current()) return;
        if (!res.ok) {
          const message = await readApiError(
            res,
            `The join request could not be ${action === "accept" ? "accepted" : "declined"}.`,
          );
          if (current()) {
            if (res.status === 404) setJoinIncoming((prev) => prev.filter((r) => r.id !== request.id));
            toast.error(message);
          }
          return;
        }
        const { invitationDelivery } = await res.json();
        if (!current()) return;
        setJoinIncoming((prev) => prev.filter((r) => r.id !== request.id));
        if (action === "decline") toast.success("Join request declined.");
        else if (invitationDelivery === "failed") {
          toast.warning("Request approved. Email delivery failed. Share or resend the invitation from workspace settings.");
        } else if (invitationDelivery === "not-needed") toast.success("Request approved. The requester is already a member.");
        else toast.success(`Invitation emailed to ${request.email}.`);
      } catch {
        if (current()) toast.error("The response could not be confirmed. Check your connection and try again.");
      } finally {
        mutation.current = null;
        if (!controller.signal.aborted) setBusyRequestId(null);
      }
    },
    [selectedRoleByRequest],
  );

  const showVerify = emailVerified === false && !verifyDismissed;
  const visibleInvites = emailVerified ? invites : [];
  if (
    !showVerify &&
    visibleInvites.length === 0 &&
    joinIncoming.length === 0 &&
    joinOutgoing.length === 0
  )
    return null;

  return (
    <div className="shrink-0 space-y-px border-b border-gray-200/80">
      {showVerify && (
        <div role="region" aria-label="Email verification reminder" className="flex items-center gap-3 bg-amber-50 px-4 py-2 text-[12px] text-amber-900">
          <MailCheck size={15} className="shrink-0 text-amber-600" />
          <p className="flex-1 min-w-0">
            Please verify <span className="font-bold break-all">{email}</span> using the link we emailed you, so teammates can invite you to their workspaces.{" "}
            <button onClick={resend} disabled={isResending} className="font-bold underline hover:no-underline disabled:opacity-60">
              {isResending ? "Sending email…" : "Resend email"}
            </button>
            <span role="status" className="sr-only">{isResending ? "Sending verification email…" : ""}</span>
          </p>
          <button onClick={dismissVerify} aria-label="Dismiss" className="rounded p-1 text-amber-700 hover:bg-amber-100">
            <X size={14} />
          </button>
        </div>
      )}
      {visibleInvites.slice(0, 3).map((invite) => (
        <div key={invite.token} className="flex flex-wrap items-center gap-3 bg-indigo-50 px-4 py-2 text-[12px] text-indigo-900">
          <UserPlus size={15} className="shrink-0 text-indigo-600" />
          <p className="flex-1 min-w-0">
            <span className="font-bold">{invite.inviterName}</span> invited you to join{" "}
            <span className="font-bold">{invite.workspaceName}</span> as {invite.roleName}.
          </p>
          <div className="flex gap-2">
            <button
              disabled={busyToken !== null}
              onClick={() => respond(invite, "accept")}
              className="rounded-lg bg-indigo-600 px-3 py-1 font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              Join
            </button>
            <button
              disabled={busyToken !== null}
              onClick={() => respond(invite, "decline")}
              className="rounded-lg border border-indigo-200 bg-white px-3 py-1 font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
            >
              Decline
            </button>
          </div>
        </div>
      ))}
      {joinIncoming.slice(0, 3).map((request) => (
        <div key={`join-${request.id}`} className="flex flex-wrap items-center gap-3 bg-emerald-50 px-4 py-2 text-[12px] text-emerald-900">
          <UserPlus size={15} className="shrink-0 text-emerald-600" />
          <p className="flex-1 min-w-0">
            <span className="font-bold">{request.name || request.email}</span> requested to join{" "}
            <span className="font-bold">{request.workspaceName}</span> as {request.email}.
            {request.message && (
              <span className="mt-0.5 block italic text-emerald-800/80">
                &ldquo;{request.message}&rdquo;
              </span>
            )}
          </p>
          <div className="flex gap-2 items-center">
            {rolesByWorkspace[request.workspaceId] &&
              rolesByWorkspace[request.workspaceId].length > 0 && (
                <select
                  aria-label="Role to assign on approval"
                  value={selectedRoleByRequest[request.id] ?? ""}
                  onChange={(e) =>
                    setSelectedRoleByRequest((prev) => ({
                      ...prev,
                      [request.id]: e.target.value,
                    }))
                  }
                  className="rounded-lg border border-emerald-200 bg-white px-2 py-1 text-[11px] font-bold text-emerald-800"
                >
                  <option value="" disabled>Choose a role</option>
                  {rolesByWorkspace[request.workspaceId].map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              )}
            <button
              disabled={
                busyRequestId !== null ||
                busyToken !== null ||
                rolesByWorkspace[request.workspaceId] === undefined ||
                ((rolesByWorkspace[request.workspaceId]?.length ?? 0) > 0 &&
                  !selectedRoleByRequest[request.id])
              }
              onClick={() => respondJoin(request, "accept")}
              className="rounded-lg bg-emerald-600 px-3 py-1 font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              Approve & invite
            </button>
            <button
              disabled={busyRequestId !== null || busyToken !== null}
              onClick={() => respondJoin(request, "decline")}
              className="rounded-lg border border-emerald-200 bg-white px-3 py-1 font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
            >
              Decline
            </button>
          </div>
        </div>
      ))}
      {joinOutgoing.slice(0, 3).map((request) => (
        <div key={`outgoing-${request.id}`} className="flex flex-wrap items-center gap-3 bg-amber-50 px-4 py-2 text-[12px] text-amber-900">
          <MailCheck size={15} className="shrink-0 text-amber-600" />
          <p className="flex-1 min-w-0">
            Your request to join <span className="font-bold">{request.workspaceName}</span> is
            waiting for a workspace admin to review it.
          </p>
        </div>
      ))}
    </div>
  );
}
