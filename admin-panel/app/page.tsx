"use client";

import React, { useCallback, useEffect, useState } from "react";
import AdminTopbar from "@/components/AdminTopbar";
import { adminGet, type ApiResult } from "@/lib/apis";
import {
  Users,
  CheckCircle2,
  HardDrive,
  FolderKanban,
  ArrowUpRight,
  Palette,
  Server,
  Building2,
  RefreshCw,
  AlertCircle,
} from "lucide-react";
import Link from "next/link";

type OverviewStats = {
  users: { total: number; active: number; admins: number };
  channels: { total: number };
  tasks: { total: number; completed: number; completionRate: number };
  files: { total: number; storageMB: string };
  projects: { total: number };
  workspaces: { total: number };
  system: {
    serverTime: string;
    uptimeSeconds: number;
    nodeVersion: string;
    storageProvider: string;
    storageConfigured: boolean;
    uploadsEnabled: boolean;
  };
};

function storageLabel(system: OverviewStats["system"]) {
  if (system.storageProvider === "cloudflare-r2") return "Cloudflare R2";
  if (system.storageProvider === "aws-s3") return "Amazon S3 (or compatible)";
  return system.uploadsEnabled ? "Local disk (development only)" : "Not configured: uploads are disabled";
}

function formatUptime(totalSeconds: number) {
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

const fetchStats = () => adminGet<OverviewStats>("/admin/stats", "The statistics could not be loaded.");

export default function AdminDashboardPage() {
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);

  const applyStats = useCallback((result: ApiResult<OverviewStats>) => {
    if (result.ok) {
      setStats(result.data);
      setError("");
      setLoadedAt(new Date());
    } else {
      setError(result.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchStats().then((result) => {
      if (!cancelled) applyStats(result);
    });
    return () => {
      cancelled = true;
    };
  }, [applyStats]);

  const refresh = () => {
    setLoading(true);
    setError("");
    void fetchStats().then(applyStats);
  };

  const value = (n: number | string | undefined) => (loading && !stats ? "…" : stats ? n : "—");

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <AdminTopbar title="Operations Overview" subtitle="Platform-wide counts and server status" />

      <div className="flex-1 overflow-y-auto p-8 space-y-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-black text-gray-900 tracking-tight">Platform Overview</h1>
            <p className="text-xs font-semibold text-gray-500 mt-0.5">
              {loadedAt ? `Counted across all workspaces at ${loadedAt.toLocaleTimeString()}` : "Counted across all workspaces"}
            </p>
          </div>
          <button
            onClick={refresh}
            disabled={loading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-gray-200/80 text-xs font-bold text-gray-700 hover:bg-gray-50 hover:text-indigo-600 shadow-2xs transition-all cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs font-semibold text-rose-700" role="alert">
            <AlertCircle size={16} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* KPI cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-500">Registered Users</span>
              <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Users size={16} strokeWidth={2.3} />
              </div>
            </div>
            <div className="mt-4">
              <span className="text-3xl font-black text-gray-900 leading-none">{value(stats?.users.total)}</span>
              <p className="text-[11.5px] font-semibold text-gray-500 mt-1.5">
                {stats ? `${stats.users.active} active · ${stats.users.admins} platform admin${stats.users.admins === 1 ? "" : "s"}` : " "}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-500">Workspaces</span>
              <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                <Building2 size={16} strokeWidth={2.3} />
              </div>
            </div>
            <div className="mt-4">
              <span className="text-3xl font-black text-gray-900 leading-none">{value(stats?.workspaces.total)}</span>
              <p className="text-[11.5px] font-semibold text-gray-500 mt-1.5">
                {stats ? `${stats.projects.total} projects · ${stats.channels.total} channels` : " "}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-500">Tasks</span>
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 size={16} strokeWidth={2.3} />
              </div>
            </div>
            <div className="mt-4">
              <span className="text-3xl font-black text-gray-900 leading-none">{value(stats?.tasks.total)}</span>
              <p className="text-[11.5px] font-semibold text-gray-500 mt-1.5">
                {stats ? `${stats.tasks.completed} done (${stats.tasks.completionRate}%)` : " "}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-500">Stored Files</span>
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <HardDrive size={16} strokeWidth={2.3} />
              </div>
            </div>
            <div className="mt-4">
              <span className="text-3xl font-black text-gray-900 leading-none">
                {value(stats ? `${stats.files.storageMB} MB` : undefined)}
              </span>
              <p className="text-[11.5px] font-semibold text-gray-500 mt-1.5">
                {stats ? `${stats.files.total} file${stats.files.total === 1 ? "" : "s"}` : " "}
              </p>
            </div>
          </div>
        </div>

        {/* Quick actions */}
        <div>
          <h2 className="text-sm font-black uppercase tracking-wider text-gray-400 mb-3">Quick Actions</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Link
              href="/themes"
              className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs hover:border-indigo-500 hover:shadow-md transition-all flex items-center justify-between group"
            >
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <Palette size={20} strokeWidth={2.3} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-gray-900">Themes & Wallpapers</h3>
                  <p className="text-[11px] font-medium text-gray-500">Board gradients and chat wallpapers</p>
                </div>
              </div>
              <ArrowUpRight size={18} className="text-gray-400 group-hover:text-indigo-600 transition-colors" />
            </Link>

            <Link
              href="/templates"
              className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs hover:border-indigo-500 hover:shadow-md transition-all flex items-center justify-between group"
            >
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <FolderKanban size={20} strokeWidth={2.3} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-gray-900">Templates</h3>
                  <p className="text-[11px] font-medium text-gray-500">Starter boards and their columns</p>
                </div>
              </div>
              <ArrowUpRight size={18} className="text-gray-400 group-hover:text-indigo-600 transition-colors" />
            </Link>

            <Link
              href="/users"
              className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs hover:border-indigo-500 hover:shadow-md transition-all flex items-center justify-between group"
            >
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <Users size={20} strokeWidth={2.3} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-gray-900">Users</h3>
                  <p className="text-[11px] font-medium text-gray-500">Platform roles and account suspension</p>
                </div>
              </div>
              <ArrowUpRight size={18} className="text-gray-400 group-hover:text-indigo-600 transition-colors" />
            </Link>
          </div>
        </div>

        {/* Server status, as reported by the API */}
        <div className="bg-white rounded-2xl border border-gray-200/80 p-6 shadow-2xs max-w-3xl">
          <h3 className="text-sm font-black text-gray-900 mb-4 flex items-center gap-2">
            <Server size={16} className="text-indigo-600" />
            <span>API Server</span>
          </h3>
          {stats ? (
            <dl className="space-y-3.5 text-xs">
              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-500">Status</dt>
                <dd className="font-bold text-emerald-600 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  Responding (database queries succeeded)
                </dd>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-500">Uptime</dt>
                <dd className="font-bold text-gray-900">{formatUptime(stats.system.uptimeSeconds)}</dd>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-500">Node.js</dt>
                <dd className="font-bold text-gray-900">{stats.system.nodeVersion}</dd>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-500">File storage</dt>
                <dd className={`font-bold ${stats.system.storageConfigured ? "text-gray-900" : "text-amber-600"}`}>
                  {storageLabel(stats.system)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="font-semibold text-gray-500">Server time</dt>
                <dd className="font-bold text-gray-900">{new Date(stats.system.serverTime).toLocaleString()}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs font-semibold text-gray-400">{loading ? "Loading…" : "No data from the server."}</p>
          )}
        </div>
      </div>
    </div>
  );
}
