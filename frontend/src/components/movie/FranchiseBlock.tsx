import { AppLink } from "@/components/ui/AppLink";

import type { Franchise } from "@/lib/franchise";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { moviePath } from "@/lib/movieSlug";
import { tmdbImage } from "@/lib/tmdbImage";

/** The franchise is shown from this many public films. */
export const MIN_FRANCHISE_MOVIES = 2;

/**
 * «All movies in the series»: poster, title and year of every public film of the collection, the
 * movie of the page marked. Plain links, so it is in the HTML without JavaScript.
 */
export function FranchiseBlock({
  franchise,
  lang,
}: {
  franchise: Franchise | null | undefined;
  lang: Lang;
}) {
  if (!franchise || franchise.movies.length < MIN_FRANCHISE_MOVIES) return null;
  const t = translate(lang);
  return (
    <section className="flex flex-col gap-3" aria-label={t("movie.franchiseTitle")}>
      <h2 className="text-h2 font-semibold">{t("movie.franchiseTitle")}</h2>
      <p className="text-small text-ink-2">{franchise.name}</p>
      <ul className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0">
        {franchise.movies.map((m) => {
          const label = m.year ? `${m.title} (${m.year})` : m.title;
          const body = (
            <>
              {m.poster_path ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={tmdbImage(m.poster_path, "w342")}
                  alt=""
                  loading="lazy"
                  width={120}
                  height={180}
                  className="aspect-[2/3] w-full rounded-lg bg-surface-3 object-cover"
                />
              ) : (
                <div className="aspect-[2/3] w-full rounded-lg bg-surface-3" />
              )}
              <span className="text-small font-medium break-words text-ink">{label}</span>
              {m.current && (
                <span className="text-caption font-medium text-accent-strong">
                  {t("movie.franchiseCurrent")}
                </span>
              )}
            </>
          );
          const cls = "flex w-28 shrink-0 flex-col gap-2 sm:w-32";
          return (
            <li key={m.id} className={cls}>
              {m.current ? (
                <div aria-current="page" className="flex flex-col gap-2 rounded-lg ring-2 ring-accent-strong ring-offset-2 ring-offset-canvas">
                  {body}
                </div>
              ) : (
                <AppLink href={localePath(lang, moviePath(m.id, { title: m.title_en, original_title: m.original_title }))} className="flex flex-col gap-2">
                  {body}
                </AppLink>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
