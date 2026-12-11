import { API_URL, getAuthHeaders, readApiError } from "./apis";

/** Loads bounded API pages while preserving full-list search in existing views. */
export async function fetchPaginatedList<T extends { id: number }>(
  path: string,
  errorMessage: string,
  signal?: AbortSignal,
): Promise<T[]> {
  const url = new URL(`${API_URL}${path}`, window.location.origin);
  url.searchParams.set("limit", "100");
  const headers = getAuthHeaders();
  const items = new Map<number, T>();
  const seenCursors = new Set<string>();
  for (;;) {
    const response = await fetch(url, { headers, signal });
    if (!response.ok) throw new Error(await readApiError(response, errorMessage));
    const page: T[] = await response.json();
    for (const item of page) {
      if (!items.has(item.id)) items.set(item.id, item);
    }
    const cursor = response.headers.get("X-Next-Cursor");
    if (!cursor) return [...items.values()];
    if (seenCursors.has(cursor)) throw new Error(errorMessage);
    seenCursors.add(cursor);
    url.searchParams.set("cursor", cursor);
  }
}
