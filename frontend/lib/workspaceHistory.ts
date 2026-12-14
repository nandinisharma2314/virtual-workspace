import { decodeToken, getAuthToken } from "./apis";

type Visit = { kind: "board" | "channel"; id: string };
const keyFor = (userId: number, workspaceId: number) => `nannex:workspace-history:${userId}:${workspaceId}`;

export function getWorkspaceHistory(userId: number, workspaceId: number): Visit[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyFor(userId, workspaceId)) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is Visit => entry &&
      (entry.kind === "board" || entry.kind === "channel") && typeof entry.id === "string").slice(0, 20);
  } catch {
    return [];
  }
}

export function saveWorkspaceHistory(userId: number, workspaceId: number, items: Visit[]) {
  try {
    localStorage.setItem(keyFor(userId, workspaceId), JSON.stringify(items.slice(0, 20)));
  } catch {
    // Browsing still works when local storage is unavailable.
  }
}

export function recordWorkspaceVisit(workspaceId: number, kind: Visit["kind"], id: string) {
  const userId = decodeToken(getAuthToken())?.sub;
  if (!userId) return;
  const other = getWorkspaceHistory(userId, workspaceId).filter((entry) => entry.kind !== kind || entry.id !== id);
  saveWorkspaceHistory(userId, workspaceId, [{ kind, id }, ...other]);
}
