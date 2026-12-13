"use client";

import { useState, useEffect, useRef, Suspense, FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { Mail, Lock, User, Eye, EyeOff, AlertCircle, Check, KeyRound, CheckCircle2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { API_URL, getAuthToken, navigateAfterSessionChange, readApiError, setSession } from "@/lib/apis";
import {
  AuthSession,
  isValidEmail,
  lookupEmail,
  sendSignupCode,
  suggestEmailCorrection,
  verifySignupCode,
  workspaceLogoSrc,
} from "@/lib/emailFlow";

/** Same rule as the server: a domain with a dot and a top-level part of 2+ letters. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;

type InviteSummary = {
  workspaceId?: number;
  workspaceName: string;
  slug?: string;
  logo?: string | null;
  logoFileId?: number | null;
  inviterName: string;
  invitedEmail: string;
  roleName?: string;
  status: string;
  expiresAt?: string;
};

/** Tailored copy per dead-invitation status (the invite page has the same states). */
function deadInviteCopy(status: string): string {
  switch (status) {
    case "expired":
      return "This invitation has expired. Ask the person who invited you for a new one — or create your own account below.";
    case "revoked":
      return "This invitation was cancelled. Ask for a new invitation if you still need access — or create your own account below.";
    case "accepted":
      return "This invitation has already been used. Sign in to open the workspace.";
    case "declined":
      return "This invitation was declined. Ask for a new invitation if you still need access — or create your own account below.";
    default:
      return `This invitation is ${status}. You can still create an account below.`;
  }
}

function RegisterForm() {
  const searchParams = useSearchParams();
  const inviteToken = [searchParams.get("token"), searchParams.get("invite")].find((value) => value && value !== "true") ?? "";
  const workspaceSlug = searchParams.get("workspace") ?? "";
  // Slack behaviour: starting without an invitation goes through the email-first
  // wizard (code → profile → workspace), not a bare sign-up form. Arriving pinned
  // to a workspace goes to its join-request page instead of creating a new one.
  if (!inviteToken) {
    return <DirectSignupRedirect email={searchParams.get("email") ?? ""} workspaceSlug={workspaceSlug} />;
  }
  return <RegistrationAttempt key={inviteToken} inviteToken={inviteToken} />;
}

function DirectSignupRedirect({ email, workspaceSlug }: { email: string; workspaceSlug: string }) {
  const router = useRouter();
  useEffect(() => {
    if (workspaceSlug) {
      router.replace(`/join?workspace=${encodeURIComponent(workspaceSlug)}${email ? `&email=${encodeURIComponent(email)}` : ""}`);
    } else {
      router.replace(`/get-started${email ? `?email=${encodeURIComponent(email)}` : ""}`);
    }
  }, [router, email, workspaceSlug]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F4F6FB] text-sm text-slate-500">
      Taking you to sign-up…
    </div>
  );
}

function RegistrationAttempt({ inviteToken }: { inviteToken: string }) {
  const searchParams = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(() => searchParams.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const pending = useRef<AbortController | null>(null);
  const [inviteResolved, setInviteResolved] = useState(!inviteToken);
  const [alreadyHasAccount, setAlreadyHasAccount] = useState(false);
  // Passwordless option: prove the invited inbox with an emailed 6-digit code.
  const [codeMode, setCodeMode] = useState(false);
  const [code, setCode] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [codeToken, setCodeToken] = useState("");
  const [codeNotice, setCodeNotice] = useState("");
  const [codeExpiresAt, setCodeExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [welcome, setWelcome] = useState<{ workspaceName: string; username: string | null } | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  // Prefill with the landing-page remembered email when nothing else chose one.
  useEffect(() => {
    if (searchParams.get("email")) return;
    try {
      const remembered = localStorage.getItem("nannex:landing-email") ?? "";
      if (remembered) setEmail((prev) => prev || remembered);
    } catch {
      // storage unavailable — the field is simply empty
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!codeMode || !codeExpiresAt) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [codeMode, codeExpiresAt]);

  // Brief welcome moment after the account lands, then into the app.
  useEffect(() => {
    if (!welcome) return;
    const timer = setTimeout(() => navigateAfterSessionChange("/"), 3200);
    return () => clearTimeout(timer);
  }, [welcome]);

  const [invite, setInvite] = useState<InviteSummary | null>(null);
  const [inviteError, setInviteError] = useState("");

  // An invitation decides the address: show where the account will join and use that email.
  useEffect(() => {
    if (!inviteToken) return;
    const request = new AbortController();
    fetch(`${API_URL}/workspaces/invites/${encodeURIComponent(inviteToken)}/summary`, {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8_000)]),
    })
      .then(async (res) => (res.ok ? ((await res.json()) as InviteSummary) : Promise.reject(await readApiError(res, "This invitation link is not valid."))))
      .then((summary) => {
        if (request.signal.aborted) return;
        setInvite(summary);
        setEmail(summary.invitedEmail);
        if (summary.status === "pending") {
          // Already has an account? Send them to sign in (which accepts the
          // invite) instead of letting them fill a form that will only fail.
          lookupEmail(summary.invitedEmail)
            .then((directory) => {
              if (!request.signal.aborted && directory.accountExists) setAlreadyHasAccount(true);
            })
            .catch(() => {});
        }
      })
      .catch((message: unknown) => {
        if (!request.signal.aborted) setInviteError(typeof message === "string" ? message : "This invitation link could not be checked.");
      })
      .finally(() => {
        if (!request.signal.aborted) setInviteResolved(true);
      });
    return () => request.abort();
  }, [inviteToken]);

  const pendingInvite = invite?.status === "pending";
  const suggestion = suggestEmailCorrection(email);

  /** Stores the new session, remembers email/workspace like Login, shows the welcome moment. */
  const finishRegistration = (data: AuthSession) => {
    setSession(data.access_token, data.activeWorkspaceId, { persistent: true });
    const ws = data.workspaces?.find((w) => w.id === data.activeWorkspaceId);
    try {
      localStorage.setItem("nannex:landing-email", email.trim());
      if (ws?.slug) localStorage.setItem("nannex:last-workspace-slug", ws.slug);
    } catch {
      // storage unavailable — remembering is a nicety, not a requirement
    }
    setWelcome({
      workspaceName: ws?.name ?? invite?.workspaceName ?? "nannex",
      username: ws?.username ?? null,
    });
  };

  const handleSendCode = async () => {
    if (codeBusy) return;
    if (!isValidEmail(email)) {
      setErrors((prev) => ({ ...prev, email: "Enter a valid work email first." }));
      document.getElementById("register-email")?.focus();
      return;
    }
    setCodeBusy(true);
    setErrors((prev) => ({ ...prev, api: "" }));
    setCodeNotice("");
    setCodeToken("");
    try {
      const result = await sendSignupCode(email.trim(), "signup");
      setCodeNotice(result.message);
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setCodeSent(true);
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        api: err instanceof Error ? err.message : "We couldn't send that code. Please try again.",
      }));
    } finally {
      setCodeBusy(false);
    }
  };

  /** Verifies a typed/pasted code; on success the token rides along at registration. */
  const handleVerifyCode = async (directCode?: string): Promise<string> => {
    const value = (directCode ?? code).replace(/\D/g, "").slice(0, 6);
    if (value.length !== 6) {
      setErrors((prev) => ({ ...prev, api: "Enter the 6-digit code from your email." }));
      return "";
    }
    setCodeBusy(true);
    try {
      const directory = await verifySignupCode(email.trim(), value);
      const token = directory.verificationToken ?? "";
      if (!token) {
        setErrors((prev) => ({ ...prev, api: "That code didn't work. Please try again." }));
        return "";
      }
      setCodeToken(token);
      setCodeNotice("Email confirmed — finish creating your account.");
      return token;
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        api: err instanceof Error ? err.message : "That code didn't work. Please try again.",
      }));
      return "";
    } finally {
      setCodeBusy(false);
    }
  };

  const focusFirstError = (errs: Record<string, string>) => {
    const order: [string, string][] = [
      ["fullName", "register-fullName"],
      ["email", "register-email"],
      ["password", "register-password"],
      ["confirmPassword", "register-confirmPassword"],
      ["terms", "register-terms"],
    ];
    for (const [key, id] of order) {
      if (errs[key]) {
        document.getElementById(id)?.focus();
        return;
      }
    }
  };

  const reqs = {
    length: Array.from(password).length >= 8,
    uppercase: /[A-Z]/.test(password),
    number: /[0-9]/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };

  const strengthScore = [
    reqs.length,
    reqs.uppercase,
    reqs.number,
    reqs.special,
  ].filter(Boolean).length;

  const getStrengthMeta = () => {
    if (!password) return { label: "", color: "bg-slate-200", text: "text-slate-400" };
    switch (strengthScore) {
      case 1:
        return { label: "Weak", color: "bg-rose-500", text: "text-rose-500" };
      case 2:
        return { label: "Fair", color: "bg-amber-500", text: "text-amber-500" };
      case 3:
        return { label: "Good", color: "bg-purple-500", text: "text-purple-600" };
      case 4:
        return { label: "Strong & Secure", color: "bg-emerald-500", text: "text-emerald-600" };
      default:
        return { label: "Weak", color: "bg-rose-500", text: "text-rose-500" };
    }
  };

  const strengthMeta = getStrengthMeta();

  const inviteLogoSrc = invite
    ? workspaceLogoSrc({ slug: invite.slug, logo: invite.logo, logoFileId: invite.logoFileId })
    : null;
  const inviteExpiryLabel = invite?.expiresAt
    ? new Date(invite.expiresAt).toLocaleDateString(undefined, {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending.current || !inviteResolved) return;
    const newErrors: Record<string, string> = {};

    if (!fullName.trim()) newErrors.fullName = "Please enter your full name.";
    if (!email.trim()) newErrors.email = "Please enter your work email.";
    else if (!EMAIL_PATTERN.test(email.trim())) newErrors.email = "Please enter a valid work email.";

    if (!codeMode) {
      if (!password) newErrors.password = "Please create a password.";
      else if (!reqs.length) newErrors.password = "Use at least 8 characters.";
      else if (new TextEncoder().encode(password).length > 72) newErrors.password = "Use at most 72 bytes. Some characters use more than one byte.";
      else if (strengthScore < 2) newErrors.password = "Please create a stronger password.";

      if (!confirmPassword) newErrors.confirmPassword = "Please confirm your password.";
      else if (password !== confirmPassword) newErrors.confirmPassword = "Passwords do not match.";
    } else if (!codeSent) {
      newErrors.api = "Send yourself a code first — use the button above.";
    } else if (!codeToken && code.length !== 6) {
      newErrors.api = "Enter the 6-digit code from your email.";
    }

    if (!terms) newErrors.terms = "You must agree to the Terms of Service & Privacy Policy.";

    setErrors(newErrors);
    if (Object.keys(newErrors).length > 0) {
      focusFirstError(newErrors);
      return;
    }

    // Code mode: a typed-but-unverified code is verified now; the resulting
    // one-time token is what the server consumes at registration.
    let token = codeToken;
    if (codeMode && !token) {
      token = await handleVerifyCode();
      if (!token) return;
    }

    const request = new AbortController();
    pending.current = request;
    const previousSession = getAuthToken();
    const current = () => !request.signal.aborted && getAuthToken() === previousSession;
    setIsLoading(true);
    try {
      const res = await fetch(`${API_URL}/auth/register`, {
        method: "POST",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fullName.trim(),
          email: email.trim(),
          // Passwordless code sign-up omits the password entirely.
          ...(codeMode ? {} : { password }),
          ...(codeMode ? { emailVerificationToken: token } : {}),
          // Only a live invitation is sent: a dead one must not block creating
          // a plain account, and the server reports a bad live one up front.
          inviteToken: pendingInvite ? inviteToken : undefined,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          language: navigator.language,
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as AuthSession;
        if (!current()) return;
        finishRegistration(data);
      } else {
        const message = await readApiError(res, "Registration failed. Please check your details.");
        if (current()) setErrors((prev) => ({ ...prev, api: message }));
      }
    } catch {
      if (current()) setErrors((prev) => ({
        ...prev,
        api: "Unable to connect to the authentication server. Please check your network.",
      }));
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setIsLoading(false);
    }
  };

  if (welcome) {
    return (
      <div className="min-h-screen w-full font-sans bg-[#F4F6FB] text-slate-900 flex items-center justify-center p-4 sm:p-6">
        <div role="status" className="w-full max-w-md rounded-[2rem] bg-white p-8 shadow-xl border border-slate-200/70 text-center">
          <CheckCircle2 size={44} className="mx-auto text-emerald-500" />
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight">
            Welcome to {welcome.workspaceName}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {welcome.username
              ? `You're joining as @${welcome.username}. Your account is ready.`
              : "Your account is ready."}
          </p>
          <button
            type="button"
            onClick={() => navigateAfterSessionChange("/")}
            className="mt-6 w-full rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 py-3 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95"
          >
            Open dashboard
          </button>
        </div>
      </div>
    );
  }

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

        .signup-card-shadow {
          box-shadow: 0 25px 70px -15px rgba(46, 16, 101, 0.12), 0 10px 30px -10px rgba(0, 0, 0, 0.04);
        }
      `}</style>

      {/* Main Unified Modal Card - Same layout orientation as Login (Showcase on Left, Form on Right) */}
      <div className="w-full max-w-[1040px] bg-white rounded-[2.5rem] signup-card-shadow overflow-hidden grid grid-cols-1 lg:grid-cols-12 border border-slate-200/70 relative z-10 transition-all duration-300">
        
        {/* LEFT PANEL: White Background with Embedded Dark 3D Hero Showcase + Dynamic Animated Graphs & Metrics */}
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

          {/* Center: Hero Showcase Container with 3D Image & Layered Animated Graph Cards */}
          <div className="relative z-10 my-auto py-6 sm:py-8 flex items-center justify-center">
            
            {/* The Royal Purple Center Frame */}
            <div className="relative w-full max-w-[360px] sm:max-w-[390px] aspect-square rounded-3xl bg-gradient-to-br from-[#581c87] via-[#3b0764] to-[#2e1065] shadow-2xl shadow-purple-900/30 flex items-center justify-center p-3.5 border border-purple-500/25 group">
              
              {/* Internal Ambient Glows */}
              <div className="absolute -top-14 -left-14 w-48 h-48 rounded-full bg-purple-400/25 blur-3xl pointer-events-none" />
              <div className="absolute -bottom-14 -right-14 w-48 h-48 rounded-full bg-indigo-500/25 blur-3xl pointer-events-none" />

              {/* 3D Dashboard Mockup Centerpiece */}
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

        {/* RIGHT PANEL: Crisp White Interactive Sign-Up Form Area */}
        <div className="lg:col-span-6 bg-white p-8 sm:p-11 lg:p-12 flex flex-col justify-center relative">
          <div className="w-full max-w-[390px] mx-auto">
            
            {/* Header Titles */}
            <div className="mb-6">
              <h2 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight">
                Create your account
              </h2>
              <p className="text-sm text-slate-500 mt-1 font-normal">
                {pendingInvite && invite
                  ? `Create your account to join ${invite.workspaceName}.`
                  : "Create your workspace and invite your team."}
              </p>
            </div>

            {pendingInvite && invite && (
              <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs leading-relaxed text-indigo-900">
                {inviteLogoSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={inviteLogoSrc} alt="" className="h-9 w-9 shrink-0 rounded-xl object-cover" />
                ) : (
                  <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-sm font-extrabold text-white">
                    {invite.workspaceName.charAt(0).toUpperCase()}
                  </span>
                )}
                <span>
                  <strong>{invite.inviterName}</strong> invited you to join{" "}
                  <strong>{invite.workspaceName}</strong>
                  {invite.roleName ? (
                    <>
                      {" "}as <strong>{invite.roleName}</strong>
                    </>
                  ) : null}
                  .{inviteExpiryLabel ? <> Expires {inviteExpiryLabel}.</> : null}
                </span>
              </div>
            )}

            {invite && !pendingInvite && inviteResolved && (
              <div role="status" className="mb-5 rounded-2xl bg-amber-50 border border-amber-200/70 p-3.5 text-xs leading-relaxed text-amber-800 shadow-sm">
                <p>{deadInviteCopy(invite.status)}</p>
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  <Link
                    href={`/login${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                    className="font-bold underline"
                  >
                    Sign in
                  </Link>
                  <Link
                    href={`/get-started${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                    className="font-bold underline"
                  >
                    Create your own workspace
                  </Link>
                  <Link href="/signin" className="font-bold underline">
                    Find your workspace
                  </Link>
                </p>
              </div>
            )}

            {inviteError && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200/70 text-amber-800 text-xs font-medium flex items-center gap-2.5 mb-5 shadow-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{inviteError}</span>
              </div>
            )}

            {/* Error Notification */}
            {errors.api && (
              <div role="alert" className="p-3.5 rounded-2xl bg-red-50 border border-red-200/70 text-red-600 text-xs font-medium flex items-center gap-2.5 mb-5 shadow-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errors.api}</span>
              </div>
            )}

            <p role="status" aria-label="Registration progress" className="sr-only">
              {!inviteResolved ? "Checking invitation…" : isLoading ? "Creating account…" : ""}
            </p>

            {pendingInvite && alreadyHasAccount && invite && (
              <div role="status" className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 text-xs leading-relaxed text-emerald-900">
                <p>
                  You already have a nannex account for{" "}
                  <strong>{invite.invitedEmail}</strong>. Sign in to accept this
                  invitation to <strong>{invite.workspaceName}</strong> — you&apos;ll
                  land straight in the workspace.
                </p>
                <Link
                  href={`/login?invite=${encodeURIComponent(inviteToken)}&email=${encodeURIComponent(invite.invitedEmail)}`}
                  className="mt-3 inline-flex w-full items-center justify-center rounded-2xl bg-emerald-600 py-2.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-emerald-700"
                >
                  Sign in to accept the invitation
                </Link>
              </div>
            )}

            {/* Form */}
            {pendingInvite && alreadyHasAccount ? null : (
            <>
            <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
              
              {/* Full Name Input */}
              <div className="space-y-1.5">
                <label htmlFor="register-fullName" className="block text-xs font-semibold text-slate-700 tracking-wide">
                  Full Name
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    required
                    id="register-fullName"
                    autoComplete="name"
                    autoFocus
                    aria-invalid={Boolean(errors.fullName)}
                    aria-describedby={errors.fullName ? "register-fullName-error" : undefined}
                    readOnly={isLoading}
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (errors.fullName) setErrors({ ...errors, fullName: "" });
                    }}
                    placeholder="Alex Morgan"
                    className={`w-full pl-10 pr-4 py-2.5 bg-slate-50/60 border ${
                      errors.fullName ? "border-rose-400" : "border-slate-200/90"
                    } rounded-2xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all shadow-sm`}
                  />
                </div>
                {errors.fullName && (
                  <p id="register-fullName-error" role="alert" className="text-[11px] text-rose-500 pl-1 font-medium">{errors.fullName}</p>
                )}
              </div>

              {/* Work Email Input */}
              <div className="space-y-1.5">
                <label htmlFor="register-email" className="block text-xs font-semibold text-slate-700 tracking-wide">
                  Work Email
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    type="email"
                    required
                    id="register-email"
                    autoComplete="email"
                    aria-invalid={Boolean(errors.email)}
                    aria-describedby={errors.email ? "register-email-error" : undefined}
                    value={email}
                    readOnly={Boolean(pendingInvite) || isLoading || !inviteResolved}
                    title={pendingInvite ? "Invitations are for the address they were sent to" : undefined}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errors.email) setErrors({ ...errors, email: "" });
                    }}
                    placeholder="alex@company.com"
                    className={`w-full pl-10 pr-4 py-2.5 bg-slate-50/60 border ${
                      errors.email ? "border-rose-400" : "border-slate-200/90"
                    } rounded-2xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all shadow-sm`}
                  />
                </div>
                {errors.email && (
                  <p id="register-email-error" role="alert" className="text-[11px] text-rose-500 pl-1 font-medium">{errors.email}</p>
                )}
                {!pendingInvite && suggestion && suggestion !== email.trim().toLowerCase() && (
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
              </div>

              {/* Password vs emailed-code sign-up */}
              <div className="flex gap-2" role="group" aria-label="How to create your account">
                <button
                  type="button"
                  aria-pressed={!codeMode}
                  disabled={isLoading}
                  onClick={() => setCodeMode(false)}
                  className={`flex-1 rounded-full px-3 py-2 text-xs font-bold transition-all ${
                    !codeMode
                      ? "bg-purple-600 text-white shadow-md shadow-purple-600/25"
                      : "border border-slate-300 bg-white text-slate-600 hover:border-purple-400"
                  }`}
                >
                  <Lock size={12} className="mr-1.5 inline -mt-0.5" />
                  With a password
                </button>
                <button
                  type="button"
                  aria-pressed={codeMode}
                  disabled={isLoading}
                  onClick={() => setCodeMode(true)}
                  className={`flex-1 rounded-full px-3 py-2 text-xs font-bold transition-all ${
                    codeMode
                      ? "bg-purple-600 text-white shadow-md shadow-purple-600/25"
                      : "border border-slate-300 bg-white text-slate-600 hover:border-purple-400"
                  }`}
                >
                  <KeyRound size={12} className="mr-1.5 inline -mt-0.5" />
                  With an email code
                </button>
              </div>

              {!codeMode ? (
              <>

              {/* Password Input */}
              <div className="space-y-1.5">
                <label htmlFor="register-password" className="block text-xs font-semibold text-slate-700 tracking-wide">
                  Password
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    id="register-password"
                    autoComplete="new-password"
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? "register-password-error" : undefined}
                    readOnly={isLoading}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errors.password) setErrors({ ...errors, password: "" });
                    }}
                    onKeyDown={(e) =>
                      setCapsLock(e.getModifierState?.("CapsLock") ?? false)
                    }
                    placeholder="••••••••••••"
                    className={`w-full pl-10 pr-10 py-2.5 bg-slate-50/60 border ${
                      errors.password ? "border-rose-400" : "border-slate-200/90"
                    } rounded-2xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all shadow-sm`}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {errors.password && (
                  <p id="register-password-error" role="alert" className="text-[11px] text-rose-500 pl-1 font-medium">{errors.password}</p>
                )}

                {capsLock && (
                  <p role="status" className="text-[11px] font-semibold text-amber-600">
                    Caps Lock is on.
                  </p>
                )}

                {/* Password Strength Indicator */}
                {password && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400 font-medium">Strength:</span>
                      <span className={`font-semibold ${strengthMeta.text}`}>
                        {strengthMeta.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`h-1.5 rounded-full transition-all duration-300 ${
                            strengthScore >= step ? strengthMeta.color : "bg-slate-100"
                          }`}
                        />
                      ))}
                    </div>
                    {/* Micro requirement indicators */}
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1 pt-1 text-[10px] text-slate-500 font-medium">
                      <div className="flex items-center gap-1">
                        <Check className={`w-3 h-3 ${reqs.length ? "text-emerald-500" : "text-slate-300"}`} />
                        <span>8+ characters</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Check className={`w-3 h-3 ${reqs.uppercase ? "text-emerald-500" : "text-slate-300"}`} />
                        <span>1 uppercase letter</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Check className={`w-3 h-3 ${reqs.number ? "text-emerald-500" : "text-slate-300"}`} />
                        <span>1 number</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Check className={`w-3 h-3 ${reqs.special ? "text-emerald-500" : "text-slate-300"}`} />
                        <span>1 special symbol</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Confirm Password Input */}
              <div className="space-y-1.5">
                <label htmlFor="register-confirmPassword" className="block text-xs font-semibold text-slate-700 tracking-wide">
                  Confirm Password
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showConfirmPassword ? "text" : "password"}
                    required
                    id="register-confirmPassword"
                    autoComplete="new-password"
                    aria-invalid={Boolean(errors.confirmPassword)}
                    aria-describedby={errors.confirmPassword ? "register-confirmPassword-error" : undefined}
                    readOnly={isLoading}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (errors.confirmPassword) setErrors({ ...errors, confirmPassword: "" });
                    }}
                    onKeyDown={(e) =>
                      setCapsLock(e.getModifierState?.("CapsLock") ?? false)
                    }
                    placeholder="••••••••••••"
                    className={`w-full pl-10 pr-10 py-2.5 bg-slate-50/60 border ${
                      errors.confirmPassword ? "border-rose-400" : "border-slate-200/90"
                    } rounded-2xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all shadow-sm`}
                  />
                  <button
                    type="button"
                    aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {errors.confirmPassword && (
                  <p id="register-confirmPassword-error" role="alert" className="text-[11px] text-rose-500 pl-1 font-medium">{errors.confirmPassword}</p>
                )}
                {confirmPassword && !errors.confirmPassword && (
                  password === confirmPassword ? (
                    <p role="status" className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                      <Check className="w-3 h-3" /> Passwords match
                    </p>
                  ) : (
                    <p role="status" className="text-[11px] font-medium text-amber-600">
                      Passwords don&apos;t match yet.
                    </p>
                  )
                )}
              </div>
              </>
              ) : (
              <div className="space-y-3 rounded-2xl border border-purple-200 bg-purple-50/50 p-4">
                <p className="text-xs leading-relaxed text-slate-600">
                  We&apos;ll email a 6-digit code to{" "}
                  <strong className="text-slate-800">{email.trim() || "your work email above"}</strong>{" "}
                  — no password to invent. You can sign in with a code any time.
                </p>
                {!codeSent ? (
                  <button
                    type="button"
                    onClick={() => void handleSendCode()}
                    disabled={codeBusy}
                    className="inline-flex items-center gap-2 rounded-full border border-purple-300 bg-white px-4 py-2.5 text-xs font-bold text-purple-700 shadow-sm transition-all hover:border-purple-500 disabled:opacity-60"
                  >
                    <KeyRound size={14} />
                    {codeBusy ? "Sending code…" : "Email me a code"}
                  </button>
                ) : (
                  <div className="space-y-2">
                    {codeNotice && (
                      <p role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 text-[11px] font-medium text-emerald-800">
                        {codeNotice} Didn&apos;t get it? Check your spam folder.
                      </p>
                    )}
                    <div>
                      <label htmlFor="register-code" className="text-xs font-semibold text-slate-700">
                        6-digit sign-up code
                      </label>
                      <input
                        id="register-code"
                        name="code"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={code}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                          setCode(digits);
                          setCodeToken("");
                          if (digits.length === 6) void handleVerifyCode(digits);
                        }}
                        placeholder="••••••"
                        className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-center text-lg font-bold tracking-[0.5em] shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10"
                      />
                      {codeExpiresAt && (
                        <p
                          role="status"
                          className={`mt-1.5 text-[11px] font-semibold ${
                            codeExpiresAt - nowTick <= 60_000 ? "text-rose-600" : "text-slate-500"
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
                    {codeToken ? (
                      <p role="status" className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                        <Check className="w-3 h-3" /> Email confirmed — create your account below.
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleVerifyCode()}
                        disabled={codeBusy || code.length !== 6}
                        className="w-full rounded-2xl bg-purple-600 py-2.5 text-xs font-bold text-white shadow-md transition-all hover:bg-purple-700 disabled:opacity-60"
                      >
                        {codeBusy ? "Verifying…" : "Verify code"}
                      </button>
                    )}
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
                  </div>
                )}
              </div>
              )}

              {/* Terms Checkbox */}
              <div className="pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    id="register-terms"
                    checked={terms}
                    disabled={isLoading}
                    aria-describedby={errors.terms ? "register-terms-error" : undefined}
                    onChange={(e) => {
                      setTerms(e.target.checked);
                      if (errors.terms) setErrors({ ...errors, terms: "" });
                    }}
                    className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 border-slate-300 cursor-pointer accent-purple-600"
                  />
                  <span className="text-xs font-medium text-slate-600">
                    I agree to the{" "}
                    <Link href="/terms" target="_blank" rel="noreferrer" className="font-semibold text-slate-700 underline hover:text-purple-700">
                      Terms
                    </Link>{" "}
                    and{" "}
                    <Link href="/privacy" target="_blank" rel="noreferrer" className="font-semibold text-slate-700 underline hover:text-purple-700">
                      Privacy Policy
                    </Link>
                  </span>
                </label>
                {errors.terms && (
                  <p id="register-terms-error" role="alert" className="text-[11px] text-rose-500 pt-0.5 pl-1 font-medium">{errors.terms}</p>
                )}
              </div>

              {/* Sign Up Button */}
              <button
                type="submit"
                disabled={isLoading || !inviteResolved}
                className="w-full mt-2 py-3 px-6 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 text-white font-semibold text-xs sm:text-sm shadow-xl shadow-purple-600/25 hover:shadow-purple-600/40 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed group cursor-pointer"
              >
                <span>
                  {isLoading ? "Creating account..." : codeMode ? "Create account with code" : "Create account"}
                </span>
                {isLoading && (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                )}
              </button>
            </form>
            </>
            )}

            {/* Sign in prompt footer */}
            <div className="mt-6 text-center">
              <span className="text-xs text-slate-500 font-normal">
                Already have an account?{" "}
                <Link
                  href={`/login${searchParams.toString() ? `?${searchParams.toString()}` : ''}`}
                  className="font-bold text-slate-900 hover:text-purple-600 transition-colors"
                >
                  Sign in
                </Link>
              </span>
            </div>

          </div>
        </div>

      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center font-sans text-slate-500 text-sm">
        Loading...
      </div>
    }>
      <RegisterForm />
    </Suspense>
  );
}
