"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter, usePathname } from "next/navigation";
import { clearSession, decodeToken, getAuthToken, hasValidSession, SESSION_CHANGED_EVENT } from "@/lib/apis";

const AUTH_PAGES = ["/login", "/register", "/forgot-password", "/get-started", "/signin"];
// Pages that work both signed in and signed out.
const OPEN_PAGES = ["/reset-password", "/invite", "/verify-email"];

const subscribeToSession = (onChange: () => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    clearTimeout(timer);
    const expires = decodeToken(getAuthToken())?.exp;
    const remaining = typeof expires === "number" ? expires * 1000 - Date.now() : 0;
    if (Number.isFinite(remaining) && remaining > 0) {
      timer = setTimeout(check, Math.min(remaining + 1, 2_147_483_647));
    }
    onChange();
  };
  const events = ["storage", "focus", "pageshow", SESSION_CHANGED_EVENT];
  events.forEach((event) => window.addEventListener(event, check));
  document.addEventListener("visibilitychange", check);
  check();
  return () => {
    clearTimeout(timer);
    events.forEach((event) => window.removeEventListener(event, check));
    document.removeEventListener("visibilitychange", check);
  };
};

/**
 * Client-side routing guard. Sessions are only ever created by the login and registration
 * forms; tokens in URLs are never adopted as sessions.
 */
export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const signedIn = useSyncExternalStore(subscribeToSession, hasValidSession, () => null);
  // The root page is server-decided (landing when signed out, dashboard when signed in),
  // so the guard never redirects it or blocks its server-rendered content.
  const isOpenPage =
    pathname === "/" || OPEN_PAGES.some((p) => pathname.startsWith(p));
  const isAuthPage = AUTH_PAGES.some((p) => pathname.startsWith(p));

  useEffect(() => {
    if (signedIn === null || isOpenPage) return;
    if (!signedIn && getAuthToken()) clearSession();
    if (!signedIn && !isAuthPage) {
      const next = window.location.pathname + window.location.search;
      router.replace(next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
    } else if (signedIn && isAuthPage) {
      router.replace("/");
    }
  }, [signedIn, isOpenPage, isAuthPage, pathname, router]);

  if (!isOpenPage && (signedIn === null || signedIn === isAuthPage)) {
    return (
      <div role="status" aria-label="Checking session" className="min-h-screen w-full bg-[#FAFBFC] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-[#6543FF] border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return <>{children}</>;
}
