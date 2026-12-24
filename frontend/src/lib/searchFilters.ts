import { SORTS, type CatalogFacets, type MovieType, type Sort } from "./catalog";
import { countryNames } from "./movie";
import type { Lang } from "./locale";
import { normalizeQuery } from "./search";

/** The sort of a search without text: the API's own default (not the catalogue's). */
export const SEARCH_DEFAULT_SORT: Sort = "popular";

/** Everything the search screen shows is a function of this, and it lives in the address. */
export type SearchState = {
  q: string;
  genre?: number;
  year?: number;
  decade?: number;
  country?: string;
  type?: MovieType;
  sort: Sort;
};

/** The filter fields of `SearchState` (everything but the text). */
export type SearchFilterKey = "genre" | "year" | "decade" | "country" | "type" | "sort";

export const EMPTY_SEARCH: SearchState = { q: "", sort: SEARCH_DEFAULT_SORT };

type ParamsLike = { get(name: string): string | null };

function int(raw: string | null, min: number, max: number): number | undefined {
  if (raw === null || !/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return value >= min && value <= max ? value : undefined;
}

/** The state of an address: unknown parameters and malformed values are ignored. */
export function parseSearchParams(params: ParamsLike): SearchState {
  const state: SearchState = {
    q: (params.get("q") ?? "").slice(0, 100),
    sort: SEARCH_DEFAULT_SORT,
  };
  const genre = int(params.get("genre"), 1, 1_000_000);
  if (genre !== undefined) state.genre = genre;
  const year = int(params.get("year"), 1850, 2200);
  const decade = int(params.get("decade"), 1850, 2200);
  // A year and a decade together make no sense: the year wins.
  if (year !== undefined) state.year = year;
  else if (decade !== undefined && decade % 10 === 0) state.decade = decade;
  const country = (params.get("country") ?? "").toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) state.country = country;
  const type = params.get("type");
  if (type === "movie" || type === "tv") state.type = type;
  const sort = params.get("sort");
  if ((SORTS as readonly string[]).includes(sort ?? "")) state.sort = sort as Sort;
  return state;
}

/** The filters set, in the order the chips show them. */
export function activeFilters(state: SearchState): SearchFilterKey[] {
  const keys: SearchFilterKey[] = [];
  if (state.genre !== undefined) keys.push("genre");
  if (state.year !== undefined) keys.push("year");
  if (state.decade !== undefined) keys.push("decade");
  if (state.country) keys.push("country");
  if (state.type) keys.push("type");
  return keys;
}

/** How many filters are chosen (the sort is an order, not a filter). */
export function filterCount(state: SearchState): number {
  return activeFilters(state).length;
}

export function hasText(state: SearchState): boolean {
  return normalizeQuery(state.q).length > 0;
}

/** Nothing to search for: the screen shows the recent queries. */
export function isBlank(state: SearchState): boolean {
  return !hasText(state) && filterCount(state) === 0;
}

/** `/search?q=…&genre=…`: only what is set; the default sort stays out of the address. */
export function searchHref(state: SearchState): string {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.genre !== undefined) params.set("genre", String(state.genre));
  if (state.year !== undefined) params.set("year", String(state.year));
  else if (state.decade !== undefined) params.set("decade", String(state.decade));
  if (state.country) params.set("country", state.country);
  if (state.type) params.set("type", state.type);
  if (state.sort !== SEARCH_DEFAULT_SORT) params.set("sort", state.sort);
  const query = params.toString();
  return query ? `/search?${query}` : "/search";
}

/** One change of a filter; a year and a decade exclude each other (the last choice wins). */
export function changeSearch(state: SearchState, change: Partial<SearchState>): SearchState {
  const next: SearchState = { ...state, ...change };
  if (change.year !== undefined) delete next.decade;
  else if (change.decade !== undefined) delete next.year;
  for (const key of ["genre", "year", "decade", "country", "type"] as const) {
    if (next[key] === undefined) delete next[key];
  }
  return next;
}

/** Takes one filter off. */
export function removeFilter(state: SearchState, key: SearchFilterKey): SearchState {
  const next = { ...state };
  if (key === "sort") next.sort = SEARCH_DEFAULT_SORT;
  else delete next[key];
  return next;
}

/** "Reset all": the filters and the sort go, the text stays. */
export function resetFilters(state: SearchState): SearchState {
  return { q: state.q, sort: SEARCH_DEFAULT_SORT };
}

/** The type changed: what the other section has no movies for is dropped. */
export function carryToFacets(state: SearchState, facets: CatalogFacets): SearchState {
  const next = { ...state };
  if (next.genre !== undefined && !facets.genres.some((g) => g.id === next.genre)) delete next.genre;
  if (next.year !== undefined && !facets.years.some(([y]) => y === next.year)) delete next.year;
  if (next.decade !== undefined && !facets.years.some(([y]) => Math.floor(y / 10) * 10 === next.decade)) {
    delete next.decade;
  }
  if (next.country && !facets.countries.some(([c]) => c === next.country)) delete next.country;
  return next;
}

/** Parameters of `GET /api/search/titles` (without `page`). */
export function titlesParams(state: SearchState): URLSearchParams {
  const params = new URLSearchParams();
  if (hasText(state)) params.set("q", normalizeQuery(state.q));
  else params.set("sort", state.sort);
  if (state.genre !== undefined) params.set("genre", String(state.genre));
  if (state.year !== undefined) params.set("year", String(state.year));
  if (state.decade !== undefined) params.set("decade", String(state.decade));
  if (state.country) params.set("country", state.country);
  if (state.type) params.set("type", state.type);
  return params;
}

/** Text alone goes to the title search that also finds what the base does not have yet; any
 *  filter goes to the search over the whole base. */
export function usesTitlesApi(state: SearchState): boolean {
  return filterCount(state) > 0;
}

/** Plain-text names of the chosen filters for the chips on a phone. */
export function filterLabel(
  key: SearchFilterKey,
  state: SearchState,
  facets: CatalogFacets | null,
  lang: Lang,
  typeLabel: (type: MovieType) => string,
): string {
  switch (key) {
    case "genre": {
      const genre = facets?.genres.find((g) => g.id === state.genre);
      if (!genre) return String(state.genre);
      return lang === "ru" ? genre.name_ru : genre.name_en;
    }
    case "year":
      return String(state.year);
    case "decade":
      return `${state.decade}s`;
    case "country":
      return countryNames([state.country ?? ""], lang)[0];
    case "type":
      return typeLabel(state.type as MovieType);
    default:
      return "";
  }
}

/** Only the answer to the newest request counts: a slow earlier one is dropped on arrival. */
export function createLatest() {
  let current = 0;
  return {
    /** Starts a request; returns its number. */
    next: () => ++current,
    /** The number of the newest request. */
    current: () => current,
    /** Cancels everything in flight. */
    cancel: () => void ++current,
    isCurrent: (id: number) => id === current,
  };
}

/** A change made in the filter fields (all the fields at once, as `CatalogFilters` hands them
 *  over): the new state; a changed type drops what the other section has no movies for. */
export function applyFilters(
  state: SearchState,
  next: Partial<Pick<SearchState, "genre" | "year" | "decade" | "country" | "type" | "sort">>,
  facets: CatalogFacets,
): SearchState {
  const changed = changeSearch(state, { ...next });
  return next.type !== state.type ? carryToFacets(changed, facets) : changed;
}
