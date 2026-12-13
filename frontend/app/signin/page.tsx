"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Building2, Link2, Mail, PlusCircle, Search } from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import {
  EmailDirectory,
  fetchWorkspaceBySlug,
  isValidEmail,
  lookupEmail,
  slugFromWorkspaceInput,
} from "@/lib/emailFlow";

/**
 * Slack's sign-in entry page: type your email to find the workspaces you belong to,
 * or type a workspace address to go straight to that workspace's sign-in page.
 */
export default function SignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [directory, setDirectory] = useState<EmailDirectory | null>(null);
  const [emailError, setEmailError] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);

  const [workspaceInput, setWorkspaceInput] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [workspaceBusy, setWorkspaceBusy] = useState(false);

  const loginHref = (workspaceSlug?: string) =>
    `/login?email=${encodeURIComponent(email.trim())}${workspaceSlug ? `&workspace=${encodeURIComponent(workspaceSlug)}` : ""}`;

  const handleEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (emailBusy) return;
    if (!isValidEmail(email)) {
      setEmailError("Please enter a valid work email.");
      setDirectory(null);
      return;
    }
    setEmailBusy(true);
    setEmailError("");
    try {
      setDirectory(await lookupEmail(email.trim()));
    } catch (err) {
      setDirectory(null);
      setEmailError(err instanceof Error ? err.message : "We couldn't look up that email. Please try again.");
    } finally {
      setEmailBusy(false);
    }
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
    try {
      const workspace = await fetchWorkspaceBySlug(slug);
      router.push(`/login?workspace=${encodeURIComponent(workspace.slug)}`);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "We couldn't find a workspace with that address.",
      );
      setWorkspaceBusy(false);
    }
  };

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
                  onChange={(e) => setEmail(e.target.value)}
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
            <button
              type="submit"
              disabled={emailBusy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
            >
              {emailBusy ? "Looking up…" : "Continue"}
              {!emailBusy && <ArrowRight size={16} />}
            </button>
          </form>

          {directory && !directory.accountExists && directory.pendingInvites.length === 0 && (
            <div role="status" className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
              <strong className="text-slate-900">{directory.email}</strong> doesn&apos;t have a
              nannex account yet, and no workspace is waiting for an invitation. You can create
              an account — or ask a workspace admin to invite this address.
            </div>
          )}

          {directory && (directory.workspaces.length > 0 || directory.pendingInvites.length > 0) && (
            <section aria-label="Your workspaces" className="mt-7">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {directory.accountExists ? "Your workspaces" : "Invitations waiting for you"}
              </h2>
              <div className="mt-2.5 space-y-2.5">
                {directory.workspaces.map((w) => (
                  <Link
                    key={w.id}
                    href={loginHref(w.slug)}
                    className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 text-left shadow-sm transition-all hover:border-purple-400 hover:shadow"
                  >
                    {w.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={w.logo} alt="" className="h-10 w-10 rounded-xl object-cover" />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-600 to-indigo-600 text-sm font-black text-white">
                        {w.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-slate-900">{w.name}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {w.roleName ? `${w.roleName} · ` : ""}/{w.slug}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-purple-700">
                      Sign in <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                ))}
                {directory.pendingInvites.map((invite) => (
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
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-purple-700">
                      Review <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                ))}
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
                    email. Ask a workspace admin to invite you to join.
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
                  onChange={(e) => setWorkspaceInput(e.target.value)}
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
