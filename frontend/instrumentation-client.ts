// Runs in the browser before React hydrates (Next.js instrumentation-client convention), so every
// API request made by the app goes through this wrapper from the very first render.
import { API_URL, clearSession, getActiveWorkspaceId, getAuthToken, navigateAfterSessionChange, refreshSessionIfStale, waitForPasswordChange } from "./lib/apis";

// Endpoints where 401 means "wrong credentials", not "your session expired".
const CREDENTIAL_ENDPOINTS = ["/auth/login", "/auth/register", "/auth/forgot-password", "/auth/reset-password", "/auth/password", "/auth/email", "/auth/signup-code"];
const PUBLIC_PAGES = ["/login", "/register", "/forgot-password", "/reset-password", "/invite", "/verify-email", "/get-started", "/signin", "/join", "/privacy", "/terms"];

let redirectingToLogin = false;

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

try {
  const originalFetch = window.fetch.bind(window);
  const api = new URL(API_URL, window.location.origin);
  const apiPath = api.pathname.replace(/\/$/, "");

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(requestUrl(input), window.location.href);
    if (url.origin !== api.origin || (url.pathname !== apiPath && !url.pathname.startsWith(`${apiPath}/`))) {
      return originalFetch(input, init);
    }

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const token = getAuthToken();
    const authorization = headers.get("authorization");
    if (token && (!authorization || /^Bearer\s*(undefined|null)?$/i.test(authorization))) {
      headers.set("authorization", `Bearer ${token}`);
    }
    const workspaceId = getActiveWorkspaceId();
    if (workspaceId && !headers.has("x-workspace-id")) {
      headers.set("x-workspace-id", String(workspaceId));
    }

    const response = await originalFetch(input, { ...init, headers });

    const path = url.pathname.slice(apiPath.length);
    const onPublicPage =
      window.location.pathname === "/" ||
      PUBLIC_PAGES.some((p) => window.location.pathname.startsWith(p));
    if (
      response.status === 401 &&
      Boolean(token) &&
      headers.get("authorization") === `Bearer ${token}` &&
      !CREDENTIAL_ENDPOINTS.some((p) => path.startsWith(p)) &&
      !onPublicPage &&
      !redirectingToLogin
    ) {
      await waitForPasswordChange(token);
      if (redirectingToLogin || getAuthToken() !== token) return response;
      // The session expired or was revoked (e.g. password changed, account suspended).
      redirectingToLogin = true;
      clearSession();
      let lastSlug = "";
      try {
        lastSlug = localStorage.getItem("nannex:last-workspace-slug") ?? "";
      } catch {
        lastSlug = "";
      }
      navigateAfterSessionChange(
        `/login?expired=1&next=${encodeURIComponent(window.location.pathname + window.location.search)}${lastSlug ? `&workspace=${encodeURIComponent(lastSlug)}` : ""}`,
      );
    }
    return response;
  };

  // Lets server-rendered pages show dates in the viewer's timezone.
  document.cookie = `tz_offset=${-new Date().getTimezoneOffset()}; path=/; max-age=31536000; SameSite=Lax`;

  // Sessions last 24 hours from sign-in; keep people who are using the app signed in.
  void refreshSessionIfStale();
  window.setInterval(() => void refreshSessionIfStale(), 30 * 60 * 1000);
  window.addEventListener("focus", () => void refreshSessionIfStale());
} catch (err) {
  console.error("Failed to initialise API client", err);
}
