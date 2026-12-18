import type { SearchResult } from "./api";
import type { MessageKey } from "./i18n";

export const SEARCH_DEBOUNCE_MS = 300;
export const MIN_QUERY_LENGTH = 1;
export const MAX_QUERY_LENGTH = 100;

/** Query sent to the API: trimmed, inner whitespace collapsed, capped at the API limit. */
export function normalizeQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, MAX_QUERY_LENGTH);
}

export function isSearchable(raw: string): boolean {
  return normalizeQuery(raw).length >= MIN_QUERY_LENGTH;
}

/** Stable key of a result: TMDB movie and tv ids live in different spaces. */
export function resultKey(
  item: Pick<SearchResult, "tmdb_type" | "tmdb_id">,
): string {
  return `${item.tmdb_type}:${item.tmdb_id}`;
}

/** Copy of ``results`` with the item ``key`` linked to our movie and/or given a new rating. */
export function updateResult(
  results: SearchResult[],
  key: string,
  patch: Partial<Pick<SearchResult, "movie_id" | "user_value" | "wanted">>,
): SearchResult[] {
  return results.map((r) => (resultKey(r) === key ? { ...r, ...patch } : r));
}

export function ratingKey(
  value: 1 | -1 | null,
): "reaction.like" | "reaction.dislike" | null {
  if (value === 1) return "reaction.like";
  if (value === -1) return "reaction.dislike";
  return null;
}

/** What a search row can do with a movie: the two ratings and the bookmark. */
export type SearchAction = "like" | "dislike" | "want";

type ResultState = Partial<Pick<SearchResult, "user_value" | "wanted">>;

/** What one action of a search row does: the new state, how to undo it, the toast and the request. */
export type SearchActionPlan = {
  patch: ResultState;
  /** The state after "Undo" or a failed request. */
  back: ResultState;
  toast: MessageKey;
  /** The toast links to the "Буду смотреть" list. */
  wantLink: boolean;
  request: { kind: "rating"; value: 1 | -1 } | { kind: "want" } | { kind: "unwant" };
};

/** The plan of an action on a search result; `null` when it changes nothing. */
export function planSearchAction(
  item: Pick<SearchResult, "user_value" | "wanted">,
  action: SearchAction,
): SearchActionPlan | null {
  if (action === "want") {
    const on = item.wanted !== true;
    return {
      patch: { wanted: on },
      back: { wanted: !on },
      toast: on ? "feed.toastWant" : "want.removed",
      wantLink: on,
      request: on ? { kind: "want" } : { kind: "unwant" },
    };
  }
  const value = action === "like" ? 1 : -1;
  if (item.user_value === value) return null;
  return {
    // a rating takes the movie off the list
    patch: { user_value: value, wanted: false },
    back: { user_value: item.user_value, wanted: item.wanted === true },
    toast: action === "like" ? "feed.toastLike" : "feed.toastDislike",
    wantLink: false,
    request: { kind: "rating", value },
  };
}
