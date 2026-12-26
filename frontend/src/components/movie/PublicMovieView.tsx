import { AppLink } from "@/components/ui/AppLink";

import { Breadcrumbs } from "@/components/links/Breadcrumbs";
import { PersonAvatar, PersonLink, PersonLinks } from "@/components/people/PersonLink";
import { CollectionLinks } from "@/components/links/CollectionLinks";
import { ClampedText } from "@/components/ClampedText";
import { FranchiseBlock } from "@/components/movie/FranchiseBlock";
import { WatchBlock } from "@/components/movie/WatchBlock";
import { SimilarGrid } from "@/components/movie/SimilarGrid";
import { GuestActions } from "@/components/movie/GuestActions";
import type { CatalogFacets } from "@/lib/catalog";
import { translate } from "@/lib/i18n";
import { movieKeywordLinks } from "@/lib/keywords";
import { movieBreadcrumbs, movieCollections } from "@/lib/internalLinks";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { countryNames, formatRuntime } from "@/lib/movie";
import { moviePath } from "@/lib/movieSlug";
import { jsonLdScript, textLangAttr } from "@/lib/publicMovie";
import { similarPath } from "@/lib/similarPage";
import type { PublicMovie } from "@/lib/publicMovie";
import { tmdbImage } from "@/lib/tmdbImage";
import type { WatchData } from "@/lib/watch";

/**
 * The movie page as the server renders it: the same for every visitor of a language, with no
 * session. Everything personal is added in the browser (`MovieView` replaces this for a visitor
 * with a session; `GuestActions` handles the first reaction of a visitor without one).
 */
export function PublicMovieView({
  movie,
  lang,
  jsonLd,
  breadcrumbLd,
  facets = null,
  watch = null,
}: {
  movie: PublicMovie;
  lang: Lang;
  jsonLd?: Record<string, unknown>;
  breadcrumbLd?: Record<string, unknown>;
  facets?: CatalogFacets | null;
  /** US services from the server (English page only); other countries load in the browser. */
  watch?: WatchData | null;
}) {
  const t = translate(lang);
  const meta = [
    movie.year ? String(movie.year) : null,
    formatRuntime(movie.runtime, t),
    movie.certification || null,
    movie.genres.join(", ") || null,
  ]
    .filter(Boolean)
    .join(" · ");
  const countries = countryNames(movie.countries, lang).join(", ");
  const facts: [string, React.ReactNode][] = [
    [
      t("movie.director"),
      movie.directors.length > 0 ? <PersonLinks people={movie.directors} lang={lang} /> : "",
    ],
    [t("movie.country"), countries],
  ];
  const shownFacts = facts.filter(([, value]) => value !== "");

  const crumbs = movieBreadcrumbs(movie, facets, lang);
  const collections = facets ? movieCollections(movie, facets, lang) : [];
  const keywordLinks = movieKeywordLinks(movie.keywords, lang);
  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 pb-24 md:px-6 md:py-8 xl:px-8">
      {[jsonLd, breadcrumbLd].map(
        (data, i) =>
          data && (
            <script
              key={i}
              type="application/ld+json"
              dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
            />
          ),
      )}
      <Breadcrumbs crumbs={crumbs} lang={lang} />
      <article className="flex flex-col gap-8 md:flex-row md:gap-10">
        <div className="mx-auto w-60 shrink-0 md:mx-0 md:w-75">
          {movie.poster_path && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={tmdbImage(movie.poster_path, "w500")}
              alt={movie.title}
              width={300}
              height={450}
              className="aspect-[2/3] w-full rounded-lg bg-surface-3 object-cover shadow-card-hover"
            />
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <header className="flex flex-col gap-2">
            <h1 className="font-display text-h1 font-semibold break-words text-ink">
              {movie.title}
            </h1>
            {movie.second_title && (
              <p className="text-body break-words text-ink-2">{movie.second_title}</p>
            )}
            {meta && <p className="text-small text-ink-2">{meta}</p>}
            {movie.tagline && (
              <p
                className="text-small text-ink-2 italic"
                lang={textLangAttr(movie.tagline_lang, lang)}
              >
                {movie.tagline}
              </p>
            )}
          </header>

          {movie.ratings.length > 0 && (
            <section aria-label={t("movie.ratings")}>
              <ul className="flex flex-wrap gap-3">
                {movie.ratings.map((r) => (
                  <li key={r.source} className="min-w-28 rounded-lg bg-surface-2 px-4 py-2">
                    <p className="text-caption text-ink-2">{r.label}</p>
                    <p className="text-h2 font-semibold text-ink">
                      {r.scale === "%"
                        ? `${Math.round(r.value)}%`
                        : r.value.toFixed(1).replace(".", lang === "ru" ? "," : ".")}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <GuestActions movieId={movie.id} title={movie.title} />

          <AppLink
            href={localePath(lang, "/onboarding")}
            className="press inline-flex h-13 w-fit items-center rounded-full bg-accent-strong px-6 text-body font-medium text-on-accent"
          >
            {t("movie.cta")}
          </AppLink>
          <p className="-mt-4 text-caption text-ink-2">{t("movie.ctaNote")}</p>

          {movie.overview && (
            <section className="flex flex-col gap-1">
              <h2 className="text-h2 font-semibold">{t("movie.overview")}</h2>
              <ClampedText
                text={movie.overview}
                className="text-body-lg"
                lines={4}
                reserveToggle
                lang={textLangAttr(movie.overview_lang, lang)}
              />
            </section>
          )}

          {lang === "en" && <WatchBlock movieId={movie.id} title={movie.title} initial={watch ?? undefined} />}

          <FranchiseBlock franchise={movie.franchise} lang={lang} />

          {movie.similar.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-h2 font-semibold">{t("movie.similarTitle")}</h2>
              <p className="text-small text-ink-2">{t("movie.similarLead")}</p>
              <SimilarGrid
                items={movie.similar.map((s) => {
                  const name = lang === "ru" && s.title_ru ? s.title_ru : s.title;
                  const node = (
                    <AppLink
                      prefetchOnHover
                      href={localePath(lang, moviePath(s.movie_id, s))}
                      className="flex flex-col gap-2"
                    >
                      {s.poster_path && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={tmdbImage(s.poster_path, "w342")}
                          alt=""
                          loading="lazy"
                          width={160}
                          height={240}
                          className="aspect-[2/3] w-full rounded-lg bg-surface-3 object-cover"
                        />
                      )}
                      <span className="text-small font-medium break-words text-ink">
                        {name}
                        {s.year ? ` (${s.year})` : ""}
                      </span>
                      <span className="text-caption text-ink-2">
                        {t("movie.similarPercent", { percent: s.percent })}
                      </span>
                    </AppLink>
                  );
                  return { id: s.movie_id, node };
                })}
              />
              {movie.similar_page && (
                <AppLink
                  href={localePath(
                    lang,
                    similarPath(movie.id, {
                      title: movie.title_en,
                      original_title: movie.original_title,
                    }),
                  )}
                  className="text-small font-medium text-link-strong"
                >
                  {t("similar.allLink")}
                </AppLink>
              )}
            </section>
          )}

          {movie.cast.length > 0 && (
            <section>
              <h2 className="mb-2 text-h2 font-semibold">{t("movie.cast")}</h2>
              <ul className="flex flex-wrap gap-x-4 gap-y-3">
                {movie.cast.map((p) => (
                  <li key={p.id} className="w-20 text-center">
                    <PersonAvatar person={p} />
                    <PersonLink
                      person={p}
                      lang={lang}
                      className="mt-1 block text-small font-medium break-words text-ink underline"
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {shownFacts.length > 0 && (
            <section>
              <h2 className="mb-3 text-h2 font-semibold">{t("movie.facts")}</h2>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-small">
                {shownFacts.map(([name, value]) => (
                  <div key={name} className="min-w-0">
                    <dt className="text-ink-2">{name}</dt>
                    <dd className="break-words text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {keywordLinks.length > 0 && (
            <section aria-label={t("movie.keywords")}>
              <h2 className="mb-2 text-h2 font-semibold">{t("movie.keywords")}</h2>
              <ul className="flex flex-wrap gap-2">
                {keywordLinks.map((k) => (
                  <li key={k.id}>
                    <AppLink
                      href={k.href}
                      className="inline-block rounded-full bg-surface-2 px-3 py-1 text-small text-ink"
                    >
                      {k.name}
                    </AppLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <CollectionLinks title={t("links.movieCollections")} links={collections} lang={lang} />
        </div>
      </article>
    </main>
  );
}
