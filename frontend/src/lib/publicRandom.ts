// Data and head of the open page `/random` (a random movie in the HTML, for search engines).

import type { Metadata } from "next";

import type { CatalogFacets } from "./catalog";
import type { FeedOptions } from "./feedFilters";
import { translate } from "./i18n";
import type { Lang } from "./locale";
import type { RandomMovie } from "./randomMovie";
import { buildAlternates } from "./siteMetadata";

export const RANDOM_PATH = "/random";

/** One of the best-known movies of the pool. */
export type RandomTop = {
  id: number;
  type: "movie" | "tv";
  title: string;
  /** English title: the address of the movie page is made from it. */
  title_en: string;
  original_title: string | null;
  year: number | null;
};

/** The answer of `GET /api/public/random`; `movie` is `null` when the pool is empty. */
export type PublicRandom = {
  movie: RandomMovie | null;
  total: number;
  top: RandomTop[];
};

/** The head: the texts of the issue, the canonical address and both language versions. The title
 *  is whole (no ` | CineMate` suffix), as it is written for the query. */
export function randomMetadata(lang: Lang): Metadata {
  const t = translate(lang);
  return {
    title: { absolute: t("random.metaTitle") },
    description: t("random.metaDescription"),
    alternates: buildAlternates(lang, RANDOM_PATH),
  };
}

/** The chips of the block: the genres of both sections (films and series), each once. */
export function randomOptions(
  movies: CatalogFacets | null,
  series: CatalogFacets | null,
): FeedOptions | null {
  const sections = [movies, series].filter((f): f is CatalogFacets => f !== null);
  if (sections.length === 0) return null;
  const seen = new Map<number, FeedOptions["genres"][number]>();
  for (const facets of sections) {
    for (const g of facets.genres) {
      if (!seen.has(g.id)) seen.set(g.id, { id: g.id, name: g.name_en, name_ru: g.name_ru });
    }
  }
  return { genres: [...seen.values()], types: ["movie", "tv"] };
}
