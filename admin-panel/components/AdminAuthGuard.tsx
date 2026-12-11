"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { ShieldAlert, LogIn, ArrowLeft } from "lucide-react";
import {
  API_URL,
  APP_URL,
  SESSION_EXPIRED_EVENT,
  SESSION_CHANGED_EVENT,
  expiresAt,
  sameSession,
  clearSession,
  getAuthToken,
  getSessionRevision,
  setAuthToken,
} from "@/lib/apis";

export type AdminUser = {
  id: number;
  name: string;
  email: string;
  role: string;
};

type AdminSession = {
  user: AdminUser;
  signOut: () => void;
};

const AdminSessionContext = createContext<AdminSession | null>(null);

/** The signed-in platform admin. Only available inside the authorized console. */
export function useAdminSession(): AdminSession {
  const session = useContext(AdminSessionContext);
  if (!session) throw new Error("useAdminSession must be used inside AdminAuthGuard");
  return session;
}

type Status = "loading" | "authorized" | "unauthorized" | "forbidden";

type SessionCheck = { status: Exclude<Status, "loading">; user: AdminUser | null; notice?: string };

/** Asks the API who the stored token belongs to. */
async function checkSession(token: string | null): Promise<SessionCheck> {
  if (!token) return { status: "unauthorized", user: null };

  try {
    const res = await fetch(`${API_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      if (res.status === 401 && getAuthToken() === token) clearSession();
      return { status: "unauthorized", user: null };
    }
    const user: AdminUser = await res.json();
    return { status: user.role?.toLowerCase() === "admin" ? "authorized" : "forbidden", user };
  } catch (err) {
    console.error("Admin auth check failed:", err);
    return {
      status: "unauthorized",
      user: null,
      notice: "Cannot reach the server. Check your connection and try again.",
    };
  }
}

export default function AdminAuthGuard({ children }: { children: React.ReactNode }) {
  const [sessionKey, setSessionKey] = useState(0);
  const loginPending = useRef(false);
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<AdminUser | null>(null);
  const [notice, setNotice] = useState("");

  // Login form state (the admin site is a separate origin, so it needs its own login)
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const applySession = useCallback((result: SessionCheck) => {
    setUser(result.user);
    setNotice(result.notice ?? "");
    setStatus(result.status);
  }, []);

  const signOut = useCallback(() => {
    const token = getAuthToken();
    void (async () => {
      try {
        if (token) {
          const response = await fetch(`${API_URL}/auth/logout`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8_000),
          });
          if (!response.ok) throw new Error("Logout was not confirmed");
        }
        const current = getAuthToken();
        if (current && !sameSession(token, current)) return;
        clearSession();
        window.location.reload();
      } catch {
        setNotice("Could not sign out. Check your connection and try again.");
      }
    })();
  }, []);

  useEffect(() => {
    let active = true;
    let requestId = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let observedToken: string | null = null;
    let observedRevision: string | null = null;
    const check = () => {
      const id = ++requestId;
      clearTimeout(timer);
      const token = getAuthToken();
      const revision = getSessionRevision();
      if (token !== observedToken || revision !== observedRevision) {
        toast.clearSessionState();
        observedToken = token;
        observedRevision = revision;
        setSessionKey((key) => key + 1);
        setStatus("loading");
      }
      const expiry = token ? expiresAt(token) : undefined;
      const remaining = expiry === undefined ? 0 : expiry - Date.now();
      if (!token || remaining <= 0) {
        if (token) clearSession();
        applySession({ status: "unauthorized", user: null });
        return;
      }
      timer = setTimeout(check, Math.min(remaining + 1, 2_147_483_647));
      void checkSession(token).then((result) => {
        if (active && id === requestId && getAuthToken() === token && getSessionRevision() === revision) applySession(result);
      });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === "token" || event.key === SESSION_CHANGED_EVENT) check();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setStatus("loading");
        check();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener(SESSION_CHANGED_EVENT, check);
    const initial = setTimeout(check, 0);
    return () => {
      active = false;
      clearTimeout(initial);
      clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener(SESSION_CHANGED_EVENT, check);
    };
  }, [applySession]);

  // Any API call that comes back 401 ends the session here too.
  useEffect(() => {
    const onExpired = () => {
      clearSession();
      setUser(null);
      setNotice("Your session has ended. Sign in again to continue.");
      setStatus("unauthorized");
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginPending.current) return;
    loginPending.current = true;
    const revision = getSessionRevision();
    const token = getAuthToken();
    const isCurrent = () => revision === getSessionRevision() && token === getAuthToken();
    setLoginError("");
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!isCurrent()) return;
      if (!res.ok) {
        setLoginError(res.status === 429 ? "Too many attempts. Wait a minute and try again." : "Invalid email or password.");
        return;
      }
      const data: unknown = await res.json();
      if (!isCurrent()) return;
      if (!data || typeof data !== "object" || !("access_token" in data) ||
          typeof data.access_token !== "string" || !expiresAt(data.access_token)) {
        throw new Error("Invalid sign-in response");
      }
      setAuthToken(data.access_token);
      setPassword("");

    } catch {
      if (isCurrent()) setLoginError("Cannot reach the server. Check your connection and try again.");
    } finally {
      loginPending.current = false;
      setSubmitting(false);
    }
  };

  if (status === "loading") {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#FAFBFC]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent"></div>
          <p className="text-xs font-bold text-gray-500 tracking-wide uppercase">Verifying Admin Permissions...</p>
        </div>
      </div>
    );
  }

  if (status === "unauthorized") {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#FAFBFC] p-4">
        <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 shadow-xl text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
            <LogIn size={28} />
          </div>
          <h2 className="text-xl font-black text-gray-900 tracking-tight">Admin Console Sign-in</h2>
          <p className="mt-2 text-xs font-medium text-gray-500 leading-relaxed">
            Sign in with a platform administrator account to use this console.
          </p>
          {notice && (
            <p className="mt-4 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800" role="status">
              {notice}
            </p>
          )}
          <form onSubmit={handleLogin} className="mt-6 flex flex-col gap-3 text-left">
            <input
              type="email"
              required
              autoComplete="username"
              placeholder="Admin email"
              aria-label="Admin email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-xl border border-gray-200 px-3 py-2.5 text-xs outline-none focus:border-indigo-500"
            />
            <input
              type="password"
              required
              autoComplete="current-password"
              placeholder="Password"
              aria-label="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-xl border border-gray-200 px-3 py-2.5 text-xs outline-none focus:border-indigo-500"
            />
            {loginError && <p className="text-xs font-medium text-red-600" role="alert">{loginError}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-xs font-bold text-white shadow-md hover:bg-indigo-700 transition-all disabled:opacity-60"
            >
              <span>{submitting ? "Signing in..." : "Sign In"}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (status === "forbidden" || !user) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#FAFBFC] p-4">
        <div className="w-full max-w-md rounded-2xl border border-red-100 bg-white p-8 shadow-xl text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600">
            <ShieldAlert size={28} />
          </div>
          <h2 className="text-xl font-black text-gray-900 tracking-tight">Access Denied (403)</h2>
          <p className="mt-2 text-xs font-medium text-gray-500 leading-relaxed">
            Signed in as <strong className="text-gray-800">{user?.email || "User"}</strong> ({user?.role || "Member"}).
            Only platform administrators can use this console.
          </p>
          <div className="mt-6 flex flex-col gap-3">
            <button
              onClick={signOut}
              className="flex items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-xs font-bold text-white shadow-md hover:bg-indigo-700 transition-all"
            >
              <span>Sign out and use another account</span>
            </button>
            <a
              href={APP_URL}
              className="flex items-center justify-center gap-2 rounded-xl bg-gray-900 py-3 text-xs font-bold text-white shadow-md hover:bg-gray-800 transition-all"
            >
              <ArrowLeft size={14} />
              <span>Return to Main Workspace</span>
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AdminSessionContext.Provider key={sessionKey} value={{ user, signOut }}>
      {notice && <p role="alert" className="p-2 text-sm text-red-700">{notice}</p>}
      {children}
    </AdminSessionContext.Provider>
  );
}
