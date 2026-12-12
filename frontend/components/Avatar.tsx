"use client";

import Image from "next/image";
import { API_URL, resolveAssetUrl } from "@/lib/apis";

const PALETTE = [
  "bg-rose-700",
  "bg-indigo-700",
  "bg-amber-700",
  "bg-emerald-700",
  "bg-sky-700",
  "bg-purple-700",
  "bg-teal-700",
  "bg-orange-700",
];

/** Only photos served by the API, image data URLs or https links are shown. */
const isSafeImage = (src?: string | null): src is string =>
  !!src && (/^(data:image\/|https:\/\/)/i.test(src) || src.startsWith(`${API_URL}/users/`));

function initialsOf(text: string) {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function colorFor(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

/**
 * A person's photo, or their initials on a colour derived from their name. Nothing is fetched
 * from third-party avatar services, so names never leave the app.
 */
export default function Avatar({
  person,
  name,
  avatar,
  size = 32,
  ring = false,
}: {
  person?: string;
  name?: string;
  avatar?: string | null;
  size?: number;
  ring?: boolean;
}) {
  const label = name || person || "";
  const src = resolveAssetUrl(avatar);
  const className = `shrink-0 overflow-hidden rounded-full ${ring ? "ring-2 ring-white" : ""} flex items-center justify-center`;

  if (isSafeImage(src)) {
    return (
      <div className={`${className} bg-gray-100`} style={{ width: size, height: size }} title={label || undefined}>
        <Image unoptimized width={size} height={size} src={src} alt={label || "Avatar"} className="w-full h-full object-cover" loading="lazy" />
      </div>
    );
  }

  return (
    <div
      className={`${className} ${colorFor(label || "?")} text-white font-bold select-none`}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }}
      title={label || undefined}
      role="img"
      aria-label={label || "Avatar"}
    >
      {initialsOf(label)}
    </div>
  );
}
