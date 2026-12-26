import { AppLink } from "@/components/ui/AppLink";

import { MIN_FRANCHISE_MOVIES, type Franchise } from "@/lib/franchise";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { moviePath } from "@/lib/movieSlug";
import { tmdbImage } from "@/lib/tmdbImage";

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
    <section
      className="flex flex-col gap-3"
      aria-label={t("movie.franchiseTitle")}
    >
      <h2 className="text-h2 font-semibold">{t("movie.franchiseTitle")}</h2>
      <p className="text-small text-ink-2">{franchise.name}</p>
      {/* The row scrolls, so it clips whatever sticks out: the frame of the current poster (outline 2 px
          + offset 2 px = 4 px) gets its room as padding inside the row, on every side. */}
      <ul className="-mx-4 flex gap-4 overflow-x-auto px-4 pt-1 pb-2 md:-mx-1 md:px-1">
        {franchise.movies.map((m) => {
          const label = m.year ? `${m.title} (${m.year})` : m.title;
          // The frame is only around the poster; `outline` with an offset leaves the gap transparent
          // and follows the poster's rounded corners.
          const frame = m.current
            ? " outline outline-2 outline-offset-2 outline-accent-strong"
            : "";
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
                  className={`aspect-[2/3] w-full rounded-lg bg-surface-3 object-cover${frame}`}
                />
              ) : (
                <div
                  className={`aspect-[2/3] w-full rounded-lg bg-surface-3${frame}`}
                />
              )}
              <span className="text-small font-medium break-words text-ink">
                {label}
              </span>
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
                <div aria-current="page" className="flex flex-col gap-2">
                  {body}
                </div>
              ) : (
                <AppLink
                  href={localePath(
                    lang,
                    moviePath(m.id, {
                      title: m.title_en,
                      original_title: m.original_title,
                    }),
                  )}
                  className="flex flex-col gap-2"
                >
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
