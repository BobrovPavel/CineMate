import type { CatalogFacets, CatalogPageData, MovieType } from "./catalog";
import type { CatalogOverview } from "./catalogOverview";
import {
  CATALOG_REVALIDATE_SECONDS,
  HOME_REVALIDATE_SECONDS,
  MOVIE_REVALIDATE_SECONDS,
} from "./publicCache";
import type { Lang } from "./locale";
import type { PublicMovie } from "./publicMovie";
import type { PublicPerson } from "./publicPerson";
import type { WatchData } from "./watch";
import type { PublicSimilarPage } from "./similarPage";
import type { Showcase } from "./showcase";
import type { PublicRandom } from "./publicRandom";
import type { RandomPages } from "./randomPages";

const DEFAULT_API_INTERNAL_URL = "http://127.0.0.1:8000";

function apiBase(): string {
  return (process.env.API_INTERNAL_URL || DEFAULT_API_INTERNAL_URL).replace(/\/+$/, "");
}

/** Only the page language is sent: these answers end up in cached HTML shared by all visitors, so
 *  nothing of the visitor may reach them (and nothing personal may come back). */
function publicHeaders(lang: Lang): Headers {
  return new Headers({ "x-page-lang": lang });
}

export type PublicMovieOnServer =
  | { status: "ok"; movie: PublicMovie }
  | { status: "missing" }
  | { status: "error" };

/** The open data of a movie for the page, its head and the 404 check, fetched with nothing of the
 *  visitor. A failure is not an answer about the movie. */
export async function fetchPublicMovie(id: number, lang: Lang): Promise<PublicMovieOnServer> {
  try {
    const response = await fetch(`${apiBase()}/api/public/movies/${id}?lang=${lang}`, {
      headers: publicHeaders(lang),
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    if (response.status === 404) return { status: "missing" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", movie: (await response.json()) as PublicMovie };
  } catch {
    return { status: "error" };
  }
}

/** Where to watch in the US for the English page (the same HTML for every visitor; other countries
 *  are loaded by the browser). `null` on any failure: the page then has no block. */
export async function fetchWatchOnServer(id: number): Promise<WatchData | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/movies/${id}/watch?country=US`, {
      headers: publicHeaders("en"),
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    return response.ok ? ((await response.json()) as WatchData) : null;
  } catch {
    return null;
  }
}

/** Posters and totals of the home page, in the page language; `null` on any failure. */
export async function fetchShowcaseOnServer(lang: Lang): Promise<Showcase | null> {
  try {
    const response = await fetch(`${apiBase()}/api/showcase`, {
      headers: publicHeaders(lang),
      next: { revalidate: HOME_REVALIDATE_SECONDS },
    });
    return response.ok ? ((await response.json()) as Showcase) : null;
  } catch {
    return null;
  }
}

/** Counts of the films (default) or of the series of the public set by genre, year and country
 *  (filters, address resolution); `null` on any failure. Cached with the pages that use it. */
export async function fetchCatalogFacets(type: MovieType = "movie"): Promise<CatalogFacets | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/catalog/facets?type=${type}`, {
      next: { revalidate: CATALOG_REVALIDATE_SECONDS },
    });
    return response.ok ? ((await response.json()) as CatalogFacets) : null;
  } catch {
    return null;
  }
}

/** The shelves and genre tiles of the collections page of a section; `null` on any failure (the
 *  page then shows the links without them). Cached with the other catalogue data. */
export async function fetchCatalogOverview(
  type: MovieType,
  lang: Lang,
): Promise<CatalogOverview | null> {
  try {
    const response = await fetch(
      `${apiBase()}/api/public/catalog/overview?type=${type}&lang=${lang}`,
      { headers: publicHeaders(lang), next: { revalidate: CATALOG_REVALIDATE_SECONDS } },
    );
    return response.ok ? ((await response.json()) as CatalogOverview) : null;
  } catch {
    return null;
  }
}

export type CatalogOnServer =
  | { status: "ok"; data: CatalogPageData }
  | { status: "missing" }
  | { status: "error" };

/** One page of a selection (`query` is the API query string, see `apiQuery`). The data is cached,
 *  so crawlers and visitors share one answer per selection and page. */
export async function fetchCatalogPage(query: string, lang: Lang): Promise<CatalogOnServer> {
  try {
    const response = await fetch(`${apiBase()}/api/public/catalog?${query}`, {
      headers: publicHeaders(lang),
      next: { revalidate: CATALOG_REVALIDATE_SECONDS },
    });
    if (response.status === 404) return { status: "missing" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", data: (await response.json()) as CatalogPageData };
  } catch {
    return { status: "error" };
  }
}

export type SimilarPageOnServer =
  | { status: "ok"; page: PublicSimilarPage }
  | { status: "missing" }
  | { status: "error" };

/** The data of a «Movies like X» page; `missing` (404) when the movie has no such page. */
export async function fetchSimilarPage(id: number, lang: Lang): Promise<SimilarPageOnServer> {
  try {
    const response = await fetch(`${apiBase()}/api/public/movies/${id}/similar-page?lang=${lang}`, {
      headers: publicHeaders(lang),
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    if (response.status === 404) return { status: "missing" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", page: (await response.json()) as PublicSimilarPage };
  } catch {
    return { status: "error" };
  }
}

export type PublicPersonOnServer =
  | { status: "ok"; person: PublicPerson }
  | { status: "missing" }
  | { status: "error" };

/** The open data of a person page (films as actor and as director); `missing` for an unknown id. */
export async function fetchPublicPerson(id: number, lang: Lang): Promise<PublicPersonOnServer> {
  try {
    const response = await fetch(`${apiBase()}/api/public/people/${id}?lang=${lang}`, {
      headers: publicHeaders(lang),
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    if (response.status === 404) return { status: "missing" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", person: (await response.json()) as PublicPerson };
  } catch {
    return { status: "error" };
  }
}

/** The movie of the open `/random` page, the size of its pool and the best-known movies in it, in
 *  the page language; `null` on any failure. The same answer for every visitor for an hour. */
export async function fetchPublicRandom(lang: Lang): Promise<PublicRandom | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/random?lang=${lang}`, {
      headers: publicHeaders(lang),
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    return response.ok ? ((await response.json()) as PublicRandom) : null;
  } catch {
    return null;
  }
}

/** The page `/random/series` (`type` only) or `/random/<genre>` (`type` and `genre`): the same data
 *  as `fetchPublicRandom`, narrowed. `"missing"` when the API has no such page (a genre with too
 *  few films), `null` on any other failure. */
export async function fetchRandomPage(
  lang: Lang,
  filter: { type: "movie" | "tv"; genre?: number },
): Promise<PublicRandom | "missing" | null> {
  const query = new URLSearchParams({ lang, type: filter.type });
  if (filter.genre !== undefined) query.set("genre", String(filter.genre));
  try {
    const response = await fetch(`${apiBase()}/api/public/random?${query}`, {
      headers: publicHeaders(lang),
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    if (response.status === 404) return "missing";
    return response.ok ? ((await response.json()) as PublicRandom) : null;
  } catch {
    return null;
  }
}

/** The pages under `/random` that exist; `null` on any failure. */
export async function fetchRandomPages(): Promise<RandomPages | null> {
  try {
    const response = await fetch(`${apiBase()}/api/public/random/pages`, {
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    return response.ok ? ((await response.json()) as RandomPages) : null;
  } catch {
    return null;
  }
}
