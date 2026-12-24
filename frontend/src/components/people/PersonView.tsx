import { AppLink } from "@/components/ui/AppLink";

import { Breadcrumbs } from "@/components/links/Breadcrumbs";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { moviePath } from "@/lib/movieSlug";
import { jsonLdScript } from "@/lib/publicMovie";
import {
  pageSlice,
  personBreadcrumbJsonLd,
  personBreadcrumbs,
  personJsonLd,
  personPageCount,
  personPagePath,
  type PublicPerson,
  type PublicPersonMovie,
} from "@/lib/publicPerson";
import { tmdbImage } from "@/lib/tmdbImage";

function MovieGrid({ movies, lang }: { movies: PublicPersonMovie[]; lang: Lang }) {
  const t = translate(lang);
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {movies.map((m) => (
        <li key={m.id} className="flex flex-col gap-2">
          <AppLink
            prefetchOnHover
            href={localePath(lang, moviePath(m.id, { title: m.title_en, original_title: m.original_title }))}
            className="flex flex-col gap-2"
          >
            {m.poster_path && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={tmdbImage(m.poster_path, "w342")}
                alt=""
                loading="lazy"
                width={160}
                height={240}
                className="aspect-[2/3] w-full rounded-lg bg-surface-3 object-cover"
              />
            )}
            <span className="text-small font-medium break-words text-ink">
              {m.title}
              {m.year ? ` (${m.year})` : ""}
            </span>
          </AppLink>
          {m.role && m.role !== "director" && m.role !== "creator" && (
            <p className="text-caption break-words text-ink-2">{t("people.role", { role: m.role })}</p>
          )}
          {m.cinemate && (
            <p className="text-caption text-ink-2">
              {t("people.liked", { percent: Math.round(m.cinemate.like_percent) })}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The person page as the server renders it: the same for every visitor of a language, with no
 * session. Films link to the movie pages, the call to action to the onboarding.
 */
export function PersonView({
  person,
  lang,
  origin,
  page = 1,
}: {
  person: PublicPerson;
  lang: Lang;
  origin: string;
  page?: number;
}) {
  const t = translate(lang);
  const pages = personPageCount(person);
  const actor = pageSlice(person.actor, page);
  const director = pageSlice(person.director, page);
  const jsonLd = [personJsonLd(person, lang, origin), personBreadcrumbJsonLd(person, lang, origin)];
  const pageHref = (n: number) => localePath(lang, personPagePath(person, n));
  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 pb-24 md:px-6 md:py-8 xl:px-8">
      {jsonLd.map((data, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
        />
      ))}
      <Breadcrumbs crumbs={personBreadcrumbs(person)} lang={lang} />
      <header className="mb-8 flex items-center gap-4 md:gap-6">
        {person.profile_path && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={tmdbImage(person.profile_path, "w185")}
            alt={person.name}
            width={120}
            height={180}
            className="aspect-[2/3] w-24 shrink-0 rounded-lg bg-surface-3 object-cover shadow-card-hover md:w-30"
          />
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="font-display text-h1 font-semibold break-words text-ink">{person.name}</h1>
          {person.second_name && (
            <p className="text-body break-words text-ink-2">{person.second_name}</p>
          )}
        </div>
      </header>

      <div className="flex flex-col gap-10">
        {actor.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-h2 font-semibold">{t("people.actor")}</h2>
            <MovieGrid movies={actor} lang={lang} />
          </section>
        )}
        {director.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-h2 font-semibold">{t("people.director")}</h2>
            <MovieGrid movies={director} lang={lang} />
          </section>
        )}
      </div>

      {pages > 1 && (
        <nav
          aria-label={t("people.pages")}
          className="mt-8 flex flex-wrap items-center gap-4 text-small"
        >
          {page > 1 && (
            <AppLink href={pageHref(page - 1)} rel="prev" className="text-accent underline">
              {t("catalog.prev")}
            </AppLink>
          )}
          <span className="text-ink-2">{t("catalog.pageOf", { page, pages })}</span>
          {page < pages && (
            <AppLink href={pageHref(page + 1)} rel="next" className="text-accent underline">
              {t("catalog.next")}
            </AppLink>
          )}
        </nav>
      )}

      <section className="mt-10 flex flex-col items-start gap-2">
        <h2 className="text-h2 font-semibold">{t("people.ctaTitle")}</h2>
        <AppLink
          href={localePath(lang, "/onboarding")}
          className="press inline-flex h-13 w-fit items-center rounded-full bg-accent-strong px-6 text-body font-medium text-on-accent"
        >
          {t("people.cta")}
        </AppLink>
        <p className="text-caption text-ink-2">{t("people.ctaNote")}</p>
      </section>
    </main>
  );
}
