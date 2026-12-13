"use client";

import { fetchPaginatedList } from "@/lib/paginatedList";
import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  FileText,
  Plus,
  Search,
  Trash2,
  Save,
  Check,
  Clock,
  Eye,
  Edit3,
  Copy,
  Bold,
  Italic,
  Code,
  Heading1,
  Heading2,
  List,
  ListOrdered,
  Quote,
  FolderOpen,
  ArrowLeft,
  AlertTriangle,
  History,
} from "lucide-react";
import { API_URL, NETWORK_ERROR_MESSAGE, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";
import ErrorState from "@/components/ErrorState";

interface DocumentItem {
  id: number;
  title: string;
  content: string | null;
  projectId?: number | null;
  authorId?: number | null;
  workspaceId?: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Unsaved edits are also kept in this browser until the server has them, so text survives a
 * lost connection, an ended session or a closed tab.
 */
type DocumentDraft = { title: string; content: string; baseUpdatedAt: string; savedAt: string };

const draftKey = (userId: number | null, docId: number) => `doc_draft_${userId ?? "anon"}_${docId}`;

function readDraft(userId: number | null, docId: number): DocumentDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(userId, docId));
    return raw ? (JSON.parse(raw) as DocumentDraft) : null;
  } catch {
    return null;
  }
}

function writeDraft(userId: number | null, docId: number, draft: DocumentDraft) {
  try {
    localStorage.setItem(draftKey(userId, docId), JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the server save still runs.
  }
}

function clearDraft(userId: number | null, docId: number) {
  try {
    localStorage.removeItem(draftKey(userId, docId));
  } catch {
    // ignore
  }
}

type SaveJob = { id: number; title: string; content: string };

export default function DocumentsView() {
  const { currentWorkspace } = useWorkspace();
  return <WorkspaceDocumentsView key={currentWorkspace?.id} />;
}

function WorkspaceDocumentsView() {
  const { currentWorkspace, can } = useWorkspace();
  const canCreate = can("documents:manage");
  const [currentUserId] = useState<number | null>(() => decodeToken(getAuthToken())?.sub ?? null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<DocumentItem | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // Someone else saved the open document after this editor loaded it.
  const [conflict, setConflict] = useState<{ docId: number; server: DocumentItem | null } | null>(null);
  // Edits from an earlier visit that never reached the server.
  const [draftOffer, setDraftOffer] = useState<({ docId: number } & DocumentDraft) | null>(null);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [isPreview, setIsPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  // On small screens either the list or the editor is shown.
  const [showListOnMobile, setShowListOnMobile] = useState(true);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // The edit waiting for the debounce, so it can be saved before switching documents.
  const pendingSaveRef = useRef<SaveJob | null>(null);
  // The server version each document was last loaded or saved at (sent as baseUpdatedAt).
  const versionsRef = useRef<Record<number, string>>({});
  // Saves run one at a time; the newest edit made meanwhile waits here.
  const savingRef = useRef(false);
  const queuedSaveRef = useRef<SaveJob | null>(null);

  // Authors can edit their own documents; documents:manage can edit any.
  const isAuthor = Boolean(selectedDoc && currentUserId !== null && selectedDoc.authorId === currentUserId);
  const canEdit = Boolean(selectedDoc && (canCreate || isAuthor));
  // Deleting is for the author, or documents:delete_any (Admins, Managers).
  const canDelete = Boolean(selectedDoc && (isAuthor || can("documents:delete_any")));

  const openDocument = useCallback((doc: DocumentItem | null) => {
    setSelectedDoc(doc);
    setTitle(doc?.title || "");
    setContent(doc?.content || "");
    setSaveStatus("saved");
    setConflict(null);
    if (!doc) {
      setDraftOffer(null);
      return;
    }
    versionsRef.current[doc.id] = doc.updatedAt;
    const draft = readDraft(currentUserId, doc.id);
    if (draft && (draft.title !== doc.title || draft.content !== (doc.content ?? ""))) {
      setDraftOffer({ docId: doc.id, ...draft });
    } else {
      if (draft) clearDraft(currentUserId, doc.id);
      setDraftOffer(null);
    }
  }, [currentUserId]);

  /** One PATCH; refused with 409 when someone else saved since our version. */
  const runSave = useCallback(async (job: SaveJob) => {
    try {
      const res = await fetch(`${API_URL}/documents/${job.id}`, {
        method: "PATCH",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: job.title.trim() || "Untitled Document",
          content: job.content,
          baseUpdatedAt: versionsRef.current[job.id],
        }),
      });
      if (res.status === 409) {
        const body = await res.json().catch(() => null);
        // Later edits of this document would conflict the same way.
        if (queuedSaveRef.current?.id === job.id) queuedSaveRef.current = null;
        setConflict({ docId: job.id, server: body?.document ?? null });
        setSaveStatus("error");
        return;
      }
      if (!res.ok) {
        setSaveStatus("error");
        toast.error(await readApiError(res, "The document could not be saved."));
        return;
      }
      const updated: DocumentItem = await res.json();
      versionsRef.current[updated.id] = updated.updatedAt;
      // The browser copy is only needed for edits the server doesn't have yet.
      const draft = readDraft(currentUserId, job.id);
      if (draft && draft.title === job.title && draft.content === job.content) clearDraft(currentUserId, job.id);
      setDocuments(prev => prev.map(d => (d.id === updated.id ? { ...d, ...updated } : d)));
      // Only refresh the open document if the user is still on it.
      setSelectedDoc(prev => (prev?.id === updated.id ? { ...prev, ...updated } : prev));
      setSaveStatus(prev => (prev === "saving" ? "saved" : prev));
    } catch (err) {
      console.error("Failed to save document:", err);
      setSaveStatus("error");
      toast.error("The document could not be saved. Your text is kept in this browser; check your connection.");
    }
  }, [currentUserId]);

  const saveDocument = useCallback(async (id: number, nextTitle: string, nextContent: string) => {
    if (savingRef.current) {
      queuedSaveRef.current = { id, title: nextTitle, content: nextContent };
      return;
    }
    savingRef.current = true;
    setIsSaving(true);
    let job: SaveJob | null = { id, title: nextTitle, content: nextContent };
    try {
      while (job) {
        setSaveStatus("saving");
        await runSave(job);
        job = queuedSaveRef.current;
        queuedSaveRef.current = null;
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [runSave]);

  /** Saves the debounced edit right away (before switching documents or leaving the page). */
  const flushPendingSave = useCallback(() => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = null;
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) void saveDocument(pending.id, pending.title, pending.content);
  }, [saveDocument]);

  const scheduleSave = (nextTitle: string, nextContent: string, delay = 1200) => {
    if (!selectedDoc || !canEdit) return;
    setSaveStatus("unsaved");
    writeDraft(currentUserId, selectedDoc.id, {
      title: nextTitle,
      content: nextContent,
      baseUpdatedAt: versionsRef.current[selectedDoc.id] ?? selectedDoc.updatedAt,
      savedAt: new Date().toISOString(),
    });
    // While a conflict is open, edits stay local until the user picks a version.
    if (conflict?.docId === selectedDoc.id) return;
    pendingSaveRef.current = { id: selectedDoc.id, title: nextTitle, content: nextContent };
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      const pending = pendingSaveRef.current;
      pendingSaveRef.current = null;
      saveTimeoutRef.current = null;
      if (pending) void saveDocument(pending.id, pending.title, pending.content);
    }, delay);
  };

  // Don't lose an edit that is still waiting to be saved when the page closes.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pendingSaveRef.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  const fetchDocuments = useCallback(async (signal?: AbortSignal) => {
    if (!currentWorkspace?.id) return;
    return fetchPaginatedList<DocumentItem>("/documents", "Documents could not be loaded.", signal)
      .then(async (data) => {
        if (signal?.aborted) return;
        setLoadError(null);
        setDocuments(data);
        openDocument(data[0] ?? null);
      })
      .catch((err) => {
        if (signal?.aborted) return;
        setLoadError(err instanceof Error && !(err instanceof TypeError) ? err.message : NETWORK_ERROR_MESSAGE);
      })
      .finally(() => {
        if (!signal?.aborted) setIsLoading(false);
      });
  }, [currentWorkspace?.id, openDocument]);

  // Reloads when the workspace changes (and saves anything pending first).
  useEffect(() => {
    flushPendingSave();
    const controller = new AbortController();
    void fetchDocuments(controller.signal);
    return () => controller.abort();
  }, [fetchDocuments, flushPendingSave]);

  const selectDocument = (doc: DocumentItem) => {
    if (doc.id !== selectedDoc?.id) {
      flushPendingSave();
      openDocument(doc);
    }
    setShowListOnMobile(false);
  };

  const handleCreateDocument = async () => {
    try {
      const res = await fetch(`${API_URL}/documents`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: "Untitled Document",
          content: "# Untitled Document\n\nStart writing your document here...",
        }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "Failed to create document"));
        return;
      }
      const created: DocumentItem = await res.json();
      flushPendingSave();
      setDocuments(prev => [created, ...prev]);
      openDocument(created);
      setShowListOnMobile(false);
      toast.success("New document created");
    } catch (err) {
      console.error("Failed to create document:", err);
      toast.error("Failed to create document");
    }
  };

  const handleSave = () => {
    if (!selectedDoc) return;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = null;
    pendingSaveRef.current = null;
    void saveDocument(selectedDoc.id, title, content);
  };

  /** Conflict: replace the editor's text with the version someone else saved. */
  const loadTheirVersion = () => {
    if (!conflict?.server) return;
    const server = conflict.server;
    clearDraft(currentUserId, server.id);
    setDocuments(prev => prev.map(d => (d.id === server.id ? { ...d, ...server } : d)));
    openDocument(server);
  };

  /** Conflict: save this editor's text over the other version. */
  const keepMyVersion = () => {
    if (!conflict || !selectedDoc) return;
    if (conflict.server) versionsRef.current[conflict.docId] = conflict.server.updatedAt;
    setConflict(null);
    void saveDocument(selectedDoc.id, title, content);
  };

  const restoreDraft = () => {
    if (!draftOffer || selectedDoc?.id !== draftOffer.docId) return;
    // Saved against the version the draft started from: newer edits by others show a conflict.
    versionsRef.current[draftOffer.docId] = draftOffer.baseUpdatedAt;
    setTitle(draftOffer.title);
    setContent(draftOffer.content);
    setDraftOffer(null);
    scheduleSave(draftOffer.title, draftOffer.content, 0);
  };

  const discardDraft = () => {
    if (!draftOffer) return;
    clearDraft(currentUserId, draftOffer.docId);
    setDraftOffer(null);
  };

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTitle(e.target.value);
    scheduleSave(e.target.value, content, 1200);
  };

  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
    scheduleSave(title, e.target.value, 1500);
  };

  const handleDeleteDocument = () => {
    if (!selectedDoc) return;
    const doc = selectedDoc;
    confirmDialog({
      title: "Delete Document",
      message: `Are you sure you want to permanently delete "${doc.title}"?`,
      confirmText: "Delete",
      variant: "danger",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/documents/${doc.id}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (!res.ok) {
            toast.error(await readApiError(res, "Failed to delete document"));
            return;
          }
          if (pendingSaveRef.current?.id === doc.id) {
            if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
            pendingSaveRef.current = null;
          }
          clearDraft(currentUserId, doc.id);
          const remaining = documents.filter(d => d.id !== doc.id);
          setDocuments(remaining);
          openDocument(remaining[0] ?? null);
          setShowListOnMobile(true);
          toast.info("Document deleted");
        } catch (err) {
          console.error("Failed to delete document:", err);
          toast.error("Failed to delete document");
        }
      },
    });
  };

  const handleInsertFormatting = (prefix: string, suffix: string = "") => {
    if (!editorRef.current) return;
    const textarea = editorRef.current;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const previous = textarea.value;
    const selected = previous.substring(start, end);
    const replacement = `${prefix}${selected || "text"}${suffix}`;
    const next = previous.substring(0, start) + replacement + previous.substring(end);
    setContent(next);
    scheduleSave(title, next, 1500);
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + prefix.length, start + prefix.length + (selected ? selected.length : 4));
    }, 50);
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      toast.success("Markdown copied to clipboard");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy to the clipboard");
    }
  };

  const filteredDocs = documents.filter(doc =>
    doc.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (doc.content && doc.content.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
  const charCount = content.length;

  return (
    <div className="flex w-full h-full min-h-0 overflow-hidden bg-white">
      {/* Left Sidebar: Document List */}
      <div className={`${selectedDoc && !showListOnMobile ? "hidden md:flex" : "flex"} w-full md:w-[280px] shrink-0 border-r border-gray-200/80 bg-[#FAFBFC] flex-col h-full overflow-hidden`}>
        {/* Header */}
        <div className="p-4 border-b border-gray-100 shrink-0">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-600">
                <FileText size={16} />
              </div>
              <h2 className="text-[14px] font-black tracking-tight text-gray-900">Documents</h2>
            </div>
            {canCreate && (
              <button
                onClick={handleCreateDocument}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[12px] font-bold shadow-2xs transition-all cursor-pointer"
                title="New Document"
              >
                <Plus size={13} strokeWidth={2.5} />
                <span>New</span>
              </button>
            )}
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
            <input
              type="text"
              placeholder="Search documents..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-gray-200/80 rounded-lg text-xs focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 shadow-2xs"
            />
          </div>
        </div>

        {/* Document items list */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
          {isLoading ? (
            <div className="p-4 text-center text-xs text-gray-400">Loading documents...</div>
          ) : loadError ? (
            <ErrorState message={loadError} onRetry={() => { setIsLoading(true); void fetchDocuments(); }} className="p-4" />
          ) : filteredDocs.length === 0 ? (
            <div className="p-6 text-center">
              <FolderOpen size={28} className="mx-auto text-gray-300 mb-2" />
              <p className="text-xs font-semibold text-gray-500">No documents found</p>
              {canCreate && <p className="text-[11px] text-gray-400 mt-1">Click &ldquo;+ New&rdquo; to start writing.</p>}
            </div>
          ) : (
            filteredDocs.map((doc) => {
              const isSelected = selectedDoc?.id === doc.id;
              const dateStr = doc.updatedAt
                ? new Date(doc.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })
                : "Recently";
              return (
                <button
                  key={doc.id}
                  onClick={() => selectDocument(doc)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl transition-all border flex items-start justify-between cursor-pointer ${
                    isSelected
                      ? "bg-white border-indigo-200 text-indigo-900 shadow-xs ring-1 ring-indigo-500/10"
                      : "border-transparent text-gray-700 hover:bg-gray-100/60"
                  }`}
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <div className="flex items-center gap-1.5">
                      <FileText size={14} className={isSelected ? "text-indigo-600 shrink-0" : "text-gray-400 shrink-0"} />
                      <span className="text-[13px] font-bold truncate block">{doc.title || "Untitled Document"}</span>
                    </div>
                    <p className="text-[11px] text-gray-400 truncate mt-0.5 line-clamp-1">
                      {doc.content ? doc.content.replace(/^#+\s*/g, '').slice(0, 45) : "Empty document"}
                    </p>
                  </div>
                  <span className="text-[10px] font-medium text-gray-600 shrink-0 mt-0.5">{dateStr}</span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Main Content: Document Editor */}
      <div className={`${!selectedDoc || showListOnMobile ? "hidden md:flex" : "flex"} flex-1 min-w-0 flex-col h-full overflow-hidden bg-white`}>
        {selectedDoc ? (
          <>
            {/* Top Toolbar */}
            <div className="px-4 sm:px-6 py-3 border-b border-gray-100 shrink-0 flex flex-wrap items-center justify-between gap-2 bg-white">
              {/* Document status info */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={() => setShowListOnMobile(true)}
                  className="md:hidden p-1 -ml-1 rounded-lg text-gray-500 hover:bg-gray-100"
                  aria-label="Back to documents"
                >
                  <ArrowLeft size={16} />
                </button>
                <span className="hidden sm:flex items-center gap-1.5 text-xs font-semibold text-gray-500">
                  <Clock size={13} className="text-gray-400" />
                  <span>
                    Updated{" "}
                    {selectedDoc.updatedAt
                      ? new Date(selectedDoc.updatedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
                      : "just now"}
                  </span>
                </span>
                <span className="hidden sm:inline text-gray-200">•</span>
                <span className="text-xs font-semibold text-gray-500">
                  {wordCount} words, {charCount} chars
                </span>
                <span className="text-gray-200">•</span>
                <span className="text-xs font-semibold">
                  {canEdit ? (
                    <>
                      {saveStatus === "saving" && <span className="text-amber-500 flex items-center gap-1">Saving...</span>}
                      {saveStatus === "saved" && <span className="text-emerald-700 flex items-center gap-1"><Check size={12} /> Saved</span>}
                      {saveStatus === "unsaved" && <span className="text-gray-400">Unsaved changes</span>}
                      {saveStatus === "error" && <span className="text-rose-600">Not saved — try again</span>}
                    </>
                  ) : (
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                      Read-Only
                    </span>
                  )}
                </span>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsPreview(!isPreview)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer border ${
                    isPreview
                      ? "bg-indigo-50 border-indigo-200 text-indigo-600"
                      : "bg-white border-gray-200 text-gray-700 hover:bg-gray-50"
                  }`}
                  title="Toggle Preview / Edit"
                >
                  {isPreview ? <Edit3 size={13} /> : <Eye size={13} />}
                  <span>{isPreview ? "Edit Mode" : "Preview"}</span>
                </button>

                <button
                  onClick={handleCopyMarkdown}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 text-xs font-bold transition-colors cursor-pointer"
                  title="Copy Raw Markdown"
                >
                  {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>

                {canEdit && (
                  <>
                    <button
                      onClick={handleSave}
                      disabled={isSaving}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors shadow-2xs cursor-pointer disabled:opacity-50"
                    >
                      <Save size={13} />
                      <span>{isSaving ? "Saving..." : "Save"}</span>
                    </button>

                  </>
                )}
                {canDelete && (
                  <button
                    onClick={handleDeleteDocument}
                    className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                    title="Delete Document"
                    aria-label="Delete document"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </div>

            {conflict?.docId === selectedDoc.id && (
              <div role="alert" className="px-4 sm:px-6 py-3 border-b border-amber-200 bg-amber-50 flex flex-wrap items-center gap-3 shrink-0">
                <AlertTriangle size={16} className="text-amber-600 shrink-0" />
                <p className="flex-1 min-w-[200px] text-xs font-semibold text-amber-900">
                  Someone else saved this document while you were editing. Your changes aren&apos;t saved yet.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button onClick={handleCopyMarkdown} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">
                    Copy my text
                  </button>
                  {conflict.server && (
                    <button onClick={loadTheirVersion} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">
                      Load their version
                    </button>
                  )}
                  <button onClick={keepMyVersion} className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700">
                    Save mine over it
                  </button>
                </div>
              </div>
            )}

            {draftOffer?.docId === selectedDoc.id && canEdit && (
              <div className="px-4 sm:px-6 py-3 border-b border-indigo-200 bg-indigo-50 flex flex-wrap items-center gap-3 shrink-0">
                <History size={16} className="text-indigo-600 shrink-0" />
                <p className="flex-1 min-w-[200px] text-xs font-semibold text-indigo-900">
                  You have unsaved changes from{" "}
                  {new Date(draftOffer.savedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{" "}
                  in this browser.
                </p>
                <div className="flex gap-2">
                  <button onClick={discardDraft} className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100">
                    Discard
                  </button>
                  <button onClick={restoreDraft} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700">
                    Restore my changes
                  </button>
                </div>
              </div>
            )}

            {/* Markdown Formatting Bar (when not previewing) */}
            {canEdit && !isPreview && (
              <div className="px-6 py-2 border-b border-gray-100 flex items-center gap-1 bg-gray-50/50 shrink-0">
                <button
                  onClick={() => handleInsertFormatting("**", "**")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Bold"
                >
                  <Bold size={14} />
                </button>
                <button
                  onClick={() => handleInsertFormatting("*", "*")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Italic"
                >
                  <Italic size={14} />
                </button>
                <button
                  onClick={() => handleInsertFormatting("`", "`")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Inline Code"
                >
                  <Code size={14} />
                </button>
                <div className="h-4 w-[1px] bg-gray-200 mx-1" />
                <button
                  onClick={() => handleInsertFormatting("# ")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Heading 1"
                >
                  <Heading1 size={14} />
                </button>
                <button
                  onClick={() => handleInsertFormatting("## ")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Heading 2"
                >
                  <Heading2 size={14} />
                </button>
                <div className="h-4 w-[1px] bg-gray-200 mx-1" />
                <button
                  onClick={() => handleInsertFormatting("- ")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Bullet List"
                >
                  <List size={14} />
                </button>
                <button
                  onClick={() => handleInsertFormatting("1. ")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Numbered List"
                >
                  <ListOrdered size={14} />
                </button>
                <button
                  onClick={() => handleInsertFormatting("> ")}
                  className="p-1.5 rounded text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 transition-colors"
                  title="Blockquote"
                >
                  <Quote size={14} />
                </button>
              </div>
            )}

            {/* Document Body Area */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-8 max-w-4xl mx-auto w-full">
              {/* Document Title Input */}
              <input
                type="text"
                value={title}
                onChange={handleTitleChange}
                readOnly={!canEdit}
                maxLength={255}
                placeholder="Untitled Document"
                aria-label="Document title"
                className={`w-full text-2xl sm:text-3xl font-black text-gray-900 border-none outline-none tracking-tight mb-6 bg-transparent placeholder-gray-300 ${!canEdit ? 'cursor-default' : ''}`}
              />

              {/* Editor or Preview */}
              {isPreview ? (
                <div className="prose prose-indigo max-w-none text-gray-800 leading-relaxed space-y-4">
                  {content.split("\n").map((line, idx) => {
                    if (line.startsWith("# ")) {
                      return <h1 key={idx} className="text-2xl font-black text-gray-900 mt-6 mb-3">{line.replace(/^#\s*/, "")}</h1>;
                    }
                    if (line.startsWith("## ")) {
                      return <h2 key={idx} className="text-xl font-bold text-gray-900 mt-5 mb-2">{line.replace(/^##\s*/, "")}</h2>;
                    }
                    if (line.startsWith("### ")) {
                      return <h3 key={idx} className="text-lg font-bold text-gray-900 mt-4 mb-2">{line.replace(/^###\s*/, "")}</h3>;
                    }
                    if (/^\d+\.\s/.test(line)) {
                      return (
                        <li key={idx} className="ml-4 list-decimal text-gray-700">
                          {line.replace(/^\d+\.\s*/, "")}
                        </li>
                      );
                    }
                    if (line.startsWith("- ") || line.startsWith("* ")) {
                      return (
                        <li key={idx} className="ml-4 list-disc text-gray-700">
                          {line.replace(/^[-*]\s*/, "")}
                        </li>
                      );
                    }
                    if (line.startsWith("> ")) {
                      return (
                        <blockquote key={idx} className="border-l-4 border-indigo-400 pl-4 py-1 italic text-gray-600 bg-gray-50 rounded-r">
                          {line.replace(/^>\s*/, "")}
                        </blockquote>
                      );
                    }
                    if (line.trim() === "") {
                      return <div key={idx} className="h-3" />;
                    }
                    return <p key={idx} className="text-gray-700 leading-relaxed">{line}</p>;
                  })}
                </div>
              ) : (
                <textarea
                  ref={editorRef}
                  value={content}
                  onChange={handleContentChange}
                  readOnly={!canEdit}
                  placeholder="Write your document content here in Markdown format..."
                  aria-label="Document content"
                  rows={25}
                  className={`w-full font-mono text-[14px] leading-relaxed text-gray-800 border-none outline-none resize-none bg-transparent placeholder-gray-300 ${!canEdit ? 'cursor-default' : ''}`}
                />
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 mb-4 shadow-xs">
              <FileText size={32} />
            </div>
            <h3 className="text-xl font-black text-gray-900 tracking-tight mb-2">No Document Selected</h3>
            <p className="text-sm text-gray-500 max-w-sm mb-6">
              Create product specs, RFCs, architectural decisions, and notes for your workspace team.
            </p>
            {canCreate && (
              <button
                onClick={handleCreateDocument}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 transition-all cursor-pointer"
              >
                <Plus size={16} strokeWidth={2.5} />
                Create Document
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
