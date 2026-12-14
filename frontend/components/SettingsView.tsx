"use client";

import { useState, useEffect, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { User, Settings, Shield, Bell, Upload, Save, CheckCircle2 } from "lucide-react";
import Avatar from "./Avatar";
import { API_URL, announceProfileChange, beginPasswordChange, clearSession, getAuthHeaders, getAuthToken, navigateAfterSessionChange, PASSWORD_CHANGE_TIMEOUT_MS, readApiError, setSession, subscribeToProfileChanges } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";

type Profile = {
  id: number;
  name: string;
  email: string;
  bio?: string | null;
  avatar?: string | null;
  pushNotifications?: boolean | null;
  inAppNotifications?: boolean | null;
  emailVerified?: boolean;
  pendingEmail?: string | null;
};

const TABS = [
  { id: "profile", name: "My Profile", icon: User },
  { id: "account", name: "Account", icon: Settings },
  { id: "security", name: "Security", icon: Shield },
  { id: "notifications", name: "Notifications", icon: Bell },
] as const;

const AVATAR_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const AVATAR_PIXELS = 256;

/** Crops an image to a centred square and scales it to 256px, so photos stay small. */
function resizeAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = AVATAR_PIXELS;
      canvas.height = AVATAR_PIXELS;
      const ctx = canvas.getContext("2d");
      if (!ctx || side === 0) return reject(new Error("unreadable image"));
      ctx.drawImage(
        img,
        (img.naturalWidth - side) / 2,
        (img.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        AVATAR_PIXELS,
        AVATAR_PIXELS,
      );
      const webp = canvas.toDataURL("image/webp", 0.85);
      // Browsers without WebP encoding return PNG; JPEG is smaller then.
      resolve(webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("unreadable image"));
    };
    img.src = url;
  });
}
const inputClass =
  "w-full rounded-xl border border-gray-200/80 bg-gray-50/50 px-4 py-2.5 text-[13px] font-semibold text-gray-900 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-indigo-500/10 transition-all";

export default function SettingsView({ user }: { user?: Profile | null }) {
  const [profile, setProfile] = useState<Profile | null>(user ?? null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let pending: AbortController | undefined;
    const loadProfile = () => {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const token = getAuthToken();
      const current = () => !request.signal.aborted && getAuthToken() === token;
      fetch(`${API_URL}/auth/me`, {
        headers: getAuthHeaders(),
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      })
        .then((res) => (res.ok ? res.json() : Promise.reject(res)))
        .then((data: Profile) => {
          if (current()) setProfile(data);
        })
        .catch(() => {
          if (current()) setLoadFailed(true);
        });
    };
    if (!user) loadProfile();
    const unsubscribe = subscribeToProfileChanges(loadProfile);
    return () => {
      unsubscribe();
      pending?.abort();
    };
  }, [user]);

  if (!profile) {
    return (
      <div className="flex-1 w-full h-full flex items-center justify-center bg-[#FAFBFC]">
        <div className="text-[14px] font-bold text-gray-400">
          {loadFailed ? "Your profile could not be loaded. Please refresh the page." : "Loading settings..."}
        </div>
      </div>
    );
  }
  return <SettingsForm key={profile.id} profile={profile} onProfileChange={setProfile} />;
}

function SettingsForm({ profile, onProfileChange }: { profile: Profile; onProfileChange: (p: Profile) => void }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { currentWorkspace, currentMember, refreshWorkspaces } = useWorkspace();
  const requestedTab = searchParams.get("tab");
  const activeTab = TABS.some((t) => t.id === requestedTab) ? requestedTab! : "profile";
  const [savedTab, setSavedTab] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [name, setName] = useState(profile.name || "");
  const [bio, setBio] = useState(profile.bio || "");
  const [avatar, setAvatar] = useState<string>(profile.avatar || "");
  const [username, setUsername] = useState("");
  const [usernameSyncedWorkspaceId, setUsernameSyncedWorkspaceId] = useState<number | null>(null);
  // The workspace member (with @username) loads asynchronously and changes per workspace:
  // sync the field once when a workspace's username first becomes available.
  if (
    currentWorkspace &&
    usernameSyncedWorkspaceId !== currentWorkspace.id &&
    currentMember?.username
  ) {
    setUsernameSyncedWorkspaceId(currentWorkspace.id);
    setUsername(currentMember.username);
  }
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [emailDraft, setEmailDraft] = useState({ value: "", originalEmail: "" });
  const newEmail = emailDraft.originalEmail === profile.email ? emailDraft.value : profile.email;
  const setNewEmail = (value: string) => setEmailDraft({ value, originalEmail: profile.email });
  const [emailPassword, setEmailPassword] = useState("");

  const emailRequest = useRef<AbortController | null>(null);
  const passwordRequest = useRef<AbortController | null>(null);
  const profileRequest = useRef<AbortController | null>(null);
  const resendRequest = useRef<AbortController | null>(null);
  const [isResending, setIsResending] = useState(false);
  useEffect(() => () => {
    emailRequest.current?.abort();
    passwordRequest.current?.abort();
    profileRequest.current?.abort();
    resendRequest.current?.abort();
    clearTimeout(savedTimer.current);
  }, []);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState("");

  const [pushNotifications, setPushNotifications] = useState(profile.pushNotifications ?? true);
  const [inAppNotifications, setInAppNotifications] = useState(profile.inAppNotifications ?? true);

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const markSaved = (tab: string) => {
    setSavedTab(tab);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSavedTab(null), 2000);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!AVATAR_TYPES.includes(file.type)) {
      toast.warning("Please choose a PNG, JPEG, GIF or WebP image.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.warning("Please choose an image smaller than 15 MB.");
      return;
    }
    try {
      setAvatar(await resizeAvatar(file));
    } catch {
      toast.warning("That image could not be read. Try another one.");
    }
  };

  const handleResendVerification = async () => {
    if (resendRequest.current) return;
    const token = getAuthToken();
    if (!token) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && getAuthToken() === token;
    resendRequest.current = request;
    setIsResending(true);
    try {
      const res = await fetch(`${API_URL}/auth/resend-verification`, {
        method: "POST",
        headers: getAuthHeaders(),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      });
      if (!current()) return;
      if (!res.ok) {
        const message = await readApiError(res, "The verification email could not be sent.");
        if (current()) toast.error(message);
        return;
      }
      const data = await res.json();
      if (current()) toast.success(data.message || "Verification email sent.");
    } catch {
      if (current()) toast.error("The verification email could not be sent. Check your connection.");
    } finally {
      resendRequest.current = null;
      if (!request.signal.aborted) setIsResending(false);
    }
  };

  const saveProfileFields = async (fields: Record<string, unknown>, tab: string) => {
    const token = getAuthToken();
    if (!token || profileRequest.current) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && getAuthToken() === token;
    profileRequest.current = request;
    setIsSaving(true);
    setFormError("");
    try {
      if (fields.pushNotifications === true && typeof Notification !== "undefined" && Notification.permission === "default") {
        await Notification.requestPermission().catch(() => undefined);
      }
      if (!current()) return;
      const res = await fetch(`${API_URL}/auth/me`, {
        method: "PUT",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(fields),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      });
      if (!res.ok) {
        const message = await readApiError(res, "Your changes could not be saved.");
        if (current()) setFormError(message);
        return;
      }
      const data = await res.json();
      if (!current()) return;
      // The server stores the photo and answers with its short URL.
      const saved = "avatar" in fields ? { ...fields, avatar: data.avatar ?? null } : fields;
      if ("avatar" in fields) setAvatar(data.avatar ?? "");
      onProfileChange({ ...profile, ...saved } as Profile);
      markSaved(tab);
      announceProfileChange();
      router.refresh();
    } catch {
      if (current()) setFormError("Your changes could not be saved. Check your connection and try again.");
    } finally {
      profileRequest.current = null;
      if (!request.signal.aborted) setIsSaving(false);
    }
  };

  const handleSaveProfile = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError("Your name can't be empty.");
      return;
    }
    // Save the per-workspace @username first when it changed in this workspace.
    const wantedUsername = username.trim().toLowerCase().replace(/^@/, "");
    if (
      currentWorkspace &&
      wantedUsername &&
      wantedUsername !== (currentMember?.username ?? "")
    ) {
      try {
        const res = await fetch(
          `${API_URL}/workspaces/${currentWorkspace.id}/members/me/username`,
          {
            method: "PUT",
            headers: getAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ username: wantedUsername }),
            signal: AbortSignal.timeout(20_000),
          },
        );
        if (!res.ok) {
          setFormError(
            await readApiError(res, "That username couldn't be saved."),
          );
          return;
        }
        setUsername(wantedUsername);
        await refreshWorkspaces();
      } catch {
        setFormError("That username couldn't be saved. Check your connection and try again.");
        return;
      }
    }
    return saveProfileFields({ name: trimmed, bio: bio.trim(), avatar }, "profile");
  };

  const handleChangeEmail = async (address: string) => {
    if (emailRequest.current || resendRequest.current) return;
    setFormError("");
    const email = address.toLowerCase();
    if (!email || email === profile.email.toLowerCase()) {
      setFormError("Enter the new email address you want to use.");
      return;
    }
    if (!emailPassword) {
      setFormError("Enter your current password to change your email.");
      return;
    }
    const token = getAuthToken();
    if (!token) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && getAuthToken() === token;
    emailRequest.current = request;
    setIsSaving(true);
    try {
      const res = await fetch(`${API_URL}/auth/email`, {
        method: "PUT",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ email, currentPassword: emailPassword }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      });
      if (!current()) return;
      if (!res.ok) {
        const message = await readApiError(res, "Your email could not be changed.");
        if (current()) setFormError(message);
        return;
      }
      const data = await res.json();
      if (!current()) return;
      // The address changes after the recipient confirms it.
      onProfileChange({ ...profile, pendingEmail: data.pendingEmail ?? email });
      setEmailPassword("");
      markSaved("account");
      toast.success(data.message || `We sent a confirmation link to ${email}.`, 7000);
    } catch {
      if (current()) setFormError("Your email could not be changed. Check your connection and try again.");
    } finally {
      emailRequest.current = null;
      if (!request.signal.aborted) setIsSaving(false);
    }
  };

  const handleChangePassword = async () => {
    if (passwordRequest.current) return;
    setFormError("");
    if (!currentPassword) {
      setFormError("Enter your current password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError("New passwords do not match.");
      return;
    }
    if (Array.from(newPassword).length < 8) {
      setFormError("Password must be at least 8 characters long.");
      return;
    }

    if (new TextEncoder().encode(newPassword).length > 72) {
      setFormError("Password must be at most 72 bytes. Some characters use more than one byte.");
      return;
    }

    const request = new AbortController();
    const token = getAuthToken();
    if (!token) return;
    const current = () => !request.signal.aborted && getAuthToken() === token;
    const completeSessionUpdate = beginPasswordChange(token);
    if (!completeSessionUpdate) {
      setFormError("A password change is already running in another tab. Wait for it to finish and try again.");
      return;
    }
    passwordRequest.current = request;
    setIsSaving(true);
    try {
      const res = await fetch(`${API_URL}/auth/password`, {
        method: "PUT",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ currentPassword, newPassword }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(PASSWORD_CHANGE_TIMEOUT_MS)]),
      });
      if (!current()) return;
      if (!res.ok) {
        const message = await readApiError(res, "Failed to update password.");
        if (current()) setFormError(message);
        return;
      }
      const data = await res.json();
      if (!current()) return;
      // Other sessions are signed out by the password change; keep this one with the new token.
      if (data.access_token) setSession(data.access_token);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      markSaved("security");
      toast.success("Password updated. Other devices have been signed out.");
    } catch {
      if (current()) setFormError("Your password could not be updated. Check your connection and try again.");
    } finally {
      completeSessionUpdate();
      passwordRequest.current = null;
      if (!request.signal.aborted) setIsSaving(false);
    }
  };

  const handleSaveNotifications = () => saveProfileFields({ pushNotifications, inAppNotifications }, "notifications");

  const handleDeleteAccount = () => {
    const token = getAuthToken();
    if (!token) return;
    confirmDialog({
      title: "Delete Account",
      message:
        "Your account and the workspaces only you belong to will be permanently deleted. Messages you sent in shared workspaces stay, without your name. This cannot be undone.",
      variant: "danger",
      confirmText: "Delete Account",
      onConfirm: async () => {
        if (getAuthToken() !== token) return;
        try {
          const res = await fetch(`${API_URL}/auth/me`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(20_000),
          });
          if (getAuthToken() !== token) return;
          if (!res.ok) {
            const message = await readApiError(res, "Failed to delete account.");
            if (getAuthToken() === token) toast.error(message, 7000);
            return;
          }
          toast.success("Account successfully deleted.");
          clearSession();
          navigateAfterSessionChange("/login");
        } catch {
          if (getAuthToken() === token) toast.error("Account deletion could not be confirmed. Check your connection and try again.");
        }
      },
    });
  };

  const switchTab = (tab: string) => {
    setFormError("");
    router.push(`?tab=${tab}`, { scroll: false });
  };

  return (
    <div className="flex w-full h-full min-h-0 flex-col bg-transparent overflow-hidden">
      <header className="flex h-[60px] shrink-0 items-center justify-between border-b border-gray-200/80 bg-white px-4 sm:px-6 z-10">
        <h1 className="text-[17px] font-black tracking-tight text-gray-900">Settings</h1>
      </header>

      <main className="flex-1 overflow-y-auto bg-[#FAFBFC]">
        <div className="mx-auto max-w-5xl p-4 sm:p-6 flex flex-col md:flex-row gap-6 md:gap-8">

          <nav className="w-full md:w-56 shrink-0 flex md:flex-col gap-1 overflow-x-auto" aria-label="Settings sections">
            {TABS.map(tab => (
              <button
                key={tab.id}
                onClick={() => switchTab(tab.id)}
                aria-current={activeTab === tab.id ? "page" : undefined}
                className={`shrink-0 md:w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-bold transition-all ${
                  activeTab === tab.id
                    ? "bg-indigo-600 text-white shadow-md"
                    : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                }`}
              >
                <tab.icon size={16} className={activeTab === tab.id ? "text-indigo-100" : "text-gray-400"} />
                {tab.name}
              </button>
            ))}
          </nav>

          <div className="flex-1 min-w-0">
            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 sm:p-6 shadow-xs relative overflow-hidden">

              {formError && (
                <div className="mb-6 rounded-lg bg-rose-50/50 p-4 border border-rose-100" role="alert">
                  <p className="text-[13px] font-bold text-rose-600">{formError}</p>
                </div>
              )}

              {activeTab === "profile" && (
                <div className="space-y-8">
                  <div>
                    <h2 className="text-[16px] font-black tracking-tight text-gray-900">Profile Information</h2>
                    <p className="text-[13px] font-medium text-gray-500 mt-1">Update your photo and personal details.</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-6">
                    <Avatar name={name || profile.name} avatar={avatar || undefined} size={80} />
                    <div className="space-y-2">
                      <div className="flex items-center gap-3">
                        <input
                          type="file"
                          accept={AVATAR_TYPES.join(",")}
                          className="hidden"
                          ref={fileInputRef}
                          onChange={handleFileChange}
                        />
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          disabled={isSaving}
                          className="flex items-center gap-2 rounded-lg bg-white border border-gray-200 px-3 py-1.5 text-[12px] font-bold text-gray-700 shadow-xs hover:bg-gray-50 transition-colors"
                        >
                          <Upload size={14} className="text-gray-400" />
                          Change avatar
                        </button>
                        {avatar && (
                          <button
                            onClick={() => setAvatar("")}
                            disabled={isSaving}
                            className="text-[12px] font-bold text-rose-600 hover:text-rose-700 transition-colors"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] font-medium text-gray-400">PNG, JPEG, GIF or WebP. Cropped to a square.</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 border-t border-gray-100 pt-6">
                    <div className="space-y-1.5 sm:col-span-2">
                      <label htmlFor="settings-name" className="text-[13px] font-bold text-gray-700">Full name</label>
                      <input id="settings-name" type="text" maxLength={255} value={name} readOnly={isSaving} onChange={(e) => setName(e.target.value)} className={inputClass} />
                    </div>
                    <div className="space-y-1.5">
                      <span className="text-[13px] font-bold text-gray-700">Email</span>
                      <p className="px-1 py-2.5 text-[13px] font-semibold text-gray-600 break-all">
                        {profile.email}{" "}
                        <button onClick={() => switchTab("account")} className="ml-1 text-indigo-600 hover:underline">
                          Change
                        </button>
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <span className="text-[13px] font-bold text-gray-700">
                        {currentWorkspace ? `Role in ${currentWorkspace.name}` : "Workspace"}
                      </span>
                      <p className="px-1 py-2.5 text-[13px] font-semibold text-gray-600">
                        {currentWorkspace
                          ? currentWorkspace.isOwner ? "Owner" : currentMember?.customRoleLabel || currentMember?.roleName || "Member"
                          : "No workspace yet"}
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-username" className="text-[13px] font-bold text-gray-700">
                        Username in {currentWorkspace?.name || "your workspace"}
                      </label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-gray-400">@</span>
                        <input
                          id="settings-username"
                          type="text"
                          maxLength={64}
                          value={username}
                          readOnly={isSaving}
                          disabled={!currentWorkspace}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="alex"
                          className={`${inputClass} pl-7 ${!currentWorkspace ? "opacity-50" : ""}`}
                        />
                      </div>
                      <p className="text-[11px] font-medium text-gray-400">
                        {!currentWorkspace
                          ? "Create a workspace first — your @username lives inside it."
                          : "Unique in this workspace. Letters, numbers, . _ -"}
                      </p>
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <label htmlFor="settings-bio" className="text-[13px] font-bold text-gray-700">Bio</label>
                      <textarea id="settings-bio" rows={3} maxLength={2000} value={bio} readOnly={isSaving} onChange={(e) => setBio(e.target.value)} className={`${inputClass} resize-none py-3`} />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "account" && (
                <div className="space-y-8">
                  <div>
                    <h2 className="text-[16px] font-black tracking-tight text-gray-900">Account</h2>
                    <p className="text-[13px] font-medium text-gray-500 mt-1">Your sign-in email and account lifecycle.</p>
                  </div>

                  <form noValidate onSubmit={(event) => {
                    event.preventDefault();
                    const field = event.currentTarget.elements.namedItem("email");
                    if (emailRequest.current || !(field instanceof HTMLInputElement)) return;
                    const address = field.value.trim();
                    field.value = address;
                    setNewEmail(address);
                    if (field.reportValidity()) void handleChangeEmail(address);
                  }} className="grid grid-cols-1 gap-5 border-t border-gray-100 pt-6 max-w-lg">
                    <div className={`rounded-xl border px-4 py-3 text-[12px] font-medium ${profile.emailVerified === false ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-100 bg-emerald-50/60 text-emerald-800"}`}>
                      {profile.emailVerified === false ? (
                        <>
                          <span className="font-bold">{profile.email}</span> is not verified yet. Verified addresses can be invited to other workspaces.{" "}
                          <button type="button" onClick={handleResendVerification} disabled={isResending || isSaving} className="font-bold underline hover:no-underline disabled:opacity-60">
                            {isResending ? "Sending verification email…" : "Resend verification email"}
                          </button>
                          <span role="status" className="sr-only">{isResending ? "Sending verification email…" : ""}</span>
                        </>
                      ) : (
                        <>
                          <span className="font-bold">{profile.email}</span> is verified.
                        </>
                      )}
                    </div>
                    {profile.pendingEmail && (
                      <p role="status" className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-[12px] font-medium text-indigo-800">
                        Waiting for confirmation. Open the link we sent to <span className="font-bold break-all">{profile.pendingEmail}</span> and confirm the change to switch to that address.
                      </p>
                    )}
                    <div className="space-y-1.5">
                      <label htmlFor="settings-email" className="text-[13px] font-bold text-gray-700">Sign-in email</label>
                      <input id="settings-email" name="email" type="email" autoComplete="email" required value={newEmail} readOnly={isSaving} onChange={(e) => setNewEmail(e.target.value)} className={inputClass} />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-email-password" className="text-[13px] font-bold text-gray-700">Current password</label>
                      <input
                        id="settings-email-password"
                        type="password"
                        autoComplete="current-password"
                        value={emailPassword}
                        readOnly={isSaving}
                        onChange={(e) => setEmailPassword(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div className="flex justify-end">
                      <span role="status" className="sr-only">{isSaving ? "Sending confirmation link…" : ""}</span>
                      <button
                        type="submit"
                        disabled={isSaving || isResending}
                        className="flex items-center gap-2 px-5 py-2 rounded-lg bg-indigo-600 text-[13px] font-bold text-white hover:bg-indigo-700 disabled:opacity-60 shadow-md transition-all"
                      >
                        {savedTab === "account" ? <><CheckCircle2 size={16} /> Link sent</> : "Change email"}
                      </button>
                    </div>
                    <p className="text-[12px] text-gray-500">
                      Dates and times are shown in your browser&apos;s time zone ({timeZone}).
                    </p>
                  </form>

                  <div className="p-4 rounded-xl border border-rose-100 bg-rose-50/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div>
                      <h4 className="text-[13px] font-bold text-rose-900">Delete Account</h4>
                      <p className="text-[12px] font-medium text-rose-600/80 mt-0.5">
                        Permanently remove your account. If you own a workspace that has other members, first hand it over (Workspace settings → General → Transfer ownership) or delete it.
                      </p>
                    </div>
                    <button
                      onClick={handleDeleteAccount}
                      className="shrink-0 rounded-lg bg-rose-600 px-4 py-2 text-[12px] font-bold text-white hover:bg-rose-700 transition-colors shadow-sm"
                    >
                      Delete Account
                    </button>
                  </div>
                </div>
              )}

              {activeTab === "security" && (
                <div className="space-y-8">
                  <div>
                    <h2 className="text-[16px] font-black tracking-tight text-gray-900">Security Settings</h2>
                    <p className="text-[13px] font-medium text-gray-500 mt-1">
                      Changing your password signs you out on your other devices.
                    </p>
                  </div>

                  <form id="settings-password-form" noValidate onSubmit={(event) => {
                    event.preventDefault();
                    void handleChangePassword();
                  }} className="grid grid-cols-1 gap-5 border-t border-gray-100 pt-6 max-w-lg">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-current-password" className="text-[13px] font-bold text-gray-700">Current Password</label>
                      <input id="settings-current-password" type="password" autoComplete="current-password" value={currentPassword} readOnly={isSaving} onChange={(e) => setCurrentPassword(e.target.value)} className={inputClass} />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-new-password" className="text-[13px] font-bold text-gray-700">New Password</label>
                      <input id="settings-new-password" type="password" autoComplete="new-password" aria-describedby="settings-new-password-help" value={newPassword} readOnly={isSaving} onChange={(e) => setNewPassword(e.target.value)} className={inputClass} />
                      <p id="settings-new-password-help" className="text-[11px] text-gray-600">At least 8 characters and at most 72 bytes.</p>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-confirm-password" className="text-[13px] font-bold text-gray-700">Confirm New Password</label>
                      <input id="settings-confirm-password" type="password" autoComplete="new-password" value={confirmPassword} readOnly={isSaving} onChange={(e) => setConfirmPassword(e.target.value)} className={inputClass} />
                    </div>
                  </form>
                </div>
              )}

              {activeTab === "notifications" && (
                <div className="space-y-8">
                  <div>
                    <h2 className="text-[16px] font-black tracking-tight text-gray-900">Notification Preferences</h2>
                    <p className="text-[13px] font-medium text-gray-500 mt-1">Choose how you are told about new activity.</p>
                  </div>

                  <div className="space-y-6 border-t border-gray-100 pt-6 max-w-2xl">
                    {[
                      {
                        title: "Desktop alerts",
                        text: "Show a browser notification when something new arrives while this tab is in the background.",
                        value: pushNotifications,
                        set: setPushNotifications,
                      },
                      {
                        title: "Unread badge",
                        text: "Show the number of unread notifications on the bell icon.",
                        value: inAppNotifications,
                        set: setInAppNotifications,
                      },
                    ].map((option) => (
                      <div key={option.title} className="flex items-center justify-between gap-4">
                        <div>
                          <h4 className="text-[14px] font-bold text-gray-900">{option.title}</h4>
                          <p className="text-[12px] font-medium text-gray-500 mt-0.5">{option.text}</p>
                        </div>
                        <button
                          role="switch"
                          aria-checked={option.value}
                          aria-label={option.title}
                          disabled={isSaving}
                          onClick={() => option.set(!option.value)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-2 ${option.value ? 'bg-indigo-600' : 'bg-gray-200'}`}
                        >
                          <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${option.value ? 'translate-x-5' : 'translate-x-0'}`} />
                        </button>
                      </div>
                    ))}
                    {typeof Notification !== "undefined" && Notification.permission === "denied" && pushNotifications && (
                      <p className="text-[12px] font-medium text-amber-700">
                        Your browser is blocking notifications for this site. Allow them in the site settings to get desktop alerts.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {activeTab !== "account" && (
                <div className="mt-8 flex items-center justify-end gap-3 border-t border-gray-100 pt-6">
                  <span role="status" className="sr-only">{isSaving ? (activeTab === "security" ? "Updating password…" : "Saving changes…") : ""}</span>
                  <button
                    type={activeTab === "security" ? "submit" : "button"}
                    form={activeTab === "security" ? "settings-password-form" : undefined}
                    onClick={() => {
                      if (activeTab === "profile") void handleSaveProfile();
                      if (activeTab === "notifications") void handleSaveNotifications();
                    }}
                    disabled={isSaving}
                    className="flex items-center gap-2 px-6 py-2 rounded-lg bg-indigo-600 text-[13px] font-bold text-white hover:bg-indigo-700 disabled:opacity-60 shadow-md transition-all active:scale-[0.98]"
                  >
                    {savedTab === activeTab ? (
                      <>
                        <CheckCircle2 size={16} />
                        Saved
                      </>
                    ) : (
                      <>
                        <Save size={16} />
                        {activeTab === "security" ? "Update Password" : "Save Changes"}
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
