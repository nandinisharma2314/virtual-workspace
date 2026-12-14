export function readDashboardPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeDashboardPreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The active preference stays in memory when storage is unavailable.
  }
}
