import type { ProfileItem, WatchlistItem } from "./api";
import { displayGenres } from "./titles";

export type ProfileStats = {
  total: number;
  liked: number;
  /** The genre most often found among liked movies; `null` when there is none. */
  favoriteGenre: string | null;
};

/** Counts for the stat tiles. Ties go to the genre met first (the list is newest first). */
export function profileStats(items: ProfileItem[], lang: string): ProfileStats {
  const counts = new Map<string, number>();
  let liked = 0;
  for (const item of items) {
    if (item.value !== 1) continue;
    liked += 1;
    for (const genre of new Set(displayGenres(item, lang))) {
      counts.set(genre, (counts.get(genre) ?? 0) + 1);
    }
  }
  let favoriteGenre: string | null = null;
  let best = 0;
  for (const [genre, n] of counts) {
    if (n > best) {
      best = n;
      favoriteGenre = genre;
    }
  }
  return { total: items.length, liked, favoriteGenre: favoriteGenre && capitalize(favoriteGenre) };
}

/** "боевик" -> "Боевик"; only the first letter changes. */
export function capitalize(text: string): string {
  const [first = ""] = Array.from(text);
  return first.toUpperCase() + text.slice(first.length);
}

/** Rated movies plus the "Буду смотреть" list ("want"; not a rating, so not in "all"). */
export type ProfileSegment = "all" | "liked" | "disliked" | "want";

export function filterBySegment(items: ProfileItem[], segment: ProfileSegment): ProfileItem[] {
  if (segment === "all") return items;
  if (segment === "want") return [];
  const value = segment === "liked" ? 1 : -1;
  return items.filter((item) => item.value === value);
}

/** Number of movies in each tab: "all" is the ratings, "want" the list. */
export function segmentCounts(
  items: ProfileItem[],
  watchlist: WatchlistItem[],
): Record<ProfileSegment, number> {
  const liked = items.filter((item) => item.value === 1).length;
  return {
    all: items.length,
    liked,
    disliked: items.length - liked,
    want: watchlist.length,
  };
}

/** The list without the movie (rated or removed); the others are the same objects. */
export function withoutWatchlistItem(items: WatchlistItem[], movieId: number): WatchlistItem[] {
  return items.filter((item) => item.movie_id !== movieId);
}

/** A movie of the list as a rated one, for the rating that takes it off the list. */
export function ratedFromWatchlist(item: WatchlistItem, value: 1 | -1): ProfileItem {
  return {
    movie_id: item.movie_id,
    title: item.title,
    title_ru: item.title_ru,
    year: item.year,
    poster_path: item.poster_path,
    value,
    genres: item.genres,
    genres_ru: item.genres_ru,
  };
}

/** The tab to show first: an empty "all" with a non-empty list opens the list. */
export function initialSegment(items: ProfileItem[], watchlist: WatchlistItem[]): ProfileSegment {
  return items.length === 0 && watchlist.length > 0 ? "want" : "all";
}

/** Copy of `items` where the movie has a new rating; the others are the same objects. */
export function withValue(items: ProfileItem[], movieId: number, value: 1 | -1): ProfileItem[] {
  return items.map((item) => (item.movie_id === movieId ? { ...item, value } : item));
}

export const SECRET_LINK = "secret_link";

/** The personal link for a token; the token only ever lives in the path of this URL. */
export function loginUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/login/${encodeURIComponent(token)}`;
}

/** The token of a `/login/<token>` path segment, `null` if it cannot be a link token. */
export function tokenFromParam(param: string | string[] | undefined): string | null {
  const raw = Array.isArray(param) ? param[0] : param;
  if (!raw) return null;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return /^[A-Za-z0-9_-]{16,256}$/.test(value) ? value : null;
}

export type SaveCardState = "offer" | "saved";

/** What the "Save your profile" card shows: the offer, or the saved state with sign-out. */
export function saveCardState(saved: boolean): SaveCardState {
  return saved ? "saved" : "offer";
}

/** Whether "Start over" must warn that the saved profile stays reachable by its link. */
export function restartKeepsSaved(saved: boolean): boolean {
  return saved;
}

export type OAuthProvider = "yandex" | "vk" | "google" | "telegram" | "email" | "passkey";

const OAUTH_PROVIDERS: OAuthProvider[] = ["yandex", "vk", "google", "telegram", "email", "passkey"];

/** Providers that are a plain link to the start address; Telegram is a widget, email a form
 * and a passkey a browser prompt instead. */
export function isRedirectProvider(provider: OAuthProvider): boolean {
  return provider !== "telegram" && provider !== "email" && provider !== "passkey";
}

/** Whether the text can be sent as an address (the server checks it again). */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value.trim());
}

export type EmailRequestResult = "sent" | "invalid" | "limit" | "error";

/** What the email form says for the status of the request; 200 is the same for any address. */
export function emailRequestResult(status: number | null): EmailRequestResult {
  if (status === 200) return "sent";
  if (status === 422) return "invalid";
  if (status === 429) return "limit";
  return "error";
}

/** The sign-in methods to offer: known providers the server lists, in a fixed order. */
export function oauthProviders(listed: string[] | undefined): OAuthProvider[] {
  return OAUTH_PROVIDERS.filter((p) => listed?.includes(p));
}

/** Full-page address that sends the browser to the provider. */
export function oauthStartUrl(provider: OAuthProvider): string {
  return `/api/oauth/${provider}/start`;
}

export type OAuthNotice = { kind: "ok" } | { kind: "error"; reason: "denied" | "failed" };

/** What the profile page says after coming back from a provider; `null` for a plain visit. */
export function oauthNotice(search: string): OAuthNotice | null {
  const params = new URLSearchParams(search);
  if (params.get("oauth") === "ok") return { kind: "ok" };
  const error = params.get("oauth_error");
  if (error === null) return null;
  return { kind: "error", reason: error === "denied" ? "denied" : "failed" };
}

export const PROFILE_LIST_PARAM = "list";

/** The profile on the "Буду смотреть" tab: where the toast link after a bookmark goes. */
export const WANT_LIST_HREF = `/profile?${PROFILE_LIST_PARAM}=want`;

const SEGMENTS: ProfileSegment[] = ["all", "liked", "disliked", "want"];

/** The tab named by `?list=`; an unknown, empty or missing value is "no parameter" (`null`). */
export function parseListParam(search: string): ProfileSegment | null {
  const value = new URLSearchParams(search).get(PROFILE_LIST_PARAM);
  return SEGMENTS.find((segment) => segment === value) ?? null;
}

/** The address of the page for a tab: `?list=` is replaced, other parameters and the hash stay. */
export function listUrl(
  pathname: string,
  search: string,
  hash: string,
  segment: ProfileSegment,
): string {
  const params = new URLSearchParams(search);
  params.set(PROFILE_LIST_PARAM, segment);
  return `${pathname}?${params.toString()}${hash}`;
}

/** `search` without the named parameters, as a query string (with `?`) or `""`. */
export function withoutParams(search: string, names: string[]): string {
  const params = new URLSearchParams(search);
  for (const name of names) params.delete(name);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}
