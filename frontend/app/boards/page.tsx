"use client";

import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import type { BoardRecord } from "@/lib/boardTypes";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import RoadmapBoard from "@/components/RoadmapBoard";
import EmptyBoardState from "@/components/boards/EmptyBoardState";
import ErrorState from "@/components/ErrorState";
import CreateBoardModal from "@/components/boards/CreateBoardModal";
import { Plus, ChevronDown, Check, Sparkles, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { API_URL, NETWORK_ERROR_MESSAGE, getAuthHeaders, readApiError } from "@/lib/apis";
import { openSocket } from "@/lib/socket";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast } from "@/lib/toast";
import { createBoardFromTemplate, useTemplates } from "@/lib/useTemplates";

function BoardsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentWorkspace, can } = useWorkspace();
  const workspaceId = currentWorkspace?.id;
  const canCreateBoard = can("boards:create");
  const templates = useTemplates();
  const templateParam = searchParams.get("template");
  const offeredTemplate = templateParam ? templates.find((t) => t.id === templateParam) ?? null : null;
  const [isCreatingFromTemplate, setIsCreatingFromTemplate] = useState(false);

  const [isCreateBoardModalOpen, setIsCreateBoardModalOpen] = useState(false);
  const boardDropdownTrigger = useRef<HTMLButtonElement>(null);
  const [loadedWorkspace, setLoadedWorkspace] = useState<number | null>(null);
  const [loadedBoards, setBoards] = useState<BoardRecord[]>([]);
  const [loadedBoard, setActiveBoard] = useState<BoardRecord | null>(null);
  const sameWorkspace = loadedWorkspace === workspaceId;
  const boards = sameWorkspace ? loadedBoards : [];
  const activeBoard = sameWorkspace ? loadedBoard : null;
  const [isBoardDropdownOpen, setIsBoardDropdownOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const boardIdParam = searchParams.get("id");

  const boardRequest = useRef<AbortController | null>(null);
  const loadBoards = useCallback(async (quiet = false) => {
    if (!workspaceId) return;
    boardRequest.current?.abort();
    const request = new AbortController();
    boardRequest.current = request;
    const { signal } = request;
    const options = { headers: getAuthHeaders(), signal };
    try {
      const res = await fetch(`${API_URL}/boards`, options);
      if (!res.ok) {
        const error = await readApiError(res, "Boards could not be loaded.");
        if (signal.aborted) return;
        if (res.status === 401 || res.status === 403) {
          setBoards([]);
          setActiveBoard(null);
          setLoadError(error);
        } else if (!quiet) {
          setLoadError(error);
        }
        return;
      }
      const data = await res.json();
      if (signal.aborted) return;
      const list: BoardRecord[] = Array.isArray(data) ? data : [];
      setLoadedWorkspace(workspaceId);
      setBoards(list);
      setLoadError(null);

      const target = list.find((board) => String(board.id) === boardIdParam) || list[0];
      setActiveBoard((current) => current?.id === target?.id ? current : null);
      if (!target) return;
      const detail = await fetch(`${API_URL}/boards/${target.id}`, options);
      const inaccessible = [401, 403, 404].includes(detail.status);
      const board = detail.ok ? await detail.json() : inaccessible ? null : target;
      if (!signal.aborted) {
        setActiveBoard(board);
        if (inaccessible) setBoards((items) => items.filter(({ id }) => id !== target.id));
      }
    } catch (error) {
      if (signal.aborted) return;
      console.error("Failed to load boards:", error);
      if (!quiet) setLoadError(NETWORK_ERROR_MESSAGE);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [workspaceId, boardIdParam]);

  useEffect(() => {
    const initialRead = setTimeout(() => void loadBoards(), 0);
    return () => {
      clearTimeout(initialRead);
      boardRequest.current?.abort();
    };
  }, [loadBoards]);

  // Live board: changes by teammates (cards, columns, the board itself) reload it in place.
  useEffect(() => {
    if (!workspaceId) return;
    const socket = openSocket();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reloadSoon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => loadBoards(true), 400);
    };
    let hasConnected = false;
    socket.on("connect", () => {
      if (hasConnected) reloadSoon();
      hasConnected = true;
    });
    socket.on("task_changed", (e: { workspaceId: number }) => {
      if (e.workspaceId === workspaceId) reloadSoon();
    });
    socket.on("board_changed", (e: { workspaceId: number }) => {
      // Board names and the board list can change too, so the list is reloaded.
      if (e.workspaceId === workspaceId) reloadSoon();
    });
    return () => {
      if (timer) clearTimeout(timer);
      socket.disconnect();
    };
  }, [workspaceId, loadBoards]);

  const handleCreateFromTemplate = async () => {
    if (!offeredTemplate || isCreatingFromTemplate) return;
    setIsCreatingFromTemplate(true);
    try {
      const boardId = await createBoardFromTemplate(offeredTemplate);
      toast.success(`Board created from "${offeredTemplate.name}"`);
      router.replace(`/boards?id=${boardId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The board could not be created");
    } finally {
      setIsCreatingFromTemplate(false);
    }
  };

  const handleSelectBoard = async (boardItem: BoardRecord) => {
    setIsBoardDropdownOpen(false);
    router.push(`/boards?id=${boardItem.id}`);
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFBFC]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        <Topbar />

        <main aria-label="Boards" data-board-page className="flex-1 min-h-0 overflow-hidden flex flex-col p-4 bg-[#FAFBFC]">
          {/* Top Board Bar */}
          <div className="flex items-center justify-between gap-3 mb-3 shrink-0">
            <div className="relative min-w-0">
              <button
                ref={boardDropdownTrigger}
                onClick={() => setIsBoardDropdownOpen(!isBoardDropdownOpen)}
                aria-label={`Select board. Current board: ${activeBoard?.title || (loadError ? "Boards unavailable" : loading ? "Loading boards" : "No boards")}`}
                aria-expanded={isBoardDropdownOpen}
                aria-controls="workspace-board-options"
                className="flex max-w-[60vw] sm:max-w-md items-center gap-2 px-3 py-1.5 bg-white border border-gray-200/80 rounded-xl shadow-xs hover:bg-gray-50 transition"
                title={activeBoard?.title}
              >
                <div
                  className={`w-3.5 h-3.5 shrink-0 rounded-md bg-gradient-to-tr ${
                    activeBoard?.bgGradient || "from-indigo-600 to-purple-600"
                  }`}
                />
                <span className="truncate text-xs font-black text-gray-800">
                  {activeBoard?.title || (loadError ? "Boards unavailable" : loading ? "Loading boards…" : "No boards yet")}
                </span>
                <ChevronDown size={14} className="shrink-0 text-gray-400" />
              </button>

              {isBoardDropdownOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsBoardDropdownOpen(false)} />
                  <div
                    id="workspace-board-options"
                    role="group"
                    aria-label="Workspace boards"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setIsBoardDropdownOpen(false);
                        boardDropdownTrigger.current?.focus();
                      }
                    }}
                    className="absolute left-0 top-full mt-1.5 w-60 bg-white border border-gray-100 rounded-2xl shadow-xl z-50 p-2 space-y-1"
                  >
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 px-2 py-1">
                      Workspace Boards
                    </div>

                    {boards.map((b) => (
                      <button
                        key={b.id}
                        onClick={() => handleSelectBoard(b)}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-bold transition text-left ${
                          activeBoard?.id === b.id
                            ? "bg-indigo-50 text-indigo-700"
                            : "hover:bg-gray-50 text-gray-700"
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <div className={`w-3 h-3 rounded-md bg-gradient-to-tr ${b.bgGradient || "from-indigo-600 to-purple-600"}`} />
                          <span className="truncate">{b.title}</span>
                        </div>
                        {activeBoard?.id === b.id && <Check size={14} className="text-indigo-600 shrink-0" />}
                      </button>
                    ))}

                    {canCreateBoard && (
                      <div className="pt-1 border-t border-gray-100">
                        <button
                          onClick={() => {
                            setIsBoardDropdownOpen(false);
                            setIsCreateBoardModalOpen(true);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-bold text-indigo-600 hover:bg-indigo-50/70 rounded-xl transition"
                        >
                          <Plus size={14} /> Create Board
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {canCreateBoard && (
              <button
                onClick={() => setIsCreateBoardModalOpen(true)}
                className="flex shrink-0 items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
              >
                <Plus size={14} /> New Board
              </button>
            )}
          </div>

          {offeredTemplate && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 shrink-0">
              <span className="flex items-center gap-2 text-[13px] font-semibold text-indigo-900">
                <Sparkles size={15} className="text-indigo-600" />
                Create a new board from the &ldquo;{offeredTemplate.name}&rdquo; template?
              </span>
              <span className="flex items-center gap-2">
                {canCreateBoard ? (
                  <button
                    onClick={handleCreateFromTemplate}
                    disabled={isCreatingFromTemplate}
                    className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {isCreatingFromTemplate ? "Creating..." : "Create board"}
                  </button>
                ) : (
                  <span className="text-xs text-indigo-700">Ask a workspace admin to create boards.</span>
                )}
                <button
                  onClick={() => router.replace(boardIdParam ? `/boards?id=${boardIdParam}` : "/boards")}
                  className="rounded-lg p-1 text-indigo-500 hover:bg-indigo-100"
                  aria-label="Dismiss"
                >
                  <X size={15} />
                </button>
              </span>
            </div>
          )}

          {/* Main Board Container */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {loadError && !activeBoard ? (
              <ErrorState message={loadError} onRetry={() => loadBoards()} className="flex-1 rounded-2xl border border-gray-200/80 bg-white" />
            ) : boards.length === 0 && !loading && !activeBoard ? (
              <EmptyBoardState onCreateBoard={canCreateBoard ? () => setIsCreateBoardModalOpen(true) : undefined} />
            ) : (
              <RoadmapBoard
                board={activeBoard}
                boardTitle={activeBoard?.title || "Kanban Board"}
                bgGradient={activeBoard?.bgGradient || "from-indigo-600 to-purple-600"}
                onBoardUpdated={() => loadBoards(true)}
              />
            )}
          </div>
        </main>
      </div>

      <CreateBoardModal
        isOpen={isCreateBoardModalOpen}
        onClose={() => setIsCreateBoardModalOpen(false)}
        defaultWorkspace={currentWorkspace?.name || "Workspace"}
      />
    </div>
  );
}

export default function BoardsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-screen items-center justify-center bg-[#FAFBFC]">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
        </div>
      }
    >
      <BoardsPageContent />
    </Suspense>
  );
}
