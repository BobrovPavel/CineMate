import {
  breadcrumbJsonLd,
  hasQueryFilters,
  sectionRoot,
  withQuery,
  type CatalogFacets,
  type CatalogItem,
  type MovieType,
} from "./catalog";
import { moviePath } from "./movieSlug";
import { translate, type MessageKey } from "./i18n";
import { localePath } from "./langPath";
import type { Lang } from "./locale";
import { formatRating } from "./rating";
import { formatCompact, showTrustNumbers, type Showcase } from "./showcase";

export type ShelfKey = "new" | "liked" | "imdb" | "popular";

/** `GET /api/public/catalog/overview`: the shelves and the genre tiles of one section. */
export type CatalogOverview = {
  lang: Lang;
  type: MovieType;
  shelves: { key: ShelfKey; items: CatalogItem[] }[];
  genres: {
    id: number;
    name_en: string;
    name_ru: string;
    count: number;
    posters: { id: number; poster_path: string }[];
  }[];
};

type RawParams = Record<string, string | string[] | undefined>;

/** `/movies` and `/series` with nothing after them show the collections; a filter, a sort or a
 *  page number (even `?page=1`) opens the list. Parameters nobody reads (`utm_*`) change nothing. */
export function isOverviewRequest(
  segments: string[],
  params: RawParams,
): boolean {
  return (
    segments.length === 0 &&
    !hasQueryFilters(params) &&
    params.page === undefined
  );
}

/** The list a shelf's "show all" opens: the section with the sort the shelf is made by. The sort
 *  is always written (even `liked`, the default), because a bare `/movies` is this page. */
export function shelfHref(type: MovieType, key: ShelfKey): string {
  return withQuery(sectionRoot(type), { sort: key });
}

const SHELF_TITLES: Record<ShelfKey, MessageKey> = {
  new: "catalog.shelf.new",
  liked: "catalog.shelf.liked",
  imdb: "catalog.shelf.imdb",
  popular: "catalog.shelf.popular",
};

export function shelfTitleKey(key: ShelfKey): MessageKey {
  return SHELF_TITLES[key];
}

/** The line under a poster on a shelf: "2024 · IMDb 8,1"; on the "loved" shelf "Нравится 96%". */
export function shelfMeta(
  item: CatalogItem,
  key: ShelfKey,
  lang: Lang,
): string {
  const t = translate(lang);
  if (key === "liked" && item.cinemate) {
    return t("catalog.likedBy", {
      percent: Math.round(item.cinemate.like_percent),
    });
  }
  const imdb = item.ratings.find((r) => r.source === "imdb");
  return [
    item.year ? String(item.year) : null,
    imdb ? `IMDb ${formatRating(imdb.value, lang)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export type GenreTile = {
  id: number;
  name: string;
  count: number;
  posters: { id: number; poster_path: string }[];
};

/** The tiles of the genres that have a page of their own (the sitemap rule: at least
 *  `min_indexable` movies), biggest first. The overview adds the posters; when it could not be
 *  loaded the tiles are plain, so the links stay. */
export function genreTiles(
  facets: CatalogFacets,
  overview: CatalogOverview | null,
  lang: Lang,
): GenreTile[] {
  const posters = new Map(overview?.genres.map((g) => [g.id, g.posters]));
  return facets.genres
    .filter((g) => g.count >= facets.min_indexable)
    .sort((a, b) => b.count - a.count || a.name_en.localeCompare(b.name_en))
    .map((g) => ({
      id: g.id,
      name: lang === "ru" ? g.name_ru : g.name_en,
      count: g.count,
      posters: posters.get(g.id) ?? [],
    }));
}

/** The years with a page, grouped by decade, the newest decade first. */
export function decadeGroups(
  facets: CatalogFacets,
): { decade: number; years: number[] }[] {
  const groups = new Map<number, number[]>();
  for (const [year, count] of facets.years) {
    if (count < facets.min_indexable) continue;
    const decade = Math.floor(year / 10) * 10;
    groups.set(decade, [...(groups.get(decade) ?? []), year]);
  }
  return [...groups.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([decade, years]) => ({ decade, years: years.sort((a, b) => b - a) }));
}

/** The two newest decades are open, the rest are folded away (their links stay in the HTML). */
export const OPEN_DECADES = 2;

/** Countries with a page, the biggest first: the first `shown` stay in view, the rest are folded. */
export const SHOWN_COUNTRIES = 30;

export function countryGroups(facets: CatalogFacets, shown = SHOWN_COUNTRIES) {
  const all = facets.countries
    .filter(([, n]) => n >= facets.min_indexable)
    .map(([code]) => code);
  return { shown: all.slice(0, shown), rest: all.slice(shown) };
}

/** The sentence under the heading: how many movies the base holds (the number of the home page,
 *  in the same compact form) and where the rest are. Without a trustworthy number, without it. */
export function overviewNote(showcase: Showcase | null, lang: Lang): string {
  const t = translate(lang);
  return showcase && showTrustNumbers(showcase)
    ? t("catalog.overview.note", {
        count: formatCompact(lang, showcase.movies_count),
      })
    : t("catalog.overview.noteNoCount");
}

export function overviewTexts(type: MovieType, lang: Lang) {
  const t = translate(lang);
  const series = type === "tv";
  return {
    heading: t(
      series ? "catalog.overview.series.heading" : "catalog.overview.heading",
    ),
    title: t(
      series ? "catalog.overview.series.title" : "catalog.overview.title",
    ),
    description: t(
      series
        ? "catalog.overview.series.description"
        : "catalog.overview.description",
    ),
  };
}

/** `CollectionPage` whose main entity lists the movies shown on the shelves (once each), plus the
 *  trail of the page. */
export function overviewJsonLd(
  overview: CatalogOverview | null,
  type: MovieType,
  lang: Lang,
  origin: string,
  crumbs: { name: string; path: string }[],
): Record<string, unknown>[] {
  const { heading, description } = overviewTexts(type, lang);
  const seen = new Set<number>();
  const items = (overview?.shelves ?? [])
    .flatMap((s) => s.items)
    .filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  return [
    breadcrumbJsonLd(crumbs, lang, origin),
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: heading,
      description,
      url: `${origin}${localePath(lang, sectionRoot(type))}`,
      inLanguage: lang,
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: items.length,
        itemListElement: items.map((item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          url: `${origin}${localePath(
            lang,
            moviePath(item.id, {
              title: item.title_en,
              original_title: item.original_title,
            }),
          )}`,
        })),
      },
    },
  ];
}
