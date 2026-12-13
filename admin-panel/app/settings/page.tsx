"use client";

import React, { useCallback, useEffect, useState } from "react";
import AdminTopbar from "@/components/AdminTopbar";
import { AdminSessionChangedError, adminFetch, readAdminJson, readApiError } from "@/lib/apis";
import { toast } from "@/lib/toast";
import { HardDrive, Save, Loader2, AlertCircle } from "lucide-react";

const MAX_UPLOAD_LIMIT_MB = 250;

function uploadPolicy(value: unknown) {
  return {
    maxUploadSizeMB: value && typeof value === "object" && "maxUploadSizeMB" in value
      ? value.maxUploadSizeMB : undefined,
    allowedExtensions: value && typeof value === "object" && "allowedExtensions" in value
      ? value.allowedExtensions : undefined,
  };
}

export default function AdminSettingsPage() {
  const [maxUploadSizeMB, setMaxUploadSizeMB] = useState("25");
  const [allowedExtensions, setAllowedExtensions] = useState("");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);

  const fetchSettings = useCallback(async () => {
    try {
      const res = await adminFetch("/admin/settings");
      if (!res.ok) {
        return { error: await readApiError(res, "The settings could not be loaded.") };
      }
      const cfg = uploadPolicy(await readAdminJson(res));
      return {
        config: {
          maxUploadSizeMB: String(cfg.maxUploadSizeMB ?? 25),
          allowedExtensions: Array.isArray(cfg.allowedExtensions) ? cfg.allowedExtensions.join(", ") : "",
        },
      };
    } catch (error) {
      if (error instanceof AdminSessionChangedError) return null;
      return { error: "Cannot reach the server. Check your connection and try again." };
    }
  }, []);

  const applySettingsResult = useCallback((result: Awaited<ReturnType<typeof fetchSettings>>) => {
    if (result?.error) setLoadError(result.error);
    if (result?.config) {
      setMaxUploadSizeMB(result.config.maxUploadSizeMB);
      setAllowedExtensions(result.config.allowedExtensions);
    }
    setLoading(false);
  }, []);

  const retrySettings = () => {
    setLoadError("");
    setLoading(true);
    void fetchSettings().then(applySettingsResult);
  };

  useEffect(() => {
    void fetchSettings().then(applySettingsResult);
  }, [applySettingsResult, fetchSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxMB = Number(maxUploadSizeMB);
    if (!Number.isInteger(maxMB) || maxMB < 1 || maxMB > MAX_UPLOAD_LIMIT_MB) {
      toast.warning(`The upload limit must be a whole number between 1 and ${MAX_UPLOAD_LIMIT_MB} MB.`);
      return;
    }
    const extensions = Array.from(
      new Set(
        allowedExtensions
          .split(",")
          .map((ext) => ext.trim().toLowerCase().replace(/^\./, ""))
          .filter(Boolean),
      ),
    );

    setSaving(true);
    try {
      const res = await adminFetch("/admin/settings", {
        method: "POST",
        body: JSON.stringify({ maxUploadSizeMB: maxMB, allowedExtensions: extensions }),
      });
      if (!res.ok) {
        toast.error(await readApiError(res, "The settings could not be saved."));
        return;
      }
      const saved = uploadPolicy(await readAdminJson(res));
      setAllowedExtensions(Array.isArray(saved?.allowedExtensions) ? saved.allowedExtensions.join(", ") : extensions.join(", "));
      toast.success("Upload policy saved. It applies to the next upload.");
    } catch (error) {
      if (error instanceof AdminSessionChangedError) return;
      toast.error("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <AdminTopbar title="System Settings" subtitle="Platform-wide limits applied by the API" />

      <div className="flex-1 overflow-y-auto p-8" aria-busy={loading || saving}>
        {loading ? (
          <div className="py-24 flex items-center justify-center text-gray-400 gap-2">
            <Loader2 className="animate-spin" size={20} />
            <span className="text-sm font-semibold">Loading settings...</span>
          </div>
        ) : loadError ? (
          <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs font-semibold text-rose-700 max-w-xl" role="alert">
            <AlertCircle size={16} className="shrink-0" />
            <span>{loadError}</span>
            <button type="button" onClick={retrySettings} className="ml-auto rounded-lg border border-rose-300 px-3 py-2 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
              Retry loading settings
            </button>
          </div>
        ) : (
          <form onSubmit={handleSave} className="bg-white rounded-2xl border border-gray-200/80 p-6 shadow-2xs space-y-5 max-w-xl">
            <div className="flex items-center gap-2.5 pb-3 border-b border-gray-100">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <HardDrive size={16} />
              </div>
              <div>
                <h3 className="text-sm font-black text-gray-900">File Upload Policy</h3>
                <p className="text-[11px] font-medium text-gray-600">
                  Checked by the API for every upload in every workspace (files, chat attachments, voice notes)
                </p>
              </div>
            </div>

            <div>
              <label htmlFor="max-upload" className="block text-xs font-bold text-gray-700 mb-1">
                Maximum file size (MB)
              </label>
              <input
                id="max-upload"
                type="number"
                min={1}
                max={MAX_UPLOAD_LIMIT_MB}
                step={1}
                value={maxUploadSizeMB}
                onChange={(e) => setMaxUploadSizeMB(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-900 font-semibold focus:outline-none focus:border-indigo-500 focus:bg-white"
                required
              />
            </div>

            <div>
              <label htmlFor="allowed-extensions" className="block text-xs font-bold text-gray-700 mb-1">
                Allowed file extensions (comma-separated)
              </label>
              <textarea
                id="allowed-extensions"
                rows={3}
                value={allowedExtensions}
                onChange={(e) => setAllowedExtensions(e.target.value)}
                placeholder="pdf, png, jpg, docx"
                className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-900 font-semibold focus:outline-none focus:border-indigo-500 focus:bg-white resize-y"
              />
              <p className="mt-1 text-[11px] font-medium text-gray-600">
                Leave empty to allow every file type. Voice notes are recorded as <code>webm</code> (or <code>m4a</code> on
                Safari), so keep those if chat voice notes should work.
              </p>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {saving ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />}
                <span>{saving ? "Saving..." : "Save upload policy"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
