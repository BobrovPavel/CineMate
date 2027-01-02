import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RandomMovieBlock } from "@/components/search/RandomMovieBlock";
import { RandomOnboardingLink } from "@/components/search/RandomOnboardingLink";
import { AppLink } from "@/components/ui/AppLink";
import { ToastProvider } from "@/components/ui/Toast";
import { genreSlug, sectionRoot } from "@/lib/catalog";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import { isLang, type Lang } from "@/lib/locale";
import { moviePath } from "@/lib/movieSlug";
import {
  isKnownRandomSlug,
  randomPageH1,
  randomPageMetadata,
  randomPagePath,
  randomPageSpecs,
  randomPageSub,
  SERIES_SLUG,
  type RandomPageSpec,
} from "@/lib/randomPages";
import { randomOptions } from "@/lib/publicRandom";
import { fetchCatalogFacets, fetchRandomPage, fetchRandomPages } from "@/lib/serverApi";

type Props = { params: Promise<{ lang: string; slug: string }> };

/** The same HTML for every visitor of a language, rebuilt in the background once an hour. */
export const revalidate = 3600; // = MOVIE_REVALIDATE_SECONDS (route config must be a literal)

/** The page of an address: the series, or the genre whose `genreSlug` it is. `null` when there is
 *  no such page; an API failure throws, so it is never cached as a 404. */
async function resolve(slug: string): Promise<RandomPageSpec | null> {
  if (!isKnownRandomSlug(slug)) return null;
  if (slug === SERIES_SLUG) return { slug, type: "tv" };
  const facets = await fetchCatalogFacets("movie");
  if (!facets) throw new Error("The catalogue facets are not available");
  const genre = facets.genres.find((g) => genreSlug(g) === slug);
  return genre ? { slug, type: "movie", genre } : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang: raw, slug } = await params;
  const spec = await resolve(slug);
  if (!spec) return {};
  return randomPageMetadata(isLang(raw) ? raw : "en", spec);
}

/** `/random/series` and `/random/<genre>`: the page of `/random` with the type or genre chosen. */
export default async function RandomKindPage({ params }: Props) {
  const { lang: raw, slug } = await params;
  const lang: Lang = isLang(raw) ? raw : "en";
  const spec = await resolve(slug);
  if (!spec) notFound();
  const t = translate(lang);
  const [data, movies, series, pages] = await Promise.all([
    fetchRandomPage(lang, {
      type: spec.type,
      ...(spec.type === "movie" ? { genre: spec.genre.id } : {}),
    }),
    fetchCatalogFacets("movie"),
    fetchCatalogFacets("tv"),
    fetchRandomPages(),
  ]);
  if (data === "missing") notFound();
  // An API failure must not be cached for an hour as a page without a movie.
  if (data === null || pages === null) throw new Error("The random page data is not available");
  const h1 = randomPageH1(lang, spec);
  const fixed =
    spec.type === "tv" ? { type: "tv" as const } : { type: "movie" as const, genre: spec.genre.id };
  const others = pages ? randomPageSpecs(pages).filter((other) => other.slug !== spec.slug) : [];
  const genreName =
    spec.type === "movie"
      ? lang === "ru"
        ? spec.genre.name_ru
        : spec.genre.name_en.toLowerCase()
      : "";
  const catalogHref = localePath(
    lang,
    spec.type === "tv" ? sectionRoot("tv") : `${sectionRoot("movie")}/genre/${spec.slug}`,
  );
  return (
    <main className="mx-auto w-full max-w-240 px-4 py-6 pb-24 md:px-6 md:py-8">
      <header className="mb-6 flex flex-col gap-3">
        <h1 className="font-display text-h1 font-semibold break-words text-ink">{h1}</h1>
        {data && data.total > 0 && (
          <p className="text-body-lg text-ink-2">{randomPageSub(lang, spec, data.total)}</p>
        )}
      </header>

      <ToastProvider>
        <RandomMovieBlock
          page="random"
          options={randomOptions(movies, series)}
          initial={data?.movie ?? null}
          fixed={fixed}
          label={h1}
        />
      </ToastProvider>

      <section aria-labelledby="random-how" className="mt-10 max-w-180">
        <h2 id="random-how" className="font-display text-h2 font-semibold text-ink">
          {t("random.how.title")}
        </h2>
        <p className="mt-2 text-body text-ink-2">{t("random.how.text")}</p>
      </section>

      {data && data.top.length > 0 && (
        <section aria-labelledby="random-top" className="mt-10">
          <h2 id="random-top" className="font-display text-h2 font-semibold text-ink">
            {spec.type === "tv" ? t("random.page.topSeries") : t("random.page.topGenre")}
          </h2>
          <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {data.top.map((item) => (
              <li key={item.id}>
                <AppLink
                  href={localePath(
                    lang,
                    moviePath(item.id, {
                      title: item.title_en,
                      original_title: item.original_title,
                    }),
                  )}
                  className="text-body text-link underline"
                >
                  {item.year ? `${item.title} (${item.year})` : item.title}
                </AppLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      <nav aria-labelledby="random-more" className="mt-10">
        <h2 id="random-more" className="font-display text-h2 font-semibold text-ink">
          {t("random.page.more")}
        </h2>
        <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          <li>
            <AppLink href={localePath(lang, "/random")} className="text-body text-link underline">
              {t("random.page.all")}
            </AppLink>
          </li>
          {others.map((other) => (
            <li key={other.slug}>
              <AppLink
                href={localePath(lang, randomPagePath(other.slug))}
                className="text-body text-link underline"
              >
                {randomPageH1(lang, other)}
              </AppLink>
            </li>
          ))}
          <li>
            <AppLink href={catalogHref} className="text-body text-link underline">
              {spec.type === "tv"
                ? t("random.page.catalogSeries")
                : t("random.page.catalogGenre", { genre: genreName })}
            </AppLink>
          </li>
        </ul>
      </nav>

      <section aria-labelledby="random-cta" className="mt-10 flex max-w-180 flex-col gap-3">
        <h2 id="random-cta" className="sr-only">
          {t("random.cta.link")}
        </h2>
        <p className="text-body text-ink">{t("random.cta.text")}</p>
        <div>
          <RandomOnboardingLink>{t("random.cta.link")}</RandomOnboardingLink>
        </div>
      </section>
    </main>
  );
}
