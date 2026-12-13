"use client";

import { FormEvent, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, Building2, Link2, Mail, PlusCircle, Search } from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import {
  EmailDirectory,
  fetchWorkspaceBySlug,
  isValidEmail,
  lookupEmail,
  slugFromWorkspaceInput,
  suggestEmailCorrection,
  workspaceLogoSrc,
  WorkspaceSummary,
} from "@/lib/emailFlow";

const REMEMBERED_EMAIL_KEY = "nannex:landing-email";

/**
 * Slack's sign-in entry page: type your email to find the workspaces you belong to,
 * or type a workspace address to go straight to that workspace's sign-in page.
 */
function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Email typed on the landing page (or passed via ?email=) prefills and auto-checks.
  const rememberedEmail = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const [emailOverride, setEmailOverride] = useState<string | null>(null);
  const email = emailOverride ?? searchParams.get("email") ?? rememberedEmail;
  const [directory, setDirectory] = useState<EmailDirectory | null>(null);
  const [emailError, setEmailError] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [lastUsedSlug, setLastUsedSlug] = useState<string | null>(null);

  const [workspaceInput, setWorkspaceInput] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [slugFound, setSlugFound] = useState<WorkspaceSummary | null>(null);

  const loginHref = (workspaceSlug?: string) =>
    `/login?email=${encodeURIComponent(email.trim())}${workspaceSlug ? `&workspace=${encodeURIComponent(workspaceSlug)}` : ""}`;

  const updateEmail = (value: string) => {
    setEmailOverride(value);
    try {
      if (value.trim()) localStorage.setItem(REMEMBERED_EMAIL_KEY, value);
      else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    } catch {
      // storage unavailable — remembering is a nicety
    }
  };

  const runLookup = async (forEmail: string) => {
    setEmailBusy(true);
    setEmailError("");
    try {
      const result = await lookupEmail(forEmail);
      setDirectory(result);
      try {
        setLastUsedSlug(
          localStorage.getItem(`nannex:last-workspace:${result.email}`),
        );
      } catch {
        setLastUsedSlug(null);
      }
    } catch (err) {
      setDirectory(null);
      setEmailError(
        err instanceof Error
          ? err.message
          : "We couldn't look up that email. Please try again.",
      );
    } finally {
      setEmailBusy(false);
    }
  };

  const [renderNow] = useState(() => Date.now());

  // Auto-check when an email arrives via ?email= or the landing-page memory.
  // State updates happen in promise callbacks, not synchronously in the effect.
  const autoChecked = useRef(false);
  useEffect(() => {
    if (autoChecked.current) return;
    const initial = searchParams.get("email") || rememberedEmail;
    if (!initial || !isValidEmail(initial)) return;
    autoChecked.current = true;
    lookupEmail(initial)
      .then((result) => {
        setDirectory(result);
        try {
          setLastUsedSlug(localStorage.getItem(`nannex:last-workspace:${result.email}`));
        } catch {
          setLastUsedSlug(null);
        }
      })
      .catch((err: unknown) => {
        setEmailError(
          err instanceof Error
            ? err.message
            : "We couldn't look up that email. Please try again.",
        );
      });
  }, [searchParams, rememberedEmail]);

  const handleEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (emailBusy) return;
    if (!isValidEmail(email)) {
      setEmailError("Please enter a valid work email.");
      setDirectory(null);
      return;
    }
    await runLookup(email.trim());
  };

  const handleWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (workspaceBusy) return;
    const slug = slugFromWorkspaceInput(workspaceInput);
    if (!slug) {
      setWorkspaceError("Enter a workspace name or URL, e.g. acme.");
      return;
    }
    setWorkspaceBusy(true);
    setWorkspaceError("");
    setSlugFound(null);
    try {
      setSlugFound(await fetchWorkspaceBySlug(slug));
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "We couldn't find that workspace.",
      );
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const sortedWorkspaces = directory
    ? [...directory.workspaces].sort(
        (a, b) =>
          (b.slug === lastUsedSlug ? 1 : 0) - (a.slug === lastUsedSlug ? 1 : 0),
      )
    : [];

  const formatExpiry = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

  const inputClass =
    "w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] py-3 pl-10 pr-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10";

  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900">
      <PublicTopbar signInHref="/login" showSignIn={false} />

      <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-4 sm:px-6">
        <div className="rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-9">
          <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
            <Search size={22} className="text-purple-600" />
            Find your workspaces
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            Enter the email you use at work and we&apos;ll show the workspaces it belongs
            to — then sign in with your password.
          </p>

          <form onSubmit={handleEmail} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="find-email" className="text-xs font-semibold text-slate-700">
                Work email
              </label>
              <div className="relative mt-1.5">
                <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  id="find-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => updateEmail(e.target.value)}
                  placeholder="you@company.com"
                  className={inputClass}
                />
              </div>
            </div>
            {emailError && (
              <p role="alert" className="flex items-start gap-2 text-xs font-semibold text-rose-600">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                {emailError}
              </p>
            )}
            {!emailError && suggestEmailCorrection(email) && (
              <p className="text-xs text-slate-600">
                Did you mean{" "}
                <button
                  type="button"
                  onClick={() => {
                    updateEmail(suggestEmailCorrection(email) ?? email);
                    setDirectory(null);
                  }}
                  className="font-bold text-purple-700 hover:underline"
                >
                  {suggestEmailCorrection(email)}
                </button>
                ?
              </p>
            )}
            <button
              type="submit"
              disabled={emailBusy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
            >
              {emailBusy ? "Looking up…" : "Continue"}
              {!emailBusy && <ArrowRight size={16} />}
            </button>
          </form>

          <p className="mt-3 text-center text-xs text-slate-500">
            Forgot your password?{" "}
            <Link
              href={`/forgot-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
              className="font-bold text-purple-700 hover:underline"
            >
              Reset it
            </Link>
          </p>

          {directory && !directory.accountExists && directory.pendingInvites.length === 0 && (
            <div role="status" className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
              <p>
                <strong className="text-slate-900">{directory.email}</strong> doesn&apos;t have a
                nannex account yet, and no workspace is waiting for an invitation.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href={`/get-started?email=${encodeURIComponent(directory.email)}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-purple-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition-all hover:opacity-95"
                >
                  Create account with this email <ArrowRight size={13} />
                </Link>
                <button
                  type="button"
                  onClick={() =>
                    document
                      .getElementById("find-workspace")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" })
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition-all hover:border-purple-400"
                >
                  Find a workspace by URL
                </button>
              </div>
              <p className="mt-2.5">
                Or ask a workspace admin to invite this address — if a workspace with
                your email domain exists, we&apos;ll suggest it below.
              </p>
            </div>
          )}

          {directory && (directory.workspaces.length > 0 || directory.pendingInvites.length > 0) && (
            <section aria-label="Your workspaces" className="mt-7">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {directory.accountExists ? "Your workspaces" : "Invitations waiting for you"}
              </h2>
              <div className="mt-2.5 space-y-2.5">
                {sortedWorkspaces.map((w) => (
                  <Link
                    key={w.id}
                    href={loginHref(w.slug)}
                    className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 text-left shadow-sm transition-all hover:border-purple-400 hover:shadow"
                  >
                    {workspaceLogoSrc(w) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={workspaceLogoSrc(w) ?? undefined} alt="" className="h-10 w-10 rounded-xl object-cover" />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-600 to-indigo-600 text-sm font-black text-white">
                        {w.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-bold text-slate-900">{w.name}</span>
                        {w.slug === lastUsedSlug && (
                          <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                            Last used
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {[
                          w.roleName,
                          w.username ? `@${w.username}` : null,
                          `/${w.slug}`,
                          typeof w.memberCount === "number"
                            ? `${w.memberCount} member${w.memberCount === 1 ? "" : "s"}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-purple-700">
                      Sign in <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                ))}
                {directory.pendingInvites.map((invite) => {
                  const expiresMs = new Date(invite.expiresAt).getTime() - renderNow;
                  const expiringSoon = expiresMs > 0 && expiresMs < 48 * 60 * 60 * 1000;
                  return (
                    <Link
                      key={`${invite.workspaceId}-${invite.inviterName}`}
                      href={loginHref()}
                      className="group flex items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-left shadow-sm transition-all hover:border-purple-400 hover:shadow"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
                        <Building2 size={18} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-slate-900">{invite.workspaceName}</span>
                        <span className="block truncate text-xs text-slate-600">
                          {invite.inviterName} invited you as {invite.roleName}
                          <span className={expiringSoon ? "font-bold text-rose-600" : ""}>
                            {" · Expires "}
                            {formatExpiry(invite.expiresAt)}
                            {expiringSoon ? " (soon)" : ""}
                          </span>
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-purple-700">
                        Review <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {directory && directory.suggestedWorkspaces.length > 0 && (
            <section aria-label="Suggested workspaces" className="mt-6">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                From your email domain
              </h2>
              <div className="mt-2.5 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
                {directory.suggestedWorkspaces.map((w) => (
                  <p key={w.id} className="py-0.5">
                    <strong className="text-slate-800">{w.name}</strong> was created by a
                    teammate with an <strong className="text-slate-800">@{directory.email.split("@")[1]}</strong>{" "}
                    email.{" "}
                    <Link
                      href={`/join?workspace=${encodeURIComponent(w.slug)}&email=${encodeURIComponent(directory.email)}`}
                      className="font-bold text-purple-700 hover:underline"
                    >
                      Request to join
                    </Link>{" "}
                    and a workspace admin will review it.
                  </p>
                ))}
              </div>
            </section>
          )}

          <div className="my-8 flex items-center gap-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <span className="h-px flex-1 bg-slate-200" />
            or find a workspace by its address
            <span className="h-px flex-1 bg-slate-200" />
          </div>

          <form onSubmit={handleWorkspace} className="space-y-4" noValidate>
            <div>
              <label htmlFor="find-workspace" className="text-xs font-semibold text-slate-700">
                Workspace URL name
              </label>
              <div className="relative mt-1.5">
                <Link2 size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  id="find-workspace"
                  value={workspaceInput}
                  onChange={(e) => {
                    setWorkspaceInput(e.target.value);
                    setSlugFound(null);
                  }}
                  placeholder="acme"
                  className={inputClass}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                The part after the slash in your workspace link — for example{" "}
                <span className="font-mono text-slate-600">…/acme</span>.
              </p>
            </div>
            {workspaceError && (
              <p role="alert" className="flex items-start gap-2 text-xs font-semibold text-rose-600">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                {workspaceError}
              </p>
            )}
            <button
              type="submit"
              disabled={workspaceBusy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-purple-200 bg-white py-3.5 text-sm font-semibold text-purple-700 shadow-sm transition-all hover:border-purple-400 disabled:opacity-60"
            >
              {workspaceBusy ? "Finding workspace…" : "Continue to workspace sign-in"}
            </button>
          </form>

          {slugFound && (
            <div role="status" className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-center gap-3">
                {workspaceLogoSrc(slugFound) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={workspaceLogoSrc(slugFound) ?? undefined}
                    alt=""
                    className="h-11 w-11 rounded-xl object-cover"
                  />
                ) : (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-600 to-indigo-600 text-base font-black text-white">
                    {slugFound.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-slate-900">
                    Found {slugFound.name}
                  </p>
                  <p className="truncate text-xs text-slate-500">/{slugFound.slug}</p>
                </div>
              </div>
              <div className="mt-3.5 flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    router.push(`/login?workspace=${encodeURIComponent(slugFound.slug)}`)
                  }
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-all hover:opacity-95"
                >
                  Continue to sign in <ArrowRight size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setSlugFound(null)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-600 transition-all hover:border-slate-400"
                >
                  Not this one
                </button>
              </div>
            </div>
          )}

          <p className="mt-8 text-center text-xs text-slate-500">
            New to nannex?{" "}
            <Link href="/get-started" className="inline-flex items-center gap-1 font-bold text-purple-700 hover:underline">
              <PlusCircle size={13} />
              Create a new workspace
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F4F6FB] text-sm text-slate-500">
          Loading…
        </div>
      }
    >
      <SignInForm />
    </Suspense>
  );
}
