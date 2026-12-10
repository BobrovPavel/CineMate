import type { Lang } from "./locale";

export type RatingTone = "high" | "mid" | "low";

/** DESIGN.md section 4: 7.0 and above is high, 5.0–6.9 is middle, below 5.0 is low. */
export function ratingTone(value: number): RatingTone {
  if (value >= 7) return "high";
  if (value >= 5) return "mid";
  return "low";
}

/** Token class for the rating colour (the number is always shown next to it). */
export const RATING_TEXT_CLASS: Record<RatingTone, string> = {
  high: "text-rating-high",
  mid: "text-rating-mid",
  low: "text-rating-low",
};

/** "7,8" for ru, "7.8" for en; always one decimal place. */
export function formatRating(value: number, lang: Lang): string {
  return value.toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** Vote counts with a locale-specific separator: "6 070 726" (no-break spaces) for ru. */
export function formatVotes(votes: number, lang: Lang): string {
  return votes.toLocaleString(lang);
}
