import { API_URL, readApiError, resolveAssetUrl } from "./apis";

/** One workspace an email address belongs to (Slack's pre-sign-in directory). */
export type DirectoryWorkspace = {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  logo?: string | null;
  logoFileId?: number | null;
  username?: string | null;
  memberCount?: number;
  isOwner?: boolean;
  roleName?: string;
};

export type DirectoryInvite = {
  workspaceId: number;
  workspaceName: string;
  roleName: string;
  inviterName: string;
  expiresAt: string;
};

export type EmailDirectory = {
  email: string;
  accountExists: boolean;
  workspaces: DirectoryWorkspace[];
  pendingInvites: DirectoryInvite[];
  suggestedWorkspaces: DirectoryWorkspace[];
  verificationToken?: string;
  verificationExpiresAt?: string;
};

export type WorkspaceSummary = {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  logo?: string | null;
  logoFileId?: number | null;
};

/**
 * Displayable logo URL for a workspace: the uploaded logo file (served publicly
 * by slug) wins, then an https/data-URL logo, then a relative asset path.
 */
export function workspaceLogoSrc(ws: {
  slug?: string;
  logo?: string | null;
  logoFileId?: number | null;
}): string | null {
  if (ws.logoFileId && ws.slug) {
    return `${API_URL}/workspaces/public/${encodeURIComponent(ws.slug)}/logo`;
  }
  if (!ws.logo) return null;
  return resolveAssetUrl(ws.logo);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

const DOMAIN_FIXES: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.con": "gmail.com",
  "gmal.com": "gmail.com",
  "yahooo.com": "yahoo.com",
  "yaho.com": "yahoo.com",
  "hotmial.com": "hotmail.com",
  "hotmal.com": "hotmail.com",
  "outlok.com": "outlook.com",
  "outlook.con": "outlook.com",
  "icloud.co": "icloud.com",
  "iccloud.com": "icloud.com",
};

/** "you@gmial.com" -> "you@gmail.com" for common domain typos, else null. */
export function suggestEmailCorrection(email: string): string | null {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0) return null;
  const fixed = DOMAIN_FIXES[trimmed.slice(at + 1)];
  return fixed ? `${trimmed.slice(0, at)}@${fixed}` : null;
}

export class EmailFlowError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function postJson<T>(path: string, body: unknown, fallback: string, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(20_000);
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new EmailFlowError(await readApiError(res, fallback), res.status);
  return (await res.json()) as T;
}

/** Slack's "find your workspaces" lookup: workspaces + invites tied to an email. */
export function lookupEmail(email: string, signal?: AbortSignal): Promise<EmailDirectory> {
  return postJson<EmailDirectory>(
    "/auth/email/lookup",
    { email: email.trim() },
    "We couldn't look up that email. Please try again.",
    signal,
  );
}

/** Emails a 6-digit pre-signup code (plus a magic continue-link) to this address. */
export function sendSignupCode(
  email: string,
  purpose?: "signup" | "login",
): Promise<{ message: string; expiresInMinutes?: number }> {
  return postJson<{ message: string; expiresInMinutes?: number }>(
    "/auth/signup-code",
    { email: email.trim(), ...(purpose ? { purpose } : {}) },
    "We couldn't send that code. Please try again.",
  );
}

/** Exchanges the emailed code for a registration token + the email directory. */
export function verifySignupCode(email: string, code: string): Promise<EmailDirectory> {
  return postJson<EmailDirectory>(
    "/auth/signup-code/verify",
    { email: email.trim(), code },
    "That code didn't work. Please try again.",
  );
}

export type AuthSession = {
  access_token: string;
  activeWorkspaceId: number | null;
  user?: { id: number; email: string; name: string };
  workspaces?: {
    id: number;
    name: string;
    slug: string;
    logo?: string | null;
    logoFileId?: number | null;
    username?: string | null;
  }[];
};

/** Passwordless sign-in: the emailed 6-digit code is the credential. */
export function loginWithCode(
  email: string,
  code: string,
  workspaceSlug?: string,
): Promise<AuthSession> {
  return postJson<AuthSession>(
    "/auth/login/code",
    { email: email.trim(), code, ...(workspaceSlug ? { workspaceSlug } : {}) },
    "That code didn't work. Please try again.",
  );
}

/** Whether a workspace URL slug can still be claimed. */
export async function checkSlugAvailable(
  slug: string,
): Promise<{ slug: string; available: boolean }> {
  const res = await fetch(
    `${API_URL}/workspaces/public/${encodeURIComponent(slug)}/check`,
    { signal: AbortSignal.timeout(8_000) },
  );
  if (!res.ok) throw new Error(await readApiError(res, "Slug check failed."));
  return (await res.json()) as { slug: string; available: boolean };
}

/** Slack-style join request for the workspace at this slug. */
export function requestJoinWorkspace(
  slug: string,
  email: string,
  name?: string,
  message?: string,
  signal?: AbortSignal,
): Promise<{
  status: string;
  alreadyRequested: boolean;
  workspace: WorkspaceSummary;
}> {
  return postJson(
    `/workspaces/public/${encodeURIComponent(slug)}/join-requests`,
    {
      email: email.trim(),
      ...(name?.trim() ? { name: name.trim() } : {}),
      ...(message?.trim() ? { message: message.trim() } : {}),
    },
    "Your request couldn't be sent. Please try again.",
    signal,
  );
}

/** "Acme HQ" -> "acme-hq" (URL-slug form of a workspace name). */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

/** Public identity of a workspace by its URL slug, for pre-sign-in pages. */
export async function fetchWorkspaceBySlug(slug: string, signal?: AbortSignal): Promise<WorkspaceSummary> {
  const timeout = AbortSignal.timeout(8_000);
  const res = await fetch(`${API_URL}/workspaces/public/${encodeURIComponent(slug)}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new EmailFlowError(await readApiError(res, "We couldn't find that workspace."), res.status);
  return (await res.json()) as WorkspaceSummary;
}

/**
 * Accepts a bare slug, a path, or a host-style workspace URL ("acme.example.com",
 * "app.example.com/acme") and returns the slug to look up.
 */
export function slugFromWorkspaceInput(input: string): string {
  const cleaned = input.trim().toLowerCase().split(/[?#]/)[0];
  const segments = cleaned.split("/").filter(Boolean);
  if (segments.length === 0) return "";
  let candidate = segments[segments.length - 1];
  // A lone host ("acme.slack.com") has no path segment: the slug is its first label.
  if (segments.length === 1 && candidate.includes(".")) {
    candidate = candidate.split(".")[0];
  }
  return candidate;
}
