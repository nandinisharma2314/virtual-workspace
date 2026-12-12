"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Avatar from "@/components/Avatar";
import { Search, Upload, FileImage, FileText, File as FileIcon, Archive, Loader2, Trash2 } from "lucide-react";
import { API_URL, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { fetchPaginatedList } from "@/lib/paginatedList";
import { FileRecord, formatFileSize, openFile, uploadFile } from "@/lib/files";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { toast, confirmDialog } from "@/lib/toast";

const fileIcon = (name: string, type: string | null) => {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const t = `${ext} ${(type || "").toLowerCase()}`;
  if (/jpe?g|png|gif|webp|svg|image/.test(t)) return <FileImage className="text-blue-500" size={18} />;
  if (/pdf/.test(t)) return <FileText className="text-rose-500" size={18} />;
  if (/docx?|txt|word|text/.test(t)) return <FileText className="text-blue-600" size={18} />;
  if (/zip|rar|tar|gz|7z|archive/.test(t)) return <Archive className="text-gray-500" size={18} />;
  return <FileIcon className="text-gray-400" size={18} />;
};

export default function ProjectFiles({ projectId }: { projectId?: number }) {
  return <ProjectFileList key={projectId} projectId={projectId} />;
}

function ProjectFileList({ projectId }: { projectId?: number }) {
  const { can } = useWorkspace();
  const canManageFiles = can("files:manage");
  const [currentUserId] = useState<number | null>(() => decodeToken(getAuthToken())?.sub ?? null);
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchFiles = useCallback(async (signal?: AbortSignal) => {
    if (!projectId) return;
    return fetchPaginatedList<FileRecord>(
        `/files?projectId=${projectId}`, "Files could not be loaded", signal,
      )
      .then(async (data) => {
        if (!signal?.aborted) setFiles(data);
      })
      .catch((err) => {
        if (!signal?.aborted) toast.error(err instanceof Error ? err.message : "Files could not be loaded");
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, [projectId]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchFiles(controller.signal);
    return () => controller.abort();
  }, [fetchFiles]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    e.target.value = "";
    if (!selectedFile || !projectId) return;

    setIsUploading(true);
    try {
      await uploadFile(selectedFile, { projectId });
      toast.success("File uploaded");
      await fetchFiles();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setIsUploading(false);
    }
  };

  const handleOpen = async (file: FileRecord) => {
    const failure = await openFile(file.id);
    if (failure) toast.error(failure);
  };

  const handleDelete = (file: FileRecord) => {
    confirmDialog({
      title: "Delete file",
      message: `"${file.name}" will be permanently deleted.`,
      variant: "danger",
      confirmText: "Delete",
      onConfirm: async () => {
        const res = await fetch(`${API_URL}/files/${file.id}`, { method: "DELETE", headers: getAuthHeaders() });
        if (!res.ok) {
          toast.error(await readApiError(res, "The file could not be deleted"));
          return;
        }
        setFiles((prev) => prev.filter((f) => f.id !== file.id));
        toast.success("File deleted");
      },
    });
  };

  const filteredFiles = files.filter((f) => !searchQuery || f.name.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFBFC] select-none w-full">
      <input type="file" ref={fileInputRef} onChange={handleUploadFile} className="hidden" />

      <div className="h-12 border-b border-gray-100 px-5 bg-white flex items-center justify-between gap-3 shrink-0">
        <div className="relative flex items-center w-64 max-w-[60%]">
          <Search size={14} className="absolute left-3 text-gray-400 pointer-events-none" strokeWidth={2.2} />
          <input
            type="text"
            placeholder="Search files..."
            aria-label="Search files"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-8 w-full rounded-xl border border-gray-200/80 bg-white pl-9 pr-4 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:border-gray-300 shadow-2xs transition-all font-medium"
          />
        </div>
        {canManageFiles && (
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white px-3 py-1.5 text-[11.5px] font-bold shadow-sm transition-all disabled:opacity-50 cursor-pointer"
          >
            {isUploading ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>Uploading...</span>
              </>
            ) : (
              <>
                <Upload size={14} strokeWidth={2.3} />
                <span>Upload</span>
              </>
            )}
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 p-3 sm:p-5 overflow-y-auto">
        <div className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-x-auto">
          <table className="w-full min-w-[600px] text-left border-collapse">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50/50">
                <th className="py-3 px-5 text-[12.5px] font-bold text-gray-500 w-1/2">Name</th>
                <th className="py-3 px-5 text-[12.5px] font-bold text-gray-500">Uploaded by</th>
                <th className="py-3 px-5 text-[12.5px] font-bold text-gray-500">Size</th>
                <th className="py-3 px-5 text-[12.5px] font-bold text-gray-500">Uploaded</th>
                <th className="py-3 px-5 w-10"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-gray-400 text-[13px]">Loading files…</td>
                </tr>
              ) : filteredFiles.length > 0 ? (
                filteredFiles.map((file) => {
                  const canDelete = canManageFiles || (currentUserId !== null && file.uploadedById === currentUserId);
                  return (
                    <tr
                      key={file.id}
                      className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors group"
                    >
                      <td className="py-3 px-5">
                        <button type="button" onClick={() => handleOpen(file)} title="Open file" aria-label={`Open ${file.name}`} className="flex items-center gap-3 text-left">
                          {fileIcon(file.name, file.type)}
                          <span className="text-[13px] font-bold text-gray-900 break-all">{file.name}</span>
                        </button>
                      </td>
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-2">
                          <Avatar name={file.uploaderName || "Former member"} avatar={file.uploaderAvatar ?? undefined} size={22} />
                          <span className="text-[12.5px] font-semibold text-gray-700">{file.uploaderName || "Former member"}</span>
                        </div>
                      </td>
                      <td className="py-3 px-5">
                        <span className="text-[12.5px] font-semibold text-gray-500">{formatFileSize(file.size)}</span>
                      </td>
                      <td className="py-3 px-5">
                        <span className="text-[12.5px] font-semibold text-gray-600">{new Date(file.createdAt).toLocaleDateString()}</span>
                      </td>
                      <td className="py-3 px-5 text-right">
                        {canDelete && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(file);
                            }}
                            className="text-gray-400 hover:text-rose-600 p-1 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                            aria-label={`Delete ${file.name}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-gray-400 text-[13px]">
                    {files.length === 0 ? "No files in this project yet." : "No files match your search."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
