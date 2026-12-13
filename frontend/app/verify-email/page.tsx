"use client";

import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Mail } from "lucide-react";
import BrandLogo from "@/components/BrandLogo";
import {
  API_URL, announceProfileChange, getAuthToken, hasValidSession,
  navigateAfterSessionChange, readApiError, revalidateCurrentSession, subscribeToSession,
} from "@/lib/apis";

type Result = { state: "confirm-change" | "verified" | "changed"; email: string };
type FailureReason = "missing" | "invalid" | "expired" | "expired-change" | "conflict" | "temporary";
type Outcome =
  | Result
  | { state: "checking" }
  | { state: "failed"; reason: FailureReason; confirmChange?: boolean };

const failures: Record<FailureReason, { title: string; message: string }> = {
  missing: { title: "Incomplete verification link", message: "Open the full link from your email to continue." },
  invalid: { title: "This link is invalid or already used", message: "Check your verification status in Account Settings. If you have a newer email, use its link." },
  expired: { title: "Verification link expired", message: "Request a new link to verify your email address." },
  "expired-change": { title: "Email change link expired", message: "Restart the email change in Account Settings." },
  conflict: { title: "This address is already in use", message: "Open Account Settings to choose another sign-in email." },
  temporary: { title: "We couldn't check your link", message: "Check your connection or wait a moment, then try again." },
};

const accountSettings = "/settings?tab=account";
const buttonStyle = "rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-md hover:opacity-95 disabled:opacity-60";

async function verify(token: string, confirmChange = false): Promise<Outcome> {
  if (!token) return { state: "failed", reason: "missing" };
  try {
    const response = await fetch(`${API_URL}/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, confirmChange }),
      signal: AbortSignal.timeout(8_000),
    });
    if (response.ok) return (await response.json()) as Result;

    const { code } = await response.json().catch(() => ({}));
    let reason: FailureReason = "invalid";
    if (code === "EXPIRED_VERIFICATION_LINK") reason = "expired";
    if (code === "EXPIRED_EMAIL_CHANGE_LINK") reason = "expired-change";
    if (response.status === 409) reason = "conflict";
    if (response.status >= 500 || response.status === 429) reason = "temporary";
    return { state: "failed", reason, confirmChange };
  } catch {
    return { state: "failed", reason: "temporary", confirmChange };
  }
}

function Loading({ confirmingChange = false }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 py-6">
      <div aria-hidden="true" className="h-8 w-8 rounded-full border-4 border-purple-600 border-t-transparent motion-safe:animate-spin" />
      <span className="text-sm text-slate-600">{confirmingChange ? "Updating your sign-in email…" : "Checking your email link…"}</span>
    </div>
  );
}

function VerificationResult({ token }: { token: string }) {
  const [outcome, setOutcome] = useState<Outcome>({ state: "checking" });
  const signedIn = useSyncExternalStore(subscribeToSession, hasValidSession, () => false);
  const initialRequest = useRef<Promise<Outcome> | null>(null);
  const actionInFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const resendRequest = useRef<AbortController | null>(null);
  const [confirmingChange, setConfirmingChange] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendStatus, setResendStatus] = useState<{ message: string; error: boolean }>();
  const [resendDeadline, setResendDeadline] = useState(0);
  const [resendSeconds, setResendSeconds] = useState(0);

  useEffect(() => {
    let active = true;
    // The verification request can consume a link. Reuse it when effects are replayed.
    initialRequest.current ??= verify(token);
    void initialRequest.current.then((result) => {
      if (active) setOutcome(result);
    });
    return () => { active = false; };
  }, [token]);

  useEffect(() => () => resendRequest.current?.abort(), []);

  useEffect(() => {
    if (outcome.state === "checking") return;
    heading.current?.focus();
    if (outcome.state === "verified" || outcome.state === "changed") {
      announceProfileChange({ crossTab: true });
    }
  }, [outcome]);

  useEffect(() => {
    if (!resendDeadline) return;
    const interval = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((resendDeadline - Date.now()) / 1000));
      setResendSeconds(seconds);
      if (seconds === 0) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [resendDeadline]);

  const submit = async (confirmChange: boolean) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setConfirmingChange(confirmChange);
    setOutcome({ state: "checking" });
    try {
      setOutcome(await verify(token, confirmChange));
    } finally {
      actionInFlight.current = false;
    }
  };

  const resend = async () => {
    if (resendRequest.current || Date.now() < resendDeadline || !hasValidSession()) return;
    const sessionToken = getAuthToken();
    if (!sessionToken) return;
    const request = new AbortController();
    resendRequest.current = request;
    const current = () => !request.signal.aborted && getAuthToken() === sessionToken;
    setIsResending(true);
    setResendStatus(undefined);
    try {
      const response = await fetch(`${API_URL}/auth/resend-verification`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}` },
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      });
      if (!current()) return;
      if (!response.ok) {
        const message = await readApiError(response, response.status === 429
          ? "You've reached the resend limit. Try again later."
          : "The verification email could not be sent.");
        if (current()) setResendStatus({ message, error: true });
        if (response.status === 401 && current()) void revalidateCurrentSession();
        return;
      }
      const data = await response.json();
      if (current()) {
        setResendStatus({ message: data.message, error: false });
        setResendDeadline(Date.now() + 30_000);
        setResendSeconds(30);
      }
    } catch {
      if (current()) setResendStatus({ message: "The request timed out or the server is unavailable. Try again.", error: true });
    } finally {
      resendRequest.current = null;
      if (!request.signal.aborted) setIsResending(false);
    }
  };

  const failure = outcome.state === "failed" ? failures[outcome.reason] : null;
  const confirmed = outcome.state === "verified" || outcome.state === "changed";
  const canResend = signedIn && outcome.state === "failed" && outcome.reason === "expired";
  const canRetry = outcome.state === "failed" && outcome.reason === "temporary";
  const needsConfirmation = outcome.state === "confirm-change";
  const settingsStyle = canResend || canRetry || needsConfirmation
    ? "text-sm font-semibold text-indigo-700 hover:underline"
    : buttonStyle;
  const signInParams = new URLSearchParams();
  if (confirmed) signInParams.set("email", outcome.email);
  if (outcome.state === "changed" || failure) signInParams.set("next", accountSettings);
  const signInHref = signInParams.size ? `/login?${signInParams}` : "/login";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F4F6FB] p-4">
      <div className="w-full max-w-md space-y-5 rounded-3xl bg-white p-6 text-center shadow-xl sm:p-8">
        <div className="flex justify-center"><BrandLogo size="lg" /></div>
        {outcome.state === "checking" ? <Loading confirmingChange={confirmingChange} /> : (
          <>
            <div className="flex justify-center" aria-hidden="true">
              {confirmed ? <CheckCircle2 className="text-emerald-500" size={44} /> :
                failure ? <AlertCircle className="text-rose-500" size={44} /> :
                  <Mail className="text-indigo-500" size={44} />}
            </div>
            <h1 ref={heading} tabIndex={-1} aria-describedby="verification-message" className="text-xl font-bold text-slate-900">
              {failure?.title ?? (outcome.state === "confirm-change" ? "Confirm your email change" :
                outcome.state === "changed" ? "Sign-in email updated" : "Email verified")}
            </h1>
            <p id="verification-message" className="break-words text-sm text-slate-600">
              {outcome.state === "confirm-change" ? <>Confirm to use <strong>{outcome.email}</strong> to sign in.</> :
                confirmed ? <><strong>{outcome.email}</strong> is {outcome.state === "changed" ? "now your sign-in email." : "verified."}</> :
                  failure?.message}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {outcome.state === "confirm-change" && (
                <button type="button" className={buttonStyle} onClick={() => void submit(true)}>Confirm email change</button>
              )}
              {canRetry && (
                <button type="button" className={buttonStyle} onClick={() => void submit(outcome.confirmChange ?? false)}>Try again</button>
              )}
              {canResend && (
                <button type="button" className={buttonStyle} disabled={isResending || resendSeconds > 0} onClick={() => void resend()}>
                  {isResending ? "Sending…" : resendSeconds > 0 ? `Resend in ${resendSeconds}s` : "Send a new link"}
                </button>
              )}
              {confirmed && signedIn && outcome.state === "verified" ? (
                <button type="button" className={buttonStyle} onClick={() => navigateAfterSessionChange("/")}>Continue to workspace</button>
              ) : signedIn ? (
                <button type="button" className={settingsStyle} onClick={() => navigateAfterSessionChange(accountSettings)}>Account Settings</button>
              ) : outcome.state !== "confirm-change" && (
                <Link href={signInHref} className={buttonStyle}>{outcome.state === "failed" && outcome.reason === "expired" ? "Sign in to resend" : "Sign in"}</Link>
              )}
            </div>
            {isResending && <p role="status" className="sr-only">Sending a verification email…</p>}
            {resendStatus && (
              <p role={resendStatus.error ? "alert" : "status"} className={resendStatus.error ? "text-sm text-rose-700" : "text-sm text-slate-600"}>{resendStatus.message}</p>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function VerifyEmail() {
  const token = useSearchParams().get("token")?.trim() || "";
  return <VerificationResult key={token} token={token} />;
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#F4F6FB]"><Loading /></div>}>
      <VerifyEmail />
    </Suspense>
  );
}
