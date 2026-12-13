"use client";

import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import {
  Search,
  Filter,
  ChevronDown,
  Grid,
  List as ListIcon,
  FileText,
  ArrowUpRight,
  Check,
  Upload,
  Trash2,
  Download,
  Loader2,
  HardDrive
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { API_URL, NETWORK_ERROR_MESSAGE, decodeToken, getAuthHeaders, getAuthToken, readApiError } from "@/lib/apis";
import { fetchPaginatedList } from "@/lib/paginatedList";
import { FileRecord, formatFileSize, openFile, uploadFile } from "@/lib/files";
import { toast, confirmDialog } from "@/lib/toast";
import { useWorkspace } from "@/lib/WorkspaceContext";
import ErrorState from "./ErrorState";

// Custom Dropdown Component
function Dropdown({
  label,
  options,
  value,
  onChange,
  icon: Icon,
  align = "left"
}: {
  label: string,
  options: { label: string, value: string }[],
  value: string,
  onChange: (v: string) => void,
  icon?: typeof FileText,
  align?: "left" | "right"
}) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const selectedLabel = options.find(o => o.value === value)?.label;

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-4 py-2.5 bg-white border border-gray-200/80 rounded-xl text-[13px] font-semibold text-gray-600 hover:bg-gray-50 hover:border-gray-300 shadow-sm transition-all"
      >
        {Icon && <Icon size={14} className="text-gray-400" />}
        {selectedLabel ? <span className="text-gray-900">{selectedLabel}</span> : label}
        <ChevronDown size={14} className={`text-gray-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 5 }}
            transition={{ duration: 0.15 }}
            className={`absolute top-full mt-2 ${align === "right" ? "right-0" : "left-0"} min-w-[160px] bg-white border border-gray-200 shadow-lg rounded-xl z-50 py-1.5 overflow-hidden`}
          >
            <button
              onClick={() => { onChange(''); setIsOpen(false) }}
              className={`w-full text-left px-4 py-2 text-[13px] flex items-center justify-between hover:bg-gray-50 transition-colors ${value === '' ? 'font-bold text-purple-600' : 'text-gray-600'}`}
            >
              None
              {value === '' && <Check size={14} className="text-purple-600" />}
            </button>
            <div className="h-px w-full bg-gray-100 my-1"></div>
            {options.map(o => (
              <button
                key={o.value}
                onClick={() => { onChange(o.value); setIsOpen(false) }}
                className={`w-full text-left px-4 py-2 text-[13px] flex items-center justify-between hover:bg-gray-50 transition-colors ${value === o.value ? 'font-bold text-purple-600 bg-purple-50/50' : 'text-gray-600'}`}
              >
                {o.label}
                {value === o.value && <Check size={14} className="text-purple-600" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// Helper to determine file category, extension label, and thumbnail color
function getCategoryAndExt(name: string, mimeOrExt?: string | null) {
  const nameExt = name?.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  const typeLower = (mimeOrExt || '').toLowerCase();

  if (typeLower === 'pdf' || nameExt === 'pdf' || typeLower.includes('pdf')) {
    return { category: 'PDF', ext: 'PDF', bg: 'bg-gradient-to-br from-rose-50 to-rose-100/50', color: 'text-rose-500' };
  }
  if (['zip', 'rar', 'tar', 'gz', '7z'].includes(nameExt) || typeLower.includes('zip') || typeLower.includes('archive') || typeLower.includes('compressed')) {
    return { category: 'Archive', ext: nameExt ? nameExt.toUpperCase() : 'ZIP', bg: 'bg-gradient-to-br from-emerald-50 to-emerald-100/50', color: 'text-emerald-500' };
  }
  if (nameExt === 'fig' || typeLower === 'figma' || typeLower.includes('fig')) {
    return { category: 'Figma', ext: 'FIG', bg: 'bg-gradient-to-br from-fuchsia-50 to-fuchsia-100/50', color: 'text-fuchsia-500' };
  }
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(nameExt) || typeLower.startsWith('image/')) {
    const ext = (nameExt || typeLower.split('/')[1] || 'IMG').toUpperCase();
    return { category: 'Image', ext: ext.length > 4 ? ext.substring(0, 3) : ext, bg: 'bg-gradient-to-br from-blue-50 to-blue-100/50', color: 'text-blue-500' };
  }
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(nameExt) || typeLower.startsWith('audio/')) {
    return { category: 'Audio', ext: (nameExt || 'AUD').toUpperCase(), bg: 'bg-gradient-to-br from-violet-50 to-violet-100/50', color: 'text-violet-500' };
  }
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'md'].includes(nameExt) || typeLower.includes('word') || typeLower.includes('document') || typeLower.includes('text')) {
    return { category: 'Document', ext: (nameExt || 'DOC').toUpperCase(), bg: 'bg-gradient-to-br from-indigo-50 to-indigo-100/50', color: 'text-indigo-500' };
  }
  return {
    category: nameExt ? nameExt.toUpperCase() : "Document",
    ext: (nameExt ? nameExt.substring(0, 3).toUpperCase() : "DOC"),
    bg: 'bg-gradient-to-br from-gray-50 to-gray-100/50', color: 'text-gray-500'
  };
}

type DisplayFile = {
  id: number;
  name: string;
  type: string;
  category: string;
  uploadedById?: number | null;
  uploaderName?: string | null;
  size: string;
  sizeValue: number;
  date: string;
  timestamp: number;
  thumbnail: string;
  icon: React.ReactNode;
};

export default function FilesView() {
  const { currentWorkspace } = useWorkspace();
  return <WorkspaceFilesView key={currentWorkspace?.id} />;
}

function WorkspaceFilesView() {
  const { currentWorkspace, can } = useWorkspace();
  const canManageFiles = can("files:manage");
  const [currentUserId] = useState<number | null>(() => decodeToken(getAuthToken())?.sub ?? null);

  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState("");
  const [filterModified, setFilterModified] = useState("");
  const [sortBy, setSortBy] = useState("recent");

  const [files, setFiles] = useState<DisplayFile[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchFiles = useCallback(async (signal?: AbortSignal) => {
    if (!currentWorkspace?.id) return;
    return fetchPaginatedList<FileRecord>("/files", "Files could not be loaded.", signal)
      .then(async (data) => {
        if (signal?.aborted) return;
        const now = new Date();
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        const mappedFiles = data.map((f) => {
          const { category, ext, bg, color } = getCategoryAndExt(f.name, f.type);
          const created = new Date(f.createdAt);
          return {
            id: f.id,
            name: f.name,
            type: category,
            category,
            uploadedById: f.uploadedById,
            uploaderName: f.uploaderName,
            size: formatFileSize(f.size),
            sizeValue: Number(f.size) || 0,
            date:
              created.toDateString() === now.toDateString()
                ? "Today"
                : created.toDateString() === yesterday.toDateString()
                  ? "Yesterday"
                  : created.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }),
            timestamp: created.getTime(),
            thumbnail: bg,
            icon: (
              <div className={`flex flex-col items-center ${color}`}>
                <FileText size={44} strokeWidth={1.2} />
                <span className="font-bold text-[10px] tracking-widest mt-1 uppercase">{ext}</span>
              </div>
            ),
          };
        });
        setFiles(mappedFiles);
        setLoadError(null);
      })
      .catch((err) => {
        if (signal?.aborted) return;
        setLoadError(err instanceof Error && !(err instanceof TypeError) ? err.message : NETWORK_ERROR_MESSAGE);
      });
  }, [currentWorkspace?.id]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchFiles(controller.signal);
    return () => controller.abort();
  }, [fetchFiles]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    e.target.value = "";
    if (!selectedFile) return;

    setIsUploading(true);
    try {
      await uploadFile(selectedFile);
      toast.success("File uploaded");
      await fetchFiles();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileClick = async (file: { id: number }) => {
    const failure = await openFile(file.id);
    if (failure) toast.error(failure);
  };

  // Uploaders delete their own files; files:delete_any (Admins, Managers) covers everyone's.
  const canDeleteFile = (file: { uploadedById?: number | null }) =>
    can("files:delete_any") || (currentUserId !== null && file.uploadedById === currentUserId);

  const handleDeleteFile = (e: React.MouseEvent, fileId: number) => {
    e.stopPropagation();
    confirmDialog({
      title: "Delete this file?",
      message: "The file will be permanently removed from storage.",
      variant: "danger",
      confirmText: "Delete File",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/files/${fileId}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
          });
          if (res.ok) {
            setFiles(prev => prev.filter(f => f.id !== fileId));
            toast.success("File deleted");
          } else {
            toast.error(await readApiError(res, "Failed to delete file."));
          }
        } catch (err) {
          console.error("Delete error:", err);
          toast.error("Error deleting file.");
        }
      }
    });
  };

  const typeOptions = [
    { label: "Figma", value: "Figma" },
    { label: "PDF", value: "PDF" },
    { label: "Image", value: "Image" },
    { label: "Audio", value: "Audio" },
    { label: "Document", value: "Document" },
    { label: "Archive", value: "Archive" }
  ];

  const modifiedOptions = [
    { label: "Today", value: "today" },
    { label: "Yesterday", value: "yesterday" },
    { label: "This Month", value: "month" }
  ];

  const sortOptions = [
    { label: "Recent", value: "recent" },
    { label: "Name (A-Z)", value: "name" },
    { label: "Size (Largest)", value: "size-desc" },
    { label: "Size (Smallest)", value: "size-asc" }
  ];

  const filteredAndSortedFiles = useMemo(() => {
    let result = [...files];

    // Search Filter
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(file => file.name.toLowerCase().includes(q));
    }

    // Type Filter
    if (filterType) {
      result = result.filter(file => file.category === filterType);
    }

    // Modified Date Filter
    if (filterModified) {
      result = result.filter(file => {
        const fileDate = new Date(file.timestamp);
        const nowDate = new Date();

        if (filterModified === 'today') {
          return fileDate.getDate() === nowDate.getDate() && 
                 fileDate.getMonth() === nowDate.getMonth() && 
                 fileDate.getFullYear() === nowDate.getFullYear();
        }
        if (filterModified === 'yesterday') {
          const yesterday = new Date(nowDate);
          yesterday.setDate(yesterday.getDate() - 1);
          return fileDate.getDate() === yesterday.getDate() && 
                 fileDate.getMonth() === yesterday.getMonth() && 
                 fileDate.getFullYear() === yesterday.getFullYear();
        }
        if (filterModified === 'month') {
          return fileDate.getMonth() === nowDate.getMonth() && 
                 fileDate.getFullYear() === nowDate.getFullYear();
        }
        return true;
      });
    }

    // Sorting
    result.sort((a, b) => {
      if (sortBy === "recent") return b.timestamp - a.timestamp; // Newest first
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "size-desc") return b.sizeValue - a.sizeValue;
      if (sortBy === "size-asc") return a.sizeValue - b.sizeValue;
      return 0;
    });

    return result;
  }, [files, searchQuery, filterType, filterModified, sortBy]);

  // Dynamic storage stats
  const totalStorageBytes = useMemo(() => files.reduce((acc, f) => acc + (f.sizeValue || 0), 0), [files]);
  const mostRecentFile = files[0];

  return (
    <div className="flex w-full h-full min-h-0 flex-col bg-[#FAFAFA] overflow-y-auto">
      <div className="p-4 sm:p-8 max-w-[1400px] w-full">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
          <div>
            <div className="flex flex-wrap items-baseline gap-3">
              <h1 className="text-[22px] font-extrabold text-gray-900 tracking-tight">File Manager</h1>
              {currentWorkspace?.name && (
                <span className="text-[13px] text-gray-600 font-semibold">{currentWorkspace.name}</span>
              )}
            </div>
            <p className="text-[12.5px] text-gray-500 mt-1">Workspace files. Files shared in chats stay with their conversation.</p>
          </div>

          {/* Upload Button */}
          {canManageFiles && (
            <div className="flex items-center gap-3">
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleUploadFile}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="flex items-center gap-2 px-4 py-2.5 bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white rounded-xl text-[13px] font-bold shadow-sm transition-all disabled:opacity-50 cursor-pointer"
              >
                {isUploading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Uploading...</span>
                  </>
                ) : (
                  <>
                    <Upload size={16} strokeWidth={2.3} />
                    <span>Upload File</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Section Title */}
        <div className="flex items-baseline gap-3 mb-6">
          <h2 className="text-[18px] font-extrabold text-gray-900">Files</h2>
          <span className="text-[12px] text-gray-600 font-semibold">{filteredAndSortedFiles.length} items</span>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between mb-8 gap-4">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0 relative z-20">
            {/* Search */}
            <div className="relative group">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-purple-500 transition-colors" />
              <input
                type="text"
                placeholder="Search files..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search files"
                className="pl-10 pr-4 py-2.5 bg-white border border-gray-200/80 rounded-xl text-[13px] font-medium w-full sm:w-[280px] focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 shadow-sm placeholder:text-gray-400 transition-all"
              />
            </div>

            {/* Filters */}
            <Dropdown
              label="Type"
              options={typeOptions}
              value={filterType}
              onChange={setFilterType}
              icon={Filter}
            />
            <Dropdown
              label="Modified"
              options={modifiedOptions}
              value={filterModified}
              onChange={setFilterModified}
              icon={Filter}
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 relative z-20">
            <Dropdown
              label="Sort: Recent"
              options={sortOptions}
              value={sortBy}
              onChange={setSortBy}
              align="right"
            />
            <div className="flex items-center gap-1.5 p-1 bg-white border border-gray-200/80 rounded-xl shadow-sm">
              <button
                onClick={() => setViewMode("grid")}
                className={`p-1.5 rounded-lg shadow-sm transition-colors ${viewMode === "grid" ? "bg-purple-100 text-purple-700" : "text-gray-400 hover:text-gray-600 hover:bg-gray-50"}`}
                title="Grid View"
              >
                <Grid size={16} />
              </button>
              <button
                onClick={() => setViewMode("list")}
                className={`p-1.5 rounded-lg shadow-sm transition-colors ${viewMode === "list" ? "bg-purple-100 text-purple-700" : "text-gray-400 hover:text-gray-600 hover:bg-gray-50"}`}
                title="List View"
              >
                <ListIcon size={16} />
              </button>
            </div>
          </div>
        </div>

        {/* File Grid */}
        {/* File Grid / List */}
        <motion.div
          layout
          className={`mb-12 ${viewMode === "grid" ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-6" : "flex flex-col gap-3"}`}
        >
          <AnimatePresence mode="popLayout">
            {filteredAndSortedFiles.length > 0 ? filteredAndSortedFiles.map((file) => (
              <motion.div
                layout
                initial={{ opacity: 0, scale: 0.9, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: -10 }}
                transition={{ duration: 0.25, type: "spring", bounce: 0.3 }}
                key={file.id}
                onClick={() => handleFileClick(file)}
                className={`bg-white rounded-[18px] border border-gray-200/80 overflow-hidden shadow-sm hover:shadow-md transition-shadow group cursor-pointer ${viewMode === "list" ? "flex items-center h-20" : ""}`}
              >
                {/* Top half / Left side: Colored background with preview */}
                <div className={`${viewMode === "grid" ? "relative h-44 w-full" : "h-full w-24 shrink-0"} flex items-center justify-center ${file.thumbnail}`}>
                  {viewMode === "grid" && (
                    <>
                      {canDeleteFile(file) && (
                        <button
                          onClick={(e) => handleDeleteFile(e, file.id)}
                          title="Delete file"
                          aria-label={`Delete ${file.name}`}
                          className="absolute top-3.5 right-3.5 p-1.5 rounded-lg bg-white/60 hover:bg-white text-gray-400 hover:text-red-600 backdrop-blur-sm transition-all opacity-0 group-hover:opacity-100 shadow-sm"
                        >
                          <Trash2 size={15} strokeWidth={2} />
                        </button>
                      )}
                    </>
                  )}
                  {file.icon}
                </div>

                {/* Bottom half / Right side: File info */}
                <div className={`${viewMode === "grid" ? "p-4" : "p-4 flex-1 flex items-center justify-between"}`}>
                  <div className={viewMode === "list" ? "flex items-center gap-12 flex-1" : ""}>
                    <div className={viewMode === "list" ? "w-1/3 min-w-[200px]" : ""}>
                      <h3 className="text-[14px] font-bold text-gray-900 mb-1.5 line-clamp-1 group-hover:text-purple-700 transition-colors" title={file.name}>
                        {file.name}
                      </h3>
                      {viewMode === "grid" && (
                        <div className="text-[12px] font-semibold text-gray-600 mb-5">
                          {file.size} <span className="mx-1.5">•</span> {file.type}
                        </div>
                      )}
                    </div>
                    {viewMode === "list" && (
                      <>
                        <div className="text-[12px] font-semibold text-gray-600 w-1/4">
                          {file.type}
                        </div>
                        <div className="text-[12px] font-semibold text-gray-600 w-1/6">
                          {file.size}
                        </div>
                      </>
                    )}
                  </div>

                  <div className={`flex items-center ${viewMode === "grid" ? "justify-between" : "gap-4"} text-[11px] font-semibold text-gray-600`}>
                    <span>{file.date}</span>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => { e.stopPropagation(); handleFileClick(file); }}
                        title="Download file"
                        aria-label={`Download ${file.name}`}
                        className="p-1.5 hover:bg-purple-50 text-gray-400 hover:text-purple-700 rounded-md transition-colors"
                      >
                        <Download size={15} />
                      </button>
                      {canDeleteFile(file) && (
                        <button
                          onClick={(e) => handleDeleteFile(e, file.id)}
                          title="Delete file"
                          aria-label={`Delete ${file.name}`}
                          className="p-1.5 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded-md transition-colors"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            )) : loadError ? (
              <div key="error" className="col-span-full">
                <ErrorState message={loadError} onRetry={fetchFiles} className="py-16" />
              </div>
            ) : files.length === 0 ? (
              <motion.div
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="col-span-full py-20 flex flex-col items-center justify-center text-gray-600"
              >
                <FileText size={48} className="mb-4 text-gray-300" strokeWidth={1} />
                <p className="text-[14px] font-semibold">No files yet</p>
                <p className="mt-1 text-[12px]">
                  {canManageFiles ? "Upload a file to share it with your workspace." : "Files your team uploads will appear here."}
                </p>
              </motion.div>
            ) : (
              <motion.div
                key="no-match"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="col-span-full py-20 flex flex-col items-center justify-center text-gray-600"
              >
                <FileText size={48} className="mb-4 text-gray-300" strokeWidth={1} />
                <p className="text-[14px] font-semibold">No files match your filters</p>
                <button
                  onClick={() => {
                    setSearchQuery("");
                    setFilterType("");
                    setFilterModified("");
                  }}
                  className="mt-4 text-purple-600 hover:text-purple-700 text-[13px] font-bold cursor-pointer"
                >
                  Clear all filters
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>

        {/* Recent Activity & Storage */}
        <div className="flex flex-col xl:flex-row gap-8 relative z-10">
          <div className="flex-1">
            <h3 className="text-[11px] font-bold text-gray-600 tracking-[0.1em] uppercase mb-4">Recent Activity</h3>

            {mostRecentFile ? (
              <motion.div
                whileHover={{ y: -2 }}
                onClick={() => handleFileClick(mostRecentFile)}
                className="bg-white border border-gray-200/80 rounded-[18px] p-4 flex items-center gap-5 shadow-sm transition-all cursor-pointer hover:border-purple-200"
              >
                <div className="w-10 h-10 rounded-full bg-purple-50 flex items-center justify-center shrink-0">
                  <ArrowUpRight size={20} className="text-purple-600" strokeWidth={2.5} />
                </div>

                <div className="flex-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 truncate">
                    <span className="text-[13px] font-medium text-gray-500">Latest file:</span>
                    <span className="text-[13px] font-bold text-gray-900 truncate">{mostRecentFile.name}</span>
                    <span className="text-[12px] font-semibold text-gray-600 ml-2 shrink-0">{mostRecentFile.size}</span>
                  </div>

                  <div className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">
                    {mostRecentFile.date}
                  </div>
                </div>
              </motion.div>
            ) : (
              <div className="bg-white border border-gray-200/80 rounded-[18px] p-6 text-center text-[13px] font-semibold text-gray-600 shadow-sm">
                No recent activity yet. Upload your first file above.
              </div>
            )}


          </div>

          <div className="w-full xl:w-[320px] shrink-0 xl:mt-0">
            <motion.div
              whileHover={{ scale: 1.02 }}
              className="bg-white border border-gray-200/80 rounded-[18px] p-6 shadow-sm transition-transform cursor-default"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="text-[13px] font-bold text-gray-900">Storage used</div>
                <HardDrive size={16} className="text-purple-600" />
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-[22px] font-extrabold text-gray-900 tracking-tight">{formatFileSize(totalStorageBytes)}</span>
                <span className="text-[12px] font-semibold text-gray-600">
                  in {files.length} {files.length === 1 ? "file" : "files"}
                </span>
              </div>
            </motion.div>
          </div>
        </div>

      </div>
    </div>
  );
}
