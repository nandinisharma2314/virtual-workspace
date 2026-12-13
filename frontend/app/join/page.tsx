"use client";

import { FormEvent, Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Link2,
  Mail,
  Search,
  Send,
  User,
} from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import {
  fetchWorkspaceBySlug,
  isValidEmail,
  lookupEmail,
  requestJoinWorkspace,
  slugFromWorkspaceInput,
  workspaceLogoSrc,
  WorkspaceSummary,
} from "@/lib/emailFlow";

type Relation = "member" | "invited" | "request";

/**
 * Slack-style join-by-URL page: find a workspace by its address, see how your
 * email relates to it, and request an invitation if you are not a member yet.
 */
function JoinForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const slugParam = searchParams.get("workspace") ?? "";
  const initialEmail = searchParams.get("email") ?? "";

  const [slugInput, setSlugInput] = useState("");
  const [slugError, setSlugError] = useState("");
  const [slugBusy, setSlugBusy] = useState(false);

  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [workspaceError, setWorkspaceError] = useState("");

  const [email, setEmail] = useState(initialEmail);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [relation, setRelation] = useState<Relation | null>(null);
  const [hasAccount, setHasAccount] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const checkedForEmail = useRef("");

  useEffect(() => {
    if (!slugParam) return;
    let cancelled = false;
    fetchWorkspaceBySlug(slugParam)
      .then((ws) => {
        if (!cancelled) setWorkspace(ws);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setWorkspaceError(
            err instanceof Error
              ? err.message
              : "We couldn't find a workspace with that address.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slugParam]);

  const runLookup = async (forEmail: string) => {
    if (!workspace) return;
    setChecking(true);
    setError("");
    try {
      const directory = await lookupEmail(forEmail);
      setHasAccount(directory.accountExists);
      if (directory.workspaces.some((w) => w.slug === workspace.slug)) {
        setRelation("member");
      } else if (
        directory.pendingInvites.some((i) => i.workspaceId === workspace.id)
      ) {
        setRelation("invited");
      } else {
        setRelation("request");
      }
      checkedForEmail.current = forEmail.trim().toLowerCase();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "We couldn't look up that email. Please try again.",
      );
    } finally {
      setChecking(false);
    }
  };

  // With ?email= already supplied, check the relationship as soon as the workspace loads.
  useEffect(() => {
    if (!workspace || !initialEmail || checkedForEmail.current) return;
    void runLookup(initialEmail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, initialEmail]);

  const handleSlug = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (slugBusy) return;
    const slug = slugFromWorkspaceInput(slugInput);
    if (!slug) {
      setSlugError("Enter a workspace name or URL, e.g. acme.");
      return;
    }
    setSlugBusy(true);
    setSlugError("");
    try {
      const ws = await fetchWorkspaceBySlug(slug);
      router.replace(`/join?workspace=${encodeURIComponent(ws.slug)}`);
    } catch (err) {
      setSlugError(
        err instanceof Error ? err.message : "We couldn't find that workspace.",
      );
      setSlugBusy(false);
    }
  };

  const handleLookup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (checking) return;
    if (!isValidEmail(email)) {
      setError("Please enter a valid work email.");
      return;
    }
    setSent(false);
    void runLookup(email.trim());
  };

  const handleRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workspace || sending) return;
    if (!isValidEmail(email)) {
      setError("Please enter a valid work email.");
      return;
    }
    setSending(true);
    setError("");
    try {
      await requestJoinWorkspace(
        workspace.slug,
        email.trim(),
        name.trim() || undefined,
        message.trim() || undefined,
      );
      setSent(true);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Your request couldn't be sent. Please try again.";
      if (/already belongs/i.test(message)) {
        setRelation("member");
      } else {
        setError(message);
      }
    } finally {
      setSending(false);
    }
  };

  const inputClass =
    "w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] py-3 pl-10 pr-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10";

  if (!slugParam) {
    return (
      <div className="rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-9">
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <Search size={22} className="text-purple-600" />
          Join a workspace
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          Enter the workspace address you were given — for example{" "}
          <span className="font-mono text-slate-700">acme</span>.
        </p>
        <form onSubmit={handleSlug} className="mt-6 space-y-4" noValidate>
          <div>
            <label htmlFor="join-slug" className="text-xs font-semibold text-slate-700">
              Workspace URL name
            </label>
            <div className="relative mt-1.5">
              <Link2 size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                id="join-slug"
                value={slugInput}
                onChange={(e) => setSlugInput(e.target.value)}
                placeholder="acme"
                className={inputClass}
              />
            </div>
          </div>
          {slugError && (
            <p role="alert" className="flex items-start gap-2 text-xs font-semibold text-rose-600">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              {slugError}
            </p>
          )}
          <button
            type="submit"
            disabled={slugBusy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
          >
            {slugBusy ? "Finding workspace…" : "Continue"}
            {!slugBusy && <ArrowRight size={16} />}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-9">
      {workspaceError ? (
        <>
          <h1 className="text-2xl font-black tracking-tight">Workspace not found</h1>
          <p role="alert" className="mt-2 text-sm leading-relaxed text-slate-600">
            {workspaceError} Check the address and try again.
          </p>
          <p className="mt-5 text-sm">
            <Link href="/signin" className="font-bold text-purple-700 hover:underline">
              Find your workspace by email
            </Link>
          </p>
        </>
      ) : !workspace ? (
        <div role="status" className="flex flex-col items-center gap-3 py-10">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-purple-600 border-t-transparent" />
          <p className="text-sm text-slate-500">Finding this workspace…</p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3.5">
            {workspaceLogoSrc(workspace) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={workspaceLogoSrc(workspace) ?? undefined} alt="" className="h-14 w-14 rounded-2xl object-cover" />
            ) : (
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-purple-600 to-indigo-600 text-xl font-black text-white">
                {workspace.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-black tracking-tight">{workspace.name}</h1>
              <p className="truncate text-xs text-slate-500">/{workspace.slug}</p>
            </div>
          </div>
          {workspace.description && (
            <p className="mt-3 text-sm leading-relaxed text-slate-600">{workspace.description}</p>
          )}

          {error && (
            <p role="alert" className="mt-5 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-700">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              {error}
            </p>
          )}

          {relation === "member" ? (
            <div role="status" className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                <CheckCircle2 size={17} />
                You already belong to {workspace.name}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-emerald-800">
                Sign in with <strong>{email.trim()}</strong> to open this workspace.
              </p>
              <Link
                href={`/login?email=${encodeURIComponent(email.trim())}&workspace=${encodeURIComponent(workspace.slug)}`}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95"
              >
                Sign in to {workspace.name} <ArrowRight size={16} />
              </Link>
            </div>
          ) : relation === "invited" ? (
            <div role="status" className="mt-6 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-indigo-900">
                <CheckCircle2 size={17} />
                You have an invitation waiting
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-indigo-800">
                Sign in with <strong>{email.trim()}</strong> and accept it from your notifications.
              </p>
              <Link
                href={`/login?email=${encodeURIComponent(email.trim())}&workspace=${encodeURIComponent(workspace.slug)}`}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95"
              >
                Sign in to accept <ArrowRight size={16} />
              </Link>
            </div>
          ) : sent ? (
            <div role="status" className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                <CheckCircle2 size={17} />
                Request sent
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-emerald-800">
                A {workspace.name} admin will review your request. If it&apos;s approved, we&apos;ll
                email an invitation to <strong>{email.trim()}</strong>.
              </p>
              <div className="mt-4 flex flex-wrap gap-4 text-xs">
                <Link href="/signin" className="font-bold text-purple-700 hover:underline">
                  Find another workspace
                </Link>
                <Link
                  href={`/get-started?email=${encodeURIComponent(email.trim())}`}
                  className="font-bold text-purple-700 hover:underline"
                >
                  Create your own workspace instead
                </Link>
              </div>
            </div>
          ) : (
            <>
              <p className="mt-5 text-sm leading-relaxed text-slate-600">
                Enter your work email to see how you connect to {workspace.name} — sign in if
                you belong, or request an invitation if you don&apos;t.
              </p>
              <form onSubmit={handleLookup} className="mt-5 space-y-3" noValidate>
                <div>
                  <label htmlFor="join-email" className="text-xs font-semibold text-slate-700">
                    Work email
                  </label>
                  <div className="relative mt-1.5">
                    <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="join-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (relation === "request") setRelation(null);
                      }}
                      placeholder="you@company.com"
                      className={inputClass}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={checking}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                >
                  {checking ? "Checking…" : "Continue"}
                  {!checking && <ArrowRight size={16} />}
                </button>
              </form>

              {relation === "request" && (
                <form onSubmit={handleRequest} className="mt-6 border-t border-slate-100 pt-6" noValidate>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Building2 size={16} className="text-purple-600" />
                    Request an invitation
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                    {hasAccount
                      ? "You have a nannex account, but you're not in this workspace yet. Ask an admin to approve you — you'll get the invitation by email."
                      : "No account for this email yet. If an admin approves, we'll email you an invitation and you can create your account with a 6-digit code when it arrives."}
                  </p>
                  <div className="mt-4">
                    <label htmlFor="join-name" className="text-xs font-semibold text-slate-700">
                      Your name <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <div className="relative mt-1.5">
                      <User size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        id="join-name"
                        name="name"
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Alex Morgan"
                        className={inputClass}
                      />
                    </div>
                  </div>
                  <div className="mt-4">
                    <label htmlFor="join-message" className="text-xs font-semibold text-slate-700">
                      Why would you like to join?{" "}
                      <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <textarea
                      id="join-message"
                      name="message"
                      rows={3}
                      maxLength={500}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="A sentence or two helps the admin decide."
                      className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={sending}
                    className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-purple-200 bg-white py-3 text-sm font-semibold text-purple-700 shadow-sm transition-all hover:border-purple-400 disabled:opacity-60"
                  >
                    <Send size={15} />
                    {sending ? "Sending request…" : `Request to join ${workspace.name}`}
                  </button>
                </form>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export default function JoinPage() {
  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900">
      <PublicTopbar />
      <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-4 sm:px-6">
        <Suspense
          fallback={
            <div className="flex items-center justify-center py-16 text-sm text-slate-500">
              Loading…
            </div>
          }
        >
          <JoinForm />
        </Suspense>
        <p className="mt-6 text-center text-xs text-slate-500">
          Already a member?{" "}
          <Link href="/signin" className="font-bold text-purple-700 hover:underline">
            Find your workspace
          </Link>
        </p>
      </main>
    </div>
  );
}
