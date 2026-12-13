import type { DashboardData } from "@/lib/dashboardTypes";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import StatCards from "@/components/StatCards";
import ProjectProgress from "@/components/ProjectProgress";
import TasksOverview from "@/components/TasksOverview";
import TeamWorkload from "@/components/TeamWorkload";
import QuickActionsCard from "@/components/QuickActionsCard";
import CalendarCard from "@/components/CalendarCard";
import UpcomingListCard from "@/components/UpcomingListCard";
import RecentFilesCard from "@/components/RecentFilesCard";
import ActivityFeedCard from "@/components/ActivityFeedCard";
import RoadmapBoard from "@/components/RoadmapBoard";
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

          <DashboardSync renderedOffset={renderedOffset} workspaceId={workspaceId} error={dashboardError}>
            <div className="flex-none xl:flex-1 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_315px] gap-3.5 items-stretch">

              {/* Main Workspace (Left Analytics + Calendar + wide Roadmap Board at bottom) */}
              <div className="flex flex-col gap-3.5 min-w-0">

                {/* Upper Split: Analytics Desk on left, Calendar on right */}
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_270px] gap-3.5 items-stretch">

                  {/* Left Analytics Desk */}
                  <div className="flex flex-col gap-3.5 min-w-0">
                    <StatCards stats={dashboardData?.stats} />

                    {/* Charts Row */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:h-[215px]">
                      <div className="h-[215px] md:h-full w-full flex flex-col min-h-0"><ProjectProgress projectProgress={dashboardData?.projectProgress} /></div>
                      <div className="h-[215px] md:h-full w-full flex flex-col min-h-0"><TasksOverview tasksOverview={dashboardData?.tasksOverview} /></div>
                    </div>

                    {/* Supporting Row: Team Workload + Quick Actions */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:h-[170px]">
                      <div className="h-[170px] md:h-full w-full flex flex-col min-h-0 overflow-hidden"><TeamWorkload teamWorkload={dashboardData?.teamWorkload} /></div>
                      <div className="h-[170px] md:h-full w-full flex flex-col min-h-0 overflow-hidden"><QuickActionsCard stats={dashboardData?.stats} /></div>
                    </div>
                  </div>

                  {/* Middle Column: Calendar */}
                  <div className="w-full min-h-[380px] lg:min-h-0 lg:h-full flex flex-col overflow-hidden">
                    <CalendarCard key={workspaceId} workspaceId={workspaceId} />
                  </div>
                </div>

                {/* Lower Section: Roadmap Board */}
                <div className="shrink-0 h-[245px] w-full flex flex-col overflow-hidden">
                  <RoadmapBoard key={workspaceId} roadmap={dashboardData?.roadmap} roadmapWorkspaceId={workspaceId} />
                </div>
              </div>

              {/* Far-Right Column: Feeds & Lists */}
              <div className="grid grid-cols-1 md:grid-cols-3 xl:flex xl:flex-col gap-3.5 xl:h-0 xl:min-h-full w-full justify-between">
                <div className="flex-1 min-h-[220px] xl:min-h-0 w-full flex flex-col overflow-hidden">
                  <UpcomingListCard upcomingList={dashboardData?.upcomingList} />
                </div>
                <div className="flex-1 min-h-[220px] xl:min-h-0 w-full flex flex-col overflow-hidden">
                  <RecentFilesCard recentFiles={dashboardData?.recentFiles} />
                </div>
                <div className="flex-[1.1] min-h-[220px] xl:min-h-0 w-full flex flex-col overflow-hidden">
                  <ActivityFeedCard activityFeed={dashboardData?.activityFeed} />
                </div>
              </div>

            </div>
          </DashboardSync>
        </main>
      </div>
    </div>
  );
}
