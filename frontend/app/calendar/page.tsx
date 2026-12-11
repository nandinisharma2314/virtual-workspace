import Sidebar from "@/components/Sidebar";
import CalendarView from "@/components/CalendarView";
import Topbar from "@/components/Topbar";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Calendar | nannex",
};

export default function CalendarPage() {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFBFC]">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        <Topbar />
        <main className="flex-1 w-full h-full min-h-0 overflow-hidden flex flex-col p-3.5 sm:p-5">
          <CalendarView />
        </main>
      </div>
    </div>
  );
}
