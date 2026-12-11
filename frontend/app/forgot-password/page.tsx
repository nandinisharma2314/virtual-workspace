"use client";

import { useState, FormEvent, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Mail, ArrowLeft, ArrowRight, CheckCircle2, AlertCircle, RefreshCw, Check, Info} from "lucide-react";
import { API_URL, readApiError } from "@/lib/apis";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      return params.get("email") || "nandinipandit94@gmail.com";
    }
    return "nandinipandit94@gmail.com";
  });

  const [sentEmail, setSentEmail] = useState(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      return params.get("email") || "nandinipandit94@gmail.com";
    }
    return "nandinipandit94@gmail.com";
  });

  const [state, setState] = useState<"forgot" | "sent">("forgot");
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const pending = useRef(false);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const restoreEmailFocus = useRef(false);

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

  const requestLink = async (resend: boolean, address = email.trim()) => {
    if (pending.current || !address) return;
    pending.current = true;
    const setBusy = resend ? setIsResending : setIsLoading;
    setBusy(true);
    try {
      const response = await fetch(`${API_URL}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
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

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const field = emailField.current;
    if (pending.current || !field) return;
    const address = field.value.trim();
    field.value = address;
    setEmail(address);
    if (field.reportValidity()) void requestLink(false, address);
  };

  return (
    <div className="relative min-h-screen w-full font-sans bg-white text-slate-900 selection:bg-purple-600 selection:text-white flex flex-col justify-between overflow-x-hidden">
      {/* External CSS Dependencies */}
      <link
        rel="stylesheet"
        href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css"
      />

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap');

        .font-sans {
          font-family: 'Plus Jakarta Sans', sans-serif;
        }

        .unified-card {
          background: #ffffff;
          box-shadow: 0 30px 60px -12px rgba(88, 28, 135, 0.08), 0 18px 36px -18px rgba(0, 0, 0, 0.05);
          border: 1px solid rgba(226, 232, 240, 0.85);
        }

        .input-glow:focus {
          box-shadow: 0 0 0 4px rgba(147, 51, 234, 0.15);
        }

        .purple-hero-box {
          background: linear-gradient(145deg, #581c87 0%, #3b0764 60%, #2e1065 100%);
          box-shadow: 0 20px 40px -10px rgba(88, 28, 135, 0.3);
        }

        @keyframes floatAnim {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-10px) rotate(0.5deg); }
        }
        .animate-float {
          animation: floatAnim 6s ease-in-out infinite;
        }

        @keyframes pulseGlowAnim {
          0%, 100% { opacity: 0.3; transform: scale(1); }
          50% { opacity: 0.6; transform: scale(1.04); }
        }
        .animate-pulse-glow {
          animation: pulseGlowAnim 4s ease-in-out infinite;
        }

        @keyframes spinSlowAnim {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .animate-spin-slow {
          animation: spinSlowAnim 20s linear infinite;
        }
      `}</style>

      {/* Main Unified Modal Card */}
      <div className="w-full max-w-[1040px] bg-white rounded-[2.5rem] login-card-shadow overflow-hidden grid grid-cols-1 lg:grid-cols-12 border border-slate-200/70 relative z-10 transition-all duration-300">
        
        {/* LEFT PANEL: Visual Recovery Showcase */}
        <div className="lg:col-span-6 bg-white p-8 sm:p-10 lg:p-12 flex flex-col justify-between relative text-slate-900 min-h-[480px] lg:min-h-[660px]">
          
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

      <main className="relative z-10 min-h-screen flex flex-col justify-between items-center p-4 sm:p-6 md:p-8">
        {/* Navigation Header */}
        <header className="w-full max-w-5xl flex items-center justify-between gap-4 py-2">
          {/* Brand Logo */}
          <Link href="/login" className="inline-flex items-center group cursor-pointer">
            <Image
              src="/nannex-horizontal.png"
              alt="nannex — Chat / Meet / Connect"
              width={160}
              height={38}
              className="h-8 w-auto object-contain group-hover:scale-[1.02] transition-transform duration-300 drop-shadow-sm"
              priority
            />
          </Link>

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
              href="/login"
              className="inline-flex items-center gap-2 text-xs font-semibold text-purple-600 hover:text-purple-700 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
            </Link>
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
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400">
                        <i className="fa-solid fa-envelope" />
                      </div>
                      <input
                        ref={emailField}
                        id="recovery-email"
                        name="email"
                        autoComplete="email"
                        type="email"
                        id="recovery-email"
                        required
                        readOnly={isLoading}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@company.com"
                        className="w-full pl-11 pr-4 py-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-slate-900 placeholder-slate-400 text-sm focus:outline-none focus:border-purple-600 input-glow transition-all shadow-sm"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    id="submit-btn"
                    disabled={isLoading}
                    className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 text-white font-semibold text-sm shadow-xl shadow-purple-600/25 hover:shadow-purple-600/40 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 group cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed"
                  >
                    {!isLoading ? (
                      <>
                        <span id="btn-text">Send Reset Instructions</span>
                        <i className="fa-solid fa-arrow-right group-hover:translate-x-1 transition-transform" />
                      </>
                    ) : (
                      <div id="btn-spinner" className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    )}
                  </button>
                </form>

                {/* Back to sign in link */}
                <div className="pt-2 text-center">
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-2 text-sm font-semibold text-purple-600 hover:text-purple-700 transition-colors"
                  >
                    <i className="fa-solid fa-arrow-left text-xs" /> Back to sign in
                  </Link>
                </div>
              </div>
            )}

            {/* VIEW 2: RESET LINK SENT STATE */}
            {state === "sent" && (
              <div id="view-sent" className="space-y-6 transition-all duration-300">
                <div className="space-y-2 text-center sm:text-left">

                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
                    Reset link sent!
                  </h1>
                  <p className="text-sm text-slate-600">
                    We&apos;ve sent a secure password reset link to:
                  </p>
                </div>

                {/* Email badge container */}
                <div className="flex items-center justify-between p-4 rounded-2xl bg-purple-50/80 border border-purple-200/80 shadow-sm">
                  <div className="flex items-center gap-3 overflow-hidden">
                    <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                      <i className="fa-solid fa-at" />
                    </div>
                    <span id="sent-email-display" className="font-semibold text-purple-900 text-sm truncate">
                      {sentEmail || email}
                    </span>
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

                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3">
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Didn&apos;t receive the email? Check your spam folder or wait a moment before requesting another.
                  </p>
                </div>

                {/* Action buttons */}
                <div className="space-y-3 pt-2">
                  <button
                    onClick={() => void requestLink(true)}
                    disabled={isResending}
                    className="w-full py-4 px-6 rounded-2xl border-2 border-purple-600 text-purple-600 hover:bg-purple-600 hover:text-white font-bold text-sm transition-all duration-300 flex items-center justify-center gap-2 shadow-sm group cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed"
                  >
                    <i
                      id="resend-icon"
                      className={`fa-solid fa-rotate-right ${isResending ? "fa-spin" : "group-hover:rotate-180 transition-transform duration-500"
                        }`}
                    />
                    <span id="resend-text">{isResending ? "Resending..." : "Resend email"}</span>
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
                      <i className="fa-solid fa-arrow-left text-xs" /> Back to sign in
                    </Link>
                    <button
                      type="button"
                      onClick={() => switchState("forgot")}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-600 hover:text-purple-700 transition-colors cursor-pointer"
                    >
                      Enter a different email
                    </button>
                  </div>
                </div>
              </div>
            )}

          </div>

        </div>

        {/* Footer copyright */}
        <footer className="mt-6 text-center text-xs text-slate-400 font-medium py-2">
          &copy; 2026 nannex Inc. Secure Authentication Gateway. All rights reserved.
        </footer>
      </main>

      <p role="status" aria-label="Recovery request progress" className="sr-only">
        {isLoading ? "Sending link…" : isResending ? "Resending link…" : ""}
      </p>

      {/* Toast Notification */}
      <div role="status" aria-atomic="true" className={`fixed bottom-6 right-4 max-w-[calc(100%-2rem)] sm:right-6 z-50 transform transition-all duration-300 flex items-center gap-3 px-5 py-4 rounded-2xl bg-slate-900 text-white shadow-2xl border border-white/10 ${toast ? 'translate-y-0 opacity-100' : 'translate-y-24 opacity-0 pointer-events-none'}`}>
        <div className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-sm ${toast?.type === 'success' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-purple-500/20 text-purple-400'}`}>
          {toast?.type === 'success' ? <Check className="w-4 h-4" /> : <Info className="w-4 h-4" />}
        </div>
        <div>
          <h5 id="toast-title" className="text-xs font-bold uppercase tracking-wider text-slate-300">
            {toast?.title}
          </h5>
          <p id="toast-msg" className="text-sm font-medium text-white">
            {toast?.message}
          </p>
        </div>
      </div>
    </div>
  );
}
