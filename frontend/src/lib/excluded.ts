// Pure logic of the profile sections "Смотрел без оценки" / "Скрытые фильмы" (DESIGN.md section 12, "Профиль").

import type { ExcludedMark, WatchlistItem } from "./api";

/** The two lists: hidden movies and movies marked watched but not rated. */
export type ExcludedList = "hidden" | "watched";

export const EXCLUDED_MARK: Record<ExcludedList, ExcludedMark> = {
  hidden: "not_interested",
  watched: "watched",
};

/** The list without one movie (no mutation); it leaves the list on "back to feed" or a rating. */
export function withoutMovie(items: WatchlistItem[], movieId: number): WatchlistItem[] {
  return items.some((item) => item.movie_id === movieId)
    ? items.filter((item) => item.movie_id !== movieId)
    : items;
}

/** The list with the movie put back at `index` (rollback of a failed change). */
export function withMovieAt(items: WatchlistItem[], movie: WatchlistItem, index: number): WatchlistItem[] {
  if (items.some((item) => item.movie_id === movie.movie_id)) return items;
  const copy = [...items];
  copy.splice(Math.min(Math.max(index, 0), copy.length), 0, movie);
  return copy;
}

/** How many movies a collapsed section shows. */
export const VISIBLE_LIMIT = 5;

/** The movies shown: the first VISIBLE_LIMIT, or all when the section is expanded. */
export function visibleMovies(items: WatchlistItem[], expanded: boolean): WatchlistItem[] {
  return expanded ? items : items.slice(0, VISIBLE_LIMIT);
}

/** How many movies are behind "Show all" (0 when the list fits). */
export function hiddenCount(items: WatchlistItem[], expanded: boolean): number {
  return expanded ? 0 : Math.max(items.length - VISIBLE_LIMIT, 0);
}

/** Sections in profile order: watched-not-rated first, hidden movies next. */
export const SECTION_ORDER: ExcludedList[] = ["watched", "hidden"];

/** A section with no movies is not shown. */
export function hasMovies(items: WatchlistItem[] | null): boolean {
  return items !== null && items.length > 0;
}
