"use client";

import { FormEvent, Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Lock,
  Mail,
  Send,
  User,
} from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import {
  API_URL,
  getAuthHeaders,
  navigateAfterSessionChange,
  readApiError,
  setSession,
} from "@/lib/apis";
import {
  checkSlugAvailable,
  EmailDirectory,
  isValidEmail,
  loginWithCode,
  sendSignupCode,
  slugify,
  suggestEmailCorrection,
  verifySignupCode,
  workspaceLogoSrc,
} from "@/lib/emailFlow";
import { uploadFile } from "@/lib/files";

type Step = "email" | "code" | "exists" | "profile" | "workspace" | "done";

type DoneSummary = {
  workspaceName: string;
  workspaceSlug: string;
  joinUrl: string;
  channelsCreated: number;
  invitesSent: number;
  projectCreated: boolean;
  logoUploaded: boolean;
  avatarSet: boolean;
  failures: string[];
};

const DRAFT_KEY = "nannex:get-started-draft";

const STEP_LABELS: { key: Step; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "code", label: "Verify" },
  { key: "profile", label: "Profile" },
  { key: "workspace", label: "Workspace" },
];

function parseList(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\s,;]+/)
        .map((part) => part.trim().replace(/^#/, "").toLowerCase())
        .filter(Boolean),
    ),
  );
}

/** Downscales a chosen photo to a small square JPEG data URL for the profile avatar. */
async function fileToAvatarDataUrl(
  file: File,
  pos: { x: number; y: number } = { x: 50, y: 50 },
): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("bad image"));
      image.src = url;
    });
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    // Crop a square window positioned by the user's chosen focal point (0-100%).
    const srcSize = Math.min(img.width, img.height);
    const sx = ((img.width - srcSize) * pos.x) / 100;
    const sy = ((img.height - srcSize) * pos.y) / 100;
    ctx.drawImage(img, sx, sy, srcSize, srcSize, 0, 0, size, size);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function WorkspaceCard({
  name,
  slug,
  logo,
  badge,
  href,
  action,
}: {
  name: string;
  slug?: string;
  logo?: string | null;
  badge?: string;
  href: string;
  action: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 text-left shadow-sm transition-all hover:border-purple-400 hover:shadow"
    >
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="h-10 w-10 rounded-xl object-cover" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-600 to-indigo-600 text-sm font-black text-white">
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-slate-900">{name}</span>
        <span className="block truncate text-xs text-slate-500">
          {badge ? `${badge} · ` : ""}
          {slug ? `/${slug}` : ""}
        </span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-purple-700">
        {action}
        <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

function GetStartedForm() {
  const searchParams = useSearchParams();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(() => searchParams.get("email") ?? "");
  const [code, setCode] = useState("");
  const [directory, setDirectory] = useState<EmailDirectory | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  // Profile step
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [terms, setTerms] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [avatarData, setAvatarData] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState("");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPos, setAvatarPos] = useState({ x: 50, y: 50 });
  const [verificationToken, setVerificationToken] = useState<string | null>(null);
  const [codeExpiresAt, setCodeExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [doneSummary, setDoneSummary] = useState<DoneSummary | null>(null);
  const [joinCopied, setJoinCopied] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Workspace step
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceSlug, setWorkspaceSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugCheck, setSlugCheck] = useState<{
    slug: string;
    available: boolean;
  } | null>(null);
  const [codePurpose, setCodePurpose] = useState<"signup" | "login">("signup");
  const [workspaceDescription, setWorkspaceDescription] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoError, setLogoError] = useState("");
  const [channelNames, setChannelNames] = useState("");
  const [teammateEmails, setTeammateEmails] = useState("");
  const [workspaceUsername, setWorkspaceUsername] = useState("");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [firstProjectName, setFirstProjectName] = useState("");

  const [resendIn, setResendIn] = useState(0);
  const magicLinkAttempted = useRef(false);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  // Until the user edits the URL directly, it follows the workspace name.
  const effectiveSlug = slugTouched ? workspaceSlug : slugify(workspaceName);
  // Until edited directly, the @username follows the first name.
  const effectiveUsername = usernameTouched
    ? workspaceUsername
    : slugify((fullName.trim().split(/\s+/)[0] || ""));

  // Restore an in-progress draft after a refresh (password and files are never persisted).
  const draftRestored = useRef(false);
  /* eslint-disable react-hooks/set-state-in-effect -- one-time external-store restore */
  useEffect(() => {
    if (draftRestored.current || searchParams.get("code")) return;
    draftRestored.current = true;
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as Record<string, unknown>;
      if (typeof draft.email === "string") setEmail(draft.email);
      if (typeof draft.fullName === "string") setFullName(draft.fullName);
      if (typeof draft.workspaceName === "string") setWorkspaceName(draft.workspaceName);
      if (typeof draft.workspaceSlug === "string") setWorkspaceSlug(draft.workspaceSlug);
      if (typeof draft.workspaceUsername === "string")
        setWorkspaceUsername(draft.workspaceUsername);
      if (typeof draft.workspaceDescription === "string")
        setWorkspaceDescription(draft.workspaceDescription);
      if (typeof draft.channelNames === "string") setChannelNames(draft.channelNames);
      if (typeof draft.teammateEmails === "string") setTeammateEmails(draft.teammateEmails);
      if (typeof draft.firstProjectName === "string")
        setFirstProjectName(draft.firstProjectName);
      if (draft.slugTouched === true) setSlugTouched(true);
      if (draft.usernameTouched === true) setUsernameTouched(true);
      if (draft.terms === true) setTerms(true);
      if (typeof draft.verificationToken === "string")
        setVerificationToken(draft.verificationToken);
      if (draft.codePurpose === "login" || draft.codePurpose === "signup")
        setCodePurpose(draft.codePurpose);
      if (draft.step === "code" || draft.step === "exists") setStep(draft.step);
      else if (draft.step === "workspace" || draft.step === "profile") setStep("profile");
    } catch {
      // unreadable draft — start fresh
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [searchParams]);

  // Persist the draft as the wizard progresses.
  useEffect(() => {
    if (step === "done") return;
    try {
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          step,
          email,
          codePurpose,
          fullName,
          workspaceName,
          workspaceSlug,
          slugTouched,
          workspaceUsername,
          usernameTouched,
          workspaceDescription,
          channelNames,
          teammateEmails,
          firstProjectName,
          terms,
          verificationToken,
        }),
      );
    } catch {
      // storage unavailable — draft just won't survive a refresh
    }
  }, [
    step,
    email,
    codePurpose,
    fullName,
    workspaceName,
    workspaceSlug,
    slugTouched,
    workspaceUsername,
    usernameTouched,
    workspaceDescription,
    channelNames,
    teammateEmails,
    firstProjectName,
    terms,
    verificationToken,
  ]);

  // Move focus to the new step's heading for keyboard/screen-reader users.
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  // Tick once a second while a code countdown is on screen.
  useEffect(() => {
    if (step !== "code" || !codeExpiresAt) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step, codeExpiresAt]);

  // Live availability check for the chosen slug (debounced, result keyed by slug).
  useEffect(() => {
    const slug = effectiveSlug.trim();
    if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length < 2) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      checkSlugAvailable(slug)
        .then((r) => {
          if (!cancelled) setSlugCheck(r);
        })
        .catch(() => {
          // Network error: leave slugCheck stale; derived status falls back to "checking"
          // only while the slug differs from the last checked one, then idle on retype.
        });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [effectiveSlug]);

  const slugStatus: "idle" | "checking" | "available" | "taken" | "invalid" =
    !effectiveSlug.trim()
      ? "idle"
      : !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(effectiveSlug.trim()) ||
          effectiveSlug.trim().length < 2
        ? "invalid"
        : slugCheck?.slug === effectiveSlug.trim()
          ? slugCheck.available
            ? "available"
            : "taken"
          : "checking";

  const fail = (message: string) => {
    setError(message);
    setBusy("");
  };

  const resetAll = () => {
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      // storage unavailable — nothing to clear
    }
    setStep("email");
    setCodePurpose("signup");
    setCode("");
    setDirectory(null);
    setVerificationToken(null);
    setCodeExpiresAt(null);
    setError("");
    setNotice("");
    setBusy("");
    setPassword("");
    setConfirmPassword("");
  };

  const applyVerified = (result: EmailDirectory) => {
    setDirectory(result);
    if (result.verificationToken) setVerificationToken(result.verificationToken);
    setError("");
    setBusy("");
    // Slack behaviour: an address that already has an account is routed to
    // sign-in (and shown its workspaces), never into a second sign-up.
    if (result.accountExists) {
      setStep("exists");
    } else {
      setStep("profile");
    }
  };

  const verifyWith = async (forEmail: string, forCode: string) => {
    setBusy("Verifying your code…");
    setError("");
    try {
      applyVerified(await verifySignupCode(forEmail, forCode));
    } catch (err) {
      fail(err instanceof Error ? err.message : "That code didn't work. Please try again.");
    }
  };

  // Magic link from the code email: ?email=…&code=… verifies on arrival.
  useEffect(() => {
    const linkEmail = searchParams.get("email");
    const linkCode = searchParams.get("code");
    if (!linkEmail || !linkCode || magicLinkAttempted.current) return;
    if (!/^\d{6}$/.test(linkCode)) return;
    magicLinkAttempted.current = true;
    // Email state was already initialised from the URL; verify directly with the link values.
    // State updates happen in the promise callbacks, not synchronously in the effect.
    if (searchParams.get("intent") === "login") {
      // Magic sign-in link: the code signs the existing account straight in.
      loginWithCode(linkEmail, linkCode)
        .then((session) => {
          setSession(session.access_token, session.activeWorkspaceId, {
            persistent: true,
          });
          navigateAfterSessionChange("/");
        })
        .catch((err: unknown) => {
          setError(
            err instanceof Error ? err.message : "That link didn't work. Please try again.",
          );
          setStep("email");
        });
      return;
    }
    verifySignupCode(linkEmail, linkCode)
      .then((result) => applyVerified(result))
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "That code didn't work. Please try again.");
        setStep("email");
      });
  }, [searchParams]);

  const handleEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!isValidEmail(email)) {
      setError("Please enter a valid work email.");
      return;
    }
    setBusy("Sending your code…");
    setError("");
    setNotice("");
    try {
      const result = await sendSignupCode(email.trim());
      setNotice(result.message);
      setCode("");
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setResendIn(30);
      setBusy("");
      setStep("code");
    } catch (err) {
      fail(err instanceof Error ? err.message : "We couldn't send that code. Please try again.");
    }
  };

  const handleCode = async (directCode?: string) => {
    const value = (directCode ?? code).trim();
    if (busy) return;
    if (!/^\d{6}$/.test(value)) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    if (codePurpose === "login") {
      setBusy("Signing you in…");
      setError("");
      try {
        const session = await loginWithCode(email.trim(), value);
        setSession(session.access_token, session.activeWorkspaceId, {
          persistent: true,
        });
        navigateAfterSessionChange("/");
      } catch (err) {
        fail(
          err instanceof Error
            ? err.message
            : "That code didn't work. Please try again.",
        );
      }
      return;
    }
    await verifyWith(email.trim(), value);
  };

  /** From the "welcome back" screen: email a fresh code and sign in passwordlessly. */
  const startLoginCode = async () => {
    if (busy) return;
    setBusy("Sending your code…");
    setError("");
    setNotice("");
    try {
      const result = await sendSignupCode(email.trim(), "login");
      setNotice(result.message);
      setCode("");
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setCodePurpose("login");
      setResendIn(30);
      setBusy("");
      setStep("code");
    } catch (err) {
      fail(
        err instanceof Error
          ? err.message
          : "We couldn't send that code. Please try again.",
      );
    }
  };

  const resendCode = async () => {
    if (busy || resendIn > 0) return;
    setBusy("Sending a new code…");
    setError("");
    try {
      const result = await sendSignupCode(email.trim(), codePurpose);
      setNotice(result.message);
      setCode("");
      setCodeExpiresAt(Date.now() + (result.expiresInMinutes ?? 15) * 60_000);
      setResendIn(30);
      setBusy("");
    } catch (err) {
      fail(err instanceof Error ? err.message : "We couldn't send a new code. Please try again.");
    }
  };

  const passwordOk =
    Array.from(password).length >= 8 &&
    new TextEncoder().encode(password).length <= 72 &&
    [/[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length >= 1;

  const strengthScore = [
    Array.from(password).length >= 8,
    /[A-Z]/.test(password),
    /[0-9]/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;
  const strengthMeta =
    strengthScore >= 4
      ? { label: "Strong & Secure", bar: "bg-emerald-500" }
      : strengthScore === 3
        ? { label: "Good", bar: "bg-purple-500" }
        : strengthScore === 2
          ? { label: "Fair", bar: "bg-amber-500" }
          : { label: "Weak", bar: "bg-rose-500" };

  const handleProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!fullName.trim()) return fail("Please enter your full name.");
    if (!password) return fail("Please create a password.");
    if (Array.from(password).length < 8) return fail("Use at least 8 characters.");
    if (new TextEncoder().encode(password).length > 72)
      return fail("Use at most 72 bytes. Some characters use more than one byte.");
    if (!passwordOk) return fail("Make your password stronger: add an uppercase letter, number, or symbol.");
    if (password !== confirmPassword) return fail("Passwords do not match.");
    if (!terms) return fail("You must agree to the Terms of Service & Privacy Policy.");
    setError("");
    setStep("workspace");
  };

  /** Registers the account, then (best-effort) creates starter channels and invites teammates. */
  const launch = async (skipWorkspaceName: boolean) => {
    if (busy) return;
    const namedWorkspace = skipWorkspaceName ? "" : workspaceName.trim();
    if (!skipWorkspaceName && !namedWorkspace) {
      setError("Give your workspace a name — or skip this step.");
      return;
    }
    const chosenSlug = skipWorkspaceName ? "" : effectiveSlug.trim();
    if (!skipWorkspaceName && chosenSlug && slugStatus === "taken") {
      setError("That workspace URL is already taken — choose another below.");
      return;
    }
    if (!skipWorkspaceName && chosenSlug && slugStatus === "invalid") {
      setError("Workspace URLs need at least 2 characters: letters, numbers, and hyphens.");
      return;
    }
    const chosenUsername = effectiveUsername.trim().toLowerCase();
    if (chosenUsername && !/^[a-z0-9][a-z0-9._-]*$/.test(chosenUsername)) {
      setError(
        "Usernames start with a letter or number and may contain letters, numbers, periods, underscores, and hyphens.",
      );
      return;
    }
    setBusy("Creating your account…");
    setError("");

    let data: {
      access_token: string;
      activeWorkspaceId: number | null;
      user?: { id: number };
    };
    try {
      const res = await fetch(`${API_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fullName.trim(),
          email: email.trim(),
          password,
          emailVerificationToken: verificationToken ?? directory?.verificationToken,
          workspaceName: namedWorkspace || undefined,
          workspaceSlug: chosenSlug || undefined,
          workspaceUsername: chosenUsername || undefined,
          workspaceDescription: workspaceDescription.trim() || undefined,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          language: navigator.language,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Registration failed. Please check your details."));
      }
      data = await res.json();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Registration failed. Please check your details.";
      if (/already registered/i.test(message)) {
        setBusy("");
        setStep("exists");
        setError("That email already has an account. Sign in instead.");
        return;
      }
      fail(message);
      return;
    }

    setSession(data.access_token, data.activeWorkspaceId, { persistent: true });
    const headers = getAuthHeaders({ "Content-Type": "application/json" });

    let avatarSet = false;
    if (avatarData) {
      try {
        const avatarRes = await fetch(`${API_URL}/auth/me`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ avatar: avatarData }),
          signal: AbortSignal.timeout(10_000),
        });
        avatarSet = avatarRes.ok;
      } catch {
        // Photo is best-effort during sign-up; it can be set later in Settings.
      }
    }

    let logoUploaded = false;
    if (logoFile && data.activeWorkspaceId) {
      setBusy("Uploading your workspace logo…");
      try {
        const uploaded = await uploadFile(logoFile);
        const patchRes = await fetch(`${API_URL}/workspaces/${data.activeWorkspaceId}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify({ logoFileId: uploaded.id }),
          signal: AbortSignal.timeout(15_000),
        });
        logoUploaded = patchRes.ok;
      } catch {
        // Logo is best-effort during sign-up; it can be set later in Settings.
      }
    }

    const channels = parseList(channelNames).slice(0, 5);
    let channelsCreated = 0;
    if (channels.length > 0 && data.activeWorkspaceId) {
      setBusy("Adding your channels…");
      const results = await Promise.allSettled(
        channels.map((name) =>
          fetch(`${API_URL}/chat/channels`, {
            method: "POST",
            headers,
            body: JSON.stringify({ name }),
            signal: AbortSignal.timeout(10_000),
          }),
        ),
      );
      channelsCreated = results.filter(
        (r) => r.status === "fulfilled" && r.value.ok,
      ).length;
    }

    const teammates = parseList(teammateEmails)
      .filter((candidate) => isValidEmail(candidate))
      .filter((candidate) => candidate !== email.trim().toLowerCase())
      .slice(0, 20);
    let invitesSent = 0;
    if (teammates.length > 0 && data.activeWorkspaceId) {
      setBusy("Inviting your teammates…");
      // A brand-new workspace has no roles yet, so teammates are invited role-less;
      // the owner assigns custom roles afterwards in workspace settings.
      const results = await Promise.allSettled(
        teammates.map((invitee) =>
          fetch(`${API_URL}/workspaces/${data.activeWorkspaceId}/invites`, {
            method: "POST",
            headers,
            body: JSON.stringify({ email: invitee }),
            signal: AbortSignal.timeout(10_000),
          }),
        ),
      );
      invitesSent = results.filter(
        (r) => r.status === "fulfilled" && r.value.ok,
      ).length;
    }

    let projectCreated = false;
    if (firstProjectName.trim() && data.activeWorkspaceId) {
      setBusy("Creating your first project…");
      try {
        const projectRes = await fetch(`${API_URL}/projects`, {
          method: "POST",
          headers,
          body: JSON.stringify({ name: firstProjectName.trim() }),
          signal: AbortSignal.timeout(15_000),
        });
        projectCreated = projectRes.ok;
      } catch {
        // First project is best-effort; it can be created later from Projects.
      }
    }

    // Resolve the workspace slug for the completion screen's join link.
    let workspaceSlugForLink = chosenSlug || slugify(namedWorkspace);
    let resolvedWorkspaceName = namedWorkspace || "Your workspace";
    if (data.activeWorkspaceId) {
      try {
        const wsRes = await fetch(`${API_URL}/workspaces/${data.activeWorkspaceId}`, {
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        if (wsRes.ok) {
          const ws = (await wsRes.json()) as { name?: string; slug?: string };
          if (ws.name) resolvedWorkspaceName = ws.name;
          if (ws.slug) workspaceSlugForLink = ws.slug;
        }
      } catch {
        // fall back to the chosen/generated slug above
      }
    }

    const failures: string[] = [];
    if (avatarData && !avatarSet) failures.push("profile photo");
    if (logoFile && !logoUploaded) failures.push("workspace logo");
    if (channels.length > 0 && channelsCreated === 0) failures.push("starter channels");
    if (teammates.length > 0 && invitesSent === 0) failures.push("teammate invitations");
    if (firstProjectName.trim() && !projectCreated) failures.push("first project");

    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      // storage unavailable — nothing to clear
    }
    setDoneSummary({
      workspaceName: resolvedWorkspaceName,
      workspaceSlug: workspaceSlugForLink,
      joinUrl: `${window.location.origin}/join?workspace=${encodeURIComponent(workspaceSlugForLink)}`,
      channelsCreated,
      invitesSent,
      projectCreated,
      logoUploaded,
      avatarSet,
      failures,
    });
    setBusy("");
    setStep("done");
  };

  const handleWorkspace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void launch(false);
  };

  const stepIndex = STEP_LABELS.findIndex((s) => s.key === step);
  const loginHref = (workspaceSlug?: string) =>
    `/login?email=${encodeURIComponent(email.trim())}${workspaceSlug ? `&workspace=${encodeURIComponent(workspaceSlug)}` : ""}`;

  const inputClass =
    "w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] py-3 pl-10 pr-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10";

  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900">
      <PublicTopbar showGetStarted={false} />

      <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-4 sm:px-6">
        <div className="rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-9">
          <p aria-live="polite" className="sr-only">
            {step === "email" && "Step 1: enter your work email"}
            {step === "code" && "Step 2: verify your email code"}
            {step === "exists" && "Welcome back screen"}
            {step === "profile" && "Step 3: create your account"}
            {step === "workspace" && "Step 4: name your workspace"}
            {step === "done" && "Workspace ready"}
          </p>
          {step !== "exists" && step !== "done" && (
            <ol className="mb-7 flex items-center gap-1.5" aria-label="Sign-up progress">
              {STEP_LABELS.map((s, i) => (
                <li key={s.key} className="flex flex-1 items-center gap-1.5 last:flex-none">
                  <span
                    className={`flex items-center gap-1.5 text-[11px] font-bold ${
                      i < stepIndex
                        ? "text-emerald-600"
                        : i === stepIndex
                          ? "text-purple-700"
                          : "text-slate-400"
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${
                        i < stepIndex
                          ? "bg-emerald-500 text-white"
                          : i === stepIndex
                            ? "bg-purple-600 text-white"
                            : "bg-slate-200 text-slate-500"
                      }`}
                    >
                      {i < stepIndex ? <Check size={12} /> : i + 1}
                    </span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </span>
                  {i < STEP_LABELS.length - 1 && <span className="h-px flex-1 bg-slate-200" />}
                </li>
              ))}
            </ol>
          )}

          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-700"
            >
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && !error && (
            <div role="status" className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-800">
              {notice}
            </div>
          )}

          {step === "email" && (
            <>
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">What&apos;s your work email?</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                Enter your work email and we&apos;ll send a 6-digit code to confirm it. If
                you already have an account, we&apos;ll show your workspaces instead —
                no duplicate sign-up.
              </p>
              <form onSubmit={handleEmail} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="gs-email" className="text-xs font-semibold text-slate-700">
                    Work email
                  </label>
                  <div className="relative mt-1.5">
                    <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gs-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      autoFocus
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                      className={inputClass}
                    />
                  </div>
                </div>
                {suggestEmailCorrection(email) && (
                  <p className="text-xs text-slate-600">
                    Did you mean{" "}
                    <button
                      type="button"
                      onClick={() =>
                        setEmail(suggestEmailCorrection(email) ?? email)
                      }
                      className="font-bold text-purple-700 hover:underline"
                    >
                      {suggestEmailCorrection(email)}
                    </button>
                    ?
                  </p>
                )}
                <button
                  type="submit"
                  disabled={!!busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                >
                  {busy || "Continue with email"}
                  {!busy && <ArrowRight size={16} />}
                </button>
              </form>
              <p className="mt-5 text-center text-xs text-slate-500">
                Already have an account?{" "}
                <Link href="/signin" className="font-bold text-purple-700 hover:underline">
                  Find your workspace
                </Link>
              </p>
            </>
          )}

          {step === "code" && (
            <>
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">Check your inbox</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                We sent a 6-digit code to <strong className="text-slate-800">{email}</strong>.
                Enter it below — or open the link in that email. It expires in 15 minutes;
                if you don&apos;t see it, check your spam folder.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCode();
                }}
                className="mt-6 space-y-4"
                noValidate
              >
                <div>
                  <label htmlFor="gs-code" className="text-xs font-semibold text-slate-700">
                    6-digit code
                  </label>
                  <div className="relative mt-1.5">
                    <KeyRound size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gs-code"
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      maxLength={6}
                      value={code}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                        setCode(digits);
                        if (digits.length === 6) void handleCode(digits);
                      }}
                      placeholder="••••••"
                      className={`${inputClass} text-center text-lg font-bold tracking-[0.5em]`}
                    />
                  </div>
                </div>
                {codeExpiresAt && (
                  <p
                    role="status"
                    className={`text-[11px] font-semibold ${
                      codeExpiresAt - nowTick <= 60_000 ? "text-rose-600" : "text-slate-400"
                    }`}
                  >
                    {codeExpiresAt - nowTick > 0
                      ? `Code expires in ${Math.max(0, Math.floor((codeExpiresAt - nowTick) / 60_000))}:${String(
                          Math.floor(((codeExpiresAt - nowTick) % 60_000) / 1000),
                        ).padStart(2, "0")}`
                      : "This code has expired — resend for a new one."}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={!!busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                >
                  {busy || "Verify code"}
                  {!busy && <ArrowRight size={16} />}
                </button>
              </form>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => void resendCode()}
                  disabled={!!busy || resendIn > 0}
                  className="inline-flex items-center gap-1.5 font-bold text-purple-700 hover:underline disabled:text-slate-400 disabled:no-underline"
                >
                  <Send size={13} />
                  {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
                </button>
                <button type="button" onClick={resetAll} className="inline-flex items-center gap-1.5 font-semibold text-slate-500 hover:text-slate-800">
                  <ArrowLeft size={13} />
                  Use a different email
                </button>
              </div>
            </>
          )}

          {step === "exists" && directory && (
            <>
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">Welcome back</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                <strong className="text-slate-800">{directory.email}</strong> already has a
                nannex account. Pick a workspace to sign in to:
              </p>

              <div className="mt-6 space-y-2.5">
                {directory.workspaces.map((w) => (
                  <WorkspaceCard
                    key={w.id}
                    name={w.name}
                    slug={w.slug}
                    logo={workspaceLogoSrc(w)}
                    badge={w.username ? `${w.roleName} · @${w.username}` : w.roleName}
                    href={loginHref(w.slug)}
                    action="Sign in"
                  />
                ))}
                {directory.workspaces.length === 0 && (
                  <p className="rounded-2xl bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
                    You don&apos;t belong to any workspace yet. Sign in and accept an
                    invitation below, or create your own workspace.
                  </p>
                )}
              </div>

              {directory.pendingInvites.length > 0 && (
                <div className="mt-6">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Waiting for you
                  </h2>
                  <div className="mt-2.5 space-y-2.5">
                    {directory.pendingInvites.map((invite) => (
                      <WorkspaceCard
                        key={`${invite.workspaceId}-${invite.inviterName}`}
                        name={invite.workspaceName}
                        badge={`${invite.inviterName} invited you as ${invite.roleName}`}
                        href={loginHref()}
                        action="Review invite"
                      />
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    Sign in with this email and accept the invitation from your notifications.
                  </p>
                </div>
              )}

              {directory.suggestedWorkspaces.length > 0 && (
                <div className="mt-6">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    From your email domain
                  </h2>
                  <div className="mt-2.5 space-y-2.5">
                    {directory.suggestedWorkspaces.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3.5"
                      >
                        <Building2 size={18} className="shrink-0 text-slate-400" />
                        <p className="flex-1 text-xs leading-relaxed text-slate-600">
                          <strong className="text-slate-800">{w.name}</strong> may be your
                          team&apos;s workspace. Ask a workspace admin to invite{" "}
                          <strong className="text-slate-800">{directory.email}</strong> — or{" "}
                          <Link
                            href={`/join?workspace=${encodeURIComponent(w.slug)}&email=${encodeURIComponent(directory.email)}`}
                            className="font-bold text-purple-700 hover:underline"
                          >
                            request to join
                          </Link>
                          .
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => void startLoginCode()}
                disabled={!!busy}
                className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-purple-200 bg-white py-3 text-sm font-semibold text-purple-700 shadow-sm transition-all hover:border-purple-400 disabled:opacity-60"
              >
                <KeyRound size={16} />
                {busy ? "Sending your code…" : "Sign in with an email code instead"}
              </button>
              <p className="mt-2 text-center text-[11px] text-slate-500">
                No password needed — we&apos;ll email a 6-digit code to {directory.email}.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-between gap-2 text-xs">
                <Link href={loginHref()} className="font-bold text-purple-700 hover:underline">
                  Sign in with email &amp; password
                </Link>
                <button type="button" onClick={resetAll} className="inline-flex items-center gap-1.5 font-semibold text-slate-500 hover:text-slate-800">
                  <ArrowLeft size={13} />
                  Use a different email
                </button>
              </div>
            </>
          )}

          {step === "profile" && (
            <>
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">Create your account</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                Email verified: <strong className="text-slate-800">{email}</strong>. Now add
                your name and a password.
              </p>
              <form onSubmit={handleProfile} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="gs-name" className="text-xs font-semibold text-slate-700">Full name</label>
                  <div className="relative mt-1.5">
                    <User size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input id="gs-name" name="name" autoComplete="name" autoFocus value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex Morgan" className={inputClass} />
                  </div>
                </div>
                <div>
                  <label htmlFor="gs-password" className="text-xs font-semibold text-slate-700">Password</label>
                  <div className="relative mt-1.5">
                    <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gs-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyDown={(e) =>
                        setCapsLock(e.getModifierState?.("CapsLock") ?? false)
                      }
                      placeholder="••••••••"
                      className={`${inputClass} pr-11`}
                    />
                    <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">At least 8 characters — longer with an uppercase letter, number, or symbol is stronger.</p>
                  {capsLock && (
                    <p role="status" className="mt-1 text-[11px] font-semibold text-amber-600">
                      Caps Lock is on.
                    </p>
                  )}
                  {password && (
                    <div className="pt-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400 font-semibold">Strength:</span>
                        <span className="font-semibold text-slate-600">{strengthMeta.label}</span>
                      </div>
                      <div className="mt-1 grid grid-cols-4 gap-1.5">
                        {[1, 2, 3, 4].map((s) => (
                          <div
                            key={s}
                            className={`h-1.5 rounded-full ${s <= strengthScore ? strengthMeta.bar : "bg-slate-200"}`}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor="gs-confirm" className="text-xs font-semibold text-slate-700">Confirm password</label>
                  <div className="relative mt-1.5">
                    <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input id="gs-confirm" name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••••" className={inputClass} />
                  </div>
                </div>
                <div className="flex items-center gap-3.5">
                  {avatarData ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatarData}
                      alt="Your profile photo"
                      className="h-14 w-14 rounded-full object-cover ring-2 ring-purple-200"
                    />
                  ) : (
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-purple-100 text-lg font-black text-purple-700">
                      {(fullName.trim()[0] || email.trim()[0] || "?").toUpperCase()}
                    </span>
                  )}
                  <div>
                    <label
                      htmlFor="gs-avatar"
                      className="inline-flex cursor-pointer items-center rounded-full border border-purple-200 bg-white px-3.5 py-1.5 text-xs font-bold text-purple-700 shadow-sm transition-all hover:border-purple-400"
                    >
                      {avatarData ? "Change photo" : "Add a profile photo"}
                    </label>
                    <input
                      id="gs-avatar"
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        if (!file.type.startsWith("image/")) {
                          setAvatarError("Please choose an image file.");
                          return;
                        }
                        setAvatarFile(file);
                        setAvatarPos({ x: 50, y: 50 });
                        fileToAvatarDataUrl(file)
                          .then((data) => {
                            setAvatarData(data);
                            setAvatarError("");
                          })
                          .catch(() =>
                            setAvatarError("That image couldn't be read. Try another."),
                          );
                      }}
                    />
                    <p className={`mt-1.5 text-[11px] ${avatarError ? "font-semibold text-rose-600" : "text-slate-500"}`}>
                      {avatarError || "Optional — you can change this later in Settings."}
                    </p>
                  </div>
                </div>
                {avatarFile && avatarData && (
                  <div className="grid grid-cols-2 gap-3 rounded-2xl bg-slate-50 px-4 py-3">
                    <label className="text-[11px] font-semibold text-slate-500">
                      Photo position ↔
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={avatarPos.x}
                        onChange={(e) => {
                          const pos = { ...avatarPos, x: Number(e.target.value) };
                          setAvatarPos(pos);
                          void fileToAvatarDataUrl(avatarFile, pos).then(setAvatarData).catch(() => {});
                        }}
                        className="mt-1 w-full accent-purple-600"
                      />
                    </label>
                    <label className="text-[11px] font-semibold text-slate-500">
                      Photo position ↕
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={avatarPos.y}
                        onChange={(e) => {
                          const pos = { ...avatarPos, y: Number(e.target.value) };
                          setAvatarPos(pos);
                          void fileToAvatarDataUrl(avatarFile, pos).then(setAvatarData).catch(() => {});
                        }}
                        className="mt-1 w-full accent-purple-600"
                      />
                    </label>
                  </div>
                )}
                <label className="flex items-start gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 h-4 w-4 rounded accent-purple-600" />
                  <span>
                    I agree to the{" "}
                    <Link href="/terms" target="_blank" rel="noreferrer" className="font-semibold text-slate-800 underline hover:text-purple-700">
                      Terms of Service
                    </Link>{" "}
                    and{" "}
                    <Link href="/privacy" target="_blank" rel="noreferrer" className="font-semibold text-slate-800 underline hover:text-purple-700">
                      Privacy Policy
                    </Link>
                    .
                  </span>
                </label>
                <button type="submit" className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95">
                  Continue <ArrowRight size={16} />
                </button>
              </form>
              <div className="mt-5 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setStep("email")}
                  className="inline-flex items-center gap-1.5 font-semibold text-slate-500 hover:text-slate-800"
                >
                  <ArrowLeft size={13} />
                  Back
                </button>
                <button type="button" onClick={resetAll} className="font-semibold text-slate-600 hover:text-slate-900">
                  Use a different email
                </button>
              </div>
            </>
          )}

          {step === "workspace" && (
            <>
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black tracking-tight outline-none">Name your workspace</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                A workspace is where your team chats, meets, and works. You can rename it
                or add more later.
              </p>
              <form onSubmit={handleWorkspace} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="gs-workspace" className="text-xs font-semibold text-slate-700">Workspace name</label>
                  <div className="relative mt-1.5">
                    <Building2 size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input id="gs-workspace" name="workspaceName" value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} placeholder="e.g. Acme" className={inputClass} />
                  </div>
                </div>
                <div className="flex items-center gap-3.5">
                  {logoPreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={logoPreview}
                      alt="Workspace logo preview"
                      className="h-14 w-14 rounded-2xl border border-slate-200 object-cover"
                    />
                  ) : (
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-purple-100 text-purple-700">
                      <Building2 size={22} />
                    </span>
                  )}
                  <div>
                    <span className="text-xs font-semibold text-slate-700">
                      Workspace logo{" "}
                      <span className="font-normal text-slate-400">(optional)</span>
                    </span>
                    <div className="mt-1.5">
                      <label
                        htmlFor="gs-logo"
                        className="inline-flex cursor-pointer items-center rounded-full border border-purple-200 bg-white px-3.5 py-1.5 text-xs font-bold text-purple-700 shadow-sm transition-all hover:border-purple-400"
                      >
                        {logoFile ? "Change logo" : "Upload logo"}
                      </label>
                      <input
                        id="gs-logo"
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          if (!file.type.startsWith("image/")) {
                            setLogoError("Please choose an image file.");
                            return;
                          }
                          if (logoPreview) URL.revokeObjectURL(logoPreview);
                          setLogoFile(file);
                          setLogoPreview(URL.createObjectURL(file));
                          setLogoError("");
                        }}
                      />
                    </div>
                    <p className={`mt-1.5 text-[11px] ${logoError ? "font-semibold text-rose-600" : "text-slate-500"}`}>
                      {logoError || "Shown on join and sign-in pages. You can change it later."}
                    </p>
                  </div>
                </div>
                <div>
                  <label htmlFor="gs-ws-slug" className="text-xs font-semibold text-slate-700">
                    Workspace URL
                  </label>
                  <div className="relative mt-1.5">
                    <Link2 size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gs-ws-slug"
                      name="workspaceSlug"
                      value={effectiveSlug}
                      onChange={(e) => {
                        setSlugTouched(true);
                        setWorkspaceSlug(
                          e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
                        );
                      }}
                      placeholder="acme"
                      className={inputClass}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    nannex{" "}
                    <span className="font-mono text-slate-600">
                      /{effectiveSlug || "your-workspace"}
                    </span>{" "}
                    — teammates use this to find the workspace.{" "}
                    {slugStatus === "checking" && (
                      <span className="font-semibold text-slate-500">Checking availability…</span>
                    )}
                    {slugStatus === "available" && (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-600">
                        <Check size={12} /> Available
                      </span>
                    )}
                    {slugStatus === "taken" && (
                      <span className="font-semibold text-rose-600">
                        That URL is already taken.
                      </span>
                    )}
                    {slugStatus === "invalid" && (
                      <span className="font-semibold text-rose-600">
                        Use at least 2 characters: letters, numbers, hyphens.
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <label htmlFor="gs-ws-desc" className="text-xs font-semibold text-slate-700">
                    Description <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input id="gs-ws-desc" name="workspaceDescription" value={workspaceDescription} onChange={(e) => setWorkspaceDescription(e.target.value)} placeholder="What does your team work on?" className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10" />
                </div>
                <div>
                  <label htmlFor="gs-username" className="text-xs font-semibold text-slate-700">
                    Your username in this workspace
                  </label>
                  <div className="relative mt-1.5">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">
                      @
                    </span>
                    <input
                      id="gs-username"
                      name="username"
                      type="text"
                      autoComplete="username"
                      maxLength={64}
                      value={effectiveUsername}
                      onChange={(e) => {
                        setUsernameTouched(true);
                        setWorkspaceUsername(
                          e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""),
                        );
                      }}
                      placeholder="alex"
                      className={`${inputClass} pl-8`}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Unique in this workspace — teammates mention you as{" "}
                    <span className="font-semibold text-slate-600">
                      @{effectiveUsername || "name"}
                    </span>
                    . You can change it later in Settings.
                  </p>
                </div>
                <div>
                  <label htmlFor="gs-channels" className="text-xs font-semibold text-slate-700">
                    Starter channels <span className="font-normal text-slate-400">(optional, #general is created for you)</span>
                  </label>
                  <input id="gs-channels" name="channels" value={channelNames} onChange={(e) => setChannelNames(e.target.value)} placeholder="announcements, random, releases" className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10" />
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-400">Starter set:</span>
                    {[
                      {
                        label: "Company",
                        value: "announcements, introductions, random",
                        description: "We work, celebrate and keep everyone in the loop.",
                      },
                      {
                        label: "Engineering",
                        value: "eng-updates, incidents, deploys",
                        description: "We build, ship and support our product.",
                      },
                      {
                        label: "Projects",
                        value: "project-updates, decisions, help",
                        description: "We plan and deliver projects together.",
                      },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setChannelNames(preset.value);
                          setWorkspaceDescription(preset.description);
                        }}
                        className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 transition-all hover:border-purple-400 hover:text-purple-700"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label htmlFor="gs-teammates" className="text-xs font-semibold text-slate-700">
                    Invite teammates <span className="font-normal text-slate-400">(optional, comma-separated)</span>
                  </label>
                  <input id="gs-teammates" name="teammates" type="text" value={teammateEmails} onChange={(e) => setTeammateEmails(e.target.value)} placeholder="teammate@company.com, other@company.com" className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10" />
                </div>
                <div>
                  <label htmlFor="gs-first-project" className="text-xs font-semibold text-slate-700">
                    First project <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="gs-first-project"
                    name="firstProject"
                    type="text"
                    value={firstProjectName}
                    onChange={(e) => setFirstProjectName(e.target.value)}
                    placeholder="e.g. Product launch"
                    className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:bg-white focus:ring-4 focus:ring-purple-600/10"
                  />
                </div>
                <div>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => setStep("profile")}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 disabled:opacity-60"
                  >
                    <ArrowLeft size={13} />
                    Back to profile
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={!!busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95 disabled:opacity-60"
                >
                  {busy || "Launch workspace"}
                  {!busy && <ArrowRight size={16} />}
                </button>
                <p className="text-center text-xs">
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void launch(true)}
                    className="font-bold text-purple-700 hover:underline disabled:text-slate-400"
                  >
                    Skip — create a default workspace for me
                  </button>
                </p>
              </form>
            </>
          )}

          {step === "done" && doneSummary && (
            <>
              <div className="flex justify-center">
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-500">
                  <CheckCircle2 size={36} />
                </span>
              </div>
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="mt-4 text-center text-2xl font-black tracking-tight outline-none"
              >
                {doneSummary.workspaceName} is ready
              </h1>
              <p className="mt-2 text-center text-sm leading-relaxed text-slate-500">
                Your workspace is live at{" "}
                <span className="font-mono font-semibold text-slate-700">
                  /{doneSummary.workspaceSlug}
                </span>
                . Share the join link below so teammates can request to join, or open
                the workspace to continue setup.
              </p>

              <ul className="mt-6 space-y-2 rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">
                {doneSummary.channelsCreated > 0 && (
                  <li className="flex items-center gap-2">
                    <Check size={15} className="shrink-0 text-emerald-500" />
                    {doneSummary.channelsCreated} starter channel
                    {doneSummary.channelsCreated === 1 ? "" : "s"} created
                  </li>
                )}
                {doneSummary.invitesSent > 0 && (
                  <li className="flex items-center gap-2">
                    <Check size={15} className="shrink-0 text-emerald-500" />
                    {doneSummary.invitesSent} invitation
                    {doneSummary.invitesSent === 1 ? "" : "s"} sent
                  </li>
                )}
                {doneSummary.projectCreated && (
                  <li className="flex items-center gap-2">
                    <Check size={15} className="shrink-0 text-emerald-500" />
                    First project created
                  </li>
                )}
                {doneSummary.logoUploaded && (
                  <li className="flex items-center gap-2">
                    <Check size={15} className="shrink-0 text-emerald-500" />
                    Workspace logo uploaded
                  </li>
                )}
                {doneSummary.avatarSet && (
                  <li className="flex items-center gap-2">
                    <Check size={15} className="shrink-0 text-emerald-500" />
                    Profile photo set
                  </li>
                )}
                {doneSummary.failures.map((failure) => (
                  <li key={failure} className="flex items-center gap-2 text-rose-600">
                    <AlertCircle size={15} className="shrink-0" />
                    Couldn&apos;t set up {failure} — finish it in Settings
                  </li>
                ))}
              </ul>

              <label htmlFor="gs-join-link" className="mt-6 block text-xs font-semibold text-slate-700">
                Share this join link
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="gs-join-link"
                  readOnly
                  value={doneSummary.joinUrl}
                  onFocus={(e) => e.target.select()}
                  className="min-w-0 flex-1 rounded-2xl border border-slate-300 bg-[#F8F9FD] px-3.5 py-2.5 text-xs text-slate-600 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(doneSummary.joinUrl)
                      .then(() => setJoinCopied(true))
                      .catch(() => {});
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl border border-purple-200 bg-white px-4 py-2.5 text-xs font-bold text-purple-700 shadow-sm transition-all hover:border-purple-400"
                >
                  {joinCopied ? <Check size={14} /> : <Copy size={14} />}
                  {joinCopied ? "Copied" : "Copy link"}
                </button>
              </div>

              <div className="mt-6 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => navigateAfterSessionChange("/")}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95"
                >
                  Open workspace <ArrowRight size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => navigateAfterSessionChange("/workspaces/settings")}
                  className="inline-flex items-center justify-center rounded-2xl border border-purple-200 bg-white px-5 py-3.5 text-sm font-semibold text-purple-700 shadow-sm transition-all hover:border-purple-400"
                >
                  Invite more teammates
                </button>
              </div>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-slate-500">
          Already have an account?{" "}
          <Link href="/signin" className="font-bold text-purple-700 hover:underline">
            Find your workspace
          </Link>
        </p>
      </main>
    </div>
  );
}

export default function GetStartedPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F4F6FB] text-sm text-slate-500">
          Loading…
        </div>
      }
    >
      <GetStartedForm />
    </Suspense>
  );
}
