import type { CatalogFacets, MovieType } from "./catalog";
import type { RandomPages } from "./randomPages";

const DEFAULT_API_INTERNAL_URL = "http://127.0.0.1:8000";

function apiBase(): string {
  return (process.env.API_INTERNAL_URL || DEFAULT_API_INTERNAL_URL).replace(/\/+$/, "");
}

// Uncached reads of public data for the sitemap and the IndexNow ping: not part of a cached page,
// so unlike `serverApi.ts` they are fetched fresh every time.

export type MovieNames = { id: number; public: boolean; title: string; original_title: string | null };

/** Titles and the "public" flag of a movie; `null` when unknown or on any failure. */
export async function fetchMovieNames(id: number): Promise<MovieNames | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/movies/${id}/names`, {
      cache: "no-store",
    });
    return response.ok ? ((await response.json()) as MovieNames) : null;
  } catch {
    return null;
  }
}

export type SitemapMovie = {
  id: number;
  title: string;
  original_title: string | null;
  lastmod: string | null;
};

/** One API response carries at most this many movies; the set is read in pages of this size. */
export const SITEMAP_PAGE = 50_000;

/** The public set of movies for the sitemap, read page by page; an empty list on any failure (a partial sitemap is worse than none). */
export async function fetchSitemapMovies(): Promise<SitemapMovie[]> {
  const movies: SitemapMovie[] = [];
  try {
    for (;;) {
      const response = await fetch(
        `${apiBase()}/api/public/sitemap/movies?limit=${SITEMAP_PAGE}&offset=${movies.length}`,
        { cache: "no-store" },
      );
      if (!response.ok) return [];
      const page = (await response.json()) as SitemapMovie[];
      movies.push(...page);
      if (page.length < SITEMAP_PAGE) return movies;
    }
  } catch {
    return [];
  }
}

/** Movies with a «Movies like X» page, for the sitemap; an empty list on any failure. */
export async function fetchSitemapSimilar(): Promise<SitemapMovie[]> {
  try {
    const response = await fetch(`${apiBase()}/api/public/sitemap/similar`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as SitemapMovie[]) : [];
  } catch {
    return [];
  }
}

/** Counts of films or series for the catalogue addresses of the sitemap; `null` on any failure. */
export async function fetchSitemapFacets(type: MovieType): Promise<CatalogFacets | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/catalog/facets?type=${type}`, {
      cache: "no-store",
    });
    return response.ok ? ((await response.json()) as CatalogFacets) : null;
  } catch {
    return null;
  }
}

export type SitemapPerson = { id: number; name: string };

/** People with an open page (`public: true`, the API applies the rule) for the sitemap; an empty list on any failure. */
export async function fetchSitemapPeople(): Promise<SitemapPerson[]> {
  try {
    const response = await fetch(`${apiBase()}/api/public/sitemap/people`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as SitemapPerson[]) : [];
  } catch {
    return [];
  }
}

export type SitemapKeyword = { id: number; name: string };

/** Keywords with an open page (the API applies the threshold) for the sitemap; empty on failure. */
export async function fetchSitemapKeywords(): Promise<SitemapKeyword[]> {
  try {
    const response = await fetch(`${apiBase()}/api/public/sitemap/keywords`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as SitemapKeyword[]) : [];
  } catch {
    return [];
  }
}

/** The pages under `/random` (series and genres with enough films) for the sitemap; `null` on any
 *  failure. */
export async function fetchSitemapRandomPages(): Promise<RandomPages | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/random/pages`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as RandomPages) : null;
  } catch {
    return null;
  }
}
