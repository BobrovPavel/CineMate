"use client";

import { AppLink } from "@/components/ui/AppLink";
import type { ReactNode } from "react";

import { Explanation } from "@/components/ui/Explanation";
import { Poster } from "@/components/ui/Poster";
import { RatingBadge } from "@/components/ui/RatingBadge";
import { Skeleton } from "@/components/ui/Skeleton";
import { ActionStrip, type ReactionState } from "@/components/ui/ActionStrip";
import { BookmarkButton } from "@/components/ui/BookmarkButton";
import type { FeedRating } from "@/lib/api";
import { cx } from "@/lib/cx";
import { ratingSource, type CardExplanation } from "@/lib/feedCard";
import { useHref, useLocale, useT } from "@/lib/LocaleProvider";
import { Film, Heart, type LucideIcon } from "lucide-react";

export type MovieCardVariant = "horizontal" | "vertical" | "responsive";

type MovieCardProps = {
  id: number;
  title: string;
  /** Original title shown under the main one, in the request language. */
  secondaryTitle?: string | null;
  posterPath: string | null;
  kind: "movie" | "tv";
  meta: string;
  ratings: FeedRating[];
  explanation: CardExplanation | null;
  state?: ReactionState;
  disabled?: boolean;
  onLike: () => void;
  onDislike: () => void;
  onWatched: () => void;
  onHide: () => void;
  /** The bookmark on the poster ("Буду смотреть"); without it the card has none. */
  onWant?: () => void;
  /** The movie is on the list (filled bookmark). */
  wanted?: boolean;
  /** `responsive`: horizontal below 768 px, vertical from there (the feed). */
  variant?: MovieCardVariant;
  priority?: boolean;
  /** A snowdrift on the top edge during the new-year look (the feed). */
  snowCap?: boolean;
  className?: string;
};

export const EXPLANATION_ICONS: Partial<Record<CardExplanation["kind"], LucideIcon>> = {
  nextPart: Film,
  taste: Heart,
};

/** The movie card of the feed (DESIGN.md section 11): poster, title, meta, ratings, one explanation. */
export function MovieCard({
  id,
  title,
  secondaryTitle,
  posterPath,
  kind,
  meta,
  ratings,
  explanation,
  state,
  disabled,
  onLike,
  onDislike,
  onWatched,
  onHide,
  onWant,
  wanted = false,
  variant = "responsive",
  priority = false,
  snowCap = false,
  className,
}: MovieCardProps) {
  const lang = useLocale();
  const toHref = useHref();
  const horizontal = variant === "horizontal";
  const vertical = variant === "vertical";
  const aligned = variant === "responsive";
  const href = toHref(`/movies/${id}`);
  return (
    <article
      aria-label={title}
      className={cx(
        "flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-3",
        // Feed on desktop: the six parts sit on the rows of the parent grid, so neighbours line up.
        aligned && "sg:row-span-6 sg:grid sg:grid-cols-1 sg:grid-rows-subgrid sg:gap-0",
        "[@media(hover:hover)]:hover:shadow-card-hover",
        snowCap && "snow-cap",
        className,
      )}
    >
      <div
        className={cx(
          "flex min-w-0 flex-1 gap-3",
          aligned && "sg:contents",
          horizontal
            ? "flex-row"
            : vertical
              ? "flex-col"
              : "flex-row md:flex-col",
        )}
      >
        <div
          className={cx(
            "relative shrink-0",
            aligned && "sg:row-start-1",
            horizontal ? "w-24" : vertical ? "w-full" : "w-24 md:w-full",
          )}
        >
          <AppLink prefetchOnHover href={href} tabIndex={-1} aria-hidden="true" className="group block">
            <Poster
              path={posterPath}
              title={title}
              kind={kind}
              decorative
              priority={priority}
              width={horizontal ? 96 : 230}
              maxWidth={horizontal ? 96 : 360}
              className="[@media(hover:hover)]:transition-transform [@media(hover:hover)]:group-hover:scale-[1.02]"
            />
          </AppLink>
          {onWant && (
            <BookmarkButton title={title} pressed={wanted} disabled={disabled} onClick={onWant} />
          )}
        </div>
        <div className={cx("flex min-w-0 flex-1 flex-col gap-2", aligned && "sg:contents")}>
          <div className={cx("min-w-0", aligned && "sg:row-start-2 sg:mt-3")}>
            <h2 className="line-clamp-2 text-title font-semibold break-words text-ink">
              <AppLink prefetchOnHover href={href} title={title}>
                {title}
              </AppLink>
            </h2>
            {secondaryTitle && (
              <p
                className="truncate text-small text-ink-2"
                title={secondaryTitle}
              >
                {secondaryTitle}
              </p>
            )}
          </div>
          {meta && (
            <p className={cx("text-small text-ink-2", aligned && "sg:row-start-3 sg:mt-2")}>{meta}</p>
          )}
          {ratings.length > 0 && (
            <div
              className={cx(
                "flex flex-wrap gap-x-4 gap-y-1",
                aligned && "sg:row-start-4 sg:mt-2",
              )}
            >
              {ratings.map((r) => (
                <RatingBadge
                  key={r.source}
                  source={ratingSource(r, lang)}
                  value={r.value}
                />
              ))}
            </div>
          )}
          {explanation && (
            <Explanation
              lead={explanation.lead}
              accent={explanation.accent || undefined}
              detail={explanation.detail}
              icon={EXPLANATION_ICONS[explanation.kind]}
              className={cx("mt-auto", aligned && "sg:row-start-5 sg:mt-2")}
            />
          )}
        </div>
      </div>
      <ActionStrip
        className={cx("-mx-2", aligned && "sg:row-start-6 sg:mt-3")}
        label={title}
        state={state}
        disabled={disabled}
        onLike={onLike}
        onDislike={onDislike}
        onWatched={onWatched}
        onHide={onHide}
      />
    </article>
  );
}

/** Placeholder of the card of the same shape and size. */
export function MovieCardSkeleton({
  className,
}: {
  className?: string;
}): ReactNode {
  const t = useT();
  return (
    <div
      aria-busy="true"
      className={cx(
        "flex flex-col gap-3 rounded-lg border border-line bg-surface p-3",
        className,
      )}
    >
      <div className="flex gap-3 md:flex-col">
        <Skeleton className="aspect-[2/3] w-24 shrink-0 md:w-full" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-6 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="h-14 w-full" />
        </div>
      </div>
      <Skeleton className="h-13 w-full" />
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
