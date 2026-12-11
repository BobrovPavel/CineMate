"use client";

import { cx } from "@/lib/cx";
import { useLocale } from "@/lib/LocaleProvider";
import {
  formatRatingValue,
  formatVotes,
  RATING_TEXT_CLASS,
  ratingTone,
  toTenScale,
} from "@/lib/rating";

type RatingBadgeProps = {
  /** Source name: "КП", "IMDb", "TMDB". */
  source: string;
  /** Rating on the source scale: 0–10 by default, 0–100 with `scale="%"`. */
  value: number;
  scale?: "10" | "%";
  /** `inline` for cards, `tile` for the movie page. */
  variant?: "inline" | "tile";
  votes?: number | null;
  /** Makes the whole tile a link to the source. */
  href?: string | null;
  className?: string;
};

export function RatingBadge({
  source,
  value,
  scale = "10",
  variant = "inline",
  votes,
  href,
  className,
}: RatingBadgeProps) {
  const lang = useLocale();
  const number = formatRatingValue(value, scale, lang);
  const color = RATING_TEXT_CLASS[ratingTone(toTenScale(value, scale))];

  if (variant === "inline") {
    return (
      <span className={cx("inline-flex items-baseline gap-1", className)}>
        <span className="text-caption font-medium text-ink-3">{source}</span>
        <span className={cx("text-[15px] font-semibold tabular-nums", color)}>{number}</span>
      </span>
    );
  }

  const content = (
    <>
      <span className={cx("font-display text-2xl font-semibold tabular-nums", color)}>
        {number}
      </span>
      <span className="text-small text-ink-2">
        {source}
        {votes ? <span className="tabular-nums"> · {formatVotes(votes, lang)}</span> : null}
      </span>
    </>
  );
  const classes = cx("flex flex-col gap-0.5 rounded-md bg-surface-2 p-3", className);
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cx(classes, "press hover:bg-surface-3")}
    >
      {content}
    </a>
  ) : (
    <div className={classes}>{content}</div>
  );
}
