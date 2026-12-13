import { API_URL, readApiError } from "./apis";

/** One workspace an email address belongs to (Slack's pre-sign-in directory). */
export type DirectoryWorkspace = {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  logo?: string | null;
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
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

async function postJson<T>(path: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(await readApiError(res, fallback));
  return (await res.json()) as T;
}

/** Slack's "find your workspaces" lookup: workspaces + invites tied to an email. */
export function lookupEmail(email: string): Promise<EmailDirectory> {
  return postJson<EmailDirectory>(
    "/auth/email/lookup",
    { email: email.trim() },
    "We couldn't look up that email. Please try again.",
  );
}

/** Emails a 6-digit pre-signup code (plus a magic continue-link) to this address. */
export function sendSignupCode(email: string): Promise<{ message: string }> {
  return postJson<{ message: string }>(
    "/auth/signup-code",
    { email: email.trim() },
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

/** Public identity of a workspace by its URL slug, for pre-sign-in pages. */
export async function fetchWorkspaceBySlug(slug: string): Promise<WorkspaceSummary> {
  const res = await fetch(`${API_URL}/workspaces/public/${encodeURIComponent(slug)}`, {
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(await readApiError(res, "We couldn't find that workspace."));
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
