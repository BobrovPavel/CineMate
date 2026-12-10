import { tmdbImage, type TmdbImageSize } from "./tmdbImage";

/** Poster widths the proxy serves, ascending (`h632` is not a width and is never picked). */
const POSTER_WIDTHS: { size: TmdbImageSize; width: number }[] = [
  { size: "w92", width: 92 },
  { size: "w185", width: 185 },
  { size: "w342", width: 342 },
  { size: "w500", width: 500 },
  { size: "w780", width: 780 },
];

/** Posters are shown slightly sharper than 1x; full 2x would double the bytes on phones. */
const DENSITY = 1.35;

/**
 * The smallest TMDB size that covers `cssWidth` CSS pixels at `DENSITY`. This gives the sizes
 * of DESIGN.md section 10: 48 px → w92, 96 px → w185, grid cards (~230 px) → w342,
 * onboarding and movie-page posters (~360 px) → w500.
 */
export function posterSize(cssWidth: number): TmdbImageSize {
  const needed = cssWidth * DENSITY;
  const found = POSTER_WIDTHS.find((entry) => entry.width >= needed);
  return (found ?? POSTER_WIDTHS[POSTER_WIDTHS.length - 1]).size;
}

/**
 * `srcset` from `posterSize(cssWidth)` up to the first size that covers `maxCssWidth` at 2x
 * (for wide screens, DESIGN.md section 10), with `w` descriptors.
 */
export function posterSrcSet(path: string, cssWidth: number, maxCssWidth = cssWidth): string {
  const from = POSTER_WIDTHS.findIndex((entry) => entry.size === posterSize(cssWidth));
  const to = POSTER_WIDTHS.findIndex((entry) => entry.width >= maxCssWidth * 2);
  const last = to === -1 ? POSTER_WIDTHS.length - 1 : to;
  return POSTER_WIDTHS.slice(from, Math.max(from, last) + 1)
    .map((entry) => `${tmdbImage(path, entry.size)} ${entry.width}w`)
    .join(", ");
}
