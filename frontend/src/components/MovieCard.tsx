"use client";

import { TMDB_IMAGE_BASE, type OnboardingCard } from "@/lib/api";
import { displayTitle } from "@/lib/titles";
import { useLocale, useT } from "@/lib/LocaleProvider";

export function MovieCard({ card }: { card: OnboardingCard }) {
  const t = useT();
  const { primary, secondary } = displayTitle(card, useLocale());
  const meta = [card.year, card.genres.join(", ")].filter(Boolean).join(" · ");
  return (
    <article className="flex flex-col items-center gap-3">
      <div className="aspect-[2/3] w-full max-w-60 overflow-hidden rounded-xl bg-surface-2">
        {card.poster_path ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`${TMDB_IMAGE_BASE}${card.poster_path}`}
            alt={t("poster.alt", { title: primary })}
            className="h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center p-4 text-center text-ink-3"
            role="img"
            aria-label={t("poster.missing")}
          >
            {t("poster.missing")}
          </div>
        )}
      </div>
      <h2 className="text-center text-xl font-semibold">{primary}</h2>
      {secondary && (
        <p className="text-center text-sm text-ink-2">({secondary})</p>
      )}
      {meta && <p className="text-center text-sm text-ink-2">{meta}</p>}
    </article>
  );
}

export function CardSkeleton() {
  const t = useT();
  return (
    <div
      className="flex animate-pulse flex-col items-center gap-3"
      aria-busy="true"
    >
      <div className="aspect-[2/3] w-full max-w-60 rounded-xl bg-surface-2" />
      <div className="h-6 w-48 rounded bg-surface-2" />
      <div className="h-4 w-32 rounded bg-surface-2" />
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
