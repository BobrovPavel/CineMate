import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { MovieView } from "../../../../components/MovieView";
import { PublicMovieView } from "../../../../components/movie/PublicMovieView";
import { siteUrl } from "../../../../lib/brand";
import { breadcrumbJsonLd } from "../../../../lib/catalog";
import { movieBreadcrumbs } from "../../../../lib/internalLinks";
import { translate } from "../../../../lib/i18n";
import { isLang } from "../../../../lib/locale";
import { hasServices, type WatchData } from "../../../../lib/watch";
import { canonicalRedirect, parseMovieSegment, slugNames } from "../../../../lib/movieSlug";
import { movieJsonLd, movieMetadata } from "../../../../lib/publicMovie";
import { fetchCatalogFacets, fetchPublicMovie, fetchWatchOnServer } from "../../../../lib/serverApi";

type Props = { params: Promise<{ lang: string; id: string }> };

/** The same HTML for every visitor of a language, rebuilt in the background at most this often. */
export const revalidate = 3600; // = MOVIE_REVALIDATE_SECONDS (route config must be a literal)

/** Movie pages are built on first request, then cached. */
export function generateStaticParams() {
  return [];
}

function parse(params: { lang: string; id: string }) {
  // `<id>` or `<id>-<slug>`; digits only: `1e3` must not become a second cached copy of movie 1000.
  const parsed = parseMovieSegment(params.id);
  return {
    lang: isLang(params.lang) ? params.lang : ("en" as const),
    segment: params.id,
    id: parsed?.id ?? NaN,
  };
}

/** US services for the English page only; the Russian page has no block. */
async function watchFor(id: number, lang: string): Promise<WatchData | null> {
  return lang === "en" ? fetchWatchOnServer(id) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, id } = parse(await params);
  const result = Number.isInteger(id) ? await fetchPublicMovie(id, lang) : null;
  if (result?.status === "ok") {
    const watch = await watchFor(result.movie.id, lang);
    return movieMetadata(result.movie, lang, hasServices(watch));
  }
  return { title: translate(lang)("movie.tabTitle"), robots: { index: false, follow: false } };
}

export default async function MoviePage({ params }: Props) {
  const { lang, segment, id } = parse(await params);
  if (!Number.isInteger(id)) notFound();
  const result = await fetchPublicMovie(id, lang);
  // An unknown movie is a real 404 (and is not cached as a page).
  if (result.status === "missing") notFound();
  if (result.status === "error") return <MovieView movieId={id} />;
  // A wrong slug is normally redirected (301) by the middleware; this is the safety net.
  const target = canonicalRedirect(lang, segment, id, slugNames(result.movie));
  if (target) permanentRedirect(target);
  const origin = siteUrl().origin;
  const jsonLd = movieJsonLd(result.movie, lang, origin);
  const [facets, watch] = await Promise.all([
    fetchCatalogFacets(result.movie.type),
    watchFor(id, lang),
  ]);
  const breadcrumbLd = breadcrumbJsonLd(movieBreadcrumbs(result.movie, facets, lang), lang, origin);
  return (
    <MovieView
      movieId={id}
      guest={(
        <PublicMovieView
          movie={result.movie}
          lang={lang}
          jsonLd={jsonLd}
          breadcrumbLd={breadcrumbLd}
          facets={facets}
          watch={lang === "en" ? watch : undefined}
        />
      )}
    />
  );
}
