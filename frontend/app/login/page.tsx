"use client";

import { useState, useEffect, useRef, Suspense, FormEvent, useSyncExternalStore } from "react";
import Link from "next/link";
import Image from "next/image";
import { Mail, Eye, EyeOff, AlertCircle, KeyRound } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { API_URL, getAuthToken, setSession, readApiError, navigateAfterSessionChange } from "@/lib/apis";
import {
  AuthSession,
  fetchWorkspaceBySlug,
  isValidEmail,
  loginWithCode,
  lookupEmail,
  sendSignupCode,
  suggestEmailCorrection,
  WorkspaceSummary,
} from "@/lib/emailFlow";

const REMEMBERED_EMAIL_KEY = "nannex:landing-email";

function LoginForm() {
  const searchParams = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  // Email precedence: what the user just typed, then ?email=, then the landing-page memory.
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
  const emailInputRef = useRef<HTMLInputElement>(null);
  const updateEmail = (value: string) => {
    setEmailOverride(value);
    try {
      if (value.trim()) localStorage.setItem(REMEMBERED_EMAIL_KEY, value);
      else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    } catch {
      // storage unavailable — remembering is a nicety
    }
  };
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<{ api?: string }>({});
  const [capsLock, setCapsLock] = useState(false);
  const [showCodeForm, setShowCodeForm] = useState(false);
  const [code, setCode] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeNotice, setCodeNotice] = useState("");
  const [codeExpiresAt, setCodeExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [codeNoAccount, setCodeNoAccount] = useState(false);
  const [inviteSummary, setInviteSummary] = useState<{
    workspaceName: string;
    inviterName: string;
    roleName: string;
    invitedEmail: string;
    status: string;
  } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const sessionExpired = searchParams.get("expired") === "1";
  // Slack-style workspace sign-in: ?workspace=<slug> pins this page to one workspace.
  const workspaceSlug = searchParams.get("workspace") ?? "";
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceSummary | null>(null);
  const [workspaceMissing, setWorkspaceMissing] = useState(false);

  useEffect(() => {
    if (!workspaceSlug) return;
    let cancelled = false;
    fetchWorkspaceBySlug(workspaceSlug)
      .then((ws) => {
        if (!cancelled) setWorkspaceInfo(ws);
      })
      .catch(() => {
        if (!cancelled) setWorkspaceMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceSlug]);

  // Arriving from an invitation email: preview it before signing in and prefill its email.
  const inviteToken = searchParams.get("invite");
  useEffect(() => {
    if (!inviteToken || inviteToken === "true") return;
    let cancelled = false;
    fetch(`${API_URL}/workspaces/invites/${encodeURIComponent(inviteToken)}/summary`, {
      signal: AbortSignal.timeout(8_000),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setInviteSummary(data);
        if (typeof data.invitedEmail === "string" && data.invitedEmail) {
          setEmailOverride((prev) =>
            prev ?? (searchParams.get("email") ? null : data.invitedEmail),
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [inviteToken, searchParams]);

  useEffect(() => {
    if (!showCodeForm || !codeExpiresAt) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [showCodeForm, codeExpiresAt]);

  useEffect(() => () => pending.current?.abort(), []);

  /** Finishes either sign-in path: optional invite acceptance, session storage, redirect. */
  const completeSignIn = async (
    session: AuthSession,
    signal: AbortSignal,
    current: () => boolean,
  ) => {
    let workspace = session.activeWorkspaceId;
    let destination = searchParams.get("next");
    const inviteToken = searchParams.get("invite");
    if (inviteToken && inviteToken !== "true") {
      // Keep the standard invitation page available if automatic acceptance fails.
      const invitePath = `/invite/${encodeURIComponent(inviteToken)}`;
      try {
        const invite = await fetch(`${API_URL}/workspaces/invites/accept`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ token: inviteToken }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        });
        if (invite.ok) {
          const accepted = await invite.json();
          workspace = accepted.workspaceId ?? workspace;
        } else {
          destination = invitePath;
        }
      } catch {
        destination = invitePath;
      }
    }

    // Remember the last workspace used per email on this browser (generic sign-ins only).
    const emailKey = email.trim().toLowerCase();
    if ((!inviteToken || inviteToken === "true") && !workspaceSlug) {
      try {
        const remembered = localStorage.getItem(`nannex:last-workspace:${emailKey}`);
        const match = remembered
          ? session.workspaces?.find((w) => w.slug === remembered)
          : undefined;
        if (match) workspace = match.id;
      } catch {
        // storage unavailable — the server-chosen workspace is fine
      }
    }

    if (current()) {
      setSession(session.access_token, workspace, { persistent: rememberMe });
      try {
        const slugToRemember =
          workspaceSlug ||
          session.workspaces?.find((w) => w.id === workspace)?.slug;
        if (slugToRemember) {
          localStorage.setItem(`nannex:last-workspace:${emailKey}`, slugToRemember);
          localStorage.setItem("nannex:last-workspace-slug", slugToRemember);
        }
      } catch {
        // storage unavailable — remembering is a nicety, not a requirement
      }
      navigateAfterSessionChange(destination);
    }
  };

  const handleSendCode = async () => {
    if (codeBusy) return;
    if (!isValidEmail(email)) {
      setErrors({ api: "Enter your work email above first, then we'll send you a code." });
      return;
    }
    setCodeBusy(true);
    setErrors({});
    setCodeNotice("");
    setCodeNoAccount(false);
    try {
      const directory = await lookupEmail(email.trim()).catch(() => null);
      if (!directory) {
        setErrors({ api: "We couldn't check that email. Please try again." });
        return;
      }
      if (!directory.accountExists) {
        setCodeNoAccount(true);
        return;
      }
      const result = await sendSignupCode(email.trim(), "login");
      setCodeNotice(result.message);
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setShowCodeForm(true);
    } catch (err) {
      setErrors({
        api: err instanceof Error ? err.message : "We couldn't send that code. Please try again.",
      });
    } finally {
      setCodeBusy(false);
    }
  };

  const handleVerifyCode = async (directCode?: string) => {
    const value = (directCode ?? code).trim();
    if (codeBusy) return;
    if (!/^\d{6}$/.test(value)) {
      setErrors({ api: "Enter the 6-digit code from your email." });
      return;
    }
    setCodeBusy(true);
    setErrors({});
    try {
      const session = await loginWithCode(email.trim(), value, workspaceSlug || undefined);
      await completeSignIn(session, AbortSignal.timeout(20_000), () => true);
    } catch (err) {
      setErrors({
        api: err instanceof Error ? err.message : "That code didn't work. Please try again.",
      });
    } finally {
      setCodeBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const attempt = new AbortController();
    const previousSession = getAuthToken();
    const current = () => !attempt.signal.aborted && getAuthToken() === previousSession;
    pending.current = attempt;
    setErrors({});
    setIsLoading(true);

    try {
      const response = await fetch(`${API_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          password,
          ...(workspaceSlug ? { workspaceSlug } : {}),
        }),
        signal: AbortSignal.any([attempt.signal, AbortSignal.timeout(20_000)]),
      });
      if (!response.ok) {
        const message = await readApiError(response, "Sign-in failed. Please try again.");
        if (current()) setErrors({ api: message });
        return;
      }

      const session = (await response.json()) as AuthSession;
      if (!current()) return;
      await completeSignIn(session, attempt.signal, current);
    } catch (error) {
      if (current()) {
        setErrors({
          api: error instanceof DOMException && error.name === "TimeoutError"
            ? "Sign-in timed out. Please try again."
            : "Network error. Please try again.",
        });
      }
    } finally {
      pending.current = null;
      if (!attempt.signal.aborted) setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full font-sans bg-[#F4F6FB] text-slate-900 flex items-center justify-center p-4 sm:p-6 md:p-8 relative selection:bg-purple-600 selection:text-white">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap');
        
        .font-sans {
          font-family: 'Plus Jakarta Sans', sans-serif;
        }

        @keyframes float-hero {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-8px) rotate(0.4deg); }
        }
        .animate-float-hero {
          animation: float-hero 6s ease-in-out infinite;
        }

        .login-card-shadow {
          box-shadow: 0 25px 70px -15px rgba(46, 16, 101, 0.12), 0 10px 30px -10px rgba(0, 0, 0, 0.04);
        }
      `}</style>

      {/* Main Unified Modal Card */}
      <div className="w-full max-w-[1020px] bg-white rounded-[2.5rem] login-card-shadow overflow-hidden grid grid-cols-1 lg:grid-cols-12 border border-slate-200/70 relative z-10 transition-all duration-300">
        
        {/* LEFT PANEL: White Background with Embedded Dark 3D Hero Square */}
        <div className="hidden lg:col-span-6 lg:flex bg-white p-8 sm:p-11 lg:p-12 flex-col justify-between relative text-slate-900 min-h-[460px] lg:min-h-[620px]">
          
          {/* Top Header Text */}
          <div className="relative z-10">
            <div className="mb-4">
              <Link href="/" className="inline-flex items-center group">
                <Image
                  src="/nannex-horizontal.png"
                  alt="nannex"
                  width={130}
                  height={30}
                  className="h-7 w-auto object-contain group-hover:scale-[1.02] transition-transform duration-300"
                  priority
                />
              </Link>
            </div>
            <h1 className="text-3xl sm:text-4xl lg:text-[40px] font-extrabold text-slate-900 tracking-tight leading-[1.12]">
              Welcome back to<br />
              <span className="text-slate-900">nannex</span>
            </h1>
            <p className="mt-3 text-sm text-slate-500 font-normal tracking-wide">
              Chat. Meet. Connect.
            </p>
          </div>

          {/* Center: Square Container that Contains the Image (Rich Royal Purple Hero Box) */}
          <div className="relative z-10 my-auto py-4 flex items-center justify-center">
            <div className="relative w-full max-w-[370px] sm:max-w-[400px] aspect-square rounded-3xl bg-gradient-to-br from-[#581c87] via-[#3b0764] to-[#2e1065] shadow-2xl shadow-purple-900/30 overflow-hidden flex items-center justify-center p-3.5 border border-purple-500/20 group">
              {/* Internal Ambient Glows */}
              <div className="absolute -top-16 -left-16 w-52 h-52 rounded-full bg-purple-400/25 blur-3xl pointer-events-none" />
              <div className="absolute -bottom-16 -right-16 w-52 h-52 rounded-full bg-indigo-500/25 blur-3xl pointer-events-none" />

              <div className="relative w-full h-full flex items-center justify-center animate-float-hero">
                <Image
                  src="/login-dashboard-preview.png"
                  alt="nannex dashboard preview"
                  width={560}
                  height={560}
                  className="w-full h-full object-cover rounded-2xl transform group-hover:scale-[1.03] transition-transform duration-500 drop-shadow-[0_15px_30px_rgba(0,0,0,0.4)]"
                  priority
                />
              </div>
            </div>
          </div>

        </div>

        {/* RIGHT PANEL: Crisp White Interactive Form Area */}
        <div className="lg:col-span-6 bg-white p-8 sm:p-12 lg:p-14 flex flex-col justify-center relative">
          <div className="w-full max-w-[390px] mx-auto">
            
            {/* Header Titles */}
            <div className="text-center mb-8">
              <h2 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight">
                {workspaceInfo ? `Sign in to ${workspaceInfo.name}` : "Sign in to nannex"}
              </h2>
              <p className="text-sm text-slate-500 mt-1 font-normal">
                {workspaceInfo
                  ? `Access the ${workspaceInfo.name} workspace.`
                  : "Access your secure workspace."}
              </p>
              {workspaceInfo && (
                <Link
                  href={`/login${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                  className="mt-3 inline-flex items-center gap-2 rounded-full bg-purple-50 px-3 py-1 text-[11px] font-bold text-purple-700 ring-1 ring-purple-200 transition-colors hover:bg-purple-100"
                  title="Sign in to a different workspace"
                >
                  /{workspaceInfo.slug}
                  <span aria-hidden="true">×</span>
                  <span className="sr-only">choose a different workspace</span>
                </Link>
              )}
              {workspaceInfo && (
                <span className="mt-2 block text-xs text-slate-500">
                  Not a member?{" "}
                  <Link
                    href={`/join?workspace=${encodeURIComponent(workspaceInfo.slug)}${email.trim() ? `&email=${encodeURIComponent(email.trim())}` : ""}`}
                    className="font-bold text-purple-700 hover:underline"
                  >
                    Request an invitation
                  </Link>
                </span>
              )}
              {workspaceMissing && (
                <p role="alert" className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-medium text-amber-800">
                  We couldn&apos;t find a workspace at <span className="font-mono">/{workspaceSlug}</span>.{" "}
                  <Link href={`/signin${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`} className="font-bold underline">Find your workspace</Link> or sign in below.
                </p>
              )}
            </div>

            {inviteSummary && (
              <div role="status" className="mb-5 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs leading-relaxed text-indigo-900">
                {inviteSummary.status === "pending" ? (
                  <>
                    <strong>{inviteSummary.inviterName}</strong> invited you to join{" "}
                    <strong>{inviteSummary.workspaceName}</strong> as {inviteSummary.roleName}.
                    Sign in with <strong>{inviteSummary.invitedEmail}</strong> to accept.
                  </>
                ) : (
                  <>
                    This invitation to <strong>{inviteSummary.workspaceName}</strong> is{" "}
                    {inviteSummary.status}. Ask for a new invitation if you still need access.
                  </>
                )}
              </div>
            )}

            {sessionExpired && !errors.api && (
              <div role="status" className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200/70 text-amber-700 text-xs font-medium flex items-center gap-2.5 mb-5 shadow-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Your session has ended. Please sign in again.</span>
              </div>
            )}

            {/* Error Notification */}
            {errors.api && (
              <div role="alert" className="p-3.5 rounded-2xl bg-red-50 border border-red-200/70 text-red-600 text-xs font-medium flex items-center gap-2.5 mb-5 shadow-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errors.api}</span>
              </div>
            )}

            <p role="status" aria-label="Sign-in progress" className="sr-only">
              {isLoading ? "Signing in…" : ""}
            </p>

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              
              {/* Email Input */}
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 tracking-wide">
                  Work email
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <Mail className="w-4 h-4 text-purple-600" />
                  </div>
                  <input
                    ref={emailInputRef}
                    id="login-email"
                    name="email"
                    autoComplete="username"
                    type="email"
                    autoFocus={!searchParams.get("email") && !rememberedEmail}
                    readOnly={isLoading}
                    required
                    value={email}
                    onChange={(e) => updateEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full pl-11 pr-4 py-3.5 rounded-2xl bg-[#F8F9FD] border border-slate-200 text-slate-900 placeholder:text-slate-400 text-sm focus:outline-none focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10 transition-all shadow-sm"
                  />
                </div>
              </div>

              {suggestEmailCorrection(email) && suggestEmailCorrection(email) !== email && (
                <p className="text-xs text-slate-600">
                  Did you mean{" "}
                  <button
                    type="button"
                    onClick={() => updateEmail(suggestEmailCorrection(email) ?? email)}
                    className="font-bold text-purple-700 hover:underline"
                  >
                    {suggestEmailCorrection(email)}
                  </button>
                  ?
                </p>
              )}
              {(searchParams.get("email") || inviteSummary) && email.trim() && (
                <p className="text-xs text-slate-500">
                  Signing in as <span className="font-bold text-slate-700">{email.trim()}</span>{" "}
                  —{" "}
                  <button
                    type="button"
                    onClick={() => {
                      updateEmail("");
                      emailInputRef.current?.focus();
                    }}
                    className="font-bold text-purple-700 hover:underline"
                  >
                    use a different email
                  </button>
                </p>
              )}

              {/* Password Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 tracking-wide">
                    Password
                  </label>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    name="password"
                    autoComplete="current-password"
                    type={showPassword ? "text" : "password"}
                    readOnly={isLoading}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) =>
                      setCapsLock(e.getModifierState?.("CapsLock") ?? false)
                    }
                    placeholder="••••••••"
                    className="w-full pl-4 pr-11 py-3.5 rounded-2xl bg-[#F8F9FD] border border-slate-200 text-slate-900 placeholder:text-slate-400 text-sm focus:outline-none focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10 transition-all shadow-sm"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-400 hover:text-slate-700 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {capsLock && (
                <p role="status" className="text-[11px] font-semibold text-amber-600">
                  Caps Lock is on.
                </p>
              )}

              {/* Remember Me Checkbox & Forgot Password */}
              <div className="flex items-center justify-between pt-1 pb-1">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    disabled={isLoading}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 border-slate-300 cursor-pointer accent-purple-600"
                  />
                  <span className="text-xs font-medium text-slate-600">Remember me</span>
                </label>
                <Link
                  href={`/forgot-password${(() => {
                    const params = new URLSearchParams();
                    if (email.trim()) params.set("email", email.trim());
                    if (workspaceSlug) params.set("workspace", workspaceSlug);
                    const qs = params.toString();
                    return qs ? `?${qs}` : "";
                  })()}`}
                  className="text-xs font-semibold text-purple-600 hover:text-purple-700 transition-colors"
                >
                  Forgot password?
                </Link>
              </div>

              {/* Sign In Button */}
              <button
                type="submit"
                disabled={isLoading}
                className="w-full mt-2 py-3.5 px-6 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 text-white font-semibold text-sm shadow-xl shadow-purple-600/25 hover:shadow-purple-600/40 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed group"
              >
                <span>{isLoading ? "Signing in..." : "Sign In"}</span>
                {isLoading && (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                )}
              </button>
            </form>

            {/* Passwordless sign-in with an emailed code (Slack parity) */}
            <div className="mt-6">
              <div className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <span className="h-px flex-1 bg-slate-200" />
                or
                <span className="h-px flex-1 bg-slate-200" />
              </div>

              {!showCodeForm ? (
                <div className="mt-4 text-center">
                  <button
                    type="button"
                    onClick={() => void handleSendCode()}
                    disabled={codeBusy}
                    className="inline-flex items-center gap-2 rounded-full border border-purple-200 bg-white px-4 py-2.5 text-xs font-bold text-purple-700 shadow-sm transition-all hover:border-purple-400 disabled:opacity-60"
                  >
                    <KeyRound size={14} />
                    {codeBusy ? "Sending code…" : "Email me a sign-in code instead"}
                  </button>
                  <p className="mt-2 text-[11px] text-slate-500">
                    No password needed — we&apos;ll email a 6-digit code to your work email above.
                  </p>
                  {codeNoAccount && (
                    <div role="status" className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs leading-relaxed text-amber-800">
                      There&apos;s no nannex account for{" "}
                      <strong>{email.trim()}</strong> yet.{" "}
                      <Link
                        href={`/get-started?email=${encodeURIComponent(email.trim())}`}
                        className="font-bold underline"
                      >
                        Create one
                      </Link>{" "}
                      — it takes a minute with a code.
                    </div>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleVerifyCode();
                  }}
                  className="mt-4 space-y-3"
                  noValidate
                >
                  {codeNotice && (
                    <p role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-800">
                      {codeNotice} Didn&apos;t get it? Check your spam folder.
                    </p>
                  )}
                  <div>
                    <label htmlFor="login-code" className="text-xs font-semibold text-slate-700">
                      6-digit sign-in code
                    </label>
                    <input
                      id="login-code"
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={code}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                        setCode(digits);
                        if (digits.length === 6) void handleVerifyCode(digits);
                      }}
                      placeholder="••••••"
                      className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-4 py-3 text-center text-lg font-bold tracking-[0.5em] shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10"
                    />
                    {codeExpiresAt && (
                      <p
                        role="status"
                        className={`mt-1.5 text-[11px] font-semibold ${
                          codeExpiresAt - nowTick <= 60_000 ? "text-rose-600" : "text-slate-400"
                        }`}
                      >
                        {codeExpiresAt - nowTick > 0
                          ? `Code expires in ${Math.max(0, Math.floor((codeExpiresAt - nowTick) / 60_000))}:${String(
                              Math.floor(((codeExpiresAt - nowTick) % 60_000) / 1000),
                            ).padStart(2, "0")}`
                          : "This code has expired — resend for a new one."}
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={codeBusy || code.length !== 6}
                    className="w-full rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 py-3 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                  >
                    {codeBusy ? "Signing in…" : "Verify code & sign in"}
                  </button>
                  <p className="text-center text-[11px] text-slate-500">
                    Wrong inbox?{" "}
                    <button
                      type="button"
                      onClick={() => void handleSendCode()}
                      disabled={codeBusy}
                      className="font-bold text-purple-700 hover:underline disabled:opacity-60"
                    >
                      Resend code
                    </button>
                  </p>
                </form>
              )}
            </div>

            {/* Sign up prompt footer */}
            <div className="mt-8 text-center space-y-2">
              <span className="block text-xs text-slate-500 font-normal">
                Don&apos;t have an account?{" "}
                <Link
                  href={
                    searchParams.get("invite")
                      ? `/register${searchParams.toString() ? `?${searchParams.toString()}` : ''}`
                      : `/get-started${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''}`
                  }
                  className="font-bold text-slate-900 hover:text-purple-600 transition-colors"
                >
                  Sign up
                </Link>
              </span>
              <span className="block text-xs text-slate-500 font-normal">
                Not sure which workspace?{" "}
                <Link href={`/signin${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`} className="font-bold text-slate-900 hover:text-purple-600 transition-colors">
                  Find your workspace
                </Link>
              </span>
              <span className="block text-[11px] text-slate-400">
                <Link href="/privacy" className="hover:text-purple-600 hover:underline">
                  Privacy Policy
                </Link>{" "}
                ·{" "}
                <Link href="/terms" className="hover:text-purple-600 hover:underline">
                  Terms of Service
                </Link>
              </span>
            </div>

          </div>
        </div>

      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center font-sans text-slate-500 text-sm">
        Loading...
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}
