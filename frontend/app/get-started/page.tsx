"use client";

import { FormEvent, Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  KeyRound,
  Mail,
  Send,
} from "lucide-react";
import {
  API_URL,
  navigateAfterSessionChange,
  readApiError,
  setSession,
} from "@/lib/apis";
import {
  EmailDirectory,
  isValidEmail,
  loginWithCode,
  sendSignupCode,
  suggestEmailCorrection,
  verifySignupCode,
  workspaceLogoSrc,
} from "@/lib/emailFlow";

type Step = "email" | "code" | "exists";

const DRAFT_KEY = "nannex:get-started-draft";

const STEP_LABELS: { key: Step; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "code", label: "Verify" },
];

function deriveDisplayName(emailRaw: string): string {
  const local = emailRaw.trim().split("@")[0] ?? "";
  const parts = local.split(/[._-]+/).map((part) => part.trim()).filter(Boolean);
  const name = parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .trim();
  return name || "Member";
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

  const [verificationToken, setVerificationToken] = useState<string | null>(null);
  const [codeExpiresAt, setCodeExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [codePurpose, setCodePurpose] = useState<"signup" | "login">("signup");

  const [resendIn, setResendIn] = useState(0);
  const magicLinkAttempted = useRef(false);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const derivedName = deriveDisplayName(email);

  // Restore an in-progress draft after a refresh (password and files are never persisted).
  const draftRestored = useRef(false);
  /* eslint-disable react-hooks/set-state-in-effect -- one-time external-store restore */
  useEffect(() => {
    if (draftRestored.current || searchParams.get("code")) return;
    draftRestored.current = true;
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as Record<string, unknown>;
      if (typeof draft.email === "string") setEmail(draft.email);
      if (typeof draft.verificationToken === "string")
        setVerificationToken(draft.verificationToken);
      if (draft.codePurpose === "login" || draft.codePurpose === "signup")
        setCodePurpose(draft.codePurpose);
      if (draft.step === "code" || draft.step === "exists") setStep(draft.step);
      // Resume drafts with a "workspace" step at email verification.
      else if (draft.step === "workspace") setStep("code");
    } catch {
      // unreadable draft — start fresh
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [searchParams]);

  // Persist the draft as the wizard progresses.
  useEffect(() => {
    try {
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          step,
          email,
          codePurpose,
          verificationToken,
        }),
      );
    } catch {
      // storage unavailable — draft just won't survive a refresh
    }
  }, [
    step,
    email,
    codePurpose,
    verificationToken,
  ]);

  // Move focus to the new step's heading for keyboard/screen-reader users.
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  // Tick once a second while a code countdown is on screen.
  useEffect(() => {
    if (step !== "code" || !codeExpiresAt) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step, codeExpiresAt]);

  const fail = (message: string) => {
    setError(message);
    setBusy("");
  };

  const resetAll = () => {
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      // storage unavailable — nothing to clear
    }
    setStep("email");
    setCodePurpose("signup");
    setCode("");
    setDirectory(null);
    setVerificationToken(null);
    setCodeExpiresAt(null);
    setError("");
    setNotice("");
    setBusy("");
  };

  /**
   * Creates the account right after email verification — no profile questions
   * and NO workspace yet (deferred): the dashboard prompts the user to create
   * one with a focused modal. The code sign-in is the credential until a
   * password is set in Settings.
   */
  const createAccount = async (token: string | null | undefined) => {
    setBusy("Creating your account…");
    setError("");
    try {
      const res = await fetch(`${API_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: derivedName,
          email: email.trim(),
          emailVerificationToken: token ?? verificationToken ?? undefined,
          deferWorkspaceCreation: true,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          language: navigator.language,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const message = await readApiError(res, "Registration failed. Please check your details.");
        if (/already registered/i.test(message)) {
          setBusy("");
          setError("That email already has an account. Sign in instead.");
          setStep("exists");
          return;
        }
        fail(message);
        return;
      }
      const data = (await res.json()) as { access_token: string; activeWorkspaceId: number | null };
      setSession(data.access_token, data.activeWorkspaceId, { persistent: true });
      try {
        localStorage.setItem("nannex:landing-email", email.trim());
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        // storage unavailable — remembering is a nicety, not a requirement
      }
      navigateAfterSessionChange("/");
    } catch (err) {
      fail(err instanceof Error ? err.message : "Registration failed. Please try again.");
    }
  };

  const applyVerified = (result: EmailDirectory) => {
    setDirectory(result);
    if (result.verificationToken) setVerificationToken(result.verificationToken);
    setError("");
    setBusy("");
    // Slack behaviour: an address that already has an account is routed to
    // sign-in (and shown its workspaces), never into a second sign-up.
    if (result.accountExists) {
      setStep("exists");
    } else {
      void createAccount(result.verificationToken);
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
    if (searchParams.get("intent") === "login") {
      // Magic sign-in link: the code signs the existing account straight in.
      loginWithCode(linkEmail, linkCode)
        .then((session) => {
          setSession(session.access_token, session.activeWorkspaceId, {
            persistent: true,
          });
          navigateAfterSessionChange("/");
        })
        .catch((err: unknown) => {
          setError(
            err instanceof Error ? err.message : "That link didn't work. Please try again.",
          );
          setStep("email");
        });
      return;
    }
    verifySignupCode(linkEmail, linkCode)
      .then((result) => applyVerified(result))
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "That code didn't work. Please try again.");
        setStep("email");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- magicLinkAttempted guards re-runs; applyVerified reads latest state via closure at call time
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
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setResendIn(30);
      setBusy("");
      setStep("code");
    } catch (err) {
      fail(err instanceof Error ? err.message : "We couldn't send that code. Please try again.");
    }
  };

  const handleCode = async (directCode?: string) => {
    const value = (directCode ?? code).trim();
    if (busy) return;
    if (!/^\d{6}$/.test(value)) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    if (codePurpose === "login") {
      setBusy("Signing you in…");
      setError("");
      try {
        const session = await loginWithCode(email.trim(), value);
        setSession(session.access_token, session.activeWorkspaceId, {
          persistent: true,
        });
        navigateAfterSessionChange("/");
      } catch (err) {
        fail(
          err instanceof Error
            ? err.message
            : "That code didn't work. Please try again.",
        );
      }
      return;
    }
    await verifyWith(email.trim(), value);
  };

  /** From the "welcome back" screen: email a fresh code and sign in passwordlessly. */
  const startLoginCode = async () => {
    if (busy) return;
    setBusy("Sending your code…");
    setError("");
    setNotice("");
    try {
      const result = await sendSignupCode(email.trim(), "login");
      setNotice(result.message);
      setCode("");
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setCodePurpose("login");
      setResendIn(30);
      setBusy("");
      setStep("code");
    } catch (err) {
      fail(
        err instanceof Error
          ? err.message
          : "We couldn't send that code. Please try again.",
      );
    }
  };

  const resendCode = async () => {
    if (busy || resendIn > 0) return;
    setBusy("Sending a new code…");
    setError("");
    try {
      const result = await sendSignupCode(email.trim(), codePurpose);
      setNotice(result.message);
      setCode("");
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setResendIn(30);
      setBusy("");
    } catch (err) {
      fail(err instanceof Error ? err.message : "We couldn't send a new code. Please try again.");
    }
  };

  const stepIndex = STEP_LABELS.findIndex((s) => s.key === step);
  const loginHref = (workspaceSlug?: string) =>
    `/login?email=${encodeURIComponent(email.trim())}${workspaceSlug ? `&workspace=${encodeURIComponent(workspaceSlug)}` : ""}`;

  const inputClass =
    "w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] py-3 pl-10 pr-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10";

  return (
    <div className="min-h-screen w-full font-sans bg-[#F4F6FB] text-slate-900 flex items-center justify-center p-4 sm:p-6 md:p-8 relative selection:bg-purple-600 selection:text-white">
      <style>{`
        @keyframes float-hero {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-8px) rotate(0.4deg); }
        }
        .animate-float-hero {
          animation: float-hero 6s ease-in-out infinite;
        }
        .get-started-card-shadow {
          box-shadow: 0 25px 70px -15px rgba(46, 16, 101, 0.12), 0 10px 30px -10px rgba(0, 0, 0, 0.04);
        }
      `}</style>

      <div className="w-full max-w-[1040px] bg-white rounded-[2.5rem] get-started-card-shadow overflow-hidden grid grid-cols-1 lg:grid-cols-12 border border-slate-200/70 relative z-10 transition-all duration-300">

        <div className="hidden lg:col-span-6 lg:flex bg-white p-8 sm:p-10 lg:p-12 flex-col justify-between relative text-slate-900 min-h-[660px]">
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
            <h1 className="text-3xl sm:text-4xl lg:text-[38px] font-extrabold text-slate-900 tracking-tight leading-[1.14]">
              Your team&apos;s work,<br />
              <span className="bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-800 bg-clip-text text-transparent">
                in one place
              </span>
            </h1>
            <p className="mt-2.5 text-sm text-slate-500 font-normal">
              Chat, video meetings, boards, sprints and documents for your team.
            </p>
          </div>

          <div className="relative z-10 my-auto py-6 sm:py-8 flex items-center justify-center">
            <div className="relative w-full max-w-[360px] sm:max-w-[390px] aspect-square rounded-3xl bg-gradient-to-br from-[#581c87] via-[#3b0764] to-[#2e1065] shadow-2xl shadow-purple-900/30 flex items-center justify-center p-3.5 border border-purple-500/25 group">
              <div className="absolute -top-14 -left-14 w-48 h-48 rounded-full bg-purple-400/25 blur-3xl pointer-events-none" />
              <div className="absolute -bottom-14 -right-14 w-48 h-48 rounded-full bg-indigo-500/25 blur-3xl pointer-events-none" />
              <div className="relative w-full h-full flex items-center justify-center animate-float-hero">
                <Image
                  src="/login-dashboard-preview.png"
                  alt="nannex dashboard preview"
                  width={560}
                  height={560}
                  className="w-full h-full object-cover rounded-2xl transform group-hover:scale-[1.02] transition-transform duration-500 drop-shadow-[0_15px_30px_rgba(0,0,0,0.45)]"
                  priority
                />
              </div>
            </div>
          </div>
        </div>

        <section className="lg:col-span-6 bg-white p-8 sm:p-11 lg:p-12 flex flex-col justify-center relative">
          <div className="w-full max-w-[390px] mx-auto">
          <p aria-live="polite" className="sr-only">
            {step === "email" && "Step 1: enter your work email"}
            {step === "code" && "Step 2: verify your email code"}
            {step === "exists" && "Welcome back screen"}
          </p>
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
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">What&apos;s your work email?</h1>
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
                      autoFocus
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                      className={inputClass}
                    />
                  </div>
                </div>
                {suggestEmailCorrection(email) && (
                  <p className="text-xs text-slate-600">
                    Did you mean{" "}
                    <button
                      type="button"
                      onClick={() =>
                        setEmail(suggestEmailCorrection(email) ?? email)
                      }
                      className="font-bold text-purple-700 hover:underline"
                    >
                      {suggestEmailCorrection(email)}
                    </button>
                    ?
                  </p>
                )}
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
                <Link href="/login" className="font-bold text-purple-700 hover:underline">
                  Sign in
                </Link>
              </p>
              <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-400">
                By continuing you agree to our{" "}
                <Link href="/terms" className="font-semibold underline hover:text-purple-700">
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link href="/privacy" className="font-semibold underline hover:text-purple-700">
                  Privacy Policy
                </Link>
                . You&apos;ll create your workspace right after verifying your email.
              </p>
            </>
          )}

          {step === "code" && (
            <>
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">Check your inbox</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                We sent a 6-digit code to <strong className="text-slate-800">{email}</strong>.
                Enter it below — or open the link in that email. It expires in 15 minutes;
                if you don&apos;t see it, check your spam folder.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCode();
                }}
                className="mt-6 space-y-4"
                noValidate
              >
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
                      autoFocus
                      maxLength={6}
                      value={code}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                        setCode(digits);
                        if (digits.length === 6) void handleCode(digits);
                      }}
                      placeholder="••••••"
                      className={`${inputClass} text-center text-lg font-bold tracking-[0.5em]`}
                    />
                  </div>
                </div>
                {codeExpiresAt && (
                  <p
                    role="status"
                    className={`text-[11px] font-semibold ${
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
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">Welcome back</h1>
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
                    logo={workspaceLogoSrc(w)}
                    badge={w.username ? `${w.roleName} · @${w.username}` : w.roleName}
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

              <button
                type="button"
                onClick={() => void startLoginCode()}
                disabled={!!busy}
                className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-purple-200 bg-white py-3 text-sm font-semibold text-purple-700 shadow-sm transition-all hover:border-purple-400 disabled:opacity-60"
              >
                <KeyRound size={16} />
                {busy ? "Sending your code…" : "Sign in with an email code instead"}
              </button>
              <p className="mt-2 text-center text-[11px] text-slate-500">
                No password needed — we&apos;ll email a 6-digit code to {directory.email}.
              </p>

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

          </div>
        </section>
      </div>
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
