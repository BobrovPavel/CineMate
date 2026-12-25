// Pure logic of the movie page (DESIGN.md section 12, "Фильм"): meta line, reactions, initials.

import type { MovieDetail, RecommendationItem, SeenType } from "./api";
import { loadFeed } from "./feed";
import { formatRuntime, formatSeasons } from "./movie";
import type { Translate } from "./i18n";
import type { Lang } from "./locale";
import { reactionRequest, TOAST_KEY, type FeedReaction, type ReactionRequest } from "./feedCard";
import type { MessageKey } from "./i18n";
import { displayGenres } from "./titles";

/** What the reactions need to know about a movie (a feed card keeps only these). */
export type Marked = Pick<MovieDetail, "id" | "user_value" | "user_mark">;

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

/** A repeated "Смотрел" / "Скрыть" press takes the mark off (the other reactions do nothing). */
export function isMarkToggle(
  movie: Pick<MovieDetail, "user_value" | "user_mark">,
  reaction: FeedReaction,
): boolean {
  return (reaction === "watched" || reaction === "hide") && isReactionSet(movie, reaction);
}

/** The movie without its seen mark (`watched` / `not_interested`); a rating stays. */
export function withoutSeenMark<T extends Marked>(movie: T): T {
  return movie.user_mark === "watched" || movie.user_mark === "not_interested"
    ? { ...movie, user_mark: null }
    : movie;
}

/**
 * The movie with the reaction applied; a like/dislike and a seen mark are independent, except
 * that a rating takes the movie off the "Буду смотреть" list (a movie that was watched).
 */
export function withReaction<T extends Marked>(movie: T, reaction: FeedReaction): T {
  const mark = movie.user_mark === "want" ? null : movie.user_mark;
  if (reaction === "like") return { ...movie, user_value: 1, user_mark: mark };
  if (reaction === "dislike") return { ...movie, user_value: -1, user_mark: mark };
  const seen: SeenType = reaction === "watched" ? "watched" : "not_interested";
  return { ...movie, user_mark: seen };
}

/** Whether the movie is on the "Буду смотреть" list. */
export function isWanted(movie: Pick<MovieDetail, "user_mark">): boolean {
  return movie.user_mark === "want";
}

/** The bookmark of the movie page: hidden for a rated movie (it was watched, the server says 409). */
export function canWant(movie: Pick<MovieDetail, "user_value">): boolean {
  return movie.user_value === null;
}

/** The movie put on the list or taken off it; other marks are only replaced by putting it on. */
export function withWanted<T extends Marked>(movie: T, on: boolean): T {
  if (on) return { ...movie, user_mark: "want" };
  return isWanted(movie) ? { ...movie, user_mark: null } : movie;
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
export function rollbackReaction<T extends Marked>(
  current: T,
  previous: T,
  reaction: FeedReaction,
): T {
  return reaction === "like" || reaction === "dislike"
    ? {
        ...current,
        user_value: previous.user_value,
        // the rating took the movie off the list: bring it back
        user_mark: isWanted(previous) ? "want" : current.user_mark,
      }
    : { ...current, user_mark: previous.user_mark };
}

/** Everything the movie page can do with a movie: the four reactions and the bookmark. */
export type MovieAction = FeedReaction | "want";

/** The request behind a movie page action: a reaction, or taking a mark / the bookmark off. */
export type MovieRequest =
  | ReactionRequest
  | { kind: "unseen"; movieId: number }
  | { kind: "unwant"; movieId: number };

/** What one action does: the new state, how to undo it, the toast and the request. */
export type MovieActionPlan<T extends Marked = MovieDetail> = {
  next: T;
  /** The state after "Undo" or a failed request (does not touch the field the action left alone). */
  back: (current: T) => T;
  toast: MessageKey;
  /** The toast links to the "Буду смотреть" list. */
  wantLink: boolean;
  request: MovieRequest;
};

/** The plan of an action on the movie page; `null` when it changes nothing. */
export function planMovieAction<T extends Marked>(
  movie: T,
  action: MovieAction,
  sessionId: string,
): MovieActionPlan<T> | null {
  const keepMark = (current: T): T => ({ ...current, user_mark: movie.user_mark });
  if (action === "want") {
    const on = !isWanted(movie);
    if (on && !canWant(movie)) return null;
    return {
      next: withWanted(movie, on),
      back: keepMark,
      toast: on ? "feed.toastWant" : "want.removed",
      wantLink: on,
      request: on
        ? reactionRequest("want", movie.id, sessionId)
        : { kind: "unwant", movieId: movie.id },
    };
  }
  if (isMarkToggle(movie, action)) {
    // the pressed "Смотрел" / "Скрыть" again: take the mark off
    return {
      next: withoutSeenMark(movie),
      back: keepMark,
      toast: "excluded.toastBack",
      wantLink: false,
      request: { kind: "unseen", movieId: movie.id },
    };
  }
  if (isReactionSet(movie, action)) return null;
  return {
    next: withReaction(movie, action),
    back: (current) => rollbackReaction(current, movie, action),
    toast: TOAST_KEY[action],
    wantLink: false,
    request: reactionRequest(action, movie.id, sessionId),
  };
}
