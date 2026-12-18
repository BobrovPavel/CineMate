import type { MessageKey, Translate } from "./i18n";

/** Delay before a tooltip shows on mouse hover; keyboard focus shows it at once (DESIGN.md §11). */
export const TOOLTIP_HOVER_DELAY_MS = 400;
/** Gap between the button and the tooltip, and the minimum margin to the screen edge. */
export const TOOLTIP_GAP = 8;
export const TOOLTIP_MARGIN = 16;
export const TOOLTIP_MAX_WIDTH = 280;

export type TooltipContent = { title: string; text: string };

/** `aria-describedby` for the trigger: only a tooltip with a body describes it (a title repeats the label). */
export function describedBy(id: string, text?: string): string | undefined {
  return text ? id : undefined;
}

/** Text of the "Want to watch" tooltip: depends on whether the movie is on the list. */
export function wantTooltip(t: Translate, wanted: boolean): TooltipContent {
  const prefix = wanted ? "want.tipRemove" : "want.tipAdd";
  return {
    title: t(`${prefix}.title` as MessageKey),
    text: t(`${prefix}.text` as MessageKey),
  };
}

export type Rect = { left: number; top: number; width: number; height: number };
export type Size = { width: number; height: number };

export type TooltipPlacement = {
  side: "top" | "bottom";
  left: number;
  top: number;
};

/**
 * Where to put a tooltip (viewport coordinates): above the anchor, below it when there is no room
 * above, centred on the anchor and shifted so it stays `margin` px inside the screen.
 */
export function placeTooltip(
  anchor: Rect,
  tip: Size,
  viewport: Size,
  gap = TOOLTIP_GAP,
  margin = TOOLTIP_MARGIN,
): TooltipPlacement {
  const fitsAbove = anchor.top - gap - tip.height >= margin;
  const side = fitsAbove ? "top" : "bottom";
  const top = fitsAbove ? anchor.top - gap - tip.height : anchor.top + anchor.height + gap;
  const centred = anchor.left + anchor.width / 2 - tip.width / 2;
  const maxLeft = viewport.width - margin - tip.width;
  const left = Math.max(margin, Math.min(centred, maxLeft));
  return { side, left, top };
}
