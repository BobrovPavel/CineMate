// Pure logic of the feed filters ("what to watch today"): the address is the state.

import type { Lang } from "./locale";

/** "Up to 2 hours" and "Since 2010": the only values the chips offer (and the address accepts). */
export const SHORT_RUNTIME = 120;
export const RECENT_YEAR = 2010;

export type FeedType = "movie" | "tv";
export type FeedFilterState = {
  type?: FeedType;
  genre?: number;
  maxRuntime?: number;
  yearFrom?: number;
};

/** The chips of the row, in the order they are shown. */
export type FeedChip = "movie" | "tv" | "short" | "recent" | "genre";
export const CHIP_ORDER: readonly FeedChip[] = ["genre", "movie", "tv", "short", "recent"];

/** Chips whose presence depends on the API answer; the others are shown from the start. */
export function dependsOnOptions(chip: FeedChip): boolean {
  return chip !== "short" && chip !== "recent";
}

/** `options` of `GET /api/recommendations`: what the API offers. */
export type FeedOptions = {
  genres: { id: number; name: string; name_ru: string }[];
  types: FeedType[];
};

type ParamsLike = { get(name: string): string | null };

/** The filters of an address; unknown parameters and values the chips cannot make are ignored. */
export function parseFeedParams(params: ParamsLike): FeedFilterState {
  const state: FeedFilterState = {};
  const type = params.get("type");
  if (type === "movie" || type === "tv") state.type = type;
  const genre = params.get("genre");
  if (genre !== null && /^\d{1,7}$/.test(genre) && Number(genre) >= 1) state.genre = Number(genre);
  if (params.get("max_runtime") === String(SHORT_RUNTIME)) state.maxRuntime = SHORT_RUNTIME;
  if (params.get("year_from") === String(RECENT_YEAR)) state.yearFrom = RECENT_YEAR;
  return state;
}

/** The query of the filters, in a fixed order (it is also the key of a saved feed). */
export function feedQuery(state: FeedFilterState): string {
  const params = new URLSearchParams();
  if (state.type) params.set("type", state.type);
  if (state.genre !== undefined) params.set("genre", String(state.genre));
  if (state.maxRuntime !== undefined) params.set("max_runtime", String(state.maxRuntime));
  if (state.yearFrom !== undefined) params.set("year_from", String(state.yearFrom));
  return params.toString();
}

/** `/recommendations?genre=35&max_runtime=120`: only what is set. */
export function feedHref(state: FeedFilterState): string {
  const query = feedQuery(state);
  return query ? `/recommendations?${query}` : "/recommendations";
}

export function isChipActive(state: FeedFilterState, chip: FeedChip): boolean {
  switch (chip) {
    case "movie":
    case "tv":
      return state.type === chip;
    case "short":
      return state.maxRuntime !== undefined;
    case "recent":
      return state.yearFrom !== undefined;
    case "genre":
      return state.genre !== undefined;
  }
}

export function activeChips(state: FeedFilterState): FeedChip[] {
  return CHIP_ORDER.filter((chip) => isChipActive(state, chip));
}

export function filterCount(state: FeedFilterState): number {
  return activeChips(state).length;
}

/** The chips to show: a genre only when the API offered some, the types only when it offered
 *  both (one type leaves nothing to choose); a chip that is on stays so it can be taken off. */
export function visibleChips(options: FeedOptions, state: FeedFilterState = {}): FeedChip[] {
  return CHIP_ORDER.filter((chip) => {
    if (isChipActive(state, chip)) return true;
    if (chip === "movie" || chip === "tv") return options.types.length > 1;
    if (chip === "genre") return options.genres.length > 0;
    return true;
  });
}

/** A touch on a chip: takes the filter off when it is on, otherwise sets it. `genre` is the
 *  chosen genre (the "Genre" chip has no value of its own). A type replaces the other type. */
export function toggleChip(state: FeedFilterState, chip: FeedChip, genre?: number): FeedFilterState {
  const next: FeedFilterState = { ...state };
  if (isChipActive(state, chip)) {
    if (chip === "movie" || chip === "tv") delete next.type;
    else if (chip === "short") delete next.maxRuntime;
    else if (chip === "recent") delete next.yearFrom;
    else delete next.genre;
    return next;
  }
  if (chip === "movie" || chip === "tv") next.type = chip;
  else if (chip === "short") next.maxRuntime = SHORT_RUNTIME;
  else if (chip === "recent") next.yearFrom = RECENT_YEAR;
  else if (genre !== undefined) next.genre = genre;
  return next;
}

export function sameFilters(a: FeedFilterState, b: FeedFilterState): boolean {
  return feedQuery(a) === feedQuery(b);
}

export function genreLabel(genre: FeedOptions["genres"][number], lang: Lang): string {
  return lang === "ru" ? genre.name_ru || genre.name : genre.name;
}

/** The name of the chosen genre for the chip (the id when the API does not list it any more). */
export function chosenGenreName(state: FeedFilterState, options: FeedOptions, lang: Lang): string | null {
  if (state.genre === undefined) return null;
  const found = options.genres.find((g) => g.id === state.genre);
  return found ? genreLabel(found, lang) : null;
}
