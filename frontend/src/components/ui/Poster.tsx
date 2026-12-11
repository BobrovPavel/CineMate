"use client";

import { Film, Tv } from "lucide-react";
import { useState } from "react";

import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";
import { posterSize, posterSrcSet } from "@/lib/posterSize";
import { tmdbImage } from "@/lib/tmdbImage";

type PosterProps = {
  /** TMDB path (`/abc.jpg`); `null` shows the placeholder. */
  path: string | null;
  title: string;
  /** Width in CSS px at which the poster is shown; chooses the TMDB size. */
  width: number;
  /** Widest CSS width on large screens; adds larger sizes to `srcset`. */
  maxWidth?: number;
  /** First-screen poster: loaded eagerly with `fetchpriority="high"`. */
  priority?: boolean;
  loading?: "lazy" | "eager";
  kind?: "movie" | "tv";
  /** Decorative copy (no alt text), e.g. under a title that already names the movie. */
  decorative?: boolean;
  className?: string;
};

/** A 2:3 poster with an inner outline and a placeholder with the title (DESIGN.md section 10). */
export function Poster({
  path,
  title,
  width,
  maxWidth,
  priority = false,
  loading,
  kind = "movie",
  decorative = false,
  className,
}: PosterProps) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  const showImage = path !== null && !failed;
  const Icon = kind === "tv" ? Tv : Film;
  return (
    <div
      className={cx(
        "relative aspect-[2/3] w-full overflow-hidden rounded-md bg-surface-2",
        className,
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={tmdbImage(path, posterSize(width))}
          srcSet={maxWidth ? posterSrcSet(path, width, maxWidth) : undefined}
          sizes={maxWidth ? `${maxWidth}px` : undefined}
          alt={decorative ? "" : t("poster.alt", { title })}
          aria-hidden={decorative || undefined}
          loading={loading ?? (priority ? "eager" : "lazy")}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <div
          role={decorative ? undefined : "img"}
          aria-label={decorative ? undefined : t("poster.missing")}
          className="flex size-full flex-col items-center justify-center gap-2 p-3 text-center"
        >
          <Icon size={24} aria-hidden="true" className="text-ink-3" />
          <span className="line-clamp-3 text-small text-ink-2">{title}</span>
        </div>
      )}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] border border-line"
      />
    </div>
  );
}
