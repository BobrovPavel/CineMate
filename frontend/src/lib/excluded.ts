// Pure logic of the profile section "Убрано из ленты" (DESIGN.md section 12, "Профиль").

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

/** A section with no movies in either list is not shown. */
export function hasExcluded(lists: Record<ExcludedList, WatchlistItem[]>): boolean {
  return lists.hidden.length > 0 || lists.watched.length > 0;
}
