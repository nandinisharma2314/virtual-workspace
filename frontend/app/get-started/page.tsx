"use client";

import { FormEvent, Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Send,
  User,
} from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import {
  API_URL,
  getAuthHeaders,
  navigateAfterSessionChange,
  readApiError,
  setSession,
} from "@/lib/apis";
import {
  EmailDirectory,
  isValidEmail,
  sendSignupCode,
  verifySignupCode,
} from "@/lib/emailFlow";

type Step = "email" | "code" | "exists" | "profile" | "workspace";

const STEP_LABELS: { key: Step; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "code", label: "Verify" },
  { key: "profile", label: "Profile" },
  { key: "workspace", label: "Workspace" },
];

function parseList(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\s,;]+/)
        .map((part) => part.trim().replace(/^#/, "").toLowerCase())
        .filter(Boolean),
    ),
  );
}

function WorkspaceCard({
  name,
  slug,
  logo,
  badge,
  href,
  action,
}: {
  name: string;
  slug?: string;
  logo?: string | null;
  badge?: string;
  href: string;
  action: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 text-left shadow-sm transition-all hover:border-purple-400 hover:shadow"
    >
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="h-10 w-10 rounded-xl object-cover" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-600 to-indigo-600 text-sm font-black text-white">
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-slate-900">{name}</span>
        <span className="block truncate text-xs text-slate-500">
          {badge ? `${badge} · ` : ""}
          {slug ? `/${slug}` : ""}
        </span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-purple-700">
        {action}
        <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

function GetStartedForm() {
  const searchParams = useSearchParams();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(() => searchParams.get("email") ?? "");
  const [code, setCode] = useState("");
  const [directory, setDirectory] = useState<EmailDirectory | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  // Profile step
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [terms, setTerms] = useState(false);

  // Workspace step
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceDescription, setWorkspaceDescription] = useState("");
  const [channelNames, setChannelNames] = useState("");
  const [teammateEmails, setTeammateEmails] = useState("");

  const [resendIn, setResendIn] = useState(0);
  const magicLinkAttempted = useRef(false);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const fail = (message: string) => {
    setError(message);
    setBusy("");
  };

  const resetAll = () => {
    setStep("email");
    setCode("");
    setDirectory(null);
    setError("");
    setNotice("");
    setBusy("");
    setPassword("");
    setConfirmPassword("");
  };

  const applyVerified = (result: EmailDirectory) => {
    setDirectory(result);
    setError("");
    setBusy("");
    // Slack behaviour: an address that already has an account is routed to
    // sign-in (and shown its workspaces), never into a second sign-up.
    if (result.accountExists) {
      setStep("exists");
    } else {
      setStep("profile");
    }
  };

  const verifyWith = async (forEmail: string, forCode: string) => {
    setBusy("Verifying your code…");
    setError("");
    try {
      applyVerified(await verifySignupCode(forEmail, forCode));
    } catch (err) {
      fail(err instanceof Error ? err.message : "That code didn't work. Please try again.");
    }
  };

  // Magic link from the code email: ?email=…&code=… verifies on arrival.
  useEffect(() => {
    const linkEmail = searchParams.get("email");
    const linkCode = searchParams.get("code");
    if (!linkEmail || !linkCode || magicLinkAttempted.current) return;
    if (!/^\d{6}$/.test(linkCode)) return;
    magicLinkAttempted.current = true;
    // Email state was already initialised from the URL; verify directly with the link values.
    // State updates happen in the promise callbacks, not synchronously in the effect.
    verifySignupCode(linkEmail, linkCode)
      .then((result) => applyVerified(result))
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "That code didn't work. Please try again.");
        setStep("email");
      });
  }, [searchParams]);

  const handleEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!isValidEmail(email)) {
      setError("Please enter a valid work email.");
      return;
    }
    setBusy("Sending your code…");
    setError("");
    setNotice("");
    try {
      const result = await sendSignupCode(email.trim());
      setNotice(result.message);
      setCode("");
      setResendIn(30);
      setBusy("");
      setStep("code");
    } catch (err) {
      fail(err instanceof Error ? err.message : "We couldn't send that code. Please try again.");
    }
  };

  const handleCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code.trim())) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    await verifyWith(email.trim(), code.trim());
  };

  const resendCode = async () => {
    if (busy || resendIn > 0) return;
    setBusy("Sending a new code…");
    setError("");
    try {
      const result = await sendSignupCode(email.trim());
      setNotice(result.message);
      setCode("");
      setResendIn(30);
      setBusy("");
    } catch (err) {
      fail(err instanceof Error ? err.message : "We couldn't send a new code. Please try again.");
    }
  };

  const passwordOk =
    Array.from(password).length >= 8 &&
    new TextEncoder().encode(password).length <= 72 &&
    [/[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length >= 1;

  const handleProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!fullName.trim()) return fail("Please enter your full name.");
    if (!password) return fail("Please create a password.");
    if (Array.from(password).length < 8) return fail("Use at least 8 characters.");
    if (new TextEncoder().encode(password).length > 72)
      return fail("Use at most 72 bytes. Some characters use more than one byte.");
    if (!passwordOk) return fail("Make your password stronger: add an uppercase letter, number, or symbol.");
    if (password !== confirmPassword) return fail("Passwords do not match.");
    if (!terms) return fail("You must agree to the Terms of Service & Privacy Policy.");
    setError("");
    setStep("workspace");
  };

  /** Registers the account, then (best-effort) creates starter channels and invites teammates. */
  const launch = async (skipWorkspaceName: boolean) => {
    if (busy) return;
    const namedWorkspace = skipWorkspaceName ? "" : workspaceName.trim();
    if (!skipWorkspaceName && !namedWorkspace) {
      setError("Give your workspace a name — or skip this step.");
      return;
    }
    setBusy("Creating your account…");
    setError("");

    let data: { access_token: string; activeWorkspaceId: number | null };
    try {
      const res = await fetch(`${API_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fullName.trim(),
          email: email.trim(),
          password,
          emailVerificationToken: directory?.verificationToken,
          workspaceName: namedWorkspace || undefined,
          workspaceDescription: workspaceDescription.trim() || undefined,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          language: navigator.language,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Registration failed. Please check your details."));
      }
      data = await res.json();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Registration failed. Please check your details.";
      if (/already registered/i.test(message)) {
        setBusy("");
        setStep("exists");
        setError("That email already has an account. Sign in instead.");
        return;
      }
      fail(message);
      return;
    }

    setSession(data.access_token, data.activeWorkspaceId, { persistent: true });
    const headers = getAuthHeaders({ "Content-Type": "application/json" });

    const channels = parseList(channelNames).slice(0, 5);
    if (channels.length > 0 && data.activeWorkspaceId) {
      setBusy("Adding your channels…");
      await Promise.allSettled(
        channels.map((name) =>
          fetch(`${API_URL}/chat/channels`, {
            method: "POST",
            headers,
            body: JSON.stringify({ name }),
            signal: AbortSignal.timeout(10_000),
          }),
        ),
      );
    }

    const teammates = parseList(teammateEmails)
      .filter((candidate) => isValidEmail(candidate))
      .filter((candidate) => candidate !== email.trim().toLowerCase())
      .slice(0, 20);
    if (teammates.length > 0 && data.activeWorkspaceId) {
      setBusy("Inviting your teammates…");
      try {
        const rolesRes = await fetch(`${API_URL}/workspaces/${data.activeWorkspaceId}/roles`, {
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        if (rolesRes.ok) {
          const roles = (await rolesRes.json()) as { id: number; name: string }[];
          const role = roles.find((r) => r.name === "Normal Employee") ?? roles[0];
          if (role) {
            await Promise.allSettled(
              teammates.map((invitee) =>
                fetch(`${API_URL}/workspaces/${data.activeWorkspaceId}/invites`, {
                  method: "POST",
                  headers,
                  body: JSON.stringify({ email: invitee, roleId: role.id }),
                  signal: AbortSignal.timeout(10_000),
                }),
              ),
            );
          }
        }
      } catch {
        // Invites are best-effort at sign-up; they can be sent later from settings.
      }
    }

    navigateAfterSessionChange("/");
  };

  const handleWorkspace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void launch(false);
  };

  const stepIndex = STEP_LABELS.findIndex((s) => s.key === step);
  const loginHref = (workspaceSlug?: string) =>
    `/login?email=${encodeURIComponent(email.trim())}${workspaceSlug ? `&workspace=${encodeURIComponent(workspaceSlug)}` : ""}`;

  const inputClass =
    "w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] py-3 pl-10 pr-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10";

  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900">
      <PublicTopbar showGetStarted={false} />

      <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-4 sm:px-6">
        <div className="rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-9">
          {step !== "exists" && (
            <ol className="mb-7 flex items-center gap-1.5" aria-label="Sign-up progress">
              {STEP_LABELS.map((s, i) => (
                <li key={s.key} className="flex flex-1 items-center gap-1.5 last:flex-none">
                  <span
                    className={`flex items-center gap-1.5 text-[11px] font-bold ${
                      i < stepIndex
                        ? "text-emerald-600"
                        : i === stepIndex
                          ? "text-purple-700"
                          : "text-slate-400"
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${
                        i < stepIndex
                          ? "bg-emerald-500 text-white"
                          : i === stepIndex
                            ? "bg-purple-600 text-white"
                            : "bg-slate-200 text-slate-500"
                      }`}
                    >
                      {i < stepIndex ? <Check size={12} /> : i + 1}
                    </span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </span>
                  {i < STEP_LABELS.length - 1 && <span className="h-px flex-1 bg-slate-200" />}
                </li>
              ))}
            </ol>
          )}

          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-700"
            >
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && !error && (
            <div role="status" className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-800">
              {notice}
            </div>
          )}

          {step === "email" && (
            <>
              <h1 className="text-2xl font-black tracking-tight">What&apos;s your work email?</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                Enter your work email and we&apos;ll send a 6-digit code to confirm it. If
                you already have an account, we&apos;ll show your workspaces instead —
                no duplicate sign-up.
              </p>
              <form onSubmit={handleEmail} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="gs-email" className="text-xs font-semibold text-slate-700">
                    Work email
                  </label>
                  <div className="relative mt-1.5">
                    <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gs-email"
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
                <button
                  type="submit"
                  disabled={!!busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                >
                  {busy || "Continue with email"}
                  {!busy && <ArrowRight size={16} />}
                </button>
              </form>
              <p className="mt-5 text-center text-xs text-slate-500">
                Already have an account?{" "}
                <Link href="/signin" className="font-bold text-purple-700 hover:underline">
                  Find your workspace
                </Link>
              </p>
            </>
          )}

          {step === "code" && (
            <>
              <h1 className="text-2xl font-black tracking-tight">Check your inbox</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                We sent a 6-digit code to <strong className="text-slate-800">{email}</strong>.
                Enter it below — or open the link in that email.
              </p>
              <form onSubmit={handleCode} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="gs-code" className="text-xs font-semibold text-slate-700">
                    6-digit code
                  </label>
                  <div className="relative mt-1.5">
                    <KeyRound size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gs-code"
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="••••••"
                      className={`${inputClass} text-center text-lg font-bold tracking-[0.5em]`}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={!!busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                >
                  {busy || "Verify code"}
                  {!busy && <ArrowRight size={16} />}
                </button>
              </form>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => void resendCode()}
                  disabled={!!busy || resendIn > 0}
                  className="inline-flex items-center gap-1.5 font-bold text-purple-700 hover:underline disabled:text-slate-400 disabled:no-underline"
                >
                  <Send size={13} />
                  {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
                </button>
                <button type="button" onClick={resetAll} className="inline-flex items-center gap-1.5 font-semibold text-slate-500 hover:text-slate-800">
                  <ArrowLeft size={13} />
                  Use a different email
                </button>
              </div>
            </>
          )}

          {step === "exists" && directory && (
            <>
              <h1 className="text-2xl font-black tracking-tight">Welcome back</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                <strong className="text-slate-800">{directory.email}</strong> already has a
                nannex account. Pick a workspace to sign in to:
              </p>

              <div className="mt-6 space-y-2.5">
                {directory.workspaces.map((w) => (
                  <WorkspaceCard
                    key={w.id}
                    name={w.name}
                    slug={w.slug}
                    logo={w.logo}
                    badge={w.roleName}
                    href={loginHref(w.slug)}
                    action="Sign in"
                  />
                ))}
                {directory.workspaces.length === 0 && (
                  <p className="rounded-2xl bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
                    You don&apos;t belong to any workspace yet. Sign in and accept an
                    invitation below, or create your own workspace.
                  </p>
                )}
              </div>

              {directory.pendingInvites.length > 0 && (
                <div className="mt-6">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Waiting for you
                  </h2>
                  <div className="mt-2.5 space-y-2.5">
                    {directory.pendingInvites.map((invite) => (
                      <WorkspaceCard
                        key={`${invite.workspaceId}-${invite.inviterName}`}
                        name={invite.workspaceName}
                        badge={`${invite.inviterName} invited you as ${invite.roleName}`}
                        href={loginHref()}
                        action="Review invite"
                      />
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    Sign in with this email and accept the invitation from your notifications.
                  </p>
                </div>
              )}

              {directory.suggestedWorkspaces.length > 0 && (
                <div className="mt-6">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    From your email domain
                  </h2>
                  <div className="mt-2.5 space-y-2.5">
                    {directory.suggestedWorkspaces.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3.5"
                      >
                        <Building2 size={18} className="shrink-0 text-slate-400" />
                        <p className="text-xs leading-relaxed text-slate-600">
                          <strong className="text-slate-800">{w.name}</strong> may be your
                          team&apos;s workspace. Ask a workspace admin to invite{" "}
                          <strong className="text-slate-800">{directory.email}</strong>.
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-7 flex flex-wrap items-center justify-between gap-2 text-xs">
                <Link href={loginHref()} className="font-bold text-purple-700 hover:underline">
                  Sign in with email &amp; password
                </Link>
                <button type="button" onClick={resetAll} className="inline-flex items-center gap-1.5 font-semibold text-slate-500 hover:text-slate-800">
                  <ArrowLeft size={13} />
                  Use a different email
                </button>
              </div>
            </>
          )}

          {step === "profile" && (
            <>
              <h1 className="text-2xl font-black tracking-tight">Create your account</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                Email verified: <strong className="text-slate-800">{email}</strong>. Now add
                your name and a password.
              </p>
              <form onSubmit={handleProfile} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="gs-name" className="text-xs font-semibold text-slate-700">Full name</label>
                  <div className="relative mt-1.5">
                    <User size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input id="gs-name" name="name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex Morgan" className={inputClass} />
                  </div>
                </div>
                <div>
                  <label htmlFor="gs-password" className="text-xs font-semibold text-slate-700">Password</label>
                  <div className="relative mt-1.5">
                    <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gs-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className={`${inputClass} pr-11`}
                    />
                    <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">At least 8 characters — longer with an uppercase letter, number, or symbol is stronger.</p>
                </div>
                <div>
                  <label htmlFor="gs-confirm" className="text-xs font-semibold text-slate-700">Confirm password</label>
                  <div className="relative mt-1.5">
                    <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input id="gs-confirm" name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••••" className={inputClass} />
                  </div>
                </div>
                <label className="flex items-start gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 h-4 w-4 rounded accent-purple-600" />
                  <span>I agree to the <span className="font-semibold text-slate-800">Terms of Service</span> and <span className="font-semibold text-slate-800">Privacy Policy</span>.</span>
                </label>
                <button type="submit" className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95">
                  Continue <ArrowRight size={16} />
                </button>
              </form>
              <p className="mt-5 text-xs text-slate-500">
                <button type="button" onClick={resetAll} className="font-semibold text-slate-600 hover:text-slate-900">
                  Use a different email
                </button>
              </p>
            </>
          )}

          {step === "workspace" && (
            <>
              <h1 className="text-2xl font-black tracking-tight">Name your workspace</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                A workspace is where your team chats, meets, and works. You can rename it
                or add more later.
              </p>
              <form onSubmit={handleWorkspace} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="gs-workspace" className="text-xs font-semibold text-slate-700">Workspace name</label>
                  <div className="relative mt-1.5">
                    <Building2 size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input id="gs-workspace" name="workspaceName" value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} placeholder="e.g. Acme" className={inputClass} />
                  </div>
                </div>
                <div>
                  <label htmlFor="gs-ws-desc" className="text-xs font-semibold text-slate-700">
                    Description <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input id="gs-ws-desc" name="workspaceDescription" value={workspaceDescription} onChange={(e) => setWorkspaceDescription(e.target.value)} placeholder="What does your team work on?" className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10" />
                </div>
                <div>
                  <label htmlFor="gs-channels" className="text-xs font-semibold text-slate-700">
                    Starter channels <span className="font-normal text-slate-400">(optional, #general is created for you)</span>
                  </label>
                  <input id="gs-channels" name="channels" value={channelNames} onChange={(e) => setChannelNames(e.target.value)} placeholder="announcements, random, releases" className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10" />
                </div>
                <div>
                  <label htmlFor="gs-teammates" className="text-xs font-semibold text-slate-700">
                    Invite teammates <span className="font-normal text-slate-400">(optional, comma-separated)</span>
                  </label>
                  <input id="gs-teammates" name="teammates" type="text" value={teammateEmails} onChange={(e) => setTeammateEmails(e.target.value)} placeholder="teammate@company.com, other@company.com" className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10" />
                </div>
                <button
                  type="submit"
                  disabled={!!busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                >
                  {busy || "Launch workspace"}
                  {!busy && <ArrowRight size={16} />}
                </button>
                <p className="text-center text-xs">
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void launch(true)}
                    className="font-bold text-purple-700 hover:underline disabled:text-slate-400"
                  >
                    Skip — create a default workspace for me
                  </button>
                </p>
              </form>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-slate-500">
          Already have an account?{" "}
          <Link href="/signin" className="font-bold text-purple-700 hover:underline">
            Find your workspace
          </Link>
        </p>
      </main>
    </div>
  );
}

export default function GetStartedPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F4F6FB] text-sm text-slate-500">
          Loading…
        </div>
      }
    >
      <GetStartedForm />
    </Suspense>
  );
}
