import type { CatalogFacets } from "./catalog";
import { feedQuery, type FeedFilterState, type FeedOptions } from "./feedFilters";
import type { Franchise } from "./franchise";
import { langFromPathname } from "./langPath";
import { randomQuery, type RandomAnswer } from "./randomMovie";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "";

/** Header with the language of the page: the API takes texts, TMDB language and the pool from it. */
export const PAGE_LANG_HEADER = "X-Page-Lang";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (typeof window !== "undefined" && !headers.has(PAGE_LANG_HEADER)) {
    headers.set(PAGE_LANG_HEADER, langFromPathname(window.location.pathname));
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (!response.ok) {
    throw new ApiError(
      response.status,
      `Запрос ${path} завершился ошибкой ${response.status}`,
    );
  }
  return (await response.json()) as T;
}

export type OnboardingCard = {
  movie_id: number;
  title: string;
  title_ru: string | null;
  year: number | null;
  poster_path: string | null;
  genres: string[];
  /** Russian names, same order as `genres` (see `displayGenres`); absent in answers cached earlier. */
  genres_ru?: string[];
};

export type WriteResult = { ok: boolean; rated_count: number };

export const TMDB_IMAGE_BASE = "/tmdb/t/p/w500";

export function openSession(): Promise<{ user_id: number }> {
  return apiFetch("/api/session", { method: "POST" });
}

export function fetchOnboarding(limit = 20): Promise<OnboardingCard[]> {
  return apiFetch(`/api/onboarding?limit=${limit}`);
}

export function postRating(
  movieId: number,
  value: 1 | -1,
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch("/api/ratings", {
    method: "POST",
    body: JSON.stringify({ movie_id: movieId, value }),
    keepalive,
  });
}

/** Profile only: drops the rating and sets the mark in one request (no feed event is logged). */
export function postClearRating(
  movieId: number,
  mark: "watched" | "not_interested",
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch(`/api/ratings/${movieId}/clear`, {
    method: "POST",
    body: JSON.stringify({ mark }),
    keepalive,
  });
}

export function postNotSeen(
  movieId: number,
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch("/api/seen", {
    method: "POST",
    body: JSON.stringify({ movie_id: movieId, type: "not_seen" }),
    keepalive,
  });
}

export type RecommendationItem = {
  movie: {
    id: number;
    title: string;
    title_ru: string | null;
    year: number | null;
    poster_path: string | null;
    genres: string[];
    genres_ru?: string[];
    runtime: number | null;
  };
  score: number;
  liked_by: number;
  because_of: { movie_id: number; title: string; title_ru: string | null }[];
  because_taste: {
    kind: string;
    id: string;
    name: string;
    name_ru?: string;
  } | null;
  twin: { common: number; of: number } | null;
  collection: {
    id: number;
    name: string;
    parts: number;
    unseen: number;
    mode: "first" | "next" | "best";
    rated_parts: number[];
  } | null;
  /** At most two ratings for the card, already in display order. */
  ratings: FeedRating[];
  type: "movie" | "tv";
};

export type FeedRating = {
  source: string;
  label: string;
  value: number;
  scale: "10" | "%";
  votes: number | null;
  url: string | null;
};

export type RecommendationsResponse = {
  strategy: "collaborative" | "fallback";
  session_id: string;
  items: RecommendationItem[];
  next_offset: number;
  has_more: boolean;
  /** The genres and types the user can filter by (at least 10 movies left in each). */
  options?: FeedOptions;
};

export type SeenType = "not_seen" | "watched" | "not_interested";
/** What `user_mark` of a movie can be: a seen mark or the "Буду смотреть" list. */
export type MovieMark = SeenType | "want";

/** Later pages repeat the filters of the first one (otherwise the API answers 409). */
export function fetchRecommendations(
  limit = 20,
  page?: { sessionId: string; offset: number },
  filters: FeedFilterState = {},
  signal?: AbortSignal,
): Promise<RecommendationsResponse> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (page) {
    query.set("session_id", page.sessionId);
    query.set("offset", String(page.offset));
  }
  const chosen = feedQuery(filters);
  const suffix = chosen ? `&${chosen}` : "";
  return apiFetch(`/api/recommendations?${query}${suffix}`, { signal });
}

export function postReactionRating(
  movieId: number,
  value: 1 | -1,
  sessionId: string,
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch("/api/ratings", {
    method: "POST",
    body: JSON.stringify({ movie_id: movieId, value, session_id: sessionId }),
    keepalive,
  });
}

export function postReactionSeen(
  movieId: number,
  type: SeenType,
  sessionId: string,
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch("/api/seen", {
    method: "POST",
    body: JSON.stringify({ movie_id: movieId, type, session_id: sessionId }),
    keepalive,
  });
}

export type ProfileItem = {
  movie_id: number;
  title: string;
  title_ru: string | null;
  year: number | null;
  poster_path: string | null;
  value: 1 | -1;
  genres: string[];
  /** Russian names, same order as `genres` (see `displayGenres`); absent in answers cached earlier. */
  genres_ru?: string[];
};

export type Me = {
  user_id: number;
  pool: "ru" | "world";
  rated_count: number;
  /** The profile has a way in (see `Profile.saved`). */
  saved?: boolean;
};

/** The explicit choice of the recommendation base (profile settings). */
export function postPool(pool: Me["pool"]): Promise<{ user_id: number; pool: Me["pool"] }> {
  return apiFetch("/api/pool", { method: "POST", body: JSON.stringify({ pool }) });
}

/** What the visitor did with some movies (a rating and/or a mark); movies without either are left out. */
export type MovieReaction = {
  movie_id: number;
  user_value: 1 | -1 | null;
  user_mark: "want" | "watched" | "not_interested" | null;
};

/** The own reactions to at most `REACTIONS_BATCH` movies at once. */
export const REACTIONS_BATCH = 60;

export function fetchReactions(ids: number[]): Promise<MovieReaction[]> {
  return apiFetch(`/api/reactions?ids=${ids.join(",")}`);
}

export function fetchMe(): Promise<Me> {
  return apiFetch("/api/me");
}

/** A "save your profile" prompt was shown or clicked; `reason` is why it was offered. */
export function postSavePromptEvent(
  action: "shown" | "clicked",
  reason: string,
): Promise<{ ok: boolean }> {
  return apiFetch("/api/save-prompt", {
    method: "POST",
    body: JSON.stringify({ action, reason }),
  });
}

export function resetSession(): Promise<{
  user_id: number;
  pool: "ru" | "world";
}> {
  return apiFetch("/api/session/reset", { method: "POST" });
}

export type Profile = {
  items: ProfileItem[];
  /** The profile has at least one way to sign in, so it survives a lost cookie. */
  saved: boolean;
  /** Connected sign-in methods, e.g. `secret_link`. */
  providers: string[];
  /** Sign-in services of this person's pool (ru: Yandex ID, VK ID; world: Google, Telegram, email),
   * only those the server has keys for. */
  oauth_providers?: string[];
};

export function fetchProfile(): Promise<Profile> {
  return apiFetch("/api/profile");
}

/** A new secret link token; the previous link stops working. Shown once. */
export function createProfileLink(): Promise<{ token: string }> {
  return apiFetch("/api/profile/link", { method: "POST" });
}

/** Bot name and return address for the Telegram login widget (also sets the state cookie). */
export function telegramWidget(): Promise<{ bot: string; auth_url: string }> {
  return apiFetch("/api/oauth/telegram/widget");
}

/** Sign in with a secret link token: this device switches to the saved profile. */
export function loginWithLink(
  token: string,
): Promise<{ user_id: number; pool: "ru" | "world" }> {
  return apiFetch("/api/login", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

/** Send a one-time sign-in link to an email address (world pool). The answer is the same
 * whether or not the address has a profile. */
export function requestEmailLink(email: string): Promise<{ ok: boolean }> {
  return apiFetch("/api/email/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

/** Use the link from the letter: this device switches to the profile of the address. */
export function loginWithEmailLink(
  token: string,
): Promise<{ user_id: number; pool: "ru" | "world" }> {
  return apiFetch("/api/email/verify", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

/** Options to add a passkey to this profile (`navigator.credentials.create`). */
export function passkeyRegisterOptions(): Promise<Record<string, unknown>> {
  return apiFetch("/api/passkey/register/options", { method: "POST" });
}

/** Send the new passkey; the profile is saved once the server accepts it. */
export function passkeyRegisterVerify(
  credential: Record<string, unknown>,
): Promise<{ ok: boolean }> {
  return apiFetch("/api/passkey/register/verify", {
    method: "POST",
    body: JSON.stringify({ credential }),
  });
}

/** Options to sign in with a passkey (`navigator.credentials.get`); needs no session. */
export function passkeyLoginOptions(): Promise<Record<string, unknown>> {
  return apiFetch("/api/passkey/login/options", { method: "POST" });
}

/** Send the signed answer: this device switches to the profile of the passkey. */
export function passkeyLoginVerify(
  credential: Record<string, unknown>,
): Promise<{ user_id: number; pool: "ru" | "world" }> {
  return apiFetch("/api/passkey/login/verify", {
    method: "POST",
    body: JSON.stringify({ credential }),
  });
}

export function logout(): Promise<{ user_id: number; pool: "ru" | "world" }> {
  return apiFetch("/api/session/logout", { method: "POST" });
}

export type SearchResult = {
  tmdb_type: "movie" | "tv";
  tmdb_id: number;
  title: string;
  original_title: string | null;
  year: number | null;
  poster_path: string | null;
  movie_id: number | null;
  user_value: 1 | -1 | null;
  /** On the "Буду смотреть" list; absent in answers cached earlier. */
  wanted?: boolean;
  ratings: FeedRating[];
};

export function searchMovies(
  query: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  return apiFetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
}

/** A page of `GET /api/search/titles`: the whole base by text and/or filters. */
export type TitlesPage = {
  total: number;
  page: number;
  pages: number;
  page_size: number;
  /** The order applied; `relevance` for a text search. */
  sort: string;
  sorts: string[];
  items: SearchResult[];
};

export function searchTitles(
  params: URLSearchParams,
  page: number,
  signal?: AbortSignal,
): Promise<TitlesPage> {
  const query = new URLSearchParams(params);
  if (page > 1) query.set("page", String(page));
  return apiFetch(`/api/search/titles?${query}`, { signal });
}

/** Options of the search filters: the whole base, not the public set. */
export function searchFacets(
  type: "movie" | "tv" | undefined,
  signal?: AbortSignal,
): Promise<CatalogFacets> {
  return apiFetch(`/api/search/facets${type ? `?type=${type}` : ""}`, { signal });
}

/** "Not sure what to watch?": a random good movie; works without a profile. */
export function getRandom(
  filters: FeedFilterState,
  shown: readonly number[],
  signal?: AbortSignal,
): Promise<RandomAnswer> {
  const query = randomQuery(filters, shown);
  return apiFetch(`/api/random${query ? `?${query}` : ""}`, { signal });
}

export function resolveMovie(
  tmdbType: "movie" | "tv",
  tmdbId: number,
): Promise<{ id: number }> {
  return apiFetch("/api/movies/resolve", {
    method: "POST",
    body: JSON.stringify({ tmdb_type: tmdbType, tmdb_id: tmdbId }),
  });
}

export function postWatched(movieId: number): Promise<WriteResult> {
  return apiFetch("/api/seen", {
    method: "POST",
    body: JSON.stringify({ movie_id: movieId, type: "watched" }),
  });
}

export type CategoryKind = "collection" | "studio" | "genre" | "anime";

/** A category moved down (by the rule or by hand), shown by the user, or kept by the share rule. */
export type CategoryPref = {
  kind: CategoryKind;
  key: string;
  name: string;
  /** Russian name (see `displayName`); absent in answers cached earlier. */
  name_ru?: string;
  disliked: number;
  rated: number;
  show: boolean;
  /**
   * Computed by the API: `hidden` (the rule lowers it), `hidden_manual` (lowered by the user),
   * `shown` (returned by the user) or `kept` (enough dislikes, but under `share_percent`).
   */
  state: CategoryState;
  /** The rule's dislike share in percent (for the explanation of `kept`). */
  share_percent?: number;
};

export type CategoryState = "hidden" | "hidden_manual" | "shown" | "kept";

/** `show` keeps the category in the feed, `hide` lowers it by hand, `auto` lets the rule decide. */
export type CategoryMode = "show" | "hide" | "auto";

export function fetchCategoryPrefs(): Promise<CategoryPref[]> {
  return apiFetch("/api/category-prefs");
}

export function postCategoryMode(
  kind: CategoryKind,
  key: string,
  mode: CategoryMode,
): Promise<WriteResult> {
  return apiFetch("/api/category-prefs", {
    method: "POST",
    body: JSON.stringify({ kind, key, mode }),
  });
}

/** A movie the user rated inside a category (titles in both languages, see `displayTitle`). */
export type CategoryMovie = {
  movie_id: number;
  title: string;
  title_ru: string | null;
  year: number | null;
  poster_path: string | null;
  value: 1 | -1;
};

export function fetchCategoryMovies(
  kind: CategoryKind,
  key: string,
): Promise<CategoryMovie[]> {
  return apiFetch(
    `/api/category-prefs/${kind}/${encodeURIComponent(key)}/movies`,
  );
}

export type RatingSource = {
  source: string;
  label: string;
  value: number;
  scale: "10" | "%";
  votes: number | null;
  url: string | null;
};

export type CastMember = {
  id: number;
  name: string;
  character: string | null;
  profile_path: string | null;
};

export type MovieDetail = {
  id: number;
  title: string;
  title_ru: string | null;
  original_title: string | null;
  year: number | null;
  overview: string | null;
  /** Language of `overview` and `tagline`: the Russian page may get English text (`lang="en"`). */
  overview_lang?: "en" | "ru" | null;
  tagline_lang?: "en" | "ru" | null;
  poster_path: string | null;
  genres: string[];
  /** Russian names, same order as `genres` (see `displayGenres`); absent in answers cached earlier. */
  genres_ru?: string[];
  runtime: number | null;
  display_title: string;
  second_title: string | null;
  type: "movie" | "tv";
  number_of_seasons: number | null;
  number_of_episodes: number | null;
  tagline: string | null;
  certification: string | null;
  keywords: string[];
  studios: string[];
  countries: string[];
  collection: string | null;
  franchise?: Franchise | null;
  budget: number | null;
  revenue: number | null;
  directors: { id: number; name: string }[];
  writers: { id: number; name: string }[];
  producers: { id: number; name: string }[];
  composers: { id: number; name: string }[];
  creators: { id: number; name: string }[];
  cast: CastMember[];
  ratings: RatingSource[];
  user_value: 1 | -1 | null;
  user_mark: MovieMark | null;
};

export function fetchMovie(id: number): Promise<MovieDetail> {
  return apiFetch(`/api/movies/${id}`);
}

/** A movie of the "Буду смотреть" list (titles and genres in both languages). */
export type WatchlistItem = {
  movie_id: number;
  title: string;
  title_ru: string | null;
  year: number | null;
  poster_path: string | null;
  genres: string[];
  genres_ru?: string[];
  added_at: string | null;
};

export function fetchWatchlist(): Promise<WatchlistItem[]> {
  return apiFetch("/api/watchlist");
}

/** Puts a movie on the list; `sessionId` makes it a `want` reaction of a feed session. */
export function postWatchlist(
  movieId: number,
  sessionId?: string,
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch("/api/watchlist", {
    method: "POST",
    body: JSON.stringify({ movie_id: movieId, session_id: sessionId }),
    keepalive,
  });
}

export function deleteWatchlist(
  movieId: number,
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch(`/api/watchlist/${movieId}`, { method: "DELETE", keepalive });
}

/** The marks the "Смотрел без оценки" and "Скрытые фильмы" sections show. */
export type ExcludedMark = "watched" | "not_interested";

export function fetchMarks(type: ExcludedMark): Promise<WatchlistItem[]> {
  return apiFetch(`/api/marks?type=${type}`);
}

/** Drops a `watched` / `not_interested` mark; the movie may return to the feed. */
export function deleteSeen(
  movieId: number,
  keepalive = false,
): Promise<WriteResult> {
  return apiFetch(`/api/seen/${movieId}`, { method: "DELETE", keepalive });
}

export type ImportSource = "imdb" | "letterboxd";
export type ImportUnmatchedReason =
  | "not_found"
  | "ambiguous"
  | "no_year"
  | "tmdb_error";

export type ImportJob = {
  id: number;
  source: ImportSource;
  status: "pending" | "running" | "done" | "failed";
  total: number;
  processed: number;
  found: number;
  not_found: number;
  imported: number;
  already_rated: number;
  unmatched: {
    title: string | null;
    year: number | null;
    reason: ImportUnmatchedReason;
  }[];
  error: string | null;
};

/** The file goes as the request body; the server matches it in the background (`202`). */
export async function uploadImport(
  file: File,
  source: ImportSource,
): Promise<ImportJob> {
  const response = await fetch(`${API_URL}/api/import?source=${source}`, {
    method: "POST",
    body: file,
    headers: { "Content-Type": "application/octet-stream" },
    credentials: "include",
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      `Импорт завершился ошибкой ${response.status}`,
    );
  }
  return (await response.json()) as ImportJob;
}

export function fetchImportJob(id: number): Promise<ImportJob> {
  return apiFetch(`/api/import/${id}`);
}
