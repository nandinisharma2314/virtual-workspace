import { toast } from "./toast";

/** Public API base URL, used by the browser (inlined at build time). */
export const API_URL: string = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

/**
 * API base URL for server-side fetches (Server Components). Inside Docker the browser-facing
 * URL is not reachable from the container, so INTERNAL_API_URL can point at the backend service.
 */
export const SERVER_API_URL: string = process.env.INTERNAL_API_URL || API_URL;

export const SESSION_CHANGED_EVENT = "workspace:session-changed";
const PROFILE_UPDATED_EVENT = "profile-updated";

export function announceProfileChange({ crossTab = false } = {}) {
  if (crossTab) {
    try {
      localStorage.setItem(PROFILE_UPDATED_EVENT, `${Date.now()}-${Math.random()}`);
    } catch {
      // The current tab can still refresh its profile when storage is unavailable.
    }
  }
  window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
}

export function subscribeToProfileChanges(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === PROFILE_UPDATED_EVENT) onChange();
  };
  window.addEventListener(PROFILE_UPDATED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(PROFILE_UPDATED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function announceSessionChange() {
  // Also signal changes to session-only cookies, which do not have storage events.
  localStorage.setItem(SESSION_CHANGED_EVENT, `${Date.now()}-${Math.random()}`);
  window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
}

const SESSION_MAX_AGE_SECONDS = 86400; // matches the API's token lifetime

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const row = document.cookie.split("; ").find((r) => r.startsWith(`${name}=`));
  return row ? decodeURIComponent(row.slice(name.length + 1)) : null;
}

function secureCookieFlag() {
  return window.location.protocol === "https:" ? "; Secure" : "";
}

function writeCookie(name: string, value: string, maxAgeSeconds: number) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secureCookieFlag()}`;
}

function deleteCookie(name: string) {
  document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax${secureCookieFlag()}`;
}

export function getActiveWorkspaceId(): number | null {
  if (typeof window === "undefined") return null;
  const stored = localStorage.getItem("active_workspace_id") || readCookie("active_workspace_id");
  return stored && !isNaN(Number(stored)) ? Number(stored) : null;
}

export function setActiveWorkspaceId(id: number) {
  localStorage.setItem("active_workspace_id", String(id));
  writeCookie("active_workspace_id", String(id), 60 * 60 * 24 * 30);
}

/**
 * The session token. The cookie is the source of truth because server-rendered pages read it;
 * localStorage only mirrors it for older code paths.
 */
export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return readCookie("token") || localStorage.getItem("token") || null;
}

/**
 * Stores a new session token (after login, registration, or a password/email change).
 * Non-persistent sessions ("Remember me" unticked) end when the browser closes.
 */
export function setSession(
  token: string,
  activeWorkspaceId?: number | null,
  options: { persistent?: boolean } = {},
) {
  // When not specified (e.g. a token refreshed after a password change), keep the current mode.
  const persistent =
    options.persistent ?? (localStorage.getItem("token") !== null || !readCookie("token"));
  if (persistent) {
    writeCookie("token", token, SESSION_MAX_AGE_SECONDS);
    localStorage.setItem("token", token);
  } else {
    document.cookie = `token=${encodeURIComponent(token)}; path=/; SameSite=Lax${secureCookieFlag()}`;
    localStorage.removeItem("token");
  }
  if (activeWorkspaceId) setActiveWorkspaceId(activeWorkspaceId);
  announceSessionChange();
}

/** Removes every trace of the session from this browser. */
export function clearSession() {
  if (typeof window === "undefined") return;
  deleteCookie("token");
  deleteCookie("active_workspace_id");
  localStorage.removeItem("token");
  localStorage.removeItem("active_workspace_id");
  announceSessionChange();
}

/** Replaces the document after a session change so providers and sockets start fresh. */
export function navigateAfterSessionChange(path: string | null) {
  const origin = window.location.origin;
  const destination = path?.startsWith("/") && URL.canParse(path, origin)
    ? new URL(path, origin)
    : new URL("/", origin);
  window.location.replace(destination.origin === origin ? destination : new URL("/", origin));
}

let logoutInFlight: Promise<void> | null = null;

/** Switch pages only after the current session has been revoked by the API. */
export async function signOutTo(path: string, signal?: AbortSignal) {
  const token = getAuthToken();
  if (token) {
    const timeout = AbortSignal.timeout(8_000);
    const response = await fetch(`${API_URL}/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error("Logout was not confirmed");
  }
  if (signal?.aborted) return;
  const current = getAuthToken();
  const sessionId = decodeToken(token)?.sid;
  if (current && current !== token && (!sessionId || decodeToken(current)?.sid !== sessionId)) return;
  clearSession();
  navigateAfterSessionChange(path);
}

export function logout(): Promise<void> {
  if (logoutInFlight) return logoutInFlight;
  logoutInFlight = Promise.resolve().then(() => signOutTo("/login"))
    .catch(() => {
      toast.error("Could not sign out. Check your connection and try again.");
    }).finally(() => {
      logoutInFlight = null;
    });
  return logoutInFlight;
}

/** Reads the `sub` (user id), `iat` and `exp` claims of a session token without verifying it. */
export function decodeToken(token: string | null): { sub?: number; iat?: number; exp?: number; sid?: string } | null {
  if (!token) return null;
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload));
  } catch {
    return null;
  }
}

/** True when a token exists and has not passed its expiry time. */
export function hasValidSession(): boolean {
  const claims = decodeToken(getAuthToken());
  return typeof claims?.exp === "number" && claims.exp * 1000 > Date.now();
}

export const subscribeToSession = (onChange: () => void) => {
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

export const PASSWORD_CHANGE_TIMEOUT_MS = 20_000;
const PASSWORD_CHANGE_KEY = "workspace:password-change";
let passwordChange: { token: string; settled: Promise<void> } | undefined;
let crossTabPasswordChange: { sid: string; settled: Promise<void> } | undefined;

function pendingPasswordChange(sid: string): number {
  const [owner, deadline] = localStorage.getItem(PASSWORD_CHANGE_KEY)?.split(":") ?? [];
  if (owner !== sid) return 0;
  const remaining = Number(deadline) - Date.now();
  return remaining > 0 && remaining <= PASSWORD_CHANGE_TIMEOUT_MS ? remaining : 0;
}

/** Keep an old-token rejection from racing the password change's replacement credential. */
export function beginPasswordChange(token: string): (() => void) | null {
  const sid = decodeToken(token)?.sid;
  if (sid && pendingPasswordChange(sid)) return null;
  const marker = `${sid}:${Date.now() + PASSWORD_CHANGE_TIMEOUT_MS}`;
  if (sid) localStorage.setItem(PASSWORD_CHANGE_KEY, marker);
  let finish = () => {};
  const settled = new Promise<void>((resolve) => { finish = resolve; });
  passwordChange = { token, settled };
  return () => {
    if (passwordChange?.settled === settled) passwordChange = undefined;
    if (sid && localStorage.getItem(PASSWORD_CHANGE_KEY) === marker) {
      localStorage.removeItem(PASSWORD_CHANGE_KEY);
    }
    finish();
  };
}

export function waitForPasswordChange(token: string | null): Promise<void> | undefined {
  if (passwordChange?.token === token) return passwordChange.settled;
  const sid = decodeToken(token)?.sid;
  if (!sid) return;
  if (crossTabPasswordChange?.sid === sid) return crossTabPasswordChange.settled;
  const remaining = pendingPasswordChange(sid);
  if (!remaining) return;
  const settled = new Promise<void>((resolve) => {
    const release = () => {
      clearTimeout(timeout);
      window.removeEventListener("storage", onStorage);
      resolve();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === PASSWORD_CHANGE_KEY || event.key === null) {
        if (!pendingPasswordChange(sid)) release();
      }
    };
    const timeout = setTimeout(release, remaining);
    window.addEventListener("storage", onStorage);
  }).finally(() => {
    if (crossTabPasswordChange?.settled === settled) crossTabPasswordChange = undefined;
  });
  crossTabPasswordChange = { sid, settled };
  return settled;
}

let revalidation: { token: string; pending: Promise<void> } | undefined;

/** A server-disconnected socket can indicate a durable session revocation. */
export function revalidateCurrentSession(): Promise<void> {
  const token = getAuthToken();
  if (!token) return Promise.resolve();
  if (revalidation?.token === token) return revalidation.pending;
  const pending = fetch(`${API_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  })
    .then(async (response) => {
      if (response.status !== 401) return;
      await waitForPasswordChange(token);
      if (getAuthToken() === token) clearSession();
    })
    .catch(() => {
      // An unavailable server cannot confirm expiry. Socket and HTTP admission remain authoritative.
    })
    .finally(() => {
      if (revalidation?.pending === pending) revalidation = undefined;
    });
  revalidation = { token, pending };
  return pending;
}

export function getAuthHeaders(extraHeaders: Record<string, string> = {}): HeadersInit {
  const token = getAuthToken();
  const wsId = getActiveWorkspaceId();
  const headers: Record<string, string> = {
    ...extraHeaders,
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  if (wsId) {
    headers["x-workspace-id"] = String(wsId);
  }
  return headers;
}

/** "inviteToken" -> "Invite token" */
function humanizeField(field: string) {
  const words = field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Turns a server validation message ("email must be an email") into a sentence for people. */
export function friendlyMessage(message: string): string {
  const rules: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/^email must be an email$/i, () => "Enter a valid email address."],
    [/^(\w+) should not be empty$/i, (m) => `${humanizeField(m[1])} is required.`],
    [/^(\w+) must be longer than or equal to (\d+) characters$/i, (m) => `${humanizeField(m[1])} must be at least ${m[2]} characters.`],
    [/^(\w+) must be shorter than or equal to (\d+) characters$/i, (m) => `${humanizeField(m[1])} must be at most ${m[2]} characters.`],
    [/^(\w+) must be (?:a|an) (\w+)(?: .*)?$/i, (m) => `${humanizeField(m[1])} is not a valid ${m[2]}.`],
  ];
  for (const [pattern, format] of rules) {
    const match = message.match(pattern);
    if (match) return format(match);
  }
  return message.charAt(0).toUpperCase() + message.slice(1);
}

/** Shown when a request never reached the API (offline, server down). */
export const NETWORK_ERROR_MESSAGE = "We couldn't reach the server. Check your connection and try again.";

/** Best-effort extraction of an API error message for toasts and form errors. */
export async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    const first = Array.isArray(data?.message) ? data.message[0] : data?.message;
    // Unexpected server errors say only "Internal server error"; the fallback says more.
    const isGeneric = res.status >= 500 && /^internal server error$/i.test(String(first));
    if (typeof first === "string" && first && !isGeneric) return friendlyMessage(first);
  } catch {
    // not JSON
  }
  if (res.status === 429) return "Too many attempts. Please wait a minute and try again.";
  if (res.status >= 500) return `${fallback} The server had a problem; please try again.`;
  return fallback;
}

/**
 * Profile photos are stored by the API and referenced as `/users/<id>/avatar?v=...`; other
 * images are absolute URLs or data URLs.
 */
export function resolveAssetUrl(src?: string | null): string | null {
  if (!src) return null;
  return src.startsWith("/") ? `${API_URL}${src}` : src;
}

/** Sessions older than this are exchanged for a fresh token while the user is active. */
const SESSION_REFRESH_AFTER_MS = 12 * 60 * 60 * 1000;
let refreshInFlight: Promise<void> | null = null;

/** Keeps an active session alive: swaps a token older than 12 hours for a new one. */
export function refreshSessionIfStale(): Promise<void> {
  if (typeof window === "undefined" || refreshInFlight) return refreshInFlight ?? Promise.resolve();
  const token = getAuthToken();
  const claims = decodeToken(token);
  if (!claims?.iat || !hasValidSession() || Date.now() - claims.iat * 1000 < SESSION_REFRESH_AFTER_MS) {
    return Promise.resolve();
  }
  refreshInFlight = fetch(`${API_URL}/auth/refresh`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = await res.json();
      if (!logoutInFlight && getAuthToken() === token && typeof data?.access_token === "string") setSession(data.access_token);
    })
    .catch(() => {
      // Offline or server unavailable: try again later.
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}
