import type { Metadata } from "next";

import { breadcrumbJsonLd } from "./catalog";
import { localePath } from "./langPath";
import type { Lang } from "./locale";
import { moviePath, type SlugNames } from "./movieSlug";
import type { PublicRating } from "./publicMovie";
import { buildAlternates } from "./siteMetadata";

export type PublicSimilarItem = {
  id: number;
  type: "movie" | "tv";
  title: string;
  title_en: string;
  original_title: string | null;
  year: number | null;
  poster_path: string | null;
  percent: number;
  viewers: number;
  ratings: PublicRating[];
  similar_page: boolean;
};

/** `GET /api/public/movies/{id}/similar-page?lang=`: nothing personal. */
export type PublicSimilarPage = {
  id: number;
  lang: Lang;
  type: "movie" | "tv";
  title: string;
  title_en: string;
  original_title: string | null;
  year: number | null;
  liked_by: number;
  items: PublicSimilarItem[];
};

/** Language-free path of the page: `/movies/<id>-<slug>/similar`. */
export function similarPath(id: number, names: SlugNames): string {
  return `${moviePath(id, names)}/similar`;
}

const names = (page: PublicSimilarPage): SlugNames => ({
  title: page.title_en,
  original_title: page.original_title,
});

/** The title as the search query is written: the title in the page language and the year. */
function nameWithYear(page: PublicSimilarPage): string {
  return page.year ? `${page.title} (${page.year})` : page.title;
}

/** `Movies like Interstellar (2014)` / `Фильмы, похожие на «Интерстеллар» (2014)`; the layout adds
 *  ` | CineMate`. */
export function similarHeading(title: string, lang: Lang): string {
  return lang === "ru" ? `Фильмы, похожие на «${title}»` : `Movies like ${title}`;
}

export function similarTitleTag(page: PublicSimilarPage, lang: Lang): string {
  const base = similarHeading(page.title, lang);
  return page.year ? `${base} (${page.year})` : base;
}

export function similarDescription(page: PublicSimilarPage, lang: Lang): string {
  const n = page.items.length;
  return lang === "ru"
    ? `Что смотреть, если понравился «${page.title}»: подборка по лайкам зрителей с похожим вкусом, доля лайков, рейтинги и ссылки на фильмы.`
    : `${n} movies liked by viewers who loved ${page.title}: share of likes, ratings and links to every movie.`;
}

/** Head of the page: title, description, canonical and `hreflang`. Pages exist only for movies
 *  with enough data, so they are always indexable. */
export function similarMetadata(page: PublicSimilarPage, lang: Lang): Metadata {
  const path = similarPath(page.id, names(page));
  const title = similarTitleTag(page, lang);
  const description = similarDescription(page, lang);
  return {
    title,
    description,
    alternates: buildAlternates(lang, path),
    openGraph: {
      type: "website",
      title,
      description,
      url: localePath(lang, path),
      locale: lang === "ru" ? "ru_RU" : "en_US",
    },
    twitter: { card: "summary", title, description },
  };
}

/** `ItemList` of the movies (their own pages hold the details) in the order shown. */
export function similarItemListJsonLd(
  page: PublicSimilarPage,
  lang: Lang,
  origin: string,
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: similarTitleTag(page, lang),
    numberOfItems: page.items.length,
    itemListElement: page.items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: `${origin}${localePath(
        lang,
        moviePath(item.id, { title: item.title_en, original_title: item.original_title }),
      )}`,
    })),
  };
}

/** Home → the movie → its similar movies. */
export function similarBreadcrumbJsonLd(
  page: PublicSimilarPage,
  lang: Lang,
  origin: string,
  labels: { home: string; similar: string },
): Record<string, unknown> {
  return breadcrumbJsonLd(
    [
      { name: labels.home, path: "/" },
      { name: nameWithYear(page), path: moviePath(page.id, names(page)) },
      { name: labels.similar, path: similarPath(page.id, names(page)) },
    ],
    lang,
    origin,
  );
}

/** The address the visitor must be sent to when the written movie segment is not canonical. */
export function similarCanonicalRedirect(
  lang: Lang,
  segment: string,
  id: number,
  page: PublicSimilarPage,
): string | null {
  const canonical = moviePath(id, names(page)).slice("/movies/".length);
  return segment === canonical ? null : localePath(lang, similarPath(id, names(page)));
}
