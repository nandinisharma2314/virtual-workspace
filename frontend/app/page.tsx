import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import DashboardSync from "@/components/DashboardSync";

import { cookies } from "next/headers";
import LandingPage from "@/components/LandingPage";
import { getUser } from "@/lib/user";

function tokenIsLive(token: string | undefined): boolean {
  if (!token) return false;
  try {
    const payload = token.split(".")[1];
    const claims = JSON.parse(
      Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
    ) as { exp?: number };
    return typeof claims.exp !== "number" || claims.exp * 1000 > Date.now();
  } catch {
    return true;
  }
}

export default async function Home() {
  const cookieStore = await cookies();
  const token = cookieStore.get("token")?.value;
  if (!tokenIsLive(token)) {
    return <LandingPage />;
  }

  const user = await getUser();
  const offset = Number(cookieStore.get("tz_offset")?.value);
  const now = new Date().getTime();
  const firstName = user?.name?.split(" ")[0] || "there";

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFBFC]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        <Topbar user={user} />

        <main className="flex-1 px-3 sm:px-5 py-3.5 w-full h-full min-h-0 flex flex-col overflow-y-auto">
          <DashboardSync
            firstName={firstName}
            initialTime={now}
            initialOffset={Number.isFinite(offset) ? offset : 0}
          />
        </main>
      </div>
    </div>
  );
}
