"use client";

import { type FormEvent, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import {
  API_URL, decodeToken, getAuthHeaders, getAuthToken, hasValidSession,
  navigateAfterSessionChange, revalidateCurrentSession, setActiveWorkspaceId, signOutTo, subscribeToSession,
} from "@/lib/apis";
import {
  EmailFlowError, fetchWorkspaceBySlug, isValidEmail, lookupEmail, requestJoinWorkspace,
  slugFromWorkspaceInput, suggestEmailCorrection, workspaceLogoSrc, type WorkspaceSummary,
} from "@/lib/emailFlow";

const emailKey = "nannex:landing-email";
const noteLimit = 500;
const inputClass = "mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 outline-none focus:border-indigo-600 focus:ring-4 focus:ring-indigo-600/10 aria-invalid:border-rose-600";
const primary = "inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60";
const secondary = "inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-indigo-200 px-4 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-60";
const textLink = "font-semibold text-indigo-700 hover:underline";
const card = "space-y-5 rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-9";

type Lookup = { email: string; relation: "member" | "invited" | "request"; hasAccount: boolean };
type AccountStatus = {
  email: string;
  emailVerified: boolean;
  isMember: boolean;
  inviteToken: string | null;
  request: { id: number; status: "pending" | "accepted" | "declined"; createdAt: string } | null;
};

function href(path: string, params: Record<string, string>) {
  const query = new URLSearchParams(params).toString();
  return query ? `${path}?${query}` : path;
}

function getRememberedEmail() {
  try { return localStorage.getItem(emailKey) ?? ""; } catch { return ""; }
}

function subscribeToEmail(change: () => void) {
  window.addEventListener("storage", change);
  return () => window.removeEventListener("storage", change);
}

function getSessionId() {
  return hasValidSession() ? decodeToken(getAuthToken())?.sid ?? null : null;
}

function messageFrom(error: unknown, fallback: string) {
  return error instanceof EmailFlowError ? error.message : fallback;
}

function AccountSignInAction({ destination, label, onSwitch, busy }: {
  destination: string; label: string; onSwitch?: () => void; busy: boolean;
}) {
  return onSwitch
    ? <button type="button" className={primary} disabled={busy} onClick={onSwitch}>{busy ? "Signing out…" : "Switch account to sign in"}</button>
    : <Link href={destination} prefetch={false} className={primary}>{label}</Link>;
}

function WorkspaceFinder({ initialSlug, email }: { initialSlug: string; email: string }) {
  const router = useRouter();
  const [input, setInput] = useState(initialSlug);
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const slug = slugFromWorkspaceInput(input);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 64) {
      setInvalid(true);
      field.current?.focus();
      return;
    }
    router.push(href("/join", { workspace: slug, ...(email ? { email } : {}) }));
  };

  return (
    <section className={card}>
      <div className="space-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><Search aria-hidden="true" size={22} className="text-indigo-600" /> Join a workspace</h1>
        <p className="text-sm text-slate-600">Enter the workspace address you were given.</p>
      </div>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="join-slug" className="text-sm font-semibold">Workspace address</label>
          <input id="join-slug" ref={field} value={input} onChange={(event) => {
            setInput(event.target.value);
            setInvalid(false);
          }} placeholder="acme" aria-invalid={invalid} aria-describedby={invalid ? "join-slug-error" : undefined} className={inputClass} />
          {invalid && <p id="join-slug-error" className="mt-1.5 text-sm text-rose-700">Enter a workspace address, such as acme.</p>}
        </div>
        <button type="submit" className={primary}>Find workspace</button>
      </form>
    </section>
  );
}

function WorkspaceLookup({ slug, email, remembered, sessionId }: { slug: string; email: string; remembered: string; sessionId: string | null }) {
  const [state, setState] = useState<{ workspace: WorkspaceSummary } | { missing: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const request = new AbortController();
    fetchWorkspaceBySlug(slug, request.signal).then(
      (workspace) => { if (!request.signal.aborted) setState({ workspace }); },
      (error: unknown) => {
        if (!request.signal.aborted) setState({ missing: error instanceof EmailFlowError && error.status === 404 });
      },
    );
    return () => request.abort();
  }, [slug, attempt]);
  useEffect(() => {
    if (state && "missing" in state) heading.current?.focus();
  }, [state]);

  if (!state) return <section className={card}><p role="status" className="text-sm text-slate-600">Finding your workspace…</p></section>;
  if ("workspace" in state) {
    return <JoinWorkspace workspace={state.workspace} initialEmail={email} remembered={remembered} sessionId={sessionId} />;
  }

  return (
    <section className={card}>
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">{state.missing ? "Workspace not found" : "We couldn't load the workspace"}</h1>
      <p className="break-words text-sm text-slate-600">{state.missing ? `Check the address /${slug} and try again.` : "Check your connection and try again."}</p>
      {!state.missing && <button type="button" className={primary} onClick={() => { setState(undefined); setAttempt((value) => value + 1); }}>Try again</button>}
      <Link className={secondary} href={href("/join", { address: slug, ...(email || remembered ? { email: email || remembered } : {}) })}>Edit workspace address</Link>
    </section>
  );
}

function JoinWorkspace({ workspace, initialEmail, remembered, sessionId }: {
  workspace: WorkspaceSummary; initialEmail: string; remembered: string; sessionId: string | null;
}) {
  const [account, setAccount] = useState<AccountStatus>();
  const [statusError, setStatusError] = useState(false);
  const [editing, setEditing] = useState(false);
  const [emailOverride, setEmailOverride] = useState<string | null>(null);
  const [checked, setChecked] = useState<Lookup>();
  const [emailError, setEmailError] = useState("");
  const [actionError, setActionError] = useState("");
  const [checking, setChecking] = useState(false);
  const [action, setAction] = useState<"submit" | "switch">();
  const [sent, setSent] = useState<{ email: string; duplicate: boolean }>();
  const [previousRequest, setPreviousRequest] = useState<number>();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [failedLogo, setFailedLogo] = useState<string>();
  const lookupRequest = useRef<AbortController | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const actionRequest = useRef<AbortController | null>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const autoChecked = useRef(false);
  const email = emailOverride ?? (initialEmail || account?.email || remembered);
  const normalized = email.trim().toLowerCase();

  const loadStatus = useCallback(async () => {
    if (!sessionId || getSessionId() !== sessionId || statusRequest.current) return;
    const request = new AbortController();
    statusRequest.current = request;
    const current = () => !request.signal.aborted && getSessionId() === sessionId;
    try {
      const response = await fetch(`${API_URL}/workspaces/${workspace.id}/join-requests/mine`, {
        headers: getAuthHeaders(),
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8_000)]),
      });
      if (!current()) return;
      if (response.status === 401) void revalidateCurrentSession();
      if (!response.ok) throw new Error("Request status unavailable");
      const data: AccountStatus = await response.json();
      if (current()) {
        setAccount(data);
        setStatusError(false);
      }
    } catch {
      if (current()) setStatusError(true);
    } finally {
      if (statusRequest.current === request) statusRequest.current = null;
    }
  }, [sessionId, workspace.id]);

  useEffect(() => {
    const timer = window.setTimeout(loadStatus, 0);
    window.addEventListener("focus", loadStatus);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", loadStatus);
      statusRequest.current?.abort();
      statusRequest.current = null;
      lookupRequest.current?.abort();
      lookupRequest.current = null;
      actionRequest.current?.abort();
    };
  }, [loadStatus]);

  const runLookup = useCallback(async (address: string) => {
    if (lookupRequest.current || actionRequest.current) return;
    if (!isValidEmail(address) || address.length > 255) {
      setEmailError("Enter a valid email address.");
      emailField.current?.focus();
      return;
    }
    const request = new AbortController();
    lookupRequest.current = request;
    setChecking(true);
    setEmailError("");
    setActionError("");
    try {
      const directory = await lookupEmail(address, request.signal);
      if (request.signal.aborted) return;
      setChecked({
        email: address,
        relation: directory.workspaces.some((item) => item.id === workspace.id)
          ? "member"
          : directory.pendingInvites.some((item) => item.workspaceId === workspace.id) ? "invited" : "request",
        hasAccount: directory.accountExists,
      });
      try { localStorage.setItem(emailKey, address); } catch { /* Email memory is optional. */ }
    } catch (error) {
      if (!request.signal.aborted) setEmailError(messageFrom(error, "We couldn't check this email. Try again."));
    } finally {
      if (lookupRequest.current === request) lookupRequest.current = null;
      if (!request.signal.aborted) setChecking(false);
    }
  }, [workspace.id]);

  const accountMatches = !!account && account.email === normalized;
  const tracked = accountMatches && account.request?.id !== previousRequest ? account.request : null;
  const trackedInvite = accountMatches ? account.inviteToken : null;
  const ownMember = accountMatches && account.isMember;
  useEffect(() => {
    if (!initialEmail || !isValidEmail(normalized) || editing || autoChecked.current) return;
    if (sessionId && !account && !statusError) return;
    if (ownMember || tracked || trackedInvite) return;
    const timer = window.setTimeout(() => {
      autoChecked.current = true;
      void runLookup(normalized);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [account, editing, initialEmail, normalized, ownMember, runLookup, sessionId, statusError, tracked, trackedInvite]);

  const editEmail = (value: string) => {
    autoChecked.current = true;
    lookupRequest.current?.abort();
    lookupRequest.current = null;
    setChecking(false);
    setEditing(true);
    setEmailOverride(value);
    setChecked(undefined);
    setSent(undefined);
    setPreviousRequest(undefined);
    setEmailError("");
    setActionError("");
  };

  const changeEmail = () => {
    editEmail("");
    setName("");
    setNote("");
    requestAnimationFrame(() => emailField.current?.focus());
  };

  const joinPath = href("/join", { workspace: workspace.slug, ...(normalized ? { email: normalized } : {}) });
  const signIn = href("/login", { email: normalized, next: joinPath });
  const memberSignIn = href("/login", { email: normalized, workspace: workspace.slug });
  const editWorkspace = href("/join", { address: workspace.slug, ...(normalized ? { email: normalized } : {}) });
  const ownStatus = tracked?.status;
  const localSubmission = sent?.email === normalized ? sent : undefined;
  const relation = checked?.email === normalized ? checked.relation : undefined;
  const member = ownMember || relation === "member";
  const hasInvite = !!trackedInvite || relation === "invited";
  const inviteHref = trackedInvite ? `/invite/${encodeURIComponent(trackedInvite)}` : undefined;
  const pending = ownStatus === "pending" || (!ownStatus && !!localSubmission);
  const result = member ? "member" : ownStatus === "accepted" ? "accepted" : hasInvite ? "invited"
    : pending ? "pending" : ownStatus ?? relation;
  const resultTitle = result === "member" ? `You belong to ${workspace.name}`
    : result === "invited" ? "You have an invitation"
    : result === "pending" ? localSubmission?.duplicate ? "Request already pending" : localSubmission ? "Request sent" : "Request pending"
    : result === "accepted" ? "Request approved"
    : result === "declined" ? "Request declined"
    : result === "request" ? "Request an invitation" : "";
  useEffect(() => {
    if (resultTitle) resultHeading.current?.focus();
  }, [resultTitle]);

  const requestAccess = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (actionRequest.current || relation !== "request" || !isValidEmail(normalized)) return;
    const request = new AbortController();
    actionRequest.current = request;
    setAction("submit");
    setActionError("");
    try {
      const response = await requestJoinWorkspace(workspace.slug, normalized, name, note, request.signal);
      if (request.signal.aborted) return;
      setSent({ email: normalized, duplicate: response.alreadyRequested });
      statusRequest.current?.abort();
      statusRequest.current = null;
      void loadStatus();
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof EmailFlowError && error.status === 409) {
        setChecked({ email: normalized, relation: "member", hasAccount: true });
      } else {
        setActionError(messageFrom(error, "We couldn't send your request. Try again."));
      }
    } finally {
      if (actionRequest.current === request) actionRequest.current = null;
      if (!request.signal.aborted) setAction(undefined);
    }
  };

  const switchAccount = async (destination: string) => {
    if (actionRequest.current) return;
    const request = new AbortController();
    actionRequest.current = request;
    setAction("switch");
    setActionError("");
    try {
      await signOutTo(destination, request.signal);
    } catch {
      if (!request.signal.aborted) setActionError("We couldn't sign you out. Check your connection and try again.");
    } finally {
      if (actionRequest.current === request) actionRequest.current = null;
      if (!request.signal.aborted) setAction(undefined);
    }
  };

  const logo = workspaceLogoSrc(workspace);
  const correction = suggestEmailCorrection(email);
  const showEmailForm = !result || result === "request";
  const hasAccount = checked?.email === normalized && checked.hasAccount;

  return (
    <section className={card}>
      <div className="flex items-center gap-4">
        {logo && logo !== failedLogo ? (
          // eslint-disable-next-line @next/next/no-img-element -- Workspace logos can be hosted externally.
          <img src={logo} alt="" referrerPolicy="no-referrer" onError={() => setFailedLogo(logo)} className="h-14 w-14 rounded-2xl object-cover" />
        ) : <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-indigo-100 text-xl font-bold text-indigo-800">{workspace.name[0]?.toUpperCase()}</span>}
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold">{workspace.name}</h1>
          <p className="break-all text-sm text-slate-500">/{workspace.slug}</p>
        </div>
      </div>
      {workspace.description && <p className="break-words text-sm text-slate-600">{workspace.description}</p>}

      {showEmailForm && (
        <form className="space-y-3" noValidate onSubmit={(event) => { event.preventDefault(); void runLookup(normalized); }}>
          <div>
            <label htmlFor="join-email" className="text-sm font-semibold">Work email</label>
            <input ref={emailField} id="join-email" name="email" type="email" maxLength={255} autoComplete="email" value={email} disabled={!!action}
              onChange={(event) => editEmail(event.target.value)} placeholder="you@company.com" className={inputClass}
              aria-invalid={!!emailError} aria-describedby={emailError ? "join-email-error" : correction ? "join-email-correction" : undefined} />
            {emailError && <p id="join-email-error" className="mt-1.5 text-sm text-rose-700" role="alert">{emailError}</p>}
            {correction && <p id="join-email-correction" className="mt-1.5 text-sm text-slate-600">Did you mean{" "}
              <button type="button" disabled={!!action} className={textLink} onClick={() => { editEmail(correction); emailField.current?.focus(); }}>{correction}</button>?
            </p>}
          </div>
          <button className={primary} type="submit" disabled={checking || !!action}>{checking ? "Checking email…" : "Continue"}</button>
        </form>
      )}

      {resultTitle && (
        <div className="space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 text-sm text-slate-700">
          <h2 ref={resultHeading} tabIndex={-1} className="font-bold text-slate-900">{resultTitle}</h2>
          {result === "member" && (ownMember ? (
            <button type="button" className={primary} onClick={() => {
              if (getSessionId() !== sessionId) return;
              setActiveWorkspaceId(workspace.id);
              navigateAfterSessionChange("/");
            }}>Open workspace</button>
          ) : <AccountSignInAction destination={memberSignIn} label="Sign in to open workspace" busy={!!action}
            onSwitch={sessionId ? () => void switchAccount(memberSignIn) : undefined} />)}

          {result === "invited" && (
            <>
              <p>Invitation for <strong className="break-all">{normalized}</strong>.</p>
              {inviteHref ? <Link prefetch={false} href={inviteHref} className={primary}>Review invitation</Link>
                : sessionId && accountMatches && !account.emailVerified ? (
                  <>
                    <p>Open the invitation from your inbox, or verify your account email to review it here.</p>
                    <Link href="/settings?tab=account" className={secondary}>Verify your email</Link>
                  </>
                ) : hasAccount ? <AccountSignInAction destination={signIn} label="Sign in to review invitation" busy={!!action}
                  onSwitch={sessionId ? () => void switchAccount(signIn) : undefined} />
                : <p>Open the invitation in your email to create an account and join.</p>}
            </>
          )}

          {result === "pending" && (
            <>
              <p>A workspace admin will review your request. If approved, the invitation will go to <strong className="break-all">{normalized}</strong>.</p>
              {tracked && <p>Submitted <time dateTime={tracked.createdAt}>{new Date(tracked.createdAt).toLocaleDateString()}</time>.</p>}
            </>
          )}

          {result === "accepted" && (inviteHref
            ? <Link prefetch={false} href={inviteHref} className={primary}>Review invitation</Link>
            : <p>Your request was approved. Check your inbox, or ask a workspace admin for a fresh invitation if the link has expired.</p>)}
          {result === "declined" && (
            <>
              <p>A workspace admin declined your request.</p>
              <button type="button" className={secondary} onClick={() => {
                autoChecked.current = true;
                setPreviousRequest(tracked?.id);
                setChecked({ email: normalized, relation: "request", hasAccount: true });
              }}>Request access again</button>
            </>
          )}

          {result === "request" && (
            <form className="space-y-3" onSubmit={requestAccess}>
              <p>A workspace admin reviews your request before sending an invitation.</p>
              <div>
                <label className="font-semibold" htmlFor="join-name">Your name <span className="font-normal text-slate-600">(optional)</span></label>
                <input id="join-name" name="name" autoComplete="name" maxLength={255} value={name} disabled={!!action} onChange={(event) => setName(event.target.value)} className={inputClass} />
              </div>
              <div>
                <label className="font-semibold" htmlFor="join-message">Note for the admin <span className="font-normal text-slate-600">(optional)</span></label>
                <textarea id="join-message" name="message" rows={3} maxLength={noteLimit} value={note} disabled={!!action}
                  onChange={(event) => setNote(event.target.value)} className={inputClass} aria-describedby="note-count" />
                <p id="note-count" className="text-right text-xs text-slate-600">{note.length} / {noteLimit} characters</p>
              </div>
              <button type="submit" className={primary} disabled={!!action || checking}>{action === "submit" ? "Sending request…" : "Request to join"}</button>
            </form>
          )}

          {!showEmailForm && <button type="button" disabled={!!action} onClick={changeEmail} className={textLink}>Use a different email</button>}
        </div>
      )}

      {actionError && <p role="alert" className="text-sm text-rose-700">{actionError}</p>}
      {checking && <p role="status" className="sr-only">Checking your email…</p>}
      {action === "submit" && <p role="status" className="sr-only">Sending your request…</p>}
      {statusError && <p role="alert" className="text-sm text-rose-700">Request status is temporarily unavailable.</p>}
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <Link href={editWorkspace} className={textLink}>Change workspace</Link>
        {sessionId && (account || statusError) && <button type="button" onClick={() => void loadStatus()} className={textLink}>Refresh request status</button>}
        {!sessionId && result !== "member" && result !== "invited" && (
          <Link prefetch={false} href={signIn} className={textLink}>Sign in to check request status</Link>
        )}
        {accountMatches && !account.emailVerified && result !== "invited" && !ownMember && (
          <Link href="/settings?tab=account" className={textLink}>Verify your email to check request status</Link>
        )}
      </div>
    </section>
  );
}

function JoinFlow() {
  const params = useSearchParams();
  const slug = params.get("workspace")?.trim().toLowerCase() ?? "";
  const email = params.get("email") ?? "";
  const address = params.get("address") ?? "";
  const remembered = useSyncExternalStore(subscribeToEmail, getRememberedEmail, () => "");
  const sessionId = useSyncExternalStore(subscribeToSession, getSessionId, () => null);
  return slug
    ? <WorkspaceLookup key={`${slug}:${email}:${sessionId ?? ""}`} slug={slug} email={email} remembered={remembered} sessionId={sessionId} />
    : <WorkspaceFinder key={address} initialSlug={address} email={email || remembered} />;
}

export default function JoinPage() {
  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900">
      <PublicTopbar />
      <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-4 sm:px-6">
        <Suspense fallback={<p className="py-16 text-center text-sm text-slate-600" role="status">Loading…</p>}>
          <JoinFlow />
        </Suspense>
        <p className="mt-6 text-center text-sm text-slate-600"><Link href="/signin" className={textLink}>Find your workspace by email</Link></p>
      </main>
    </div>
  );
}
