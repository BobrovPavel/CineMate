// Scroll position of a list as "which card, and how far from the top of the screen".
// Unlike a raw scrollY it does not depend on card heights, column count or late images.

export type ScrollAnchor = { id: string; offset: number; savedAt: number };

export const ANCHOR_TTL_MS = 30 * 60 * 1000;
export const ANCHOR_KEY_PREFIX = "cinemate.anchor.";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Id and top offset of one rendered card. */
export type Box = { id: string; top: number; bottom: number };

/** The anchor card: the first one that is (at least partly) on the screen. */
export function pickAnchor(boxes: Box[], viewportHeight: number): Box | null {
  for (const box of boxes) {
    if (box.bottom > 0 && box.top < viewportHeight) return box;
  }
  return null;
}

/** How far to scroll so that the card at ``currentTop`` returns to ``offset``. */
export function scrollDelta(anchor: Pick<ScrollAnchor, "offset">, currentTop: number): number {
  return Math.round(currentTop - anchor.offset);
}

export function saveAnchor(
  store: Store,
  key: string,
  box: Pick<Box, "id" | "top">,
  now: number = Date.now(),
): void {
  try {
    const value: ScrollAnchor = { id: box.id, offset: box.top, savedAt: now };
    store.setItem(ANCHOR_KEY_PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage blocked: the position just won't be restored.
  }
}

/** The saved anchor, or null if absent, malformed or stale. */
export function loadAnchor(
  store: Store,
  key: string,
  now: number = Date.now(),
): ScrollAnchor | null {
  try {
    const raw = store.getItem(ANCHOR_KEY_PREFIX + key);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<ScrollAnchor>;
    if (
      typeof data.id !== "string" ||
      typeof data.offset !== "number" ||
      typeof data.savedAt !== "number" ||
      !Number.isFinite(data.offset) ||
      now < data.savedAt ||
      now - data.savedAt >= ANCHOR_TTL_MS
    ) {
      return null;
    }
    return data as ScrollAnchor;
  } catch {
    return null;
  }
}

export function clearAnchor(store: Store, key: string): void {
  try {
    store.removeItem(ANCHOR_KEY_PREFIX + key);
  } catch {
    // ignore
  }
}
