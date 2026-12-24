import type { MessageKey } from "./i18n";
import { localePath } from "./langPath";
import type { Lang } from "./locale";
import { countryNames } from "./movie";
import { moviePath, slugify } from "./movieSlug";

/** `GET /api/public/catalog/facets`: counts over the public set; the pairs hold only the
 *  combinations with at least `min_indexable` movies. */
export type CatalogFacets = {
  /** The section counted: films (`movie`) or series (`tv`); every selection lives in one. */
  type?: MovieType | null;
  min_indexable: number;
  genres: { id: number; name_en: string; name_ru: string; count: number }[];
  years: [number, number][];
  countries: [string, number][];
  genre_year: [number, number, number][];
  genre_country: [number, string, number][];
};

export type CatalogItem = {
  id: number;
  type: "movie" | "tv";
  title: string;
  title_en: string;
  original_title: string | null;
  year: number | null;
  poster_path: string | null;
  ratings: { source: string; label: string; value: number; scale: "10" | "%" }[];
  cinemate: { like_percent: number; ratings_count: number } | null;
};

export type CatalogPageData = {
  lang: Lang;
  total: number;
  page: number;
  pages: number;
  page_size: number;
  /** The order applied (may differ from the one asked for). */
  sort: string;
  /** The orders worth offering for this selection. */
  sorts: Sort[];
  items: CatalogItem[];
  highlights: CatalogItem[];
  highlights_by: "cinemate" | "popularity";
  /** Set when the selection is by a TMDB keyword. */
  keyword?: { id: number; name: string; count: number; indexable: boolean } | null;
};

export const SORTS = ["liked", "popular", "new", "imdb"] as const;
export type Sort = (typeof SORTS)[number];
export const DEFAULT_SORT: Sort = "liked";
export type MovieType = "movie" | "tv";

/** What the address names: a genre (TMDB id), a year and a country (ISO code). */
export type Selection = { genre?: number; year?: number; country?: string };

/** What the query string adds: filters that never get a page of their own, and the page number. */
export type CatalogQuery = {
  page: number;
  sort: Sort;
  decade?: number;
  /** A genre, year or country the path does not carry (`?country=south-korea`). */
  extra: Selection;
};

export const CATALOG_ROOT = "/movies";
export const SERIES_ROOT = "/series";

/** The root of a section: `/movies` for films, `/series` for series. */
export function sectionRoot(type: MovieType | null | undefined): string {
  return type === "tv" ? SERIES_ROOT : CATALOG_ROOT;
}

/** The section a request is in, from the first segment of its path (`movies` or `series`). */
export function sectionType(section: string): MovieType {
  return section === "series" ? "tv" : "movie";
}

/** The other section: where the switcher and the old addresses lead. */
export function otherType(type: MovieType): MovieType {
  return type === "tv" ? "movie" : "tv";
}
const YEAR = /^(1[89]\d\d|2[01]\d\d)$/;

// ---------- slugs ----------

export function genreSlug(genre: { name_en: string }): string {
  return slugify(genre.name_en);
}

function englishCountry(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** `KR` → `south-korea`; the code itself when no English name is known. */
export function countrySlug(code: string): string {
  return slugify(englishCountry(code)) || code.toLowerCase();
}

function genreBySlug(facets: CatalogFacets, slug: string) {
  return facets.genres.find((g) => genreSlug(g) === slug);
}

function countryBySlug(facets: CatalogFacets, slug: string): string | undefined {
  return facets.countries.find(([code]) => countrySlug(code) === slug)?.[0];
}

// ---------- addresses ----------

/** Language-free path of a selection. Only the forms of the address scheme exist: genre, year,
 *  country, genre + year and genre + country (anything else loses its last part). */
export function catalogPath(sel: Selection, facets: CatalogFacets): string {
  const root = sectionRoot(facets.type);
  const genre = sel.genre !== undefined ? facets.genres.find((g) => g.id === sel.genre) : undefined;
  if (genre) {
    const base = `${root}/genre/${genreSlug(genre)}`;
    if (sel.year !== undefined) return `${base}/${sel.year}`;
    if (sel.country) return `${base}/country/${countrySlug(sel.country)}`;
    return base;
  }
  if (sel.year !== undefined) return `${root}/year/${sel.year}`;
  if (sel.country) return `${root}/country/${countrySlug(sel.country)}`;
  return root;
}

/** The segments after `/movies` or `/series` → the selection, or `null` for an address that does not exist
 *  (unknown genre or country, a year without movies, any other shape). */
export function resolveCatalogSegments(
  segments: string[],
  facets: CatalogFacets,
): Selection | null {
  const [kind, first, second, third] = segments;
  const hasYear = (y: number) => facets.years.some(([year]) => year === y);
  if (segments.length === 0) return {};
  if (kind === "genre" && first) {
    const genre = genreBySlug(facets, first);
    if (!genre) return null;
    if (segments.length === 2) return { genre: genre.id };
    if (segments.length === 3 && second && YEAR.test(second) && hasYear(Number(second))) {
      return { genre: genre.id, year: Number(second) };
    }
    if (segments.length === 4 && second === "country" && third) {
      const country = countryBySlug(facets, third);
      return country ? { genre: genre.id, country } : null;
    }
    return null;
  }
  if (segments.length !== 2 || !first) return null;
  if (kind === "year") return YEAR.test(first) && hasYear(Number(first)) ? { year: Number(first) } : null;
  if (kind === "country") {
    const country = countryBySlug(facets, first);
    return country ? { country } : null;
  }
  return null;
}

type RawParams = Record<string, string | string[] | undefined>;

function one(params: RawParams, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

/** The query string: unknown parameters (`utm_*`) and malformed values are ignored. */
export function parseCatalogQuery(params: RawParams, facets: CatalogFacets): CatalogQuery {
  const page = Number(one(params, "page"));
  const sort = one(params, "sort");
  const decade = Number(one(params, "decade"));
  const year = Number(one(params, "year"));
  const genre = one(params, "genre");
  const country = one(params, "country");
  const extra: Selection = {};
  const genreId = genre ? genreBySlug(facets, genre)?.id : undefined;
  if (genreId !== undefined) extra.genre = genreId;
  if (YEAR.test(String(year))) extra.year = year;
  const countryCode = country ? countryBySlug(facets, country) : undefined;
  if (countryCode) extra.country = countryCode;
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as Sort) : DEFAULT_SORT,
    ...(Number.isInteger(decade) && decade % 10 === 0 && decade >= 1880 && decade <= 2090
      ? { decade }
      : {}),
    extra,
  };
}

/** True when the query holds anything that is a filter (sort included, even the default one). */
export function hasQueryFilters(params: RawParams): boolean {
  return ["sort", "decade", "genre", "year", "country"].some(
    (key) => one(params, key) !== undefined,
  );
}

/** The whole selection of a request: the path and what the query adds to it. */
export function effectiveSelection(path: Selection, query: CatalogQuery): Selection {
  return { ...query.extra, ...path };
}

/** An address with a query string (`?a=b` parts joined; page 1 and defaults left out). */
export function withQuery(path: string, query: Record<string, string | number | undefined>): string {
  const parts = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length > 0 ? `${path}?${parts.join("&")}` : path;
}

/** The address of a full selection plus filters: a path when the scheme has one, the rest in the
 *  query (`genre + year + country` → path genre/year, `?country=`). */
export function filterUrl(
  full: Selection & { decade?: number; sort?: Sort },
  facets: CatalogFacets,
): string {
  let pathSel: Selection;
  let extra: Selection = {};
  if (full.genre !== undefined && full.year !== undefined) {
    pathSel = { genre: full.genre, year: full.year };
    extra = { country: full.country };
  } else if (full.genre !== undefined && full.country) {
    pathSel = { genre: full.genre, country: full.country };
  } else if (full.genre !== undefined) {
    pathSel = { genre: full.genre };
  } else if (full.year !== undefined) {
    pathSel = { year: full.year };
    extra = { country: full.country };
  } else {
    pathSel = full.country ? { country: full.country } : {};
  }
  return withQuery(catalogPath(pathSel, facets), {
    country: extra.country ? countrySlug(extra.country) : undefined,
    decade: full.decade,
    sort: full.sort && full.sort !== DEFAULT_SORT ? full.sort : undefined,
  });
}

/** Like `filterUrl`, for a choice made in the filters: a cleared selection must still open the
 *  list, not the collections page that a bare `/movies` is, so the sort is written out. */
export function listUrl(
  full: Selection & { decade?: number; sort?: Sort },
  facets: CatalogFacets,
): string {
  const url = filterUrl(full, facets);
  return url === sectionRoot(facets.type) ? withQuery(url, { sort: full.sort ?? DEFAULT_SORT }) : url;
}

// ---------- indexing ----------

/** Whether a selection of the address scheme has a page of its own worth indexing: the
 *  whole-site list, or a genre, year, country, genre + year or genre + country with at least
 *  `min_indexable` movies. The sitemap and the pages use this one rule. */
export function isIndexableSelection(sel: Selection, facets: CatalogFacets): boolean {
  const { genre, year, country } = sel;
  if (genre === undefined && year === undefined && !country) return true;
  if (genre !== undefined && year !== undefined && country) return false;
  if (genre !== undefined && year !== undefined) {
    return facets.genre_year.some(([g, y]) => g === genre && y === year);
  }
  if (genre !== undefined && country) {
    return facets.genre_country.some(([g, c]) => g === genre && c === country);
  }
  if (year !== undefined && country) return false;
  if (genre !== undefined) {
    return (facets.genres.find((g) => g.id === genre)?.count ?? 0) >= facets.min_indexable;
  }
  if (year !== undefined) {
    return (facets.years.find(([y]) => y === year)?.[1] ?? 0) >= facets.min_indexable;
  }
  return (facets.countries.find(([c]) => c === country)?.[1] ?? 0) >= facets.min_indexable;
}

/** The closest indexable page: the selection itself, else its parts one by one, else the list. */
export function nearestIndexable(sel: Selection, facets: CatalogFacets): Selection {
  const candidates: Selection[] = [
    sel,
    { genre: sel.genre, year: sel.year },
    { genre: sel.genre, country: sel.country },
    { genre: sel.genre },
    { year: sel.year },
    { country: sel.country },
    {},
  ];
  for (const candidate of candidates) {
    const clean: Selection = {};
    if (candidate.genre !== undefined) clean.genre = candidate.genre;
    if (candidate.year !== undefined) clean.year = candidate.year;
    if (candidate.country) clean.country = candidate.country;
    if (isIndexableSelection(clean, facets)) return clean;
  }
  return {};
}

export type CatalogSeo = {
  index: boolean;
  /** Language-free canonical address (with `?page=N` on an indexable page past the first). */
  canonical: string;
};

/**
 * Indexing of a catalogue page. A page of the address scheme with enough movies is indexed, every
 * page of its list (`?page=N`) with its own canonical. Everything else — a filter in the query, a
 * selection with too few movies, a combination the scheme has no address for — is `noindex,
 * follow` with the canonical of the nearest indexable page.
 */
export function decideCatalogSeo(input: {
  path: Selection;
  query: CatalogQuery;
  filtered: boolean;
  facets: CatalogFacets;
}): CatalogSeo {
  const { path, query, filtered, facets } = input;
  if (!filtered && isIndexableSelection(path, facets)) {
    return {
      index: true,
      canonical: withQuery(catalogPath(path, facets), { page: query.page > 1 ? query.page : undefined }),
    };
  }
  const full = filtered ? effectiveSelection(path, query) : path;
  return { index: false, canonical: catalogPath(nearestIndexable(full, facets), facets) };
}

/** The addresses of the sitemap: every indexable page of the scheme. */
export function catalogSitemapPaths(facets: CatalogFacets): string[] {
  const min = facets.min_indexable;
  const paths = [sectionRoot(facets.type)];
  for (const genre of facets.genres) {
    if (genre.count >= min) paths.push(catalogPath({ genre: genre.id }, facets));
  }
  for (const [year, count] of facets.years) {
    if (count >= min) paths.push(catalogPath({ year }, facets));
  }
  for (const [country, count] of facets.countries) {
    if (count >= min) paths.push(catalogPath({ country }, facets));
  }
  for (const [genre, year] of facets.genre_year) paths.push(catalogPath({ genre, year }, facets));
  for (const [genre, country] of facets.genre_country) {
    paths.push(catalogPath({ genre, country }, facets));
  }
  return paths;
}

// ---------- API request ----------

/** The query string of `GET /api/public/catalog` for a selection and filters. */
export function apiQuery(
  sel: Selection,
  query: Pick<CatalogQuery, "sort" | "decade">,
  lang: Lang,
  page: number,
  type?: MovieType | null,
): string {
  const params = new URLSearchParams({ lang, sort: query.sort, page: String(page) });
  if (sel.genre !== undefined) params.set("genre", String(sel.genre));
  if (sel.year !== undefined) params.set("year", String(sel.year));
  if (sel.country) params.set("country", sel.country);
  if (type) params.set("type", type);
  if (query.decade !== undefined) params.set("decade", String(query.decade));
  return params.toString();
}

/** Address of page `page` of the same list (`?page=N`, none for the first). */
export function pageHref(
  lang: Lang,
  path: string,
  query: CatalogQuery,
  filtersInQuery: Record<string, string | undefined>,
  page: number,
): string {
  return localePath(
    lang,
    withQuery(path, {
      ...filtersInQuery,
      sort: query.sort !== DEFAULT_SORT ? query.sort : filtersInQuery.sort,
      page: page > 1 ? page : undefined,
    }),
  );
}

// ---------- text ----------

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

export type Labels = { genre?: string; year?: string; country?: string };

export function selectionLabels(sel: Selection, facets: CatalogFacets, lang: Lang): Labels {
  const genre = sel.genre !== undefined ? facets.genres.find((g) => g.id === sel.genre) : undefined;
  return {
    ...(genre ? { genre: lang === "ru" ? genre.name_ru : capitalize(genre.name_en) } : {}),
    ...(sel.year !== undefined ? { year: String(sel.year) } : {}),
    ...(sel.country ? { country: countryNames([sel.country], lang)[0] } : {}),
  };
}

/** Where a catalogue page sits in the site: home, list, then the parts of its selection. */
export function breadcrumbs(
  sel: Selection,
  facets: CatalogFacets,
  names: { home: string; movies: string },
  lang: Lang,
): { name: string; path: string }[] {
  const labels = selectionLabels(sel, facets, lang);
  const crumbs = [
    { name: names.home, path: "/" },
    { name: names.movies, path: sectionRoot(facets.type) },
  ];
  if (sel.genre !== undefined && labels.genre) {
    crumbs.push({ name: labels.genre, path: catalogPath({ genre: sel.genre }, facets) });
    if (sel.year !== undefined) {
      crumbs.push({ name: String(sel.year), path: catalogPath({ genre: sel.genre, year: sel.year }, facets) });
    } else if (sel.country && labels.country) {
      crumbs.push({ name: labels.country, path: catalogPath({ genre: sel.genre, country: sel.country }, facets) });
    }
  } else if (sel.year !== undefined) {
    crumbs.push({ name: String(sel.year), path: catalogPath({ year: sel.year }, facets) });
  } else if (sel.country && labels.country) {
    crumbs.push({ name: labels.country, path: catalogPath({ country: sel.country }, facets) });
  }
  return crumbs;
}

// ---------- structured data ----------

export function breadcrumbJsonLd(
  crumbs: { name: string; path: string }[],
  lang: Lang,
  origin: string,
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: `${origin}${localePath(lang, crumb.path)}`,
    })),
  };
}

/** `ItemList` of the movies on a page (positions continue across pages); the movie pages hold the
 *  details, so each entry is just an address. */
export function itemListJsonLd(
  data: Pick<CatalogPageData, "items" | "page" | "page_size" | "total">,
  lang: Lang,
  origin: string,
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    numberOfItems: data.total,
    itemListElement: data.items.map((item, index) => ({
      "@type": "ListItem",
      position: (data.page - 1) * data.page_size + index + 1,
      url: `${origin}${localePath(lang, moviePath(item.id, { title: item.title_en, original_title: item.original_title }))}`,
    })),
  };
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** A number with the thousands separator of the language: `18,174`, `18 174`. */
export function formatCount(n: number, lang: Lang): string {
  return new Intl.NumberFormat(lang === "ru" ? "ru-RU" : "en-US").format(n);
}

const seriesKey = (key: string, type: MovieType) =>
  (type === "tv" ? key.replace("catalog.", "catalog.series.") : key) as MessageKey;

/** `Comedy movies of 2020`, `Mystery series of 2023`, `Фильмы 2020 года: комедия`, ... from the
 *  labels of a selection in a section. */
export function catalogHeading(labels: Labels, t: Translate, type: MovieType = "movie"): string {
  const { genre, year, country } = labels;
  const k = (key: string) => seriesKey(`catalog.heading.${key}`, type);
  if (genre && year) return t(k("genreYear"), { genre, year });
  if (genre && country) return t(k("genreCountry"), { genre, country });
  if (genre) return t(k("genre"), { genre });
  if (year) return t(k("year"), { year });
  if (country) return t(k("country"), { country });
  return t(k("all"));
}

/** Title of the tab: the heading and what is special about the page. */
export function catalogTitle(heading: string, t: Translate): string {
  return `${heading} — ${t("catalog.titleSuffix")}`;
}

/** The text under the heading, with the numbers of our data: how many movies (or series) and
 *  which ones viewers liked most (or are the most popular while there are too few ratings).
 *  ``nouns`` is the word for a count in the language of the page. */
export function catalogIntro(
  data: Pick<CatalogPageData, "total" | "highlights" | "highlights_by">,
  heading: string,
  lang: Lang,
  t: Translate,
  nouns: (n: number) => string,
  type: MovieType = "movie",
): string {
  if (data.total === 0 || data.highlights.length === 0) {
    return t(type === "tv" ? "catalog.series.intro.empty" : "catalog.intro.empty", { heading });
  }
  const titles = data.highlights
    .map((m) => (m.year ? `${m.title} (${m.year})` : m.title))
    .join(", ");
  return t(data.highlights_by === "cinemate" ? "catalog.intro.liked" : "catalog.intro.popular", {
    total: formatCount(data.total, lang),
    movies: nouns(data.total),
    heading,
    titles,
  });
}

// ---------- the two sections ----------

/** What of a selection exists in the other section: a genre, year or country it has no page for
 *  is dropped, so the switcher and the old addresses lead to the nearest page, never a 404. */
export function carryOver(sel: Selection, other: CatalogFacets): Selection {
  const out: Selection = {};
  if (sel.genre !== undefined && other.genres.some((g) => g.id === sel.genre)) out.genre = sel.genre;
  if (sel.year !== undefined && other.years.some(([y]) => y === sel.year)) out.year = sel.year;
  if (sel.country && other.countries.some(([c]) => c === sel.country)) out.country = sel.country;
  return out;
}

/** The address of a selection in the other section (`facets` are the other section's counts):
 *  the genre, year, country, decade and sort carry over, what is missing there is dropped. */
export function switchUrl(
  full: Selection & { decade?: number; sort?: Sort },
  other: CatalogFacets,
  page?: number,
): string {
  const [path, query = ""] = filterUrl(
    { ...carryOver(full, other), decade: full.decade, sort: full.sort },
    other,
  ).split("?");
  const params = new URLSearchParams(query);
  if (page && page > 1) params.set("page", String(page));
  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}

/** `?type=` of an old address: the section it asks for, `undefined` for no or a bad value. */
export function legacyType(params: RawParams): MovieType | undefined {
  const type = one(params, "type");
  return type === "movie" || type === "tv" ? type : undefined;
}
