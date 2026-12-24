import { describe, expect, it } from "vitest";

import {
  apiQuery,
  breadcrumbJsonLd,
  catalogHeading,
  catalogIntro,
  catalogPath,
  catalogSitemapPaths,
  countrySlug,
  filterUrl,
  hasQueryFilters,
  isIndexableSelection,
  itemListJsonLd,
  nearestIndexable,
  parseCatalogQuery,
  resolveCatalogSegments,
  selectionLabels,
  withQuery,
  type CatalogFacets,
  type Sort,
} from "./catalog";
import { catalogMetadata, readCatalogRequest } from "./catalogPage";
import { translate } from "./i18n";

const COMEDY = 35;
const DRAMA = 18;

const facets: CatalogFacets = {
  min_indexable: 20,
  genres: [
    { id: DRAMA, name_en: "Drama", name_ru: "драма", count: 500 },
    { id: COMEDY, name_en: "Comedy", name_ru: "комедия", count: 300 },
    { id: 878, name_en: "Science Fiction", name_ru: "фантастика", count: 12 },
  ],
  years: [
    [2020, 132],
    [2019, 90],
    [1950, 5],
  ],
  countries: [
    ["US", 400],
    ["KR", 60],
    ["IS", 3],
  ],
  genre_year: [[COMEDY, 2020, 40]],
  genre_country: [[DRAMA, "KR", 25]],
};

describe("addresses", () => {
  it("строит адреса схемы", () => {
    expect(catalogPath({}, facets)).toBe("/movies");
    expect(catalogPath({ genre: COMEDY }, facets)).toBe("/movies/genre/comedy");
    expect(catalogPath({ genre: 878 }, facets)).toBe("/movies/genre/science-fiction");
    expect(catalogPath({ year: 2020 }, facets)).toBe("/movies/year/2020");
    expect(catalogPath({ country: "KR" }, facets)).toBe("/movies/country/south-korea");
    expect(catalogPath({ genre: COMEDY, year: 2020 }, facets)).toBe("/movies/genre/comedy/2020");
    expect(catalogPath({ genre: DRAMA, country: "KR" }, facets)).toBe(
      "/movies/genre/drama/country/south-korea",
    );
  });

  it("разбирает адреса и отвергает чужие", () => {
    expect(resolveCatalogSegments([], facets)).toEqual({});
    expect(resolveCatalogSegments(["genre", "comedy"], facets)).toEqual({ genre: COMEDY });
    expect(resolveCatalogSegments(["genre", "comedy", "2020"], facets)).toEqual({
      genre: COMEDY,
      year: 2020,
    });
    expect(resolveCatalogSegments(["year", "2019"], facets)).toEqual({ year: 2019 });
    expect(resolveCatalogSegments(["country", "south-korea"], facets)).toEqual({ country: "KR" });
    expect(resolveCatalogSegments(["genre", "drama", "country", "south-korea"], facets)).toEqual({
      genre: DRAMA,
      country: "KR",
    });
    for (const bad of [
      ["genre"],
      ["genre", "westernz"],
      ["genre", "comedy", "1850"],
      ["genre", "comedy", "20x0"],
      ["genre", "comedy", "country"],
      ["year", "2020", "x"],
      ["year", "1999"],
      ["country", "atlantis"],
      ["actor", "x"],
    ]) {
      expect(resolveCatalogSegments(bad, facets), bad.join("/")).toBeNull();
    }
  });

  it("страна: латинский slug из английского названия", () => {
    expect(countrySlug("KR")).toBe("south-korea");
    expect(countrySlug("US")).toBe("united-states");
  });

  it("filterUrl: что не лежит в пути — в запросе", () => {
    expect(filterUrl({ genre: COMEDY, year: 2020 }, facets)).toBe("/movies/genre/comedy/2020");
    expect(filterUrl({ genre: COMEDY, year: 2020, country: "KR" }, facets)).toBe(
      "/movies/genre/comedy/2020?country=south-korea",
    );
    expect(filterUrl({ year: 2020, country: "KR", sort: "new" }, facets)).toBe(
      "/movies/year/2020?country=south-korea&sort=new",
    );
    expect(filterUrl({ genre: COMEDY, decade: 2010, type: "tv", sort: "liked" }, facets)).toBe(
      "/movies/genre/comedy?decade=2010&type=tv",
    );
    expect(filterUrl({}, facets)).toBe("/movies");
  });
});

describe("query", () => {
  it("читает страницу, сортировку и фильтры; мусор игнорирует", () => {
    const q = parseCatalogQuery(
      { page: "3", sort: "new", type: "tv", decade: "2010", utm_source: "x" },
      facets,
    );
    expect(q).toMatchObject({ page: 3, sort: "new", type: "tv", decade: 2010 });
    const bad = parseCatalogQuery({ page: "-2", sort: "random", type: "x", decade: "2013" }, facets);
    expect(bad).toEqual({ page: 1, sort: "liked", extra: {} });
    expect(parseCatalogQuery({ page: ["2", "3"] }, facets).page).toBe(2);
  });

  it("жанр, год и страна из запроса дополняют адрес", () => {
    const q = parseCatalogQuery({ country: "south-korea", year: "2019", genre: "drama" }, facets);
    expect(q.extra).toEqual({ country: "KR", year: 2019, genre: DRAMA });
  });

  it("фильтрами считаются sort, type, decade, genre, year, country (но не page и utm)", () => {
    expect(hasQueryFilters({ page: "2", utm_source: "x" })).toBe(false);
    for (const key of ["sort", "type", "decade", "genre", "year", "country"]) {
      expect(hasQueryFilters({ [key]: "x" }), key).toBe(true);
    }
  });

  it("withQuery пропускает пустое", () => {
    expect(withQuery("/movies", { page: undefined, sort: "" })).toBe("/movies");
    expect(withQuery("/movies", { sort: "new", page: 2 })).toBe("/movies?sort=new&page=2");
  });

  it("apiQuery передаёт выборку и фильтры", () => {
    const params = new URLSearchParams(
      apiQuery({ genre: COMEDY, year: 2020, country: "KR" }, { sort: "new", type: "tv", decade: 2010 }, "ru", 3),
    );
    expect(Object.fromEntries(params)).toEqual({
      lang: "ru",
      sort: "new",
      page: "3",
      genre: "35",
      year: "2020",
      country: "KR",
      type: "tv",
      decade: "2010",
    });
  });
});

describe("indexing", () => {
  it("срезы схемы: достаточно фильмов — индексируются", () => {
    for (const sel of [
      {},
      { genre: COMEDY },
      { year: 2020 },
      { country: "KR" },
      { genre: COMEDY, year: 2020 },
      { genre: DRAMA, country: "KR" },
    ]) {
      expect(isIndexableSelection(sel, facets), JSON.stringify(sel)).toBe(true);
    }
  });

  it("мало фильмов или нет адреса схемы — не индексируются", () => {
    for (const sel of [
      { genre: 878 },
      { year: 1950 },
      { country: "IS" },
      { genre: COMEDY, year: 2019 },
      { genre: COMEDY, country: "KR" },
      { year: 2020, country: "KR" },
      { genre: COMEDY, year: 2020, country: "KR" },
    ]) {
      expect(isIndexableSelection(sel, facets), JSON.stringify(sel)).toBe(false);
    }
  });

  it("порог — ровно min_indexable", () => {
    const edge = { ...facets, years: [[2001, 20], [2002, 19]] as [number, number][] };
    expect(isIndexableSelection({ year: 2001 }, edge)).toBe(true);
    expect(isIndexableSelection({ year: 2002 }, edge)).toBe(false);
  });

  it("nearestIndexable: ближайшая индексируемая", () => {
    expect(nearestIndexable({ genre: COMEDY, year: 2019 }, facets)).toEqual({ genre: COMEDY });
    expect(nearestIndexable({ genre: 878, year: 1950 }, facets)).toEqual({});
    expect(nearestIndexable({ genre: COMEDY, year: 2020, country: "KR" }, facets)).toEqual({
      genre: COMEDY,
      year: 2020,
    });
    expect(nearestIndexable({ year: 2020, country: "IS" }, facets)).toEqual({ year: 2020 });
  });

  const seo = (segments: string[], params: Record<string, string> = {}) => {
    const request = readCatalogRequest(segments, params, facets, "en");
    if (!request) throw new Error("no request");
    return request.seo;
  };

  it("подборка и её страницы ?page=N: index, свой canonical", () => {
    expect(seo(["genre", "comedy", "2020"])).toEqual({
      index: true,
      canonical: "/movies/genre/comedy/2020",
    });
    expect(seo(["genre", "comedy", "2020"], { page: "3" })).toEqual({
      index: true,
      canonical: "/movies/genre/comedy/2020?page=3",
    });
    expect(seo(["genre", "comedy"], { page: "1", utm_source: "x" }).canonical).toBe(
      "/movies/genre/comedy",
    );
  });

  it("любая комбинация фильтров — noindex и canonical на ближайшую", () => {
    expect(seo(["genre", "comedy", "2020"], { sort: "new" })).toEqual({
      index: false,
      canonical: "/movies/genre/comedy/2020",
    });
    expect(seo(["genre", "comedy"], { type: "tv", decade: "2010", page: "4" })).toEqual({
      index: false,
      canonical: "/movies/genre/comedy",
    });
    // жанр + год + страна: адреса нет, ближайший — жанр + год
    expect(seo(["genre", "comedy", "2020"], { country: "south-korea" })).toEqual({
      index: false,
      canonical: "/movies/genre/comedy/2020",
    });
    // год + страна из запроса: ближайший — год
    expect(seo(["year", "2020"], { country: "south-korea" }).canonical).toBe("/movies/year/2020");
    // страна из запроса с недостатком фильмов
    expect(seo(["genre", "comedy"], { country: "south-korea" })).toEqual({
      index: false,
      canonical: "/movies/genre/comedy",
    });
  });

  it("мелкий срез — noindex, canonical на родителя", () => {
    expect(seo(["genre", "comedy", "2019"])).toEqual({
      index: false,
      canonical: "/movies/genre/comedy",
    });
    expect(seo(["genre", "science-fiction"])).toEqual({ index: false, canonical: "/movies" });
    expect(seo(["year", "1950"], { page: "2" })).toEqual({ index: false, canonical: "/movies" });
  });

  it("карта сайта: только индексируемые срезы", () => {
    const paths = catalogSitemapPaths(facets);
    expect(paths).toEqual([
      "/movies",
      "/movies/genre/drama",
      "/movies/genre/comedy",
      "/movies/year/2020",
      "/movies/year/2019",
      "/movies/country/united-states",
      "/movies/country/south-korea",
      "/movies/genre/comedy/2020",
      "/movies/genre/drama/country/south-korea",
    ]);
    const request = (p: string) => resolveCatalogSegments(p.split("/").slice(2), facets);
    for (const path of paths) {
      const sel = request(path);
      expect(sel, path).not.toBeNull();
      expect(isIndexableSelection(sel!, facets), path).toBe(true);
    }
  });

  it("адрес, которого нет, — null (404)", () => {
    expect(readCatalogRequest(["genre", "nope"], {}, facets, "en")).toBeNull();
  });
});

describe("metadata", () => {
  const data = {
    lang: "en" as const,
    total: 132,
    page: 3,
    pages: 6,
    page_size: 24,
    sort: "liked",
    sorts: ["popular", "new", "imdb"] as Sort[],
    items: [],
    highlights: [],
    highlights_by: "popularity" as const,
  };

  it("индексируемая страница: canonical со страницей, hreflang, prev/next", () => {
    const request = readCatalogRequest(["genre", "comedy", "2020"], { page: "3" }, facets, "ru")!;
    const meta = catalogMetadata(request, { ...data, lang: "ru" }, "ru");
    expect(meta.alternates?.canonical).toBe("/ru/movies/genre/comedy/2020?page=3");
    expect(meta.alternates?.languages).toMatchObject({
      en: "/movies/genre/comedy/2020?page=3",
      ru: "/ru/movies/genre/comedy/2020?page=3",
    });
    expect(meta.robots).toBeUndefined();
    expect(meta.pagination).toEqual({
      previous: "/ru/movies/genre/comedy/2020?page=2",
      next: "/ru/movies/genre/comedy/2020?page=4",
    });
  });

  it("первая страница: предыдущей нет, следующая — ?page=2", () => {
    const request = readCatalogRequest(["genre", "comedy"], {}, facets, "en")!;
    const meta = catalogMetadata(request, { ...data, page: 1 }, "en");
    expect(meta.pagination).toEqual({ previous: null, next: "/movies/genre/comedy?page=2" });
  });

  it("отфильтрованная: noindex, follow, canonical на срез, без prev/next", () => {
    const request = readCatalogRequest(["genre", "comedy"], { sort: "new", page: "2" }, facets, "en")!;
    const meta = catalogMetadata(request, data, "en");
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates?.canonical).toBe("/movies/genre/comedy");
    expect(meta.pagination).toBeUndefined();
  });
});

describe("texts", () => {
  const t = translate("en");
  const ru = translate("ru");
  const movie = (title: string, year: number) =>
    ({ title, year }) as unknown as import("./catalog").CatalogItem;

  it("заголовки", () => {
    expect(catalogHeading(selectionLabels({ genre: COMEDY, year: 2020 }, facets, "en"), t)).toBe(
      "Comedy movies of 2020",
    );
    expect(catalogHeading(selectionLabels({ genre: DRAMA, country: "KR" }, facets, "en"), t)).toBe(
      "Drama movies from South Korea",
    );
    expect(catalogHeading(selectionLabels({ genre: COMEDY, year: 2020 }, facets, "ru"), ru)).toBe(
      "Фильмы 2020 года: комедия",
    );
    expect(catalogHeading({}, t)).toBe("Movies and series");
  });

  it("вступление: числа и лучшие фильмы", () => {
    const text = catalogIntro(
      {
        total: 132,
        highlights: [movie("A", 2020), movie("B", 2020)],
        highlights_by: "cinemate",
      },
      "Comedy movies of 2020",
      "en",
      t,
      (n) => (n === 1 ? "movie" : "movies"),
    );
    expect(text).toBe(
      "132 movies in “Comedy movies of 2020”. CineMate viewers liked these most: A (2020), B (2020).",
    );
    const fallback = catalogIntro(
      { total: 1, highlights: [movie("A", 2020)], highlights_by: "popularity" },
      "X",
      "en",
      t,
      () => "movie",
    );
    expect(fallback).toContain("Most popular right now");
    expect(
      catalogIntro({ total: 0, highlights: [], highlights_by: "popularity" }, "X", "en", t, () => ""),
    ).toBe("There are no movies in “X” yet.");
  });
});

describe("JSON-LD", () => {
  it("ItemList: адреса страниц фильмов, позиции продолжаются на следующих страницах", () => {
    const ld = itemListJsonLd(
      {
        total: 132,
        page: 2,
        page_size: 24,
        items: [
          { id: 7, title_en: "Parasite", original_title: null },
          { id: 9, title_en: "Ф", original_title: "Fi" },
        ] as unknown as import("./catalog").CatalogItem[],
      },
      "ru",
      "https://cinemate.example",
    );
    expect(ld["@type"]).toBe("ItemList");
    expect(ld.numberOfItems).toBe(132);
    expect(ld.itemListElement).toEqual([
      { "@type": "ListItem", position: 25, url: "https://cinemate.example/ru/movies/7-parasite" },
      { "@type": "ListItem", position: 26, url: "https://cinemate.example/ru/movies/9-f" },
    ]);
  });

  it("BreadcrumbList: главная → фильмы → жанр → год", () => {
    const ld = breadcrumbJsonLd(
      [
        { name: "CineMate", path: "/" },
        { name: "Movies", path: "/movies" },
        { name: "Comedy", path: "/movies/genre/comedy" },
      ],
      "en",
      "https://cinemate.example",
    );
    expect(ld["@type"]).toBe("BreadcrumbList");
    expect(ld.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "CineMate", item: "https://cinemate.example/" },
      { "@type": "ListItem", position: 2, name: "Movies", item: "https://cinemate.example/movies" },
      {
        "@type": "ListItem",
        position: 3,
        name: "Comedy",
        item: "https://cinemate.example/movies/genre/comedy",
      },
    ]);
  });
});
