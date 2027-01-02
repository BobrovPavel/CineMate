// Pure logic of "Not sure what to watch?" on the search page: the request to `GET /api/random`
// and what is kept in the tab so that "Back" from the movie brings the same movie.

import { feedQuery, type FeedFilterState } from "./feedFilters";

/** The last shown movies the browser passes back so that they are not repeated. */
export const MAX_SHOWN = 50;
export const RANDOM_KEY = "cinemate.search.random";

/** Where the tab keeps the movie: one place for the search page and `/random`, one for each page
 *  of a fixed type or genre (their movies must not show up on the other pages). */
export function randomKey(fixed?: FeedFilterState): string {
  const query = fixed ? feedQuery(fixed) : "";
  return query ? `${RANDOM_KEY}.${query}` : RANDOM_KEY;
}

export type RandomRating = {
  source: string;
  label: string;
  value: number;
  scale: "10" | "%";
  votes: number | null;
  url: string | null;
};

export type RandomMovie = {
  id: number;
  type: "movie" | "tv";
  title: string;
  original_title: string | null;
  year: number | null;
  runtime: number | null;
  genres: string[];
  overview: string;
  poster_path: string;
  ratings: RandomRating[];
};

/** `movie` is `null` when nothing fits the chips. */
export type RandomAnswer = { movie: RandomMovie | null; total: number };

/** The query of `/api/random`: the chips (as in the feed) and the movies not to repeat. */
export function randomQuery(filters: FeedFilterState, shown: readonly number[]): string {
  const params = new URLSearchParams(feedQuery(filters));
  for (const id of shown.slice(-MAX_SHOWN)) params.append("shown", String(id));
  return params.toString();
}

/** The movie goes to the end of the list; an earlier copy is dropped; the list is capped. */
export function addShown(shown: readonly number[], id: number): number[] {
  return [...shown.filter((x) => x !== id), id].slice(-MAX_SHOWN);
}

export type RandomSaved = {
  filters: FeedFilterState;
  shown: number[];
  movie: RandomMovie;
  wanted: boolean;
  /** The language the movie was loaded in; `null` for what was kept without it. */
  lang: string | null;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isMovie(value: unknown): value is RandomMovie {
  const m = value as Partial<RandomMovie> | null;
  return (
    typeof m === "object" &&
    m !== null &&
    typeof m.id === "number" &&
    typeof m.title === "string" &&
    typeof m.overview === "string" &&
    typeof m.poster_path === "string" &&
    Array.isArray(m.genres) &&
    Array.isArray(m.ratings)
  );
}

/** What the tab kept: anything unexpected gives `null` (a new movie is asked for). */
export function parseSaved(raw: string | null): RandomSaved | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<RandomSaved> | null;
    if (!data || !isMovie(data.movie) || !Array.isArray(data.shown)) return null;
    const filters = typeof data.filters === "object" && data.filters !== null ? data.filters : {};
    return {
      filters,
      shown: data.shown.filter((x): x is number => typeof x === "number").slice(-MAX_SHOWN),
      movie: data.movie,
      wanted: data.wanted === true,
      lang: typeof data.lang === "string" ? data.lang : null,
    };
  } catch {
    return null;
  }
}

export function loadSaved(storage: StorageLike | null, key = RANDOM_KEY): RandomSaved | null {
  try {
    return parseSaved(storage?.getItem(key) ?? null);
  } catch {
    return null;
  }
}

export function save(storage: StorageLike | null, value: RandomSaved, key = RANDOM_KEY): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: "Back" brings a new movie, which is not a failure.
  }
}
