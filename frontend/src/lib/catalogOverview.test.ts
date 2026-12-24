import { describe, expect, it } from "vitest";

import { listUrl, type CatalogFacets, type CatalogItem } from "./catalog";
import {
  countryGroups,
  decadeGroups,
  genreTiles,
  isOverviewRequest,
  overviewJsonLd,
  overviewNote,
  overviewTexts,
  shelfHref,
  shelfMeta,
  type CatalogOverview,
} from "./catalogOverview";
import { formatCompact } from "./showcase";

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
    [2015, 3],
    [1999, 60],
    [1990, 25],
  ],
  countries: Array.from({ length: 35 }, (_, i) => [`C${i}`, 100 - i] as [string, number]),
  genre_year: [],
  genre_country: [],
};

const item = (over: Partial<CatalogItem> = {}): CatalogItem => ({
  id: 7,
  type: "movie",
  title: "Семь",
  title_en: "Se7en",
  original_title: "Se7en",
  year: 1995,
  poster_path: "/p.jpg",
  ratings: [{ source: "imdb", label: "IMDb", value: 8.6, scale: "10" }],
  cinemate: { like_percent: 96.2, ratings_count: 40 },
  ...over,
});

describe("isOverviewRequest", () => {
  it("is the bare section", () => {
    expect(isOverviewRequest([], {})).toBe(true);
    expect(isOverviewRequest([], { utm_source: "x" })).toBe(true);
  });

  it.each([
    [{ sort: "new" }],
    [{ sort: "liked" }],
    [{ page: "2" }],
    [{ page: "1" }],
    [{ decade: "2010" }],
    [{ genre: "comedy" }],
    [{ year: "2020" }],
    [{ country: "france" }],
  ])("a filter, sort or page opens the list: %j", (params) => {
    expect(isOverviewRequest([], params)).toBe(false);
  });

  it("a selection in the path is a list", () => {
    expect(isOverviewRequest(["genre", "comedy"], {})).toBe(false);
  });
});

describe("shelves", () => {
  it("every 'show all' names its sort, the default one too", () => {
    expect(shelfHref("movie", "new")).toBe("/movies?sort=new");
    expect(shelfHref("movie", "liked")).toBe("/movies?sort=liked");
    expect(shelfHref("tv", "imdb")).toBe("/series?sort=imdb");
    expect(shelfHref("tv", "popular")).toBe("/series?sort=popular");
  });

  it("year and IMDb under a poster, the share of likes on the loved shelf", () => {
    expect(shelfMeta(item(), "new", "en")).toBe("1995 · IMDb 8.6");
    expect(shelfMeta(item(), "imdb", "ru")).toBe("1995 · IMDb 8,6");
    expect(shelfMeta(item(), "liked", "ru")).toBe("Нравится 96%");
    expect(shelfMeta(item(), "liked", "en")).toBe("96% like it");
  });

  it("leaves out what is unknown", () => {
    expect(shelfMeta(item({ ratings: [] }), "popular", "en")).toBe("1995");
    expect(shelfMeta(item({ year: null, ratings: [] }), "popular", "en")).toBe("");
    expect(shelfMeta(item({ cinemate: null }), "liked", "en")).toBe("1995 · IMDb 8.6");
  });
});

describe("genreTiles", () => {
  const overview = {
    genres: [{ id: 18, name_en: "Drama", name_ru: "драма", count: 300, posters: [{ id: 1, poster_path: "/a" }] }],
  } as unknown as CatalogOverview;

  it("lists the genres with a page, the biggest first, with the posters of the overview", () => {
    const tiles = genreTiles(facets, overview, "ru");
    expect(tiles.map((t) => [t.id, t.name, t.count])).toEqual([
      [18, "драма", 300],
      [35, "комедия", 90],
    ]);
    expect(tiles[0].posters).toEqual([{ id: 1, poster_path: "/a" }]);
    expect(tiles[1].posters).toEqual([]);
  });

  it("keeps the links when the overview is missing", () => {
    expect(genreTiles(facets, null, "en").map((t) => t.name)).toEqual(["Drama", "Comedy"]);
  });
});

describe("years and countries", () => {
  it("groups the years with a page by decade, the newest first", () => {
    expect(decadeGroups(facets)).toEqual([
      { decade: 2020, years: [2026, 2025] },
      { decade: 2010, years: [2019] },
      { decade: 1990, years: [1999, 1990] },
    ]);
  });

  it("shows the 30 biggest countries, the rest are folded", () => {
    const { shown, rest } = countryGroups(facets);
    expect(shown).toHaveLength(30);
    expect(shown[0]).toBe("C0");
    expect(rest).toEqual(["C30", "C31", "C32", "C33", "C34"]);
  });
});

describe("texts", () => {
  it("states the number of the home page, written the same way", () => {
    const showcase = { posters: [], ratings_count: 5_000_000, movies_count: 636_908 };
    expect(overviewNote(showcase, "en")).toContain(formatCompact("en", 636_908));
    expect(overviewNote(showcase, "ru")).toContain(formatCompact("ru", 636_908));
  });

  it("does not make up a number", () => {
    expect(overviewNote(null, "en")).not.toMatch(/\d/);
    expect(overviewNote({ posters: [], ratings_count: 5, movies_count: 5 }, "ru")).not.toMatch(
      /\d/,
    );
  });

  it("has a heading, title and description for each section and language", () => {
    for (const type of ["movie", "tv"] as const) {
      for (const lang of ["en", "ru"] as const) {
        const { heading, title, description } = overviewTexts(type, lang);
        expect(heading && title && description).toBeTruthy();
      }
    }
    expect(overviewTexts("tv", "ru").heading).toBe("Подборки сериалов");
  });
});

describe("overviewJsonLd", () => {
  it("lists each shelf movie once", () => {
    const overview = {
      shelves: [
        { key: "new", items: [item({ id: 1 }), item({ id: 2 })] },
        { key: "imdb", items: [item({ id: 2 }), item({ id: 3 })] },
      ],
    } as unknown as CatalogOverview;
    const [crumbs, page] = overviewJsonLd(overview, "movie", "en", "https://x.test", [
      { name: "CineMate", path: "/" },
      { name: "Movie collections", path: "/movies" },
    ]);
    expect(crumbs["@type"]).toBe("BreadcrumbList");
    expect(page["@type"]).toBe("CollectionPage");
    expect(page.url).toBe("https://x.test/movies");
    const list = page.mainEntity as { numberOfItems: number; itemListElement: { url: string }[] };
    expect(list.numberOfItems).toBe(3);
    expect(list.itemListElement.map((e) => e.url)).toEqual([
      "https://x.test/movies/1-se7en",
      "https://x.test/movies/2-se7en",
      "https://x.test/movies/3-se7en",
    ]);
  });

  it("still describes the page without the overview", () => {
    const [, page] = overviewJsonLd(null, "tv", "ru", "https://x.test", []);
    expect(page.url).toBe("https://x.test/ru/series");
  });
});

describe("listUrl", () => {
  it("a cleared filter opens the list, not the collections page", () => {
    expect(listUrl({ sort: "liked" }, facets)).toBe("/movies?sort=liked");
    expect(listUrl({ sort: "new" }, facets)).toBe("/movies?sort=new");
    expect(listUrl({ sort: "liked" }, { ...facets, type: "tv" })).toBe("/series?sort=liked");
  });

  it("keeps the addresses that are lists already", () => {
    expect(listUrl({ genre: 35, sort: "liked" }, facets)).toBe("/movies/genre/comedy");
    expect(listUrl({ decade: 2010, sort: "liked" }, facets)).toBe("/movies?decade=2010");
  });
});
