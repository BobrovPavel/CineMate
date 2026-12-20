import type { CatalogFacets } from "./catalog";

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

/** The public set of movies for the sitemap; an empty list on any failure. */
export async function fetchSitemapMovies(): Promise<SitemapMovie[]> {
  try {
    const response = await fetch(`${apiBase()}/api/public/sitemap/movies`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as SitemapMovie[]) : [];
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

/** Counts for the catalogue addresses of the sitemap; `null` on any failure. */
export async function fetchSitemapFacets(): Promise<CatalogFacets | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/catalog/facets`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as CatalogFacets) : null;
  } catch {
    return null;
  }
}
