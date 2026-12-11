import { cookies } from "next/headers";
import { SERVER_API_URL } from "@/lib/apis";

/** The signed-in user for Server Components, or null when the session is missing or invalid. */
export async function getUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get("token")?.value;
  if (!token) return null;

  try {
    const res = await fetch(`${SERVER_API_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
