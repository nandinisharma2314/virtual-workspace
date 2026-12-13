"use client";

import React from "react";
import { LogOut } from "lucide-react";
import { useAdminSession } from "@/components/AdminAuthGuard";

export default function AdminTopbar({ title, subtitle }: { title: string; subtitle?: string }) {
  const { user, signOut } = useAdminSession();

  return (
    <header className="h-14 px-8 border-b border-gray-200/80 bg-white flex items-center justify-between shrink-0 select-none z-10">
      <div className="min-w-0">
        <h2 className="text-[15px] font-black text-gray-900 tracking-tight leading-tight truncate">{title}</h2>
        {subtitle && <p className="text-[11px] font-semibold text-gray-600 truncate">{subtitle}</p>}
      </div>

      <div className="flex items-center gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-500 to-purple-500 flex items-center justify-center text-white font-bold text-xs shadow-xs">
            {(user.name || user.email || "A").trim().charAt(0).toUpperCase()}
          </div>
          <div className="text-left">
            <p className="text-xs font-black text-gray-900 leading-none">{user.name || user.email}</p>
            <p className="text-[10.5px] font-semibold text-indigo-600">Platform {user.role}</p>
          </div>
        </div>

        <div className="h-4 w-px bg-gray-200" />

        <button
          onClick={signOut}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-bold text-gray-600 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
          title="Sign out of the admin console"
        >
          <LogOut size={14} />
          <span>Sign out</span>
        </button>
      </div>
    </header>
  );
}
