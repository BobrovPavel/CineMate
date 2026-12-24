"use client";

import { Bookmark, Heart, ThumbsDown } from "lucide-react";
import { AppLink } from "@/components/ui/AppLink";

import { IconButton } from "@/components/ui/IconButton";
import { Poster } from "@/components/ui/Poster";
import { RatingBadge } from "@/components/ui/RatingBadge";
import { Tooltip } from "@/components/ui/Tooltip";
import type { FeedRating } from "@/lib/api";
import { cx } from "@/lib/cx";
import { cardRatings, ratingSource } from "@/lib/feedCard";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { wantTooltip } from "@/lib/tooltip";

type MovieRowProps = {
  title: string;
  /** Original title under the main one. */
  secondaryTitle?: string | null;
  posterPath: string | null;
  kind: "movie" | "tv";
  meta: string;
  ratings: FeedRating[];
  /** Link to the movie page; `onOpen` runs first (a TMDB result is added to the catalog on open). */
  href: string;
  onOpen?: (event: React.MouseEvent) => void;
  value: 1 | -1 | null;
  disabled?: boolean;
  onLike: () => void;
  onDislike: () => void;
  /** The bookmark ("Буду смотреть"); not shown for a rated movie (it was watched). */
  onWant?: () => void;
  wanted?: boolean;
  className?: string;
};

/** The `compact` movie card of search (DESIGN.md sections 11 and 18.4): rating under the meta, like and dislike on the right. */
export function MovieRow({
  title,
  secondaryTitle,
  posterPath,
  kind,
  meta,
  ratings,
  href,
  onOpen,
  value,
  disabled,
  onLike,
  onDislike,
  onWant,
  wanted = false,
  className,
}: MovieRowProps) {
  const lang = useLocale();
  const t = useT();
  const wantTip = wantTooltip(t, wanted);
  const shown = cardRatings(ratings);
  return (
    <article
      aria-label={title}
      className={cx(
        "flex min-h-22 min-w-0 items-center gap-3 border-b border-line py-2",
        className,
      )}
    >
      <AppLink
        prefetchOnHover
        href={href}
        onClick={onOpen}
        tabIndex={-1}
        aria-hidden="true"
        className="block w-12 shrink-0"
      >
        <Poster path={posterPath} title={title} kind={kind} decorative width={48} />
      </AppLink>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 className="line-clamp-2 text-body font-semibold break-words text-ink">
          <AppLink prefetchOnHover href={href} onClick={onOpen} title={title}>
            {title}
          </AppLink>
        </h2>
        {secondaryTitle && (
          <p className="truncate text-small text-ink-2" title={secondaryTitle}>
            {secondaryTitle}
          </p>
        )}
        {meta && <p className="text-small text-ink-2">{meta}</p>}
        {shown.length > 0 && (
          <div className="flex flex-wrap gap-x-3">
            {shown.map((r) => (
              <RatingBadge key={r.source} source={ratingSource(r, lang)} value={r.value} />
            ))}
          </div>
        )}
      </div>
      <div role="group" aria-label={t("ui.actions")} className="flex shrink-0 gap-1">
        <IconButton
          label={`${t("reaction.like")}: «${title}»`}
          icon={Heart}
          tooltip={t("reaction.like")}
          pressed={value === 1}
          disabled={disabled}
          onClick={onLike}
          className={value === 1 ? "bg-accent-soft" : undefined}
        />
        <IconButton
          label={`${t("reaction.dislike")}: «${title}»`}
          icon={ThumbsDown}
          tooltip={t("reaction.dislike")}
          pressed={value === -1}
          disabled={disabled}
          onClick={onDislike}
          className={value === -1 ? "bg-rose-soft text-rose!" : undefined}
        />
        {onWant && (
          <Tooltip title={wantTip.title} text={wantTip.text}>
            {(trigger) => (
              <IconButton
                label={t("want.aria", { title })}
                icon={Bookmark}
                pressed={wanted}
                disabled={disabled}
                onClick={onWant}
                className={wanted ? "bg-accent-soft" : undefined}
                {...trigger}
              />
            )}
          </Tooltip>
        )}
      </div>
    </article>
  );
}
