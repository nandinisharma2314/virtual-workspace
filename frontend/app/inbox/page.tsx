import { Suspense } from "react";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import InboxView from "@/components/InboxView";

export default function InboxPage() {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFBFC]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        <Topbar />

        <main className="flex-1 w-full h-full min-h-0 overflow-hidden flex flex-row bg-white">
          {/* InboxView reads ?item= from the URL */}
          <Suspense fallback={<div className="flex-1 flex items-center justify-center text-gray-400">Loading inbox...</div>}>
            <InboxView />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
