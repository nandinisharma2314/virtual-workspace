"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter, usePathname } from "next/navigation";
import { clearSession, getAuthToken, hasValidSession, subscribeToSession } from "@/lib/apis";

const AUTH_PAGES = ["/login", "/register", "/forgot-password", "/get-started", "/signin"];
// Pages that work both signed in and signed out.
const OPEN_PAGES = ["/reset-password", "/invite", "/verify-email", "/join", "/privacy", "/terms"];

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
      let lastSlug = "";
      try {
        lastSlug = localStorage.getItem("nannex:last-workspace-slug") ?? "";
      } catch {
        lastSlug = "";
      }
      const workspaceParam = lastSlug ? `&workspace=${encodeURIComponent(lastSlug)}` : "";
      router.replace(
        next === "/"
          ? `/login${workspaceParam ? `?${workspaceParam.slice(1)}` : ""}`
          : `/login?next=${encodeURIComponent(next)}${workspaceParam}`,
      );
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
