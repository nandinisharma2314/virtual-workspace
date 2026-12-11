"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertCircle } from "lucide-react";
import BrandLogo from "@/components/BrandLogo";
import { API_URL, hasValidSession, readApiError } from "@/lib/apis";

type Outcome = { state: "checking" } | { state: "done"; message: string } | { state: "failed"; message: string };

/** Confirms the token from a verification or email-change email. */
function verify(token: string): Promise<Outcome> {
  if (!token) {
    return Promise.resolve({ state: "failed", message: "This link is incomplete. Open it again from the email." });
  }
  return fetch(`${API_URL}/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(8_000),
  })
    .then(async (res): Promise<Outcome> => {
      if (!res.ok) {
        return { state: "failed", message: await readApiError(res, "This link could not be verified.") };
      }
      const data = await res.json();
      return { state: "done", message: data.message || "Your email address is verified." };
    })
    .catch(() => ({ state: "failed", message: "We couldn't reach the server. Check your connection and try again." }));
}

function VerifyEmail() {
  const token = useSearchParams().get("token") || "";
  return <VerificationResult key={token} token={token} />;
}

function VerificationResult({ token }: { token: string }) {
  const [outcome, setOutcome] = useState<Outcome>({ state: "checking" });
  const [signedIn] = useState(() => hasValidSession());

  useEffect(() => {
    let cancelled = false;
    verify(token).then((result) => {
      if (!cancelled) setOutcome(result);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="min-h-screen w-full bg-[#F4F6FB] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-xl text-center space-y-5">
        <div className="flex justify-center">
          <BrandLogo size="lg" />
        </div>
        {outcome.state === "checking" && (
          <div role="status" className="flex flex-col items-center gap-3 py-6">
            <div className="w-8 h-8 border-4 border-purple-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm text-slate-500">Confirming your email address…</p>
          </div>
        )}
        {outcome.state !== "checking" && (
          <>
            <div className="flex justify-center">
              {outcome.state === "done" ? (
                <CheckCircle2 className="text-emerald-500" size={44} />
              ) : (
                <AlertCircle className="text-rose-500" size={44} />
              )}
            </div>
            <h1 className="text-xl font-bold text-slate-900">
              {outcome.state === "done" ? "All set" : "We couldn't confirm this link"}
            </h1>
            <p role={outcome.state === "failed" ? "alert" : "status"} className="text-sm text-slate-600">{outcome.message}</p>
            <Link
              href={signedIn ? "/" : "/login"}
              className="inline-block rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-md hover:opacity-95"
            >
              {signedIn ? "Continue to nannex" : "Sign in"}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center">
          <div className="w-8 h-8 border-4 border-purple-600 border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <VerifyEmail />
    </Suspense>
  );
}
