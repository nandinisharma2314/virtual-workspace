"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Building, CheckCircle2 } from "lucide-react";
import {
  API_URL,
  decodeToken,
  getAuthHeaders,
  getAuthToken,
  hasValidSession,
  navigateAfterSessionChange,
  readApiError,
  revalidateCurrentSession,
  setActiveWorkspaceId,
  signOutTo,
  subscribeToSession,
} from "@/lib/apis";
import { workspaceLogoSrc } from "@/lib/emailFlow";

type InviteStatus = "pending" | "expired" | "revoked" | "accepted" | "declined";
type Invite = {
  status: InviteStatus;
  expiresAt: string;
  workspaceId: number;
  workspaceName: string;
  slug: string;
  logo: string | null;
  logoFileId: number | null;
  roleName: string | null;
  customRoleLabel?: string | null;
  inviterName: string | null;
  invitedEmail: string;
  signedInEmail?: string;
  emailMatches?: boolean;
  isMember?: boolean;
};

const unavailable = {
  expired: { title: "Invitation expired", message: "Request access again or ask the person who invited you for a new link." },
  revoked: { title: "Invitation cancelled", message: "The workspace cancelled this invitation. You can request access again." },
  accepted: { title: "Invitation already used", message: "Sign in with an account that belongs to this workspace to open it." },
  declined: { title: "Invitation declined", message: "If you change your mind, you can request access again." },
};

const primaryButton = "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60";
const secondaryButton = "inline-flex w-full items-center justify-center rounded-xl bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-60";
const textLink = "text-sm font-semibold text-indigo-700 hover:underline";

function queryHref(path: string, params: Record<string, string>) {
  return `${path}?${new URLSearchParams(params)}`;
}

function currentSession() {
  const token = getAuthToken();
  return token && hasValidSession() ? decodeToken(token)?.sid ?? null : null;
}

export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const sessionId = useSyncExternalStore(subscribeToSession, currentSession, () => null);
  return <Invitation key={`${token}:${sessionId ?? ""}`} token={token} sessionId={sessionId} />;
}

function Invitation({ token, sessionId }: { token: string; sessionId: string | null }) {
  const [invite, setInvite] = useState<Invite>();
  const [loadState, setLoadState] = useState<"loading" | "ready" | "invalid" | "retry">("loading");
  const [action, setAction] = useState<"accept" | "decline" | "switch" | "open">();
  const [actionError, setActionError] = useState("");
  const [openFailed, setOpenFailed] = useState(false);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [joinedHere, setJoinedHere] = useState(false);
  const [failedLogo, setFailedLogo] = useState<string>();
  const loadRequest = useRef<AbortController | null>(null);
  const actionRequest = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const cancelDecline = useRef<HTMLButtonElement>(null);
  const declineButton = useRef<HTMLButtonElement>(null);
  const invitePath = `/invite/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    if (loadRequest.current || actionRequest.current) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && currentSession() === sessionId;
    loadRequest.current = request;
    try {
      const endpoint = sessionId ? "preview" : "summary";
      const response = await fetch(`${API_URL}/workspaces/invites/${encodeURIComponent(token)}/${endpoint}`, {
        headers: sessionId ? getAuthHeaders() : undefined,
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8_000)]),
      });
      if (!current()) return;
      if (response.status === 404) {
        setInvite(undefined);
        setLoadState("invalid");
      } else if (response.ok) {
        const data: Invite = await response.json();
        if (!current()) return;
        setInvite(data);
        setLoadState("ready");
        if (data.status !== "pending") setConfirmDecline(false);
      } else {
        if (response.status === 401 && sessionId) void revalidateCurrentSession();
        setLoadState("retry");
      }
    } catch {
      if (current()) setLoadState("retry");
    } finally {
      if (loadRequest.current === request) loadRequest.current = null;
    }
  }, [sessionId, token]);

  useEffect(() => {
    const initialLoad = window.setTimeout(load, 0);
    return () => {
      window.clearTimeout(initialLoad);
      loadRequest.current?.abort();
      loadRequest.current = null;
      actionRequest.current?.abort();
    };
  }, [load]);

  const status = invite?.status;
  const pending = status === "pending";
  const expiresAt = invite?.expiresAt;
  useEffect(() => {
    if (loadState === "invalid") return;
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const poll = pending ? window.setInterval(refresh, 15_000) : undefined;
    const remaining = expiresAt ? Date.parse(expiresAt) - Date.now() : 0;
    const expiry = pending && remaining > 0 && remaining < 2_147_483_647
      ? window.setTimeout(refresh, remaining + 100)
      : undefined;
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(poll);
      window.clearTimeout(expiry);
    };
  }, [expiresAt, load, loadState, pending]);

  const canOpen = status === "accepted" && invite?.isMember === true;
  const unavailableStatus = status && status !== "pending" ? unavailable[status] : undefined;
  const title = invite
    ? canOpen
      ? joinedHere ? `Welcome to ${invite.workspaceName}` : `Open ${invite.workspaceName}`
      : pending ? `Join ${invite.workspaceName}` : unavailableStatus?.title ?? "Invitation unavailable"
    : loadState === "invalid" ? "Invitation link is invalid"
      : loadState === "retry" ? "We couldn't load this invitation" : "Workspace invitation";
  useEffect(() => {
    if (loadState !== "loading") heading.current?.focus();
  }, [loadState, title]);

  useEffect(() => {
    if (confirmDecline) cancelDecline.current?.focus();
  }, [confirmDecline]);

  const startAction = (next: NonNullable<typeof action>) => {
    if (actionRequest.current || !sessionId || currentSession() !== sessionId) return null;
    const request = new AbortController();
    loadRequest.current?.abort();
    loadRequest.current = null;
    actionRequest.current = request;
    setAction(next);
    setActionError("");
    return request;
  };

  const finishAction = (request: AbortController) => {
    if (actionRequest.current !== request) return;
    actionRequest.current = null;
    if (!request.signal.aborted) setAction(undefined);
  };

  const emailParams: Record<string, string> = invite ? { email: invite.invitedEmail } : {};
  const signInHref = queryHref("/login", { ...emailParams, next: invitePath });

  const switchAccount = async () => {
    const request = startAction("switch");
    if (!request) return;
    try {
      await signOutTo(signInHref, request.signal);
    } catch {
      if (!request.signal.aborted) {
        setActionError("We couldn't sign you out. Check your connection and try switching accounts again.");
      }
    } finally {
      finishAction(request);
    }
  };

  const respond = async (responseAction: "accept" | "decline") => {
    if (!invite?.emailMatches || !pending || loadState === "retry") return;
    const request = startAction(responseAction);
    if (!request) return;
    const current = () => !request.signal.aborted && currentSession() === sessionId;
    let refresh = false;
    try {
      const response = await fetch(`${API_URL}/workspaces/invites/${responseAction}`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ token }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      });
      if (!current()) return;
      if (!response.ok) {
        if (response.status === 401) void revalidateCurrentSession();
        const message = await readApiError(response, "We couldn't submit your response. Try again.");
        if (current()) setActionError(message);
        refresh = true;
        return;
      }
      setInvite({
        ...invite,
        status: responseAction === "accept" ? "accepted" : "declined",
        isMember: responseAction === "accept" || invite.isMember,
      });
      setConfirmDecline(false);
      setJoinedHere(responseAction === "accept");
    } catch {
      if (current()) {
        setActionError("We couldn't confirm your response. Check your connection and try again.");
        refresh = true;
      }
    } finally {
      finishAction(request);
      if (refresh && current()) void load();
    }
  };

  const openWorkspace = async () => {
    if (!invite || !canOpen) return;
    const request = startAction("open");
    if (!request) return;
    const current = () => !request.signal.aborted && currentSession() === sessionId;
    let refresh = false;
    try {
      const response = await fetch(`${API_URL}/workspaces/${invite.workspaceId}`, {
        headers: getAuthHeaders(),
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8_000)]),
      });
      if (!current()) return;
      if (response.status === 401) void revalidateCurrentSession();
      if (!response.ok) {
        refresh = response.status === 403 || response.status === 404;
        throw new Error("Workspace unavailable");
      }
      setActiveWorkspaceId(invite.workspaceId);
      navigateAfterSessionChange("/");
    } catch {
      if (current()) {
        setOpenFailed(true);
        setActionError("We couldn't open the workspace. Try loading it again.");
      }
    } finally {
      finishAction(request);
      if (refresh && current()) void load();
    }
  };

  const tryAgain = () => {
    setLoadState("loading");
    void load();
  };
  const otherWorkspaceHref = invite && !sessionId ? queryHref("/signin", { email: invite.invitedEmail }) : sessionId ? "/workspaces" : "/signin";
  const requestHref = invite?.slug ? queryHref("/join", { ...emailParams, workspace: invite.slug }) : undefined;
  const logo = invite ? workspaceLogoSrc(invite) : null;
  const showLogo = logo && logo !== failedLogo;
  const role = invite?.customRoleLabel || invite?.roleName || "Member";
  const isBusy = !!action || loadState === "loading";

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-4">
      <section className="w-full max-w-md space-y-5 rounded-3xl border border-white/20 bg-white p-6 text-center shadow-2xl sm:p-8">
        <div aria-hidden="true" className="mx-auto flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-indigo-100 text-xl font-bold text-indigo-800">
          {showLogo ? (
            // eslint-disable-next-line @next/next/no-img-element -- Workspace-managed logos can come from arbitrary hosts.
            <img src={logo} alt="" className="h-full w-full object-cover" onError={() => setFailedLogo(logo)} />
          ) : invite ? <span>{invite.workspaceName.slice(0, 1).toUpperCase()}</span> : <Building size={28} />}
        </div>
        <div className="space-y-2">
          <h1 ref={heading} tabIndex={-1} className="break-words text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          {invite && <p className="break-all text-sm font-medium text-slate-500">{pending || canOpen ? "" : `${invite.workspaceName} · `}/{invite.slug}</p>}
        </div>

        {loadState === "loading" && <p role="status" className="text-sm text-slate-600">Loading invitation…</p>}
        {loadState === "retry" && (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-rose-700">The invitation could not be checked. Check your connection and try again.</p>
            <button type="button" className={secondaryButton} disabled={!!action} onClick={tryAgain}>Try again</button>
          </div>
        )}
        {loadState === "invalid" && <p className="text-sm text-slate-600">Ask the person who invited you for a new link.</p>}

        {pending && invite && (
          <div className="space-y-2 text-sm text-slate-600">
            <p>{invite.inviterName ?? "A teammate"} invited <strong className="break-all">{invite.invitedEmail}</strong> to join as <strong>{role}</strong>.</p>
            <p>Expires <time dateTime={invite.expiresAt}>{new Date(invite.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</time></p>
          </div>
        )}

        {pending && invite && !sessionId && loadState === "ready" && (
          <div className="space-y-2">
            <Link prefetch={false} href={signInHref} className={primaryButton}>Sign in to review invitation <ArrowRight size={16} /></Link>
            <Link prefetch={false} href={queryHref("/register", { invite: token, email: invite.invitedEmail })} className={secondaryButton}>Create an account</Link>
          </div>
        )}

        {pending && invite && sessionId && !invite.emailMatches && (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-left text-sm text-amber-950">
            <p>Signed in as <strong className="break-all">{invite.signedInEmail}</strong>. This invitation is for <strong className="break-all">{invite.invitedEmail}</strong>.</p>
            <button type="button" className={primaryButton} disabled={isBusy} onClick={() => void switchAccount()}>
              {action === "switch" ? "Signing out…" : "Switch to the invited account"}
            </button>
          </div>
        )}

        {pending && invite?.emailMatches && (
          confirmDecline ? (
            <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm">
              <p id="decline-question" className="font-semibold text-rose-950">Decline the invitation to {invite.workspaceName}?</p>
              <button type="button" ref={cancelDecline} aria-describedby="decline-question" className={secondaryButton} disabled={!!action} onClick={() => {
                setConfirmDecline(false);
                requestAnimationFrame(() => declineButton.current?.focus());
              }}>Keep invitation</button>
              <button type="button" className="w-full rounded-xl bg-rose-700 px-4 py-3 font-semibold text-white hover:bg-rose-800 disabled:opacity-60" disabled={isBusy || loadState === "retry"} onClick={() => void respond("decline")}>
                {action === "decline" ? "Declining…" : "Confirm decline"}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button type="button" className={primaryButton} disabled={isBusy || loadState === "retry"} onClick={() => void respond("accept")}>
                {action === "accept" ? "Joining…" : "Accept invitation"} <ArrowRight size={16} />
              </button>
              <button type="button" ref={declineButton} className={textLink} disabled={isBusy || loadState === "retry"} onClick={() => setConfirmDecline(true)}>Decline invitation</button>
            </div>
          )
        )}

        {canOpen && (
          <div className="space-y-3">
            <CheckCircle2 aria-hidden="true" className="mx-auto text-emerald-600" size={32} />
            <p className="text-sm text-slate-600">{joinedHere ? "Your workspace is ready to open." : "Your account has access to this workspace."}</p>
            <button type="button" className={primaryButton} disabled={isBusy} onClick={() => void openWorkspace()}>
              {action === "open" ? "Opening workspace…" : openFailed ? "Try opening workspace again" : "Open workspace"}
            </button>
          </div>
        )}

        {invite && !pending && !canOpen && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{unavailableStatus?.message ?? "Ask the workspace for a new invitation."}</p>
            {status === "accepted" && !sessionId && <Link prefetch={false} href={signInHref} className={primaryButton}>Sign in to open the workspace</Link>}
            {status === "accepted" && sessionId && !invite.emailMatches && (
              <button type="button" className={secondaryButton} disabled={isBusy} onClick={() => void switchAccount()}>
                {action === "switch" ? "Signing out…" : "Switch to the invited account"}
              </button>
            )}
            {(status === "expired" || status === "revoked" || status === "declined" || (status === "accepted" && invite.emailMatches)) && requestHref && (
              <Link prefetch={false} href={requestHref} className={secondaryButton}>Request workspace access</Link>
            )}
          </div>
        )}

        {action && <p role="status" className="sr-only">{action === "open" ? "Opening workspace…" : action === "switch" ? "Signing out…" : "Sending your response…"}</p>}
        {actionError && (pending || canOpen || (status === "accepted" && !invite?.emailMatches)) && (
          <p role="alert" className="text-sm text-rose-700">{actionError}</p>
        )}
        <Link href={otherWorkspaceHref} className={textLink}>{sessionId ? "Your workspaces" : "Find your workspace"}</Link>
      </section>
    </main>
  );
}
