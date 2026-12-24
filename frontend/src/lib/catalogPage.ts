import type { Metadata } from "next";

import {
  apiQuery,
  breadcrumbs,
  catalogHeading,
  catalogIntro,
  catalogPath,
  catalogTitle,
  decideCatalogSeo,
  effectiveSelection,
  hasQueryFilters,
  parseCatalogQuery,
  resolveCatalogSegments,
  selectionLabels,
  type CatalogFacets,
  type CatalogPageData,
  type CatalogQuery,
  type CatalogSeo,
  type MovieType,
  type Selection,
} from "./catalog";
import { translate, plural } from "./i18n";
import { localePath } from "./langPath";
import type { Lang } from "./locale";
import { buildAlternates } from "./siteMetadata";

type RawParams = Record<string, string | string[] | undefined>;

/** What a catalogue request means once its address is read: the selection of the path, the
 *  query, and the API query for the data. */
export type CatalogRequest = {
  path: Selection;
  query: CatalogQuery;
  filtered: boolean;
  full: Selection;
  facets: CatalogFacets;
  /** The section: films or series (what the facets count). */
  type: MovieType;
  seo: CatalogSeo;
  apiQuery: string;
};

/** `null` for an address that does not exist (404). */
export function readCatalogRequest(
  segments: string[],
  params: RawParams,
  facets: CatalogFacets,
  lang: Lang,
): CatalogRequest | null {
  const path = resolveCatalogSegments(segments, facets);
  if (!path) return null;
  const query = parseCatalogQuery(params, facets);
  const filtered = hasQueryFilters(params);
  const full = effectiveSelection(path, query);
  const type: MovieType = facets.type === "tv" ? "tv" : "movie";
  return {
    path,
    query,
    filtered,
    full,
    facets,
    type,
    seo: decideCatalogSeo({ path, query, filtered, facets }),
    apiQuery: apiQuery(full, query, lang, query.page, type),
  };
}

/** The visible texts of a page, in the page language. */
export function catalogTexts(
  request: CatalogRequest,
  data: Pick<CatalogPageData, "total" | "highlights" | "highlights_by">,
  lang: Lang,
) {
  const t = translate(lang);
  const heading = catalogHeading(
    selectionLabels(request.full, request.facets, lang),
    t,
    request.type,
  );
  const noun = request.type === "tv" ? "series" : "movie";
  const intro = catalogIntro(data, heading, lang, t, (n) => plural(lang, noun, n), request.type);
  const title = catalogTitle(heading, t);
  return { heading, intro, title };
}

/** Head of a catalogue page: title, description, canonical and `hreflang`, `noindex, follow` for
 *  filtered and thin pages, `prev`/`next` for the pages of an indexable list. */
export function catalogMetadata(
  request: CatalogRequest,
  data: CatalogPageData,
  lang: Lang,
): Metadata {
  const { title, intro } = catalogTexts(request, data, lang);
  const canonicalPath = request.seo.canonical.split("?")[0];
  const alternates = buildAlternates(lang, request.seo.canonical);
  const page = request.query.page;
  const here = (n: number) => localePath(lang, `${canonicalPath}${n > 1 ? `?page=${n}` : ""}`);
  return {
    title,
    description: intro,
    alternates,
    robots: request.seo.index ? undefined : { index: false, follow: true },
    ...(request.seo.index
      ? {
          pagination: {
            previous: page > 1 ? here(page - 1) : null,
            next: page < data.pages ? here(page + 1) : null,
          },
        }
      : {}),
    openGraph: {
      type: "website",
      title,
      description: intro,
      url: localePath(lang, request.seo.canonical),
      locale: lang === "ru" ? "ru_RU" : "en_US",
    },
    twitter: { card: "summary", title, description: intro },
  };
}

export function catalogBreadcrumbs(request: CatalogRequest, lang: Lang) {
  const t = translate(lang);
  return breadcrumbs(
    request.full,
    request.facets,
    { home: "CineMate", movies: t(request.type === "tv" ? "catalog.nav.series" : "catalog.nav") },
    lang,
  );
}

export { catalogPath };
