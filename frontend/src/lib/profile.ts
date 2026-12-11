import type { ProfileItem } from "./api";
import { displayGenres } from "./titles";

export type ProfileStats = {
  total: number;
  liked: number;
  /** The genre most often found among liked movies; `null` when there is none. */
  favoriteGenre: string | null;
};

/** Counts for the stat tiles. Ties go to the genre met first (the list is newest first). */
export function profileStats(items: ProfileItem[], lang: string = "en"): ProfileStats {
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
