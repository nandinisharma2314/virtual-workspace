"use client";

import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import { useParams, useRouter } from "next/navigation";
import { API_URL, clearSession, decodeToken, getAuthHeaders, getAuthToken, hasValidSession, readApiError, SESSION_CHANGED_EVENT } from "@/lib/apis";
import { toast } from "@/lib/toast";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { Building, CheckCircle2, ArrowRight, AlertCircle } from "lucide-react";
import Link from "next/link";

/** What the signed-in invitee sees: whether the invitation is for their address. */
type InvitePreview = {
  email: string;
  status: string;
  expiresAt?: string;
  workspaceId: number;
  workspaceName: string;
  roleName?: string | null;
  customRoleLabel?: string | null;
  inviterName?: string | null;
  emailMatches: boolean;
};

/** What anyone holding the link sees before signing in. */
type InviteSummary = {
  workspaceName: string;
  inviterName: string;
  roleName: string;
  email: string;
  invitedEmail: string;
  status: string;
  expiresAt?: string;
};

type Loaded<T> = { data: T } | { error: string };

function load<T>(path: string, auth: boolean, signal: AbortSignal): Promise<Loaded<T>> {
  return fetch(`${API_URL}${path}`, {
    headers: auth ? getAuthHeaders() : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
  })
    .then(async (res): Promise<Loaded<T>> =>
      res.ok ? { data: await res.json() } : { error: await readApiError(res, "This invitation could not be found.") },
    )
    .catch(() => ({ error: "The invitation could not be loaded. Check your connection and try again." }));
}

function statusMessage(status: string) {
  switch (status) {
    case "expired":
      return "This invitation has expired. Ask the person who invited you for a new one.";
    case "revoked":
      return "This invitation was cancelled. Ask for a new invitation if you still need access.";
    case "accepted":
      return "This invitation has already been used. Sign in to open the workspace.";
    case "declined":
      return "This invitation was declined.";
    default:
      return `This invitation is ${status}.`;
  }
}

function subscribeToCredentials(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(SESSION_CHANGED_EVENT, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(SESSION_CHANGED_EVENT, update);
  };
}

export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const credential = useSyncExternalStore(subscribeToCredentials, getAuthToken, () => null);
  return <Invitation key={`${token}:${decodeToken(credential)?.sid ?? ""}`} token={token} authenticated={!!credential && hasValidSession()} />;
}

function Invitation({ token, authenticated: isAuthenticated }: { token: string; authenticated: boolean }) {
  const router = useRouter();
  const { refreshWorkspaces, switchToWorkspace } = useWorkspace();
  const submit = useRef<AbortController | null>(null);
  const redirect = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => {
    submit.current?.abort();
    clearTimeout(redirect.current);
  }, []);

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [summary, setSummary] = useState<InviteSummary | null>(null);
  const [submittingAction, setSubmittingAction] = useState<"accept" | "decline" | null>(null);
  const isSubmitting = submittingAction !== null;
  const [result, setResult] = useState<"accepted" | "declined" | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    const encoded = encodeURIComponent(token);
    if (isAuthenticated) {
      load<InvitePreview>(`/workspaces/invites/${encoded}/preview`, true, request.signal).then((res) => {
        if (request.signal.aborted) return;
        if ("data" in res) setPreview(res.data);
        else setErrorMessage(res.error);
      });
    } else {
      load<InviteSummary>(`/workspaces/invites/${encoded}/summary`, false, request.signal).then((res) => {
        if (request.signal.aborted) return;
        if ("data" in res) setSummary(res.data);
        else setErrorMessage(res.error);
      });
    }
    return () => request.abort();
  }, [isAuthenticated, token]);

  /** Slack behaviour when signed in as the wrong account: sign out, then reload this invite signed-out. */
  const switchAccount = async () => {
    const credential = getAuthToken();
    try {
      if (credential) {
        await fetch(`${API_URL}/auth/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${credential}` },
          signal: AbortSignal.timeout(8_000),
        });
      }
    } catch {
      // The local session is cleared either way; the server token expires on its own.
    }
    clearSession();
    // Same route: the cleared session re-renders this page in its signed-out summary state.
    void router.replace(`/invite/${encodeURIComponent(token)}`);
  };

  const respond = async (action: "accept" | "decline") => {
    const credential = getAuthToken();
    if (!token || !credential || !hasValidSession() || submit.current || !preview?.emailMatches || preview.status !== "pending") return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && getAuthToken() === credential;
    submit.current = request;
    setSubmittingAction(action);
    setErrorMessage("");
    try {
      const res = await fetch(`${API_URL}/workspaces/invites/${action}`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ token }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      });
      if (!current()) return;
      if (!res.ok) {
        const message = await readApiError(res, `The invitation could not be ${action === "accept" ? "accepted" : "declined"}.`);
        if (current()) setErrorMessage(message);
        return;
      }
      if (action === "decline") {
        setResult("declined");
        return;
      }
      setResult("accepted");
      toast.success("You joined the workspace");
      // Switch using the fresh list, which now contains the new workspace.
      const list = await refreshWorkspaces();
      if (!current()) return;
      const joined = list.find((w) => w.id === preview?.workspaceId);
      if (joined) switchToWorkspace(joined);
      redirect.current = setTimeout(() => {
        if (current()) router.push("/");
      }, 1200);
    } catch {
      if (current()) setErrorMessage("Network error. Please try again.");
    } finally {
      submit.current = null;
      if (current()) setSubmittingAction(null);
    }
  };

  const details = preview ?? summary;
  const role = preview ? preview.customRoleLabel || preview.roleName : summary?.roleName;
  const inviter = preview?.inviterName ?? summary?.inviterName;
  const status = details?.status;
  const pending = status === "pending";
  const signUpHref = summary
    ? `/register?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(summary.invitedEmail)}`
    : `/register?invite=${encodeURIComponent(token)}`;

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-2xl border border-white/20 text-center relative overflow-hidden">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-tr from-indigo-600 to-violet-600 text-white shadow-lg mb-5">
          <Building size={30} />
        </div>

        <h1 className="text-2xl font-black text-gray-900 tracking-tight break-words">
          {details ? `Join ${details.workspaceName}` : "Workspace Invitation"}
        </h1>
        <p className="mt-2 text-xs text-gray-500 font-medium leading-relaxed">
          {details
            ? `${inviter ? `${inviter} invited ` : "Invitation for "}${details.email}${role ? ` as ${role}` : ""}.`
            : errorMessage
              ? ""
              : "Loading invitation…"}
        </p>

        <p role="status" aria-label="Invitation progress" className="sr-only">
          {isSubmitting ? "Responding to invitation…" : !details && !errorMessage ? "Loading invitation…" : ""}
        </p>

        {errorMessage && (
          <div className="mt-6 flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-200 p-3 text-left text-xs font-semibold text-rose-700" role="alert">
            <AlertCircle size={16} className="shrink-0 text-rose-500" />
            <span>{errorMessage}</span>
          </div>
        )}

        {details && pending && details.expiresAt && (
          <p className="mt-3 text-[11px] font-medium text-slate-400">
            This invitation expires on{" "}
            {new Date(details.expiresAt).toLocaleDateString(undefined, {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
            .
          </p>
        )}

        {details && !pending && !result && (
          <div className="mt-6 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-semibold text-amber-800">
            {statusMessage(status ?? "")}
          </div>
        )}

        {details && !pending && !result && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <Link href="/get-started" className="text-xs font-bold text-indigo-600 hover:underline">
              Create your own workspace
            </Link>
            <Link href="/signin" className="text-xs font-bold text-indigo-600 hover:underline">
              Find your workspace
            </Link>
          </div>
        )}

        {result === "accepted" ? (
          <div role="status" className="mt-6 rounded-2xl bg-emerald-50 border border-emerald-200 p-5 text-center">
            <CheckCircle2 size={36} className="mx-auto text-emerald-600 mb-2" />
            <div className="text-sm font-extrabold text-emerald-800">Welcome to the workspace!</div>
            <p className="text-xs text-emerald-800 mt-1">Taking you to your dashboard…</p>
          </div>
        ) : result === "declined" ? (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl bg-gray-50 border border-gray-200 p-5 text-sm font-semibold text-gray-700">
              You declined the invitation.
            </div>
            <Link href="/" className="text-xs font-bold text-indigo-600 hover:underline">Go to your workspaces</Link>
          </div>
        ) : !isAuthenticated ? (
          summary && pending ? (
            <div className="mt-6 space-y-4">
              <div className="rounded-2xl bg-indigo-50/80 border border-indigo-100 p-4 text-xs font-medium text-indigo-900">
                Create an account with {summary.invitedEmail}, or sign in if you already have one, to accept.
              </div>
              <div className="flex flex-col gap-2.5">
                <Link
                  href={signUpHref}
                  className="w-full rounded-2xl bg-indigo-600 py-3 text-xs font-extrabold text-white shadow-md hover:bg-indigo-700 transition-all flex items-center justify-center gap-2 group"
                >
                  <span>Create New Account</span>
                  <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
                </Link>
                <Link
                  href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}
                  className="w-full rounded-2xl bg-gray-100 py-3 text-xs font-extrabold text-gray-700 hover:bg-gray-200 transition-all flex items-center justify-center gap-2"
                >
                  <span>Sign In to Existing Account</span>
                </Link>
              </div>
            </div>
          ) : (
            <div className="pt-6">
              <Link href="/login?next=%2F" className="text-xs font-bold text-indigo-600 hover:underline">
                Go to sign in
              </Link>
            </div>
          )
        ) : (
          <div className="mt-6 space-y-4">
            {preview && pending && !preview.emailMatches && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-left text-xs font-semibold text-amber-800">
                <p>
                  This invitation was sent to {preview.email}, but you are signed in with a different email. Sign out and use
                  that address, or ask for a new invitation.
                </p>
                <button
                  type="button"
                  onClick={() => void switchAccount()}
                  className="mt-2.5 rounded-full bg-indigo-600 px-3.5 py-1.5 text-[11px] font-extrabold text-white shadow-sm transition-colors hover:bg-indigo-700"
                >
                  Sign out and use the invited email
                </button>
              </div>
            )}

            {preview && pending && preview.emailMatches && (
              <>
                <button
                  onClick={() => respond("accept")}
                  disabled={isSubmitting}
                  className="w-full rounded-2xl bg-indigo-600 py-3 text-xs font-extrabold text-white shadow-md hover:bg-indigo-700 disabled:opacity-50 transition-all flex items-center justify-center gap-2 group"
                >
                  <span>{submittingAction === "accept" ? "Joining…" : "Accept & Join Workspace"}</span>
                  <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
                </button>
                <button
                  onClick={() => respond("decline")}
                  disabled={isSubmitting}
                  className="text-xs font-bold text-gray-600 hover:text-gray-800 transition-colors"
                >
                  {submittingAction === "decline" ? "Declining…" : "Decline invitation"}
                </button>
              </>
            )}

            <div className="pt-1">
              <Link href="/" className="text-xs font-bold text-gray-600 hover:text-gray-800 transition-colors">
                Return to home
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
