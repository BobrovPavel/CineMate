import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/catalog/CatalogFilters", () => ({ CatalogFilters: () => null }));

import { catalogSitemapPaths, type CatalogFacets, type CatalogItem } from "@/lib/catalog";
import type { CatalogOverview } from "@/lib/catalogOverview";
import { formatCompact } from "@/lib/showcase";
import { CatalogOverviewView } from "./CatalogOverviewView";

const facets: CatalogFacets = {
  type: "movie",
  min_indexable: 20,
  genres: [
    { id: 35, name_en: "Comedy", name_ru: "комедия", count: 90 },
    { id: 18, name_en: "Drama", name_ru: "драма", count: 300 },
    { id: 99, name_en: "Rare", name_ru: "редкий", count: 5 },
  ],
  years: [
    [2026, 40],
    [2025, 80],
    [2019, 50],
    [1999, 60],
    [1990, 25],
    [1950, 2],
  ],
  countries: Array.from({ length: 33 }, (_, i) => [["US", "FR", "JP", "KR", "DE"][i] ?? `X${i}`, 100 - i]),
  genre_year: [[35, 2025, 25]],
  genre_country: [[18, "US", 30]],
} as CatalogFacets;

const item = (id: number): CatalogItem => ({
  id,
  type: "movie",
  title: `Фильм ${id}`,
  title_en: `Movie ${id}`,
  original_title: null,
  year: 2020,
  poster_path: `/p${id}.jpg`,
  ratings: [{ source: "imdb", label: "IMDb", value: 7.5, scale: "10" }],
  cinemate: { like_percent: 91, ratings_count: 30 },
});

const overview: CatalogOverview = {
  lang: "ru",
  type: "movie",
  shelves: [
    { key: "new", items: [item(1), item(2)] },
    { key: "liked", items: [item(3)] },
    { key: "imdb", items: [item(4)] },
  ],
  genres: [
    { id: 18, name_en: "Drama", name_ru: "драма", count: 300, posters: [{ id: 4, poster_path: "/a.jpg" }, { id: 5, poster_path: "/b.jpg" }] },
  ],
};

const showcase = { posters: [], ratings_count: 5_000_000, movies_count: 636_908 };

const render = (lang: "en" | "ru", over: CatalogOverview | null = overview) =>
  renderToStaticMarkup(
    <CatalogOverviewView
      type="movie"
      facets={facets}
      overview={over}
      showcase={showcase}
      lang={lang}
      origin="https://x.test"
    />,
  );

describe("CatalogOverviewView", () => {
  it("links every genre, year and country of the sitemap, with no JavaScript", () => {
    const html = render("en");
    const levels = catalogSitemapPaths(facets).filter((path) => {
      const parts = path.split("/").filter(Boolean);
      return parts.length === 3 && ["genre", "year", "country"].includes(parts[1]);
    });
    expect(levels.length).toBeGreaterThanOrEqual(2 + 5 + 33 - 1);
    for (const path of levels) expect(html).toContain(`href="${path}"`);
    expect(html).not.toContain("/genre/rare");
    expect(html).not.toContain("/year/1950");
  });

  it("uses the language prefix in ru", () => {
    expect(render("ru")).toContain('href="/ru/movies/genre/drama"');
  });

  it("opens the two newest decades and folds the rest", () => {
    const html = render("en");
    expect(html.match(/<details/g)).toHaveLength(3 + 1); // three decades, the other countries
    expect(html.match(/<details open/g)).toHaveLength(2);
    expect(html).toContain("2020s");
    expect(html).toContain("1990s");
  });

  it("folds the countries after the thirtieth", () => {
    const html = render("en");
    const [shown, rest] = html.split("More countries");
    expect(shown).toContain('href="/movies/country/united-states"');
    expect(rest).toContain("/movies/country/");
  });

  it("makes a shelf of each part of the overview with its 'show all' link", () => {
    const html = render("ru");
    for (const sort of ["new", "liked", "imdb"]) {
      expect(html).toContain(`href="/ru/movies?sort=${sort}"`);
    }
    expect(html).not.toContain("sort=popular"); // no shelf, no link (the filter is not rendered)
    expect(html).toContain("Новинки");
    expect(html).toContain("Нравится 91%");
    expect(html).toContain("2020 · IMDb 7,5");
  });

  it("states the number of the home page and links the search", () => {
    const html = render("ru");
    // the home page writes the same number the same way
    expect(html).toContain(`В базе ${formatCompact("ru", 636_908)} фильмов и сериалов`);
    expect(html).toMatch(/<a[^>]*href="\/ru\/search"[^>]*>поиске<\/a>/);
  });

  it("puts the two posters of a genre on its tile, after the text", () => {
    const html = render("en");
    const tile = html.split('href="/movies/genre/drama"')[1].split("</a>")[0];
    expect(tile.indexOf("Drama")).toBeLessThan(tile.indexOf("<img"));
    expect(tile.match(/<img/g)).toHaveLength(2);
    expect(tile).toContain("300 movies");
    expect(html).toContain("grid-cols-2");
    expect(html).toContain("lg:grid-cols-6");
  });

  it("still lists the links when the overview could not be loaded", () => {
    const html = render("en", null);
    expect(html).toContain('href="/movies/genre/comedy"');
    expect(html).not.toContain("Show all");
  });

  it("describes itself: breadcrumbs, collection page, the onboarding button", () => {
    const html = render("en");
    expect(html).toContain('"@type":"CollectionPage"');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('href="/onboarding"');
    expect(html.match(/<h1/g)).toHaveLength(1);
  });
});
