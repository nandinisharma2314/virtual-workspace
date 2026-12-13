"use client";

import { useState, useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import ChatSidebar from "./chat/ChatSidebar";
import ChatFeed from "./chat/ChatFeed";
import ChatInfoPanel from "./chat/ChatInfoPanel";
import { API_URL, getAuthHeaders, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";

const generalChannelOf = (workspaceId: number) => `c-general-ws-${workspaceId}`;

// Below this width chat shows one pane at a time: the list, or the open conversation.
const WIDE_QUERY = "(min-width: 768px)";
const subscribeToWidth = (onChange: () => void) => {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** Show or hide the channel details panel (dispatched by the chat header). */
export function toggleChatInfoPanel() {
  window.dispatchEvent(new CustomEvent("toggle-chat-info"));
}

export default function ChatView() {
  const searchParams = useSearchParams();
  const { currentWorkspace } = useWorkspace();
  const channelParam = searchParams?.get("channel") ?? null;
  const acceptChannelParam = searchParams?.get("acceptChannel") ?? null;
  const declineChannelParam = searchParams?.get("declineChannel") ?? null;

  const [selectedChannelId, setSelectedChannelId] = useState<string>(channelParam || acceptChannelParam || "");
  const [selectedDMId, setSelectedDMId] = useState<string | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const isWide = useSyncExternalStore(subscribeToWidth, () => window.matchMedia(WIDE_QUERY).matches, () => true);
  // On phones a link to a conversation opens it; otherwise the list comes first.
  const [phonePane, setPhonePane] = useState<"list" | "conversation">(
    channelParam || acceptChannelParam ? "conversation" : "list",
  );
  // The details panel covers the conversation on smaller screens, so it starts closed there.
  const [isInfoOpen, setIsInfoOpen] = useState(
    () => typeof window === "undefined" || window.matchMedia("(min-width: 1280px)").matches,
  );
  const workspaceId = currentWorkspace?.id ?? null;

  // Selections belong to a workspace: switching workspaces returns to the new one's #general.
  const [selectionWorkspaceId, setSelectionWorkspaceId] = useState<number | null>(workspaceId);
  if (workspaceId !== selectionWorkspaceId) {
    setSelectionWorkspaceId(workspaceId);
    if (selectionWorkspaceId !== null) {
      setSelectedChannelId("");
      setSelectedDMId(null);
    }
  }

  // Links such as /chat?channel=<id> select that channel (also when the link changes later).
  const [handledChannelParam, setHandledChannelParam] = useState(channelParam);
  if (channelParam !== handledChannelParam) {
    setHandledChannelParam(channelParam);
    if (channelParam) {
      setSelectedChannelId(channelParam);
      setSelectedDMId(null);
      setPhonePane("conversation");
    }
  }

  const showFeedback = (message: string) => {
    setInviteFeedback(message);
    setTimeout(() => setInviteFeedback(null), 5000);
  };

  // Invitation emails link here; the signed-in user answers the invitation.
  useEffect(() => {
    const respond = async (channelId: string, action: "accept" | "decline") => {
      const res = await fetch(`${API_URL}/chat/invitations/${encodeURIComponent(channelId)}/${action}`, {
        method: "POST",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        showFeedback(await readApiError(res, "This invitation is no longer available."));
        window.history.replaceState({}, "", "/chat");
        return;
      }
      const data = await res.json();
      showFeedback(data.message || (action === "accept" ? "Invitation accepted!" : "Invitation declined."));
      window.dispatchEvent(new CustomEvent("refresh-chat-channels"));
      if (action === "accept") {
        setSelectedChannelId(channelId);
        setSelectedDMId(null);
        window.history.replaceState({}, "", `/chat?channel=${encodeURIComponent(channelId)}`);
      } else {
        window.history.replaceState({}, "", "/chat");
      }
    };

    if (acceptChannelParam) {
      respond(acceptChannelParam, "accept").catch(() => showFeedback("Could not accept the invitation."));
    } else if (declineChannelParam) {
      respond(declineChannelParam, "decline").catch(() => showFeedback("Could not decline the invitation."));
    }
  }, [acceptChannelParam, declineChannelParam]);

  useEffect(() => {
    const toggleSidebar = () => setIsSidebarOpen((prev) => !prev);
    const toggleInfo = () => setIsInfoOpen((prev) => !prev);
    const showList = () => setPhonePane("list");
    const selectChannel = (e: Event) => {
      const id = (e as CustomEvent<{ channelId?: string }>).detail?.channelId;
      if (!id) return;
      setSelectedChannelId(id);
      setSelectedDMId(null);
      setPhonePane("conversation");
    };
    window.addEventListener("toggle-chat-sidebar", toggleSidebar);
    window.addEventListener("toggle-chat-info", toggleInfo);
    window.addEventListener("chat-show-list", showList);
    window.addEventListener("select-chat-channel", selectChannel);
    return () => {
      window.removeEventListener("toggle-chat-sidebar", toggleSidebar);
      window.removeEventListener("toggle-chat-info", toggleInfo);
      window.removeEventListener("chat-show-list", showList);
      window.removeEventListener("select-chat-channel", selectChannel);
    };
  }, []);

  // With nothing selected, the workspace's #general is shown.
  const activeConversation = selectedChannelId || selectedDMId || (workspaceId ? generalChannelOf(workspaceId) : "");
  const showList = isWide ? isSidebarOpen : phonePane === "list";
  // The conversation isn't mounted behind the phone list, so it isn't marked as read there.
  const showConversation = isWide || phonePane === "conversation";

  return (
    <div className="flex w-full h-full min-h-0 overflow-hidden bg-white relative">
      {inviteFeedback && (
        <div role="status" aria-live="polite" className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 backdrop-blur-md text-white px-4 py-2 rounded-xl shadow-2xl text-[12.5px] font-bold flex items-center gap-2 border border-white/15 animate-in fade-in slide-in-from-top-2">
          <span>{inviteFeedback}</span>
        </div>
      )}

      {showList && (
        <ChatSidebar
          selectedChannelId={selectedDMId ? "" : activeConversation}
          onSelectChannel={(id) => {
            setSelectedChannelId(id);
            setSelectedDMId(null);
            setPhonePane("conversation");
          }}
          selectedDMId={selectedDMId}
          conversationVisible={showConversation}
          onSelectDM={(id) => {
            setSelectedDMId(id);
            if (id) {
              setSelectedChannelId("");
              setPhonePane("conversation");
            }
          }}
        />
      )}

      {!showConversation ? null : activeConversation ? (
        <>
          <ChatFeed
            key={`chat-feed-${activeConversation}-${refreshTrigger}`}
            channelId={activeConversation}
            refreshTrigger={refreshTrigger}
          />
          {isInfoOpen && (
            <ChatInfoPanel
              key={activeConversation}
              channelId={activeConversation}
              onClose={() => setIsInfoOpen(false)}
              onUpdate={() => setRefreshTrigger((prev) => prev + 1)}
            />
          )}
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center text-sm text-gray-400">Loading conversations…</div>
      )}
    </div>
  );
}
