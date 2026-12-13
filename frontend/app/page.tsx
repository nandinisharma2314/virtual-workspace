import type { DashboardData } from "@/lib/dashboardTypes";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import DashboardSync from "@/components/DashboardSync";

import { cookies } from "next/headers";
import LandingPage from "@/components/LandingPage";
import { NETWORK_ERROR_MESSAGE, SERVER_API_URL, readApiError } from "@/lib/apis";
import { getUser } from "@/lib/user";

type DashboardResult = { data: DashboardData | null; error: string | null };

async function getDashboardData(token: string, workspaceId: string | undefined, tzOffset: number): Promise<DashboardResult> {
  // Without a workspace yet the browser picks one and renders the page again.
  if (!workspaceId) return { data: null, error: null };
  try {
    const res = await fetch(`${SERVER_API_URL}/dashboard?roadmap=paged&calendar=day&tzOffset=${tzOffset}`, {
      headers: { Authorization: `Bearer ${token}`, "x-workspace-id": workspaceId },
      cache: "no-store",
    });
    if (res.ok) return { data: await res.json(), error: null };
    // An ended session is sent to sign-in by the browser's own requests.
    if (res.status === 401) return { data: null, error: null };
    return { data: null, error: await readApiError(res, "Your dashboard could not be loaded.") };
  } catch {
    return { data: null, error: NETWORK_ERROR_MESSAGE };
  }
}

/** Greeting for the viewer's local time (minutes ahead of UTC, from the tz_offset cookie). */
function greetingFor(tzOffset: number) {
  const hour = new Date(Date.now() + tzOffset * 60_000).getUTCHours();
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** Local expiry check (no signature verification): an expired cookie means "signed out". */
function tokenIsLive(token: string | undefined): boolean {
  if (!token) return false;
  try {
    const payload = token.split(".")[1];
    const claims = JSON.parse(
      Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
    ) as { exp?: number };
    return typeof claims.exp !== "number" || claims.exp * 1000 > Date.now();
  } catch {
    return true; // malformed tokens are rejected by the API/AuthGuard, not here
  }
}

export default async function Home() {
  const cookieStore = await cookies();
  const token = cookieStore.get("token")?.value;
  if (!tokenIsLive(token)) {
    // Slack-style landing page for signed-out visitors, with the email-first entry.
    return <LandingPage />;
  }

  const sessionToken = token as string;
  const workspaceId = cookieStore.get("active_workspace_id")?.value;
  const offsetCookie = cookieStore.get("tz_offset")?.value;
  const renderedOffset = offsetCookie !== undefined && Number.isFinite(Number(offsetCookie)) ? Number(offsetCookie) : null;
  const tzOffset = renderedOffset ?? 0;
  const [user, { data: dashboardData, error: dashboardError }] = await Promise.all([
    getUser(),
    getDashboardData(sessionToken, workspaceId, tzOffset),
  ]);
  const firstName = user?.name?.split(" ")[0] || "there";

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFBFC]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        <Topbar user={user} />

        <main className="flex-1 px-3 sm:px-5 py-3.5 w-full h-full min-h-0 flex flex-col overflow-y-auto">
          {/* Low-profile Header Row */}
          <div className="mb-3 flex items-center justify-between gap-3.5 shrink-0">
            <div className="flex items-baseline gap-2">
              <h1 className="text-lg font-bold tracking-tight text-gray-900 leading-none">
                {greetingFor(tzOffset)}, {firstName}!
              </h1>
              <span className="text-xs text-gray-500 hidden sm:inline-block">
                Here&apos;s what&apos;s happening with your team today.
              </span>
            </div>
          </div>

          <DashboardSync initial={{ workspaceId, offset: renderedOffset, data: dashboardData, error: dashboardError }} />
        </main>
      </div>
    </div>
  );
}
