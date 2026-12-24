import type { Metadata } from "next";

import { breadcrumbJsonLd, catalogIntro, catalogTitle, type CatalogPageData } from "./catalog";
import { plural, translate } from "./i18n";
import { localePath } from "./langPath";
import type { Lang } from "./locale";
import { movieSegment, parseMovieSegment } from "./movieSlug";

/** A TMDB keyword as the catalogue API returns it (`keyword` of `/api/public/catalog`). */
export type CatalogKeyword = { id: number; name: string; count: number; indexable: boolean };

/** Keywords exist in English only: their pages have no other language version. */
export const KEYWORD_LANG: Lang = "en";

export const KEYWORD_ROOT = "/movies/keyword";

/** `<id>-<slug>`, just `<id>` when the word gives no Latin letter (same rules as a movie). */
export function keywordSegment(id: number, name: string): string {
  return movieSegment(id, { title: name });
}

/** Language-free path of a keyword page. */
export function keywordPath(id: number, name: string): string {
  return `${KEYWORD_ROOT}/${keywordSegment(id, name)}`;
}

/** `<id>` or `<id>-<slug>` → the id; `null` for anything else (`1e3` is not an id). */
export function parseKeywordSegment(segment: string): { id: number; slug: string } | null {
  return parseMovieSegment(segment);
}

/** The address the page must have; `null` when the segment is already it. */
export function keywordCanonicalRedirect(segment: string, keyword: CatalogKeyword): string | null {
  const canonical = keywordSegment(keyword.id, keyword.name);
  return segment === canonical ? null : localePath(KEYWORD_LANG, `${KEYWORD_ROOT}/${canonical}`);
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** `Time travel movies`. */
export function keywordHeading(keyword: Pick<CatalogKeyword, "name">, lang: Lang): string {
  return translate(lang)("catalog.heading.keyword", { keyword: capitalize(keyword.name) });
}

export function keywordTexts(
  keyword: CatalogKeyword,
  data: Pick<CatalogPageData, "total" | "highlights" | "highlights_by">,
  lang: Lang,
) {
  const t = translate(lang);
  const heading = keywordHeading(keyword, lang);
  const intro = catalogIntro(data, heading, lang, t, (n) => plural(lang, "movie", n));
  return { heading, intro, title: catalogTitle(heading, t) };
}

/** Language-free path of page `page` of the list (`?page=` only from the second). */
export function keywordPagePath(keyword: CatalogKeyword, page: number): string {
  const path = keywordPath(keyword.id, keyword.name);
  return page > 1 ? `${path}?page=${page}` : path;
}

/** Whether search engines may index the page: enough open movies and the right address. */
export function keywordIndexable(keyword: CatalogKeyword, segment: string): boolean {
  return keyword.indexable && keywordCanonicalRedirect(segment, keyword) === null;
}

/** Head of a keyword page: canonical only for the English version, no `hreflang` (there is no
 *  other version), `noindex, follow` below the movie threshold, `prev`/`next` for a long list. */
export function keywordMetadata(
  keyword: CatalogKeyword,
  data: CatalogPageData,
  page: number,
): Metadata {
  const { title, intro } = keywordTexts(keyword, data, KEYWORD_LANG);
  const canonical = localePath(KEYWORD_LANG, keywordPagePath(keyword, page));
  const here = (n: number) => localePath(KEYWORD_LANG, keywordPagePath(keyword, n));
  return {
    title,
    description: intro,
    alternates: { canonical },
    robots: keyword.indexable ? undefined : { index: false, follow: true },
    ...(keyword.indexable
      ? {
          pagination: {
            previous: page > 1 ? here(page - 1) : null,
            next: page < data.pages ? here(page + 1) : null,
          },
        }
      : {}),
    openGraph: { type: "website", title, description: intro, url: canonical, locale: "en_US" },
    twitter: { card: "summary", title, description: intro },
  };
}

export function keywordBreadcrumbs(keyword: CatalogKeyword, lang: Lang) {
  const t = translate(lang);
  return [
    { name: "CineMate", path: "/" },
    { name: t("catalog.nav"), path: "/movies" },
    { name: capitalize(keyword.name), path: keywordPath(keyword.id, keyword.name) },
  ];
}

export function keywordBreadcrumbJsonLd(keyword: CatalogKeyword, origin: string) {
  return breadcrumbJsonLd(keywordBreadcrumbs(keyword, KEYWORD_LANG), KEYWORD_LANG, origin);
}

/** Keyword links of a movie page: only the English version has them. */
export function movieKeywordLinks(
  keywords: { id: number; name: string }[] | undefined,
  lang: Lang,
): { id: number; name: string; href: string }[] {
  if (lang !== KEYWORD_LANG) return [];
  return (keywords ?? []).slice(0, 8).map((k) => ({
    id: k.id,
    name: k.name,
    href: localePath(lang, keywordPath(k.id, k.name)),
  }));
}
