export const RECENT_SEARCHES_KEY = "cinemate_recent_searches";
export const MAX_RECENT_SEARCHES = 8;

/** The query goes to the front; an earlier copy (any letter case) is dropped; the list is capped. */
export function addRecent(list: string[], query: string, max = MAX_RECENT_SEARCHES): string[] {
  const value = query.trim().replace(/\s+/g, " ");
  if (!value) return list;
  const rest = list.filter((q) => q.toLowerCase() !== value.toLowerCase());
  return [value, ...rest].slice(0, max);
}

export function removeRecent(list: string[], query: string): string[] {
  return list.filter((q) => q !== query);
}

/** Reads the stored JSON defensively: anything but an array of strings gives an empty list. */
export function parseRecent(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data
      .filter((q): q is string => typeof q === "string" && q.trim() !== "")
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadRecent(storage: StorageLike | null): string[] {
  try {
    return parseRecent(storage?.getItem(RECENT_SEARCHES_KEY) ?? null);
  } catch {
    return [];
  }
}

export function saveRecent(storage: StorageLike | null, list: string[]): void {
  try {
    storage?.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list));
  } catch {
    // Private mode or a full quota: recent queries are a convenience, so ignore it.
  }
}
