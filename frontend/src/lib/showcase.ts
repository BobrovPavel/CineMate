import { apiFetch } from "./api";
import type { Lang } from "./locale";

export type ShowcasePoster = { movie_id: number; poster_path: string };

export type Showcase = {
  posters: ShowcasePoster[];
  ratings_count: number;
  movies_count: number;
};

/** The wall needs at least this many posters to look like a wall; fewer are not shown. */
export const MIN_WALL_POSTERS = 12;
export const MAX_WALL_POSTERS = 18;

/** Public data of the home page (no session needed). */
export function fetchShowcase(): Promise<Showcase> {
  return apiFetch("/api/showcase");
}

/** Posters for the wall: `[]` when there are too few, at most `MAX_WALL_POSTERS` otherwise. */
export function wallPosters(posters: ShowcasePoster[]): ShowcasePoster[] {
  return posters.length < MIN_WALL_POSTERS
    ? []
    : posters.slice(0, MAX_WALL_POSTERS);
}

/** Splits posters into `columns` columns, round-robin, so neighbours differ. */
export function splitColumns<T>(items: T[], columns: number): T[][] {
  const result: T[][] = Array.from({ length: columns }, () => []);
  items.forEach((item, index) => result[index % columns].push(item));
  return result;
}

/** "6 млн", "637 тыс." (ru) / "6M", "637K" (en): the trust numbers of the home page. */
export function formatCompact(lang: Lang, value: number): string {
  return new Intl.NumberFormat(lang, {
    notation: "compact",
    maximumFractionDigits: value >= 1_000_000 ? 1 : 0,
  })
    .format(value)
    .replace(/\s/g, " ");
}

/** The numbers are shown only when they are big enough to build trust. */
export function showTrustNumbers(showcase: Showcase): boolean {
  return showcase.ratings_count >= 1000 && showcase.movies_count >= 1000;
}
