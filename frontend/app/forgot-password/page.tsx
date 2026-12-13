"use client";

import { useState, FormEvent, useEffect, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  Mail, ArrowLeft, ArrowRight, CheckCircle2, AlertCircle, RefreshCw, Check, Info, KeyRound} from "lucide-react";
import { API_URL, navigateAfterSessionChange, readApiError, setSession } from "@/lib/apis";
import {
  AuthSession,
  isValidEmail,
  loginWithCode,
  lookupEmail,
  sendSignupCode,
  suggestEmailCorrection,
} from "@/lib/emailFlow";

const RESEND_COOLDOWN_MS = 30_000;

function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(() => searchParams.get("email") ?? "");
  const [isSent, setIsSent] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [toast, setToast] = useState<{ title: string; message: string; type: 'success' | 'info' } | null>(null);
  const [isResending, setIsResending] = useState(false);
  const pending = useRef(false);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const restoreEmailFocus = useRef(false);
  const paramEmail = searchParams.get("email") ?? "";
  const workspaceSlug = searchParams.get("workspace") ?? "";
  const [emailError, setEmailError] = useState("");
  const [linkExpiresInMinutes, setLinkExpiresInMinutes] = useState<number | null>(null);
  const [resendAvailableAt, setResendAvailableAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  // Passwordless alternative: sign in with an emailed code instead of resetting.
  const [showCodeForm, setShowCodeForm] = useState(false);
  const [code, setCode] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeNotice, setCodeNotice] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeNoAccount, setCodeNoAccount] = useState(false);
  const [codeExpiresAt, setCodeExpiresAt] = useState<number | null>(null);

  const loginHref = (() => {
    const params = new URLSearchParams();
    if (workspaceSlug) params.set("workspace", workspaceSlug);
    if (email.trim()) params.set("email", email.trim());
    const qs = params.toString();
    return qs ? `/login?${qs}` : "/login";
  })();
  const resendRemainingMs = resendAvailableAt ? Math.max(0, resendAvailableAt - nowTick) : 0;
  const linkExpiryLabel = linkExpiresInMinutes
    ? linkExpiresInMinutes >= 60
      ? `${Math.round(linkExpiresInMinutes / 60)} hour${linkExpiresInMinutes >= 120 ? "s" : ""}`
      : `${linkExpiresInMinutes} minutes`
    : null;

  useEffect(() => {
    if (isSent) confirmation.current?.focus();
    else if (restoreEmailFocus.current) {
      restoreEmailFocus.current = false;
      emailField.current?.focus();
    }
  }, [isSent]);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3500);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // Prefill with the landing-page remembered email when nothing else chose one.
  useEffect(() => {
    if (paramEmail) return;
    try {
      const remembered = localStorage.getItem("nannex:landing-email") ?? "";
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time mount prefill, no loop
      if (remembered) setEmail((prev) => prev || remembered);
    } catch {
      // storage unavailable — the field is simply empty
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 1s ticker drives the resend cooldown and the code expiry countdown.
  useEffect(() => {
    if (!isSent && !showCodeForm) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isSent, showCodeForm]);

  const requestLink = async (resend: boolean, address = email.trim()) => {
    if (pending.current || !address) return;
    // A fresh link replaces the previous one server-side, so rapid resends
    // would invalidate the mail that is already on its way.
    if (resend && resendAvailableAt && Date.now() < resendAvailableAt) return;
    pending.current = true;
    const setBusy = resend ? setIsResending : setIsLoading;
    setBusy(true);
    try {
      const response = await fetch(`${API_URL}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: address,
          ...(workspaceSlug ? { workspaceSlug } : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        setToast({
          title: "Could not request a link",
          message: await readApiError(response, "Please try again."),
          type: "info",
        });
        return;
      }
      const data = (await response.json().catch(() => null)) as {
        expiresInMinutes?: number;
      } | null;
      if (typeof data?.expiresInMinutes === "number") {
        setLinkExpiresInMinutes(data.expiresInMinutes);
      }
      setResendAvailableAt(Date.now() + RESEND_COOLDOWN_MS);
      setEmail(address);
      setIsSent(true);
      setToast({
        title: "Check your inbox",
        message: "If an account exists, a recovery link will be sent.",
        type: "success",
      });
    } catch {
      setToast({ title: "Connection problem", message: "Please try again.", type: "info" });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  /** Shared inline check for both the reset-link and code paths. */
  const validateEmail = (): string => {
    const address = email.trim();
    setEmail(address);
    if (!address) return "Please enter your work email.";
    if (!isValidEmail(address)) return "Please enter a valid work email.";
    return "";
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const error = validateEmail();
    setEmailError(error);
    if (error) {
      emailField.current?.focus();
      return;
    }
    void requestLink(false, email.trim());
  };

  /** Finishes code sign-in the same way Login does (remembered workspace, session, land in app). */
  const finishCodeSignIn = (session: AuthSession) => {
    let workspace = session.activeWorkspaceId;
    const emailKey = email.trim().toLowerCase();
    if (!workspaceSlug) {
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
    setSession(session.access_token, workspace, { persistent: true });
    try {
      localStorage.setItem("nannex:landing-email", email.trim());
      const slugToRemember =
        workspaceSlug || session.workspaces?.find((w) => w.id === workspace)?.slug;
      if (slugToRemember) {
        localStorage.setItem(`nannex:last-workspace:${emailKey}`, slugToRemember);
        localStorage.setItem("nannex:last-workspace-slug", slugToRemember);
      }
    } catch {
      // storage unavailable — remembering is a nicety, not a requirement
    }
    navigateAfterSessionChange("/");
  };

  const handleSendCode = async () => {
    if (codeBusy) return;
    const error = validateEmail();
    setEmailError(error);
    setCodeError("");
    setCodeNoAccount(false);
    if (error) {
      emailField.current?.focus();
      return;
    }
    setCodeBusy(true);
    try {
      const directory = await lookupEmail(email.trim()).catch(() => null);
      if (!directory) {
        setCodeError("We couldn't check that email. Please try again.");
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
      setCodeError(err instanceof Error ? err.message : "We couldn't send that code. Please try again.");
    } finally {
      setCodeBusy(false);
    }
  };

  const handleVerifyCode = async (directCode?: string) => {
    const value = (directCode ?? code).replace(/\D/g, "").slice(0, 6);
    if (codeBusy || value.length !== 6) return;
    setCodeBusy(true);
    setCodeError("");
    try {
      const session = await loginWithCode(email.trim(), value, workspaceSlug || undefined);
      finishCodeSignIn(session);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : "That code didn't work. Please try again.");
    } finally {
      setCodeBusy(false);
    }
  };

  const suggestion = suggestEmailCorrection(email);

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

        @keyframes float-badge {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-7px); }
        }
        .animate-float-badge {
          animation: float-badge 5s ease-in-out infinite;
        }

        @keyframes float-badge-delayed {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(7px); }
        }
        .animate-float-badge-delayed {
          animation: float-badge-delayed 5.5s ease-in-out 1s infinite;
        }

        @keyframes bar-pulse-1 {
          0%, 100% { height: 30%; }
          50% { height: 95%; }
        }
        @keyframes bar-pulse-2 {
          0%, 100% { height: 80%; }
          50% { height: 25%; }
        }
        @keyframes bar-pulse-3 {
          0%, 100% { height: 45%; }
          50% { height: 100%; }
        }
        @keyframes bar-pulse-4 {
          0%, 100% { height: 90%; }
          50% { height: 40%; }
        }
        @keyframes bar-pulse-5 {
          0%, 100% { height: 55%; }
          50% { height: 85%; }
        }

        .login-card-shadow {
          box-shadow: 0 25px 70px -15px rgba(46, 16, 101, 0.12), 0 10px 30px -10px rgba(0, 0, 0, 0.04);
        }
      `}</style>

      {/* Main Unified Modal Card */}
      <div className="w-full max-w-[1040px] bg-white rounded-[2.5rem] login-card-shadow overflow-hidden grid grid-cols-1 lg:grid-cols-12 border border-slate-200/70 relative z-10 transition-all duration-300">

        {/* LEFT PANEL: Visual Recovery Showcase */}
        <div className="hidden lg:col-span-6 lg:flex bg-white p-8 sm:p-10 lg:p-12 flex-col justify-between relative text-slate-900 min-h-[480px] lg:min-h-[660px]">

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
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-purple-50 border border-purple-200/60 text-purple-700 text-xs font-semibold mb-3">
              <span className="w-2 h-2 rounded-full bg-purple-600 animate-pulse" />
              <span>Identity Verification · 256-Bit SSL</span>
            </div>
            <h1 className="text-3xl sm:text-4xl lg:text-[38px] font-extrabold text-slate-900 tracking-tight leading-[1.14]">
              Recover your<br />
              <span className="bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-800 bg-clip-text text-transparent">
                account access
              </span>
            </h1>
            <p className="mt-2.5 text-sm text-slate-500 font-normal">
              We&apos;ll dispatch a secure recovery link straight to your verified work email address.
            </p>
          </div>

          {/* Center: 3D Illustration Graphic in Frosted Frame */}
          <div className="relative z-10 my-auto py-6 sm:py-8 flex items-center justify-center">

            {/* The Framed Container */}
            <div className="relative w-full max-w-[360px] sm:max-w-[390px] aspect-square rounded-3xl bg-gradient-to-br from-[#f1f3f9] via-[#edf0f7] to-[#e4e7f2] shadow-2xl shadow-purple-900/10 flex items-center justify-center p-3.5 border border-slate-200/80 group">

              {/* Internal Ambient Glows */}
              <div className="absolute -top-14 -left-14 w-48 h-48 rounded-full bg-purple-300/30 blur-3xl pointer-events-none" />
              <div className="absolute -bottom-14 -right-14 w-48 h-48 rounded-full bg-indigo-300/30 blur-3xl pointer-events-none" />

              {/* 3D Envelope Centerpiece */}
              <div className="relative w-full h-full flex items-center justify-center animate-float-hero">
                <Image
                  src="/envelope-illustration.png"
                  alt="Recovery Mail"
                  width={560}
                  height={560}
                  className="w-full h-full object-contain rounded-2xl transform group-hover:scale-[1.02] transition-transform duration-500 drop-shadow-[0_15px_30px_rgba(88,28,135,0.18)]"
                  priority
                />
              </div>

            </div>
          </div>

          {/* Bottom Accent Footer */}
          <div className="relative z-10 hidden lg:flex items-center justify-between text-xs text-slate-500 font-medium pt-2">
            <Link
              href={loginHref}
              className="inline-flex items-center gap-2 text-xs font-semibold text-purple-600 hover:text-purple-700 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
            </Link>
          </div>
        </div>

        {/* RIGHT PANEL: Crisp White Form Area */}
        <div className="lg:col-span-6 bg-white p-8 sm:p-11 lg:p-12 flex flex-col justify-center relative">
          <div className="w-full max-w-[390px] mx-auto">

            {!isSent ? (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight">
                    Forgot password?
                  </h2>
                  <p className="text-sm text-slate-500 mt-1 font-normal">
                    Enter your work email and we&apos;ll dispatch an instant reset link.
                  </p>
                </div>

                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="recovery-email" className="block text-xs font-semibold text-slate-700 tracking-wide">
                      Work Email
                    </label>
                    <div className="relative group">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                        <Mail className="w-4 h-4" />
                      </div>
                      <input
                        ref={emailField}
                        id="recovery-email"
                        name="email"
                        autoComplete="email"
                        type="email"
                        required
                        readOnly={isLoading}
                        aria-invalid={Boolean(emailError)}
                        aria-describedby={emailError ? "recovery-email-error" : undefined}
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (emailError) setEmailError("");
                        }}
                        placeholder="alex@company.com"
                        className={`w-full pl-10 pr-4 py-2.5 bg-slate-50/60 border ${
                          emailError ? "border-rose-400" : "border-slate-200/90"
                        } rounded-2xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all shadow-sm`}
                      />
                    </div>
                    {emailError && (
                      <p id="recovery-email-error" role="alert" className="text-[11px] text-rose-500 pl-1 font-medium">
                        {emailError}
                      </p>
                    )}
                    {suggestion && suggestion !== email.trim().toLowerCase() && (
                      <p className="text-xs text-slate-600">
                        Did you mean{" "}
                        <button
                          type="button"
                          onClick={() => setEmail(suggestion)}
                          className="font-bold text-purple-700 hover:underline"
                        >
                          {suggestion}
                        </button>
                        ?
                      </p>
                    )}
                    {paramEmail && email.trim() && (
                      <p className="text-xs text-slate-500">
                        Resetting the password for{" "}
                        <span className="font-bold text-slate-700">{email.trim()}</span> —{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setEmail("");
                            setEmailError("");
                            emailField.current?.focus();
                          }}
                          className="font-bold text-purple-700 hover:underline"
                        >
                          use a different email
                        </button>
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full mt-2 py-3 px-6 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 text-white font-semibold text-xs sm:text-sm shadow-xl shadow-purple-600/25 hover:shadow-purple-600/40 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed group cursor-pointer"
                  >
                    <span>{isLoading ? "Sending link..." : "Send reset link"}</span>
                    {!isLoading && <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />}
                    {isLoading && (
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    )}
                  </button>
                </form>

                {/* Passwordless alternative: sign in with an emailed code instead */}
                <div>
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
                          <Link href={`/get-started?email=${encodeURIComponent(email.trim())}`} className="font-bold underline">
                            Create one
                          </Link>{" "}
                          — it takes a minute with a code.
                        </div>
                      )}
                      {codeError && (
                        <p role="alert" className="mt-3 text-[11px] font-semibold text-rose-600">
                          {codeError}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 space-y-3">
                      {codeNotice && (
                        <p role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-800">
                          {codeNotice} Didn&apos;t get it? Check your spam folder.
                        </p>
                      )}
                      {codeError && (
                        <p role="alert" className="text-[11px] font-semibold text-rose-600">
                          {codeError}
                        </p>
                      )}
                      <div>
                        <label htmlFor="recovery-code" className="text-xs font-semibold text-slate-700">
                          6-digit sign-in code
                        </label>
                        <input
                          id="recovery-code"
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
                          className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-4 py-2.5 text-center text-lg font-bold tracking-[0.5em] shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10"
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
                        type="button"
                        onClick={() => void handleVerifyCode()}
                        disabled={codeBusy || code.length !== 6}
                        className="w-full rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 py-2.5 text-xs font-bold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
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
                        </button>{" "}
                        ·{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setShowCodeForm(false);
                            setCode("");
                            setCodeError("");
                          }}
                          className="font-bold text-purple-700 hover:underline"
                        >
                          Use password reset instead
                        </button>
                      </p>
                    </div>
                  )}
                </div>

                <div className="text-center pt-2 space-y-2">
                  <Link
                    href={loginHref}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-600 hover:text-purple-700 transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
                  </Link>
                  <p className="block text-[11px] text-slate-400">
                    <Link href="/privacy" className="hover:text-purple-600 hover:underline">
                      Privacy Policy
                    </Link>{" "}
                    ·{" "}
                    <Link href="/terms" className="hover:text-purple-600 hover:underline">
                      Terms of Service
                    </Link>
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-6 animate-in fade-in duration-500">
                <div className="text-center space-y-2">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-600 flex items-center justify-center mx-auto shadow-md shadow-emerald-500/10">
                    <CheckCircle2 className="w-7 h-7" />
                  </div>
                  <h2 ref={confirmation} tabIndex={-1} className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight">
                    Check your inbox
                  </h2>
                  <p className="text-sm text-slate-500 font-normal">
                    A recovery link was requested for:
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-purple-50/70 border border-purple-200/60 text-purple-900 font-semibold text-xs sm:text-sm text-center truncate">
                  {email}
                </div>

                {linkExpiryLabel && (
                  <p role="status" className="text-center text-[11px] font-medium text-slate-400">
                    This link expires in {linkExpiryLabel}.
                  </p>
                )}

                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3">
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Didn&apos;t receive the email? Check your spam folder or wait a moment before requesting another.
                  </p>
                </div>

                <div className="space-y-3 pt-2">
                  <button
                    onClick={() => void requestLink(true)}
                    disabled={isResending || resendRemainingMs > 0}
                    className="w-full py-3 px-6 rounded-2xl border border-purple-200 bg-purple-50/50 hover:bg-purple-100/60 text-purple-700 font-semibold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isResending ? 'animate-spin' : ''}`} />
                    <span>
                      {isResending
                        ? "Resending..."
                        : resendRemainingMs > 0
                          ? `Resend in ${Math.floor(resendRemainingMs / 60_000)}:${String(Math.floor((resendRemainingMs % 60_000) / 1000)).padStart(2, "0")}`
                          : "Resend email"}
                    </span>
                  </button>

                  <div className="text-center">
                    <button
                      disabled={isResending}
                      onClick={() => {
                        if (pending.current) return;
                        restoreEmailFocus.current = true;
                        setIsSent(false);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-purple-600 transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Enter a different email
                    </button>
                  </div>
                </div>
              </div>
            )}

          </div>
        </div>

      </div>

      <p role="status" aria-label="Recovery request progress" className="sr-only">
        {isLoading ? "Sending link…" : isResending ? "Resending link…" : ""}
      </p>

      {/* Toast Notification */}
      <div role="status" aria-atomic="true" className={`fixed bottom-6 right-4 max-w-[calc(100%-2rem)] sm:right-6 z-50 transform transition-all duration-300 flex items-center gap-3 px-5 py-4 rounded-2xl bg-slate-900 text-white shadow-2xl border border-white/10 ${toast ? 'translate-y-0 opacity-100' : 'translate-y-24 opacity-0 pointer-events-none'}`}>
        <div className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-sm ${toast?.type === 'success' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-purple-500/20 text-purple-400'}`}>
          {toast?.type === 'success' ? <Check className="w-4 h-4" /> : <Info className="w-4 h-4" />}
        </div>
        <div>
          <h5 className="text-xs font-bold uppercase tracking-wider text-slate-300">{toast?.title}</h5>
          <p className="text-xs font-medium text-white">{toast?.message}</p>
        </div>
      </div>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F4F6FB] text-sm text-slate-500">
          Loading…
        </div>
      }
    >
      <ForgotPasswordForm />
    </Suspense>
  );
}
