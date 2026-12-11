import type { DashboardData } from "@/lib/dashboardTypes";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import StatCards from "@/components/StatCards";
import ProjectProgress from "@/components/ProjectProgress";
import TasksOverview from "@/components/TasksOverview";
import TeamWorkload from "@/components/TeamWorkload";
import RecentActivityCard from "@/components/RecentActivityCard";
import UpcomingEventsCard from "@/components/UpcomingEventsCard";
import QuickActionsCard from "@/components/QuickActionsCard";
import CalendarCard from "@/components/CalendarCard";
import UpcomingListCard from "@/components/UpcomingListCard";
import RecentFilesCard from "@/components/RecentFilesCard";
import ActivityFeedCard from "@/components/ActivityFeedCard";
import RoadmapBoard from "@/components/RoadmapBoard";
import DashboardSync from "@/components/DashboardSync";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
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

export default async function Home() {
  const cookieStore = await cookies();
  const token = cookieStore.get("token")?.value;
  if (!token) {
    redirect("/login");
  }

  const workspaceId = cookieStore.get("active_workspace_id")?.value;
  const offsetCookie = cookieStore.get("tz_offset")?.value;
  const renderedOffset = offsetCookie !== undefined && Number.isFinite(Number(offsetCookie)) ? Number(offsetCookie) : null;
  const tzOffset = renderedOffset ?? 0;
  const [user, { data: dashboardData, error: dashboardError }] = await Promise.all([
    getUser(),
    getDashboardData(token, workspaceId, tzOffset),
  ]);
  const firstName = user?.name?.split(" ")[0] || "there";

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFBFC]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        <Topbar user={user} />

        <main className="flex-1 px-3 sm:px-5 py-3.5 w-full h-full min-h-0 flex flex-col overflow-y-auto xl:overflow-hidden">
          {/* Low-profile Header Row */}
          <div className="mb-3 flex items-center justify-between gap-3.5 shrink-0">
            <div className="flex items-baseline gap-2">
              <h1 className="text-lg font-bold tracking-tight text-gray-900 leading-none">
                {greetingFor(tzOffset)}, {firstName}! 👋
              </h1>
              <span className="text-xs text-gray-500 hidden sm:inline-block">
                Here&apos;s what&apos;s happening with your team today.
              </span>
            </div>
          </div>

          <DashboardSync renderedOffset={renderedOffset} workspaceId={workspaceId} error={dashboardError}>
            <div className="flex-none xl:flex-1 xl:min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_315px] gap-3.5 xl:overflow-hidden items-stretch">
            
              {/* Main Workspace (Left Analytics + Calendar + wide Roadmap Board at bottom) */}
              <div className="flex flex-col min-h-0 gap-3.5 min-w-0 xl:overflow-hidden justify-between">
              
                {/* Upper Split: Analytics Desk on left, Calendar on right taking slightly more proportional height */}
                <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_265px] gap-3.5 items-stretch xl:overflow-hidden">
                
                  {/* Left Analytics Desk */}
                  <div className="flex flex-col gap-3.5 min-w-0 justify-between h-full min-h-0 xl:overflow-hidden">
                    <StatCards stats={dashboardData?.stats} />

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 flex-1 min-h-0 xl:overflow-hidden">
                      <div className="flex-1 min-h-[190px] xl:min-h-0 w-full flex flex-col"><ProjectProgress projectProgress={dashboardData?.projectProgress} /></div>
                      <div className="flex-1 min-h-[190px] xl:min-h-0 w-full flex flex-col"><TasksOverview tasksOverview={dashboardData?.tasksOverview} /></div>
                      <div className="flex-1 min-h-[190px] xl:min-h-0 w-full flex flex-col"><TeamWorkload teamWorkload={dashboardData?.teamWorkload} /></div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 flex-1 min-h-0 xl:overflow-hidden">
                      <div className="flex-1 min-h-[190px] xl:min-h-0 w-full flex flex-col"><RecentActivityCard recentActivity={dashboardData?.recentActivity} /></div>
                      <div className="flex-1 min-h-[190px] xl:min-h-0 w-full flex flex-col"><UpcomingEventsCard upcomingEventsCard={dashboardData?.upcomingEventsCard} /></div>
                      <div className="flex-1 min-h-[190px] xl:min-h-0 w-full flex flex-col"><QuickActionsCard stats={dashboardData?.stats} /></div>
                    </div>
                  </div>

                  {/* Middle Column: Calendar */}
                  <div className="w-full h-full min-h-[300px] xl:min-h-0 flex flex-col xl:overflow-hidden">
                    <CalendarCard key={workspaceId} workspaceId={workspaceId} />
                  </div>
                </div>

                {/* Lower Section: Roadmap Board with reduced height (~245px) matching our sleek cards */}
                <div className="shrink-0 h-[245px] w-full flex flex-col overflow-hidden">
                  <RoadmapBoard key={workspaceId} roadmap={dashboardData?.roadmap} roadmapWorkspaceId={workspaceId} />
                </div>
              </div>

              {/* Far-Right Column: Feeds & Lists (equal split heights with matching gap-3.5) */}
              <div className="grid grid-cols-1 md:grid-cols-3 xl:flex xl:flex-col gap-3.5 h-full min-h-0 xl:overflow-hidden w-full justify-between">
                <div className="flex-1 min-h-[240px] xl:min-h-0 w-full flex flex-col overflow-hidden">
                  <UpcomingListCard upcomingList={dashboardData?.upcomingList} />
                </div>
                <div className="flex-1 min-h-[240px] xl:min-h-0 w-full flex flex-col overflow-hidden">
                  <RecentFilesCard recentFiles={dashboardData?.recentFiles} />
                </div>
                <div className="flex-[1.1] min-h-[240px] xl:min-h-0 w-full flex flex-col overflow-hidden">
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
