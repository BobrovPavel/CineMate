// The pages under `/random`: `/random/series` and `/random/<genre>` (a random film of one genre).
// The API says which of them exist (a genre needs enough films); the texts are made here.

import type { Metadata } from "next";

import { genreSlug } from "./catalog";
import { translate } from "./i18n";
import type { Lang } from "./locale";
import { buildAlternates } from "./siteMetadata";

export const SERIES_SLUG = "series";

/** The genres that may have a page, by address (`genreSlug`), with the Russian `h1`. A genre
 *  that is not here has no page even when it has enough films (it would have no Russian text). */
export const RANDOM_GENRE_H1_RU: Readonly<Record<string, string>> = {
  action: "Случайный боевик",
  adventure: "Случайный приключенческий фильм",
  animation: "Случайный мультфильм",
  comedy: "Случайная комедия",
  crime: "Случайный криминальный фильм",
  drama: "Случайная драма",
  family: "Случайный семейный фильм",
  fantasy: "Случайное фэнтези",
  history: "Случайный исторический фильм",
  horror: "Случайный фильм ужасов",
  mystery: "Случайный детектив",
  romance: "Случайная мелодрама",
  "science-fiction": "Случайный фантастический фильм",
  thriller: "Случайный триллер",
  war: "Случайный военный фильм",
};

export type RandomGenre = {
  id: number;
  name_en: string;
  name_ru: string;
  count: number;
};

/** The answer of `GET /api/public/random/pages`: the pages that exist. */
export type RandomPages = { series: number; genres: RandomGenre[] };

/** One page: the series, or the films of one genre. */
export type RandomPageSpec =
  | { slug: typeof SERIES_SLUG; type: "tv" }
  | {
      slug: string;
      type: "movie";
      genre: { id: number; name_en: string; name_ru: string };
    };

export const randomPagePath = (slug: string) => `/random/${slug}`;

export function isKnownRandomSlug(slug: string): boolean {
  return slug === SERIES_SLUG || Object.hasOwn(RANDOM_GENRE_H1_RU, slug);
}

/** The heading and the title's first words, e.g. "Random Horror Movie Generator". */
export function randomPageH1(lang: Lang, spec: RandomPageSpec): string {
  const t = translate(lang);
  if (spec.type === "tv") return t("random.page.seriesH1");
  if (lang === "ru" && RANDOM_GENRE_H1_RU[spec.slug]) return RANDOM_GENRE_H1_RU[spec.slug];
  return t("random.page.genreH1", {
    genre: lang === "ru" ? spec.genre.name_ru : spec.genre.name_en,
  });
}

/** The sentence under the heading: the size of the set the page picks from. */
export function randomPageSub(lang: Lang, spec: RandomPageSpec, total: number): string {
  const t = translate(lang);
  const n = total.toLocaleString(lang);
  return spec.type === "tv"
    ? t("random.page.seriesSub", { n })
    : t("random.page.genreSub", { n, genre: genreName(lang, spec.genre) });
}

function genreName(lang: Lang, genre: { name_en: string; name_ru: string }): string {
  return lang === "ru" ? genre.name_ru : genre.name_en.toLowerCase();
}

/** The head of a page: its own title and description, the canonical address and both versions. */
export function randomPageMetadata(lang: Lang, spec: RandomPageSpec): Metadata {
  const t = translate(lang);
  const h1 = randomPageH1(lang, spec);
  return {
    title: { absolute: t("random.page.metaTitle", { h1 }) },
    description:
      spec.type === "tv"
        ? t("random.page.seriesDescription")
        : t("random.page.genreDescription", {
            genre: genreName(lang, spec.genre),
          }),
    alternates: buildAlternates(lang, randomPagePath(spec.slug)),
  };
}

/** A page the API lists and the texts cover: the series first, then the genres of the table. */
export function randomPageSpecs(pages: RandomPages): RandomPageSpec[] {
  const specs: RandomPageSpec[] = pages.series > 0 ? [{ slug: SERIES_SLUG, type: "tv" }] : [];
  for (const genre of pages.genres) {
    const slug = genreSlug(genre);
    if (Object.hasOwn(RANDOM_GENRE_H1_RU, slug)) specs.push({ slug, type: "movie", genre });
  }
  return specs;
}

/** The language-free addresses of the pages that exist (for the sitemap). */
export function randomPagePaths(pages: RandomPages): string[] {
  return randomPageSpecs(pages).map((spec) => randomPagePath(spec.slug));
}
