import { API_URL, getAuthHeaders, readApiError } from "./apis";

export interface FileRecord {
  id: number;
  name: string;
  size: number | null;
  type: string | null;
  projectId?: number | null;
  uploadedById?: number | null;
  uploaderName?: string | null;
  uploaderAvatar?: string | null;
  createdAt: string;
}

/**
 * Uploads a file to storage and records it. Workspace files need `files:manage`;
 * chat attachments (`channelId`) follow the channel's access instead.
 */
export async function uploadFile(file: File, target: { projectId?: number; channelId?: string } = {}): Promise<FileRecord> {
  const contentType = file.type || "application/octet-stream";
  const params = new URLSearchParams({ filename: file.name, contentType, size: String(file.size) });
  if (target.channelId) params.set("channelId", target.channelId);

  const urlRes = await fetch(`${API_URL}/files/upload-url?${params.toString()}`, { headers: getAuthHeaders() });
  if (!urlRes.ok) throw new Error(await readApiError(urlRes, "Could not start the upload"));
  const { uploadUrl, storageKey } = await urlRes.json();

  const putRes = await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": contentType } });
  if (!putRes.ok) throw new Error("The file could not be uploaded to storage");

  const createRes = await fetch(`${API_URL}/files`, {
    method: "POST",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      name: file.name,
      size: file.size,
      type: contentType,
      storageKey,
      ...(target.projectId ? { projectId: target.projectId } : {}),
      ...(target.channelId ? { channelId: target.channelId } : {}),
    }),
  });
  if (!createRes.ok) throw new Error(await readApiError(createRes, "Could not save the file"));
  return createRes.json();
}

/** A short-lived URL for a stored file (to play or show it in the page), or null. */
export async function getDownloadUrl(fileId: number): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/files/${fileId}/download-url`, { headers: getAuthHeaders() });
    if (!res.ok) return null;
    const { downloadUrl } = await res.json();
    return typeof downloadUrl === "string" && /^https?:/i.test(downloadUrl) ? downloadUrl : null;
  } catch {
    return null;
  }
}

/**
 * Opens a stored file in a new tab. The tab is opened synchronously (so popup blockers allow it)
 * and pointed at the short-lived download URL once the API returns it.
 */
export async function openFile(fileId: number): Promise<string | null> {
  const win = window.open("", "_blank");
  try {
    const res = await fetch(`${API_URL}/files/${fileId}/download-url`, { headers: getAuthHeaders() });
    if (!res.ok) {
      win?.close();
      return await readApiError(res, "This file is no longer available.");
    }
    const { downloadUrl } = await res.json();
    if (typeof downloadUrl !== "string" || !/^https?:/i.test(downloadUrl)) {
      win?.close();
      return "This file can't be opened.";
    }
    if (win) {
      win.opener = null;
      win.location.replace(downloadUrl);
    } else {
      window.location.assign(downloadUrl);
    }
    return null;
  } catch {
    win?.close();
    return "Failed to open the file.";
  }
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
