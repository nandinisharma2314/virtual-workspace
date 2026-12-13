"use client";

import { useState, Suspense, FormEvent, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, Eye, EyeOff, CheckCircle2, AlertCircle, Check } from "lucide-react";
import { API_URL, readApiError } from "@/lib/apis";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  return (
    <ResetPasswordAttempt
      key={token}
      token={token}
      emailParam={searchParams.get("email") ?? ""}
      workspaceSlug={searchParams.get("workspace") ?? ""}
    />
  );
}

function ResetPasswordAttempt({
  token,
  emailParam,
  workspaceSlug,
}: {
  token: string;
  emailParam: string;
  workspaceSlug: string;
}) {
  const router = useRouter();

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirmPassword?: string }>({});
  const [capsLock, setCapsLock] = useState(false);
  const [tokenDead, setTokenDead] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const pending = useRef(false);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const confirmField = useRef<HTMLInputElement>(null);

  const linkDead = !token || tokenDead;
  const loginHref = (() => {
    const params = new URLSearchParams();
    if (workspaceSlug) params.set("workspace", workspaceSlug);
    if (emailParam) params.set("email", emailParam);
    const qs = params.toString();
    return qs ? `/login?${qs}` : "/login";
  })();
  const requestHref = emailParam
    ? `/forgot-password?email=${encodeURIComponent(emailParam)}${workspaceSlug ? `&workspace=${encodeURIComponent(workspaceSlug)}` : ""}`
    : "/forgot-password";

  useEffect(() => {
    if (!isSuccess) return;
    confirmationHeading.current?.focus();
    const timer = setTimeout(() => router.replace(loginHref), 3_000);
    return () => clearTimeout(timer);
  }, [isSuccess, router, loginHref]);

  useEffect(() => {
    if (linkDead) confirmationHeading.current?.focus();
  }, [linkDead]);

  // Same strength rule as registration: length plus character classes.
  const reqs = {
    length: Array.from(password).length >= 8,
    uppercase: /[A-Z]/.test(password),
    number: /[0-9]/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };
  const meetsMinimumLength = reqs.length;
  const score = [reqs.length, reqs.uppercase, reqs.number, reqs.special].filter(Boolean).length;
  const strengthMeta = !password
    ? { label: "", color: "bg-slate-200", text: "text-slate-400" }
    : score <= 1
      ? { label: "Weak", color: "bg-rose-500", text: "text-rose-500" }
      : score === 2
        ? { label: "Fair", color: "bg-amber-500", text: "text-amber-500" }
        : score === 3
          ? { label: "Good", color: "bg-purple-500", text: "text-purple-600" }
          : { label: "Strong & Secure", color: "bg-emerald-500", text: "text-emerald-600" };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending.current || linkDead) return;
    setError("");

    const errs: { password?: string; confirmPassword?: string } = {};
    if (!password) errs.password = "Please create a password.";
    else if (!meetsMinimumLength) errs.password = "Use at least 8 characters.";
    else if (new TextEncoder().encode(password).length > 72)
      errs.password = "Use at most 72 bytes. Some characters use more than one byte.";
    else if (score < 2) errs.password = "Please create a stronger password.";

    if (!confirmPassword) errs.confirmPassword = "Please confirm your password.";
    else if (password !== confirmPassword) errs.confirmPassword = "Passwords do not match.";

    setFieldErrors(errs);
    if (errs.password) {
      passwordField.current?.focus();
      return;
    }
    if (errs.confirmPassword) {
      confirmField.current?.focus();
      return;
    }

    pending.current = true;
    setIsLoading(true);

    try {
      const res = await fetch(`${API_URL}/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
        signal: AbortSignal.timeout(20_000),
      });

      if (res.ok) {
        setIsSuccess(true);
      } else if (res.status === 401) {
        // Invalid/expired token: retries with the same link can never succeed.
        setTokenDead(true);
      } else {
        setError(await readApiError(res, "Failed to reset password. The link may have expired."));
      }
    } catch {
      setError("Network error occurred. Please check your connection.");
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full font-sans bg-[#F4F6FB] text-slate-900 flex items-center justify-center p-4 sm:p-6 md:p-10 relative selection:bg-purple-600 selection:text-white">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap');
        
        .font-sans {
          font-family: 'Plus Jakarta Sans', sans-serif;
        }

        @keyframes float-hero {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-7px) rotate(0.3deg); }
        }
        .animate-float-hero {
          animation: float-hero 6s ease-in-out infinite;
        }

        .card-elevation-shadow {
          box-shadow: 0 25px 70px -15px rgba(0, 0, 0, 0.06), 0 10px 30px -10px rgba(0, 0, 0, 0.03);
        }
      `}</style>

      {/* Main Wide Card - Matching Mockup */}
      <div className="w-full max-w-[1120px] bg-white rounded-3xl sm:rounded-[36px] card-elevation-shadow border border-slate-100 p-8 sm:p-12 lg:p-14 relative z-10 transition-all duration-300">
        
        <div className="grid grid-cols-1 lg:grid-cols-12 items-center gap-8 lg:gap-8">
          
          {/* LEFT COLUMN: Logo, Headline, and Subtitle */}
          <div className="lg:col-span-4 flex flex-col justify-between self-stretch">
            <div>
              {/* Brand Logo */}
              <div className="mb-10 sm:mb-14">
                <Link href="/" className="inline-flex items-center gap-2.5 group">
                  <Image
                    src="/nannex-horizontal.png"
                    alt="nannex — Chat / Meet / Connect"
                    width={160}
                    height={38}
                    className="h-8 w-auto object-contain group-hover:scale-[1.02] transition-transform duration-300 drop-shadow-sm"
                    priority
                  />
                </Link>
              </div>

              {/* Header Title */}
              <h1 className="text-3xl sm:text-[38px] font-extrabold text-slate-900 tracking-tight leading-[1.15]">
                Create new<br />password
              </h1>
              
              {/* Subtitle */}
              <p className="mt-3 text-sm text-slate-500 font-normal leading-relaxed max-w-[270px]">
                Secure your account with a strong password.
              </p>
            </div>

            {/* Empty space for bottom alignment on desktop */}
            <div className="hidden lg:block"></div>
          </div>

          {/* CENTER COLUMN: 3D Shield Illustration */}
          <div className="hidden lg:col-span-4 lg:flex items-center justify-center py-2 sm:py-4">
            <div className="relative w-full max-w-[280px] sm:max-w-[340px] aspect-square flex items-center justify-center animate-float-hero">
              <Image
                src="/shield-illustration.png"
                alt="Security Shield"
                width={560}
                height={560}
                className="w-full h-full object-contain mix-blend-multiply drop-shadow-[0_20px_35px_rgba(124,58,237,0.12)]"
                priority
              />
            </div>
          </div>

          {/* RIGHT COLUMN: Interactive Password Form */}
          <div className="lg:col-span-4 flex flex-col justify-center">
            <div className="w-full max-w-[370px] mx-auto lg:ml-auto lg:mr-0">

              {isSuccess ? (
                <div className="text-center py-6 space-y-4 animate-in fade-in duration-500">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-600 flex items-center justify-center mx-auto shadow-md shadow-emerald-500/10">
                    <CheckCircle2 className="w-7 h-7" />
                  </div>
                  <div role="status" className="space-y-1.5">
                    <h2 ref={confirmationHeading} tabIndex={-1} className="text-xl font-bold text-slate-900 tracking-tight">
                      Password Reset!
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500">
                      Your password has been successfully updated. Redirecting to sign in...
                    </p>
                  </div>
                  <div className="pt-2">
                    <Link
                      href={loginHref}
                      className="inline-flex items-center justify-center w-full py-3 px-6 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-semibold text-xs sm:text-sm shadow-md shadow-purple-600/20 transition-all"
                    >
                      Sign in now
                    </Link>
                  </div>
                </div>
              ) : linkDead ? (
                <div role="status" className="text-center py-6 space-y-4 animate-in fade-in duration-500">
                  <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-600 flex items-center justify-center mx-auto shadow-md shadow-amber-500/10">
                    <AlertCircle className="w-7 h-7" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 ref={confirmationHeading} tabIndex={-1} className="text-xl font-bold text-slate-900 tracking-tight">
                      {!token ? "No reset link" : "This link is invalid or has expired"}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500">
                      {!token
                        ? "Open the link from your reset email to choose a new password."
                        : "Reset links last 1 hour and can be used once. Request a new one to continue."}
                    </p>
                  </div>
                  <div className="pt-2 space-y-3">
                    <Link
                      href={requestHref}
                      className="inline-flex items-center justify-center w-full py-3 px-6 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-semibold text-xs sm:text-sm shadow-md shadow-purple-600/20 transition-all"
                    >
                      Request a new link
                    </Link>
                    <Link
                      href={loginHref}
                      className="inline-flex items-center justify-center text-xs font-semibold text-purple-600 hover:text-purple-700 transition-colors"
                    >
                      Back to sign in
                    </Link>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  
                  {/* Error Notification */}
                  {error && (
                    <div role="alert" id="reset-error" className="p-3 rounded-xl bg-red-50 border border-red-200/80 text-red-600 text-xs font-medium flex items-center gap-2 shadow-sm">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  {/* New Password */}
                  <div className="space-y-1.5">
                    <label htmlFor="new-password" className="block text-xs font-semibold text-slate-800">
                      New password
                    </label>
                    <div className="relative group">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                        <Lock className="w-4 h-4" />
                      </div>
                      <input
                        ref={passwordField}
                        id="new-password"
                        name="new-password"
                        autoComplete="new-password"
                        autoFocus
                        aria-invalid={Boolean(fieldErrors.password)}
                        aria-describedby={fieldErrors.password ? "reset-password-error" : undefined}
                        type={showPassword ? "text" : "password"}
                        required
                        readOnly={isLoading}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (error) setError("");
                          if (fieldErrors.password)
                            setFieldErrors((prev) => ({ ...prev, password: undefined }));
                        }}
                        onKeyDown={(e) =>
                          setCapsLock(e.getModifierState?.("CapsLock") ?? false)
                        }
                        placeholder="Enter new password"
                        className={`w-full pl-10 pr-10 py-2.5 bg-white border ${
                          fieldErrors.password ? "border-rose-400" : "border-slate-200/90"
                        } rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all shadow-sm`}
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? "Hide new password" : "Show new password"}
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {fieldErrors.password && (
                      <p id="reset-password-error" role="alert" className="text-[11px] text-rose-500 pl-1 font-medium">
                        {fieldErrors.password}
                      </p>
                    )}
                    {capsLock && (
                      <p role="status" className="text-[11px] font-semibold text-amber-600">
                        Caps Lock is on.
                      </p>
                    )}

                    {/* Password strength — same meter as registration */}
                    {password && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-400 font-medium">Strength:</span>
                          <span className={`font-semibold ${strengthMeta.text}`}>{strengthMeta.label}</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {[1, 2, 3, 4].map((step) => (
                            <div
                              key={step}
                              className={`h-1.5 rounded-full transition-all duration-300 ${
                                score >= step ? strengthMeta.color : "bg-slate-100"
                              }`}
                            />
                          ))}
                        </div>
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

                  {/* Confirm New Password */}
                  <div className="space-y-1.5 pt-0.5">
                    <label htmlFor="confirm-password" className="block text-xs font-semibold text-slate-800">
                      Confirm new password
                    </label>
                    <div className="relative group">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                        <Lock className="w-4 h-4" />
                      </div>
                      <input
                        ref={confirmField}
                        id="confirm-password"
                        name="confirm-password"
                        autoComplete="new-password"
                        aria-invalid={Boolean(fieldErrors.confirmPassword)}
                        aria-describedby={fieldErrors.confirmPassword ? "reset-confirm-error" : undefined}
                        type={showConfirmPassword ? "text" : "password"}
                        required
                        readOnly={isLoading}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (error) setError("");
                          if (fieldErrors.confirmPassword)
                            setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                        }}
                        onKeyDown={(e) =>
                          setCapsLock(e.getModifierState?.("CapsLock") ?? false)
                        }
                        placeholder="Confirm new password"
                        className={`w-full pl-10 pr-10 py-2.5 bg-white border ${
                          fieldErrors.confirmPassword ? "border-rose-400" : "border-slate-200/90"
                        } rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all shadow-sm`}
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
                    {fieldErrors.confirmPassword && (
                      <p id="reset-confirm-error" role="alert" className="text-[11px] text-rose-500 pl-1 font-medium">
                        {fieldErrors.confirmPassword}
                      </p>
                    )}
                    {confirmPassword && !fieldErrors.confirmPassword && (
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

                  <p role="status" aria-label="Password reset progress" className="sr-only">
                    {isLoading ? "Resetting password…" : ""}
                  </p>

                  {/* Submit Button Matching Mockup */}
                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full mt-2 py-3 px-6 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-semibold text-xs sm:text-sm shadow-md shadow-purple-600/20 hover:shadow-purple-600/35 hover:scale-[1.005] active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <span>{isLoading ? "Resetting password..." : "Reset password"}</span>
                    {isLoading && (
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    )}
                  </button>

                  {/* Back to sign in link Centered Below Button */}
                  <div className="pt-2 text-center space-y-2">
                    <Link
                      href={loginHref}
                      className="inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium text-purple-600 hover:text-purple-700 transition-colors"
                    >
                      <span>&larr;</span> Back to sign in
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

                </form>
              )}

            </div>
          </div>

        </div>

      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center font-sans text-slate-500 text-sm">
        <div className="w-8 h-8 border-3 border-purple-600 border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <ResetPasswordForm />
    </Suspense>
  );
}
