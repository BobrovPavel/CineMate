// Pure logic of the movie page (DESIGN.md section 12, "Фильм"): meta line, reactions, initials.

import type { MovieDetail, RecommendationItem, SeenType } from "./api";
import { loadFeed } from "./feed";
import { formatRuntime, formatSeasons } from "./movie";
import type { Translate } from "./i18n";
import type { Lang } from "./locale";
import type { FeedReaction } from "./feedCard";
import { displayGenres } from "./titles";

/** Most genres written in the meta line. */
export const META_GENRES = 2;

/** "2021 · 2 h 35 min · Sci-Fi, Drama · 12+"; a series starts with "Series". Missing parts are left out. */
export function movieMeta(
  movie: Pick<
    MovieDetail,
    "type" | "year" | "runtime" | "number_of_seasons" | "number_of_episodes" | "genres" | "genres_ru" | "certification"
  >,
  lang: Lang,
  t: Translate,
): string {
  const isTv = movie.type === "tv";
  const duration = isTv
    ? formatSeasons(movie.number_of_seasons, movie.number_of_episodes, lang)
    : formatRuntime(movie.runtime, t);
  const parts: (string | number | null)[] = [
    isTv ? t("ui.seriesBadge") : null,
    movie.year,
    duration,
    displayGenres(movie, lang).slice(0, META_GENRES).join(", ") || null,
    movie.certification,
  ];
  return parts.filter((part) => part !== null && part !== "").join(" · ");
}

/** The pressed state of the strip for a movie that comes from the API. */
export function reactionState(movie: Pick<MovieDetail, "user_value" | "user_mark">) {
  return {
    liked: movie.user_value === 1,
    disliked: movie.user_value === -1,
    watched: movie.user_mark === "watched",
  };
}

/** Whether the reaction is already set (pressing it again changes nothing). */
export function isReactionSet(
  movie: Pick<MovieDetail, "user_value" | "user_mark">,
  reaction: FeedReaction,
): boolean {
  const state = reactionState(movie);
  if (reaction === "like") return state.liked;
  if (reaction === "dislike") return state.disliked;
  if (reaction === "watched") return state.watched;
  return movie.user_mark === "not_interested";
}

/** The movie with the reaction applied; a like/dislike and a seen mark are independent. */
export function withReaction(movie: MovieDetail, reaction: FeedReaction): MovieDetail {
  if (reaction === "like") return { ...movie, user_value: 1 };
  if (reaction === "dislike") return { ...movie, user_value: -1 };
  const mark: SeenType = reaction === "watched" ? "watched" : "not_interested";
  return { ...movie, user_mark: mark };
}

/** Up to two capital letters for the photo of an actor without a picture. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const letters =
    words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]];
  return letters.map((word) => Array.from(word)[0].toUpperCase()).join("");
}

/** The title moves into the sticky bar once the `h1` has scrolled up under it. */
export function titleInBar(headingBottom: number, barBottom: number): boolean {
  return headingBottom <= barBottom;
}

/** The card the feed showed for this movie (same tab, 30 min), to explain "why you". */
export function feedItemFor(
  store: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  movieId: number,
): { item: RecommendationItem; strategy: "collaborative" | "fallback" } | null {
  const saved = loadFeed<RecommendationItem>(store);
  const item = saved?.items.find((c) => c.movie.id === movieId);
  return saved && item ? { item, strategy: saved.strategy } : null;
}

/** Undoes one failed reaction without touching the other independent field. */
export function rollbackReaction(
  current: MovieDetail,
  previous: MovieDetail,
  reaction: FeedReaction,
): MovieDetail {
  return reaction === "like" || reaction === "dislike"
    ? { ...current, user_value: previous.user_value }
    : { ...current, user_mark: previous.user_mark };
}
