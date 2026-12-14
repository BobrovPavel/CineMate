// Pure logic of one feed card: meta line, explanation, ratings and reactions (DESIGN.md 11, 12, 18).

import type { FeedRating, RecommendationItem, SeenType } from "./api";
import {
  collaborativeParts,
  explainNextPart,
  explainTaste,
  explainTwin,
  type ExplanationParts,
} from "./explain";
import { pickAllExplanations, type ExplanationKind } from "./explanationPriority";
import type { MessageKey, Translate } from "./i18n";
import type { Lang } from "./locale";
import { formatRuntime } from "./movie";
import { displayGenres, displayName } from "./titles";

/** Most genres written in the meta line of a card. */
export const CARD_GENRES = 2;
/** The active state of a pressed reaction stays visible this long before the card collapses. */
export const ACTIVE_MS = 300;
/** Collapse of the card after the active state. */
export const COLLAPSE_MS = 200;

export type FeedReaction = "like" | "dislike" | "watched" | "hide";
/** A reaction of a feed card: the four of the strip plus the bookmark ("Буду смотреть"). */
export type CardAction = FeedReaction | "want";

/** "2021 · 2 h 35 min · Sci-Fi, Drama"; a series starts with "Series". Parts without data are left out. */
export function cardMeta(
  item: Pick<RecommendationItem, "type"> & {
    movie: Pick<RecommendationItem["movie"], "year" | "runtime" | "genres" | "genres_ru">;
  },
  t: Translate,
  lang: string,
): string {
  const parts: (string | number | null)[] = [
    item.type === "tv" ? t("ui.seriesBadge") : null,
    item.movie.year,
    formatRuntime(item.movie.runtime, t),
    displayGenres(item.movie, lang).slice(0, CARD_GENRES).join(", ") || null,
  ];
  return parts.filter((part) => part !== null && part !== "").join(" · ");
}

/** Short source name for the badge: "КП" for Kinopoisk (Russian), the label otherwise. */
export function ratingSource(rating: FeedRating, lang: Lang): string {
  if (rating.source === "kinopoisk") return lang === "ru" ? "КП" : "KP";
  return rating.label;
}

/** At most two ratings on a 10-point scale (the API already orders them). */
export function cardRatings(ratings: FeedRating[]): FeedRating[] {
  return ratings.filter((r) => r.scale === "10").slice(0, 2);
}

export type CardExplanation = ExplanationParts & { kind: ExplanationKind };

type ExplanationSource = Pick<
  RecommendationItem,
  "liked_by" | "because_of" | "because_taste" | "twin" | "collection"
>;

/** Every explanation of an item in the priority order of DESIGN.md 18.5 (movie page). */
export function allExplanations(
  item: ExplanationSource,
  strategy: "collaborative" | "fallback",
  lang: Lang,
  titleOf: (movie: RecommendationItem["because_of"][number]) => string,
): CardExplanation[] {
  const collaborative = strategy === "collaborative";
  const next = item.collection?.mode === "next" ? item.collection.rated_parts : [];
  return pickAllExplanations<ExplanationParts>({
    nextPart:
      next.length > 0 ? { lead: explainNextPart(lang, next), accent: "", detail: null } : null,
    twin:
      collaborative && item.twin
        ? { lead: explainTwin(lang, item.twin.common, item.twin.of), accent: "", detail: null }
        : null,
    collaborative:
      collaborative && item.liked_by > 0
        ? collaborativeParts(lang, item.liked_by, item.because_of.map(titleOf))
        : null,
    taste:
      collaborative && item.because_taste
        ? { lead: explainTaste(lang, displayName(item.because_taste, lang)), accent: "", detail: null }
        : null,
  }).map((picked) => ({ kind: picked.kind, ...picked.value }));
}

/** The single explanation of a card by the priority of DESIGN.md 18.5; `null` when there is none. */
export function cardExplanation(
  item: ExplanationSource,
  strategy: "collaborative" | "fallback",
  lang: Lang,
  titleOf: (movie: RecommendationItem["because_of"][number]) => string,
): CardExplanation | null {
  return allExplanations(item, strategy, lang, titleOf)[0] ?? null;
}

/** The request behind a reaction. */
export type ReactionRequest =
  | { kind: "rating"; movieId: number; value: 1 | -1; sessionId: string }
  | { kind: "seen"; movieId: number; type: SeenType; sessionId: string }
  | { kind: "want"; movieId: number; sessionId: string };

export function reactionRequest(
  reaction: CardAction,
  movieId: number,
  sessionId: string,
): ReactionRequest {
  switch (reaction) {
    case "like":
      return { kind: "rating", movieId, value: 1, sessionId };
    case "dislike":
      return { kind: "rating", movieId, value: -1, sessionId };
    case "watched":
      return { kind: "seen", movieId, type: "watched", sessionId };
    case "hide":
      return { kind: "seen", movieId, type: "not_interested", sessionId };
    case "want":
      return { kind: "want", movieId, sessionId };
  }
}

export const TOAST_KEY: Record<CardAction, MessageKey> = {
  like: "feed.toastLike",
  dislike: "feed.toastDislike",
  watched: "feed.toastWatched",
  hide: "feed.toastHide",
  want: "feed.toastWant",
};

/** The active state of the strip for a reaction that is being shown. */
export function activeState(reaction: CardAction | undefined) {
  return {
    liked: reaction === "like",
    disliked: reaction === "dislike",
    watched: reaction === "watched",
  };
}
