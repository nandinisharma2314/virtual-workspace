export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

/** The main workspace app (frontend). Its public files (wallpapers) are served from here too. */
export const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");

/** Fired when the API rejects the stored token, so the auth guard can ask for a new sign-in. */
export const SESSION_EXPIRED_EVENT = "admin:session-expired";
export const SESSION_CHANGED_EVENT = "admin:session-changed";

function tokenClaims(token: string | null): Record<string, unknown> {
  try {
    if (!token) return {};
    const claims: unknown = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return claims && typeof claims === "object" ? Object.fromEntries(Object.entries(claims)) : {};
  } catch {
    return {};
  }
}

export function expiresAt(token: string): number | undefined {
  const { exp } = tokenClaims(token);
  if (typeof exp === "number" && Number.isFinite(exp)) return exp * 1000;
}

export function sameSession(token: string | null, current: string | null): boolean {
  const { sid } = tokenClaims(token);
  return token === current || (typeof sid === "string" && sid === tokenClaims(current).sid);
}

function announceSessionChange() {
  localStorage.setItem(SESSION_CHANGED_EVENT, `${Date.now()}-${Math.random()}`);
  window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const row = document.cookie.split("; ").find((r) => r.startsWith(`${name}=`));
  return row ? decodeURIComponent(row.slice(name.length + 1)) : null;
}

/**
 * The admin token. The console keeps its own copy in localStorage; on the same host as the
 * main app (e.g. localhost) the app's session cookie is accepted as well.
 */
export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("token") || readCookie("token");
}

export function setAuthToken(token: string) {
  localStorage.setItem("token", token);
  announceSessionChange();
}

/** Removes the session from this browser (both the console's copy and a shared cookie). */
export function clearSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("token");
  document.cookie = "token=; path=/; max-age=0; SameSite=Lax";
  announceSessionChange();
}

/** An in-flight operation belongs to a console session that has ended. */
export class AdminSessionChangedError extends Error {}

export function getSessionRevision() {
  return typeof window === "undefined" ? null : localStorage.getItem(SESSION_CHANGED_EVENT);
}

type RequestSession = { token: string | null; revision: string | null };
const responseSessions = new WeakMap<Response, RequestSession>();

function assertCurrentSession(session: RequestSession) {
  if (getAuthToken() !== session.token || getSessionRevision() !== session.revision) {
    throw new AdminSessionChangedError();
  }
}

export async function readAdminJson(response: Response): Promise<unknown> {
  const session = responseSessions.get(response);
  try {
    const data: unknown = await response.json();
    return data;
  } finally {
    if (session) assertCurrentSession(session);
  }
}

/**
 * fetch() against the API with the admin token. A 401 means the session ended (expired,
 * suspended, or signed out elsewhere), so the guard is told to show the sign-in form.
 */
export async function adminFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const session = { revision: getSessionRevision(), token: getAuthToken() };
  const headers = new Headers(init.headers);
  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (session.token) headers.set("Authorization", `Bearer ${session.token}`);
  assertCurrentSession(session);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, cache: "no-store", headers });
  } catch (error) {
    assertCurrentSession(session);
    throw error;
  }
  assertCurrentSession(session);
  responseSessions.set(res, session);
  if (res.status === 401 && typeof window !== "undefined" && session.token) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return res;
}

/** The API's error message for a failed response (validation errors arrive as a list). */
export async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await readAdminJson(res);
    const value = data && typeof data === "object" && "message" in data ? data.message : undefined;
    const message = Array.isArray(value) ? value.join(". ") : value;
    return typeof message === "string" && message.trim() ? message : fallback;
  } catch (error) {
    if (error instanceof AdminSessionChangedError) throw error;
    return fallback;
  }
}

/** Wallpapers stored as "/file.jpg" live in the main app's public folder. */
export function appAssetUrl(path: string): string {
  return path.startsWith("/") && !path.startsWith("//") ? `${APP_URL}${path}` : path;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** GET a JSON resource, turning failures into a message instead of throwing. */
export async function adminGet<T>(path: string, fallbackError: string): Promise<ApiResult<T>> {
  try {
    const res = await adminFetch(path);
    if (!res.ok) return { ok: false, error: await readApiError(res, fallbackError) };
    return { ok: true, data: (await readAdminJson(res)) as T };
  } catch (error) {
    if (error instanceof AdminSessionChangedError) return { ok: false, error: "" };
    return { ok: false, error: "Cannot reach the server. Check your connection and try again." };
  }
}
