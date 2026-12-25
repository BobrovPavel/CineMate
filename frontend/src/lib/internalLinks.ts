import {
  breadcrumbs,
  catalogHeading,
  catalogPath,
  sectionRoot,
  isIndexableSelection,
  selectionLabels,
  type CatalogFacets,
  type Selection,
} from "./catalog";
import { translate } from "./i18n";
import type { Lang } from "./locale";
import { moviePath, slugNames } from "./movieSlug";
import type { PublicMovie } from "./publicMovie";

/** A link to a catalogue page: a language-free path and the text of the link. */
export type CollectionLink = { path: string; label: string };

export const RELATED_MIN = 6;
export const RELATED_MAX = 12;
export const POPULAR_MAX = 12;

function linkFor(
  sel: Selection,
  facets: CatalogFacets,
  lang: Lang,
): CollectionLink {
  const t = translate(lang);
  return {
    path: catalogPath(sel, facets),
    label: catalogHeading(selectionLabels(sel, facets, lang), t, facets.type ?? "movie"),
  };
}

/** Keeps only the selections with a page of their own worth indexing, each address once. */
function indexableLinks(
  sels: Selection[],
  facets: CatalogFacets,
  lang: Lang,
): CollectionLink[] {
  const seen = new Set<string>();
  const links: CollectionLink[] = [];
  for (const sel of sels) {
    if (!isIndexableSelection(sel, facets)) continue;
    const link = linkFor(sel, facets, lang);
    if (seen.has(link.path)) continue;
    seen.add(link.path);
    links.push(link);
  }
  return links;
}

/** The genres of a movie as the catalogue knows them (the page shows names in its language). */
function movieGenreIds(
  movie: Pick<PublicMovie, "genres">,
  facets: CatalogFacets,
): number[] {
  const ids: number[] = [];
  for (const name of movie.genres) {
    const lower = name.toLowerCase();
    const genre = facets.genres.find(
      (g) =>
        g.name_en.toLowerCase() === lower || g.name_ru.toLowerCase() === lower,
    );
    if (genre && !ids.includes(genre.id)) ids.push(genre.id);
  }
  return ids;
}

/** From a movie page: the collections of its genres, year, countries and their combinations. */
export function movieCollections(
  movie: Pick<PublicMovie, "genres" | "year" | "countries">,
  facets: CatalogFacets,
  lang: Lang,
): CollectionLink[] {
  const genres = movieGenreIds(movie, facets);
  const year = movie.year ?? undefined;
  const sels: Selection[] = [
    ...genres.map((genre) => ({ genre })),
    ...(year !== undefined ? [{ year }] : []),
    ...movie.countries.map((country) => ({ country })),
    ...(year !== undefined ? genres.map((genre) => ({ genre, year })) : []),
    ...genres.flatMap((genre) =>
      movie.countries.map((country) => ({ genre, country })),
    ),
  ];
  return indexableLinks(sels, facets, lang);
}

/** Home → list → genre → year → movie; only the steps that have a page of their own. */
export function movieBreadcrumbs(
  movie: Pick<
    PublicMovie,
    "id" | "title" | "title_en" | "original_title" | "genres" | "year" | "type"
  >,
  facets: CatalogFacets | null,
  lang: Lang,
): { name: string; path: string }[] {
  const t = translate(lang);
  const names = {
    home: "CineMate",
    movies: t(movie.type === "tv" ? "catalog.nav.series" : "catalog.nav"),
  };
  const own = { name: movie.title, path: moviePath(movie.id, slugNames(movie)) };
  if (!facets) {
    return [
      { name: names.home, path: "/" },
      { name: names.movies, path: sectionRoot(movie.type) },
      own,
    ];
  }
  const year = movie.year ?? undefined;
  const genre = movieGenreIds(movie, facets).find((id) =>
    isIndexableSelection({ genre: id }, facets),
  );
  let sel: Selection = {};
  if (
    genre !== undefined &&
    year !== undefined &&
    isIndexableSelection({ genre, year }, facets)
  ) {
    sel = { genre, year };
  } else if (genre !== undefined) {
    sel = { genre };
  } else if (year !== undefined && isIndexableSelection({ year }, facets)) {
    sel = { year };
  }
  return [...breadcrumbs(sel, facets, names, lang), own];
}

/** «See also» of a collection page: the same genre in the neighbouring years, the other genres of
 *  the year, and the popular combinations of its genre. */
export function relatedCollections(
  sel: Selection,
  facets: CatalogFacets,
  lang: Lang,
  limit = RELATED_MAX,
): CollectionLink[] {
  const { genre, year, country } = sel;
  const sels: Selection[] = [];
  const byCount = <T extends unknown[]>(rows: T[], index: number) =>
    [...rows].sort((a, b) => (b[index] as number) - (a[index] as number));
  if (genre !== undefined) {
    const years = facets.genre_year
      .filter(([g]) => g === genre)
      .map(([, y]) => y);
    const anchor = year ?? Math.max(0, ...years);
    years.sort((a, b) => Math.abs(a - anchor) - Math.abs(b - anchor) || b - a);
    for (const y of years) sels.push({ genre, year: y });
    for (const [, c] of facets.genre_country.filter(([g]) => g === genre)) {
      sels.push({ genre, country: c });
    }
    if (year !== undefined) {
      for (const [g] of facets.genre_year.filter(([, y]) => y === year))
        sels.push({ genre: g, year });
      sels.push({ year });
    }
    if (country) sels.push({ country });
    sels.push({ genre });
    for (const g of byCount(
      facets.genres.map((x) => [x.id, x.count] as [number, number]),
      1,
    )) {
      sels.push({ genre: g[0] });
    }
  } else if (year !== undefined) {
    for (const [g] of facets.genre_year.filter(([, y]) => y === year))
      sels.push({ genre: g, year });
    for (const [y] of byCount(facets.years, 1)) {
      if (Math.abs(y - year) <= 3) sels.push({ year: y });
    }
    for (const [y] of byCount(facets.years, 1)) sels.push({ year: y });
  } else if (country) {
    for (const [g, c] of facets.genre_country.filter(
      ([, c]) => c === country,
    )) {
      sels.push({ genre: g, country: c });
    }
    for (const [c] of byCount(facets.countries, 1)) sels.push({ country: c });
  } else {
    return popularCollections(facets, lang, limit);
  }
  const self = catalogPath(sel, facets);
  const links = indexableLinks(sels, facets, lang).filter(
    (link) => link.path !== self,
  );
  if (links.length < RELATED_MIN) {
    // Sparse data: pad with the biggest collections so the block is not nearly empty.
    const have = new Set(links.map((l) => l.path));
    for (const link of popularCollections(facets, lang, POPULAR_MAX)) {
      if (link.path !== self && !have.has(link.path)) links.push(link);
    }
  }
  return links.slice(0, limit);
}

/** For the home page and the footer: the biggest collections, genres first. */
export function popularCollections(
  facets: CatalogFacets,
  lang: Lang,
  limit = POPULAR_MAX,
): CollectionLink[] {
  const genres = [...facets.genres].sort((a, b) => b.count - a.count);
  const years = [...facets.years].sort((a, b) => b[1] - a[1]);
  const countries = [...facets.countries].sort((a, b) => b[1] - a[1]);
  const topGenres = genres
    .slice(0, Math.ceil(limit / 2))
    .map((g) => ({ genre: g.id }));
  const sels: Selection[] = [
    ...topGenres,
    ...years.slice(0, Math.ceil(limit / 4)).map(([year]) => ({ year })),
    ...countries
      .slice(0, Math.ceil(limit / 4))
      .map(([country]) => ({ country })),
    ...genres
      .slice(0, 3)
      .flatMap((g) =>
        years.slice(0, 2).map(([year]) => ({ genre: g.id, year })),
      ),
  ];
  return indexableLinks(sels, facets, lang).slice(0, limit);
}
