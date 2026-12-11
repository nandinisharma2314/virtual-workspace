/** Project statuses accepted by the API (backend projects/dto PROJECT_STATUSES). */
export const PROJECT_STATUSES = [
  { id: "active", label: "Active", badge: "bg-blue-50 text-blue-600 border-blue-200/60" },
  { id: "in_progress", label: "In Progress", badge: "bg-indigo-50 text-indigo-600 border-indigo-200/60" },
  { id: "at_risk", label: "At Risk", badge: "bg-rose-50 text-rose-600 border-rose-200/60" },
  { id: "on_hold", label: "On Hold", badge: "bg-amber-50 text-amber-700 border-amber-200/60" },
  { id: "completed", label: "Completed", badge: "bg-emerald-50 text-emerald-600 border-emerald-200/60" },
  { id: "archived", label: "Archived", badge: "bg-gray-100 text-gray-600 border-gray-200" },
] as const;

const byId = (status?: string | null) => PROJECT_STATUSES.find((s) => s.id === status) ?? PROJECT_STATUSES[0];

export const projectStatusLabel = (status?: string | null) => byId(status).label;
export const projectStatusBadge = (status?: string | null) => byId(status).badge;
