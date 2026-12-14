import type { ProfileItem } from "./api";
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
  return { total: items.length, liked, favoriteGenre };
}

export type ProfileSegment = "all" | "liked" | "disliked";

export function filterBySegment(items: ProfileItem[], segment: ProfileSegment): ProfileItem[] {
  if (segment === "all") return items;
  const value = segment === "liked" ? 1 : -1;
  return items.filter((item) => item.value === value);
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

export type OAuthProvider = "yandex" | "vk";

const OAUTH_PROVIDERS: OAuthProvider[] = ["yandex", "vk"];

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
