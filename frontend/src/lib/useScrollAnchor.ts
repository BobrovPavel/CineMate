"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import {
  clearAnchor,
  loadAnchor,
  pickAnchor,
  saveAnchor,
  scrollDelta,
  type Box,
} from "@/lib/scrollAnchor";

const ATTR = "data-anchor-id";
/** Frames during which the position is re-applied (posters and fonts may still move things). */
const SETTLE_FRAMES = 12;

function boxes(): Box[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[${ATTR}]`)).map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.getAttribute(ATTR) ?? "", top: r.top, bottom: r.bottom };
  });
}

function find(id: string): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>(`[${ATTR}]`)).find(
      (el) => el.getAttribute(ATTR) === id,
    ) ?? null
  );
}

/**
 * Returns to the same card after a movie page. Mark cards with `data-anchor-id`.
 * When a link in a card is clicked the card (id and offset from the screen top) is saved;
 * once `ready` the page is scrolled so that the card is at the same place again.
 * `fallbackId` names the card for links that are not inside one (e.g. a bottom sheet).
 */
export function useScrollAnchor(key: string, ready: boolean, fallbackId?: () => string | null) {
  const done = useRef(false);
  const fallback = useRef(fallbackId);
  fallback.current = fallbackId;

  // The browser and Next.js must not scroll on their own while the list is on screen.
  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = previous;
    };
  }, []);

  // Before leaving: remember the card that was clicked (capture phase: before navigation).
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const target = e.target as Element | null;
      const link = target?.closest?.("a[href]");
      if (!link) return;
      const inCard = target?.closest?.(`[${ATTR}]`) != null;
      // Navigation links (the menu) are not a way back to a card.
      if (!inCard && !(link.getAttribute("href") ?? "").startsWith("/movies/")) return;
      let el = target?.closest<HTMLElement>(`[${ATTR}]`);
      if (!el) {
        const id = fallback.current?.();
        el = id ? find(id) : null;
      }
      if (el) {
        const top = el.getBoundingClientRect().top;
        saveAnchor(window.sessionStorage, key, { id: el.getAttribute(ATTR) ?? "", top });
        return;
      }
      const first = pickAnchor(boxes(), window.innerHeight);
      if (first) saveAnchor(window.sessionStorage, key, first);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [key]);

  // Back: once the cards are rendered, bring the anchor card to where it was.
  useLayoutEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const anchor = loadAnchor(window.sessionStorage, key);
    clearAnchor(window.sessionStorage, key);
    if (!anchor) return;
    let frame = 0;
    let stopped = false;
    function apply() {
      const el = find(anchor!.id);
      if (!el) return;
      const delta = scrollDelta(anchor!, el.getBoundingClientRect().top);
      if (delta !== 0) window.scrollBy(0, delta);
    }
    function stop() {
      stopped = true;
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    }
    function tick() {
      if (stopped) return;
      apply();
      if (++frame < SETTLE_FRAMES) window.requestAnimationFrame(tick);
      else stop();
    }
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", stop);
    apply();
    window.requestAnimationFrame(tick);
  }, [ready, key]);
}
