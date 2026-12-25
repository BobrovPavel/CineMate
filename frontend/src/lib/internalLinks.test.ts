import { describe, expect, it } from "vitest";

import {
  breadcrumbJsonLd,
  isIndexableSelection,
  type CatalogFacets,
} from "./catalog";
import {
  movieBreadcrumbs,
  movieCollections,
  popularCollections,
  relatedCollections,
} from "./internalLinks";

const facets: CatalogFacets = {
  min_indexable: 20,
  genres: [
    { id: 18, name_en: "Drama", name_ru: "драма", count: 500 },
    { id: 35, name_en: "Comedy", name_ru: "комедия", count: 300 },
    { id: 878, name_en: "Science Fiction", name_ru: "фантастика", count: 12 },
  ],
  years: [
    [2020, 132],
    [2019, 90],
    [2018, 80],
    [1950, 5],
  ],
  countries: [
    ["US", 400],
    ["KR", 30],
    ["IS", 3],
  ],
  genre_year: [
    [35, 2020, 25],
    [35, 2019, 22],
    [35, 2018, 21],
    [18, 2020, 40],
  ],
  genre_country: [
    [35, "US", 100],
    [18, "KR", 25],
  ],
};

const movie = {
  id: 7,
  title: "Parasite",
  title_en: "Parasite",
  original_title: null,
  genres: ["Comedy", "Science Fiction"],
  year: 2020,
  countries: ["KR", "IS"],
  type: "movie" as const,
};

const paths = (links: { path: string }[]) => links.map((l) => l.path);

describe("movieCollections", () => {
  it("links its genres, year, countries and combinations, indexable only", () => {
    const links = movieCollections(movie, facets, "en");
    expect(paths(links)).toEqual([
      "/movies/genre/comedy",
      "/movies/year/2020",
      "/movies/country/south-korea",
      "/movies/genre/comedy/2020",
    ]);
    for (const link of links) expect(link.label).toBeTruthy();
  });

  it("matches genre names in either language", () => {
    const links = movieCollections(
      { ...movie, genres: ["комедия"] },
      facets,
      "ru",
    );
    expect(paths(links)).toContain("/movies/genre/comedy");
    expect(links[0].label).toBe("Фильмы: комедия");
  });

  it("has no links for a movie that fits no collection", () => {
    expect(
      movieCollections(
        { genres: [], year: 1950, countries: ["IS"] },
        facets,
        "en",
      ),
    ).toEqual([]);
  });
});

describe("movieBreadcrumbs", () => {
  it("goes home → list → genre → year → movie", () => {
    const crumbs = movieBreadcrumbs(movie, facets, "en");
    expect(crumbs.map((c) => c.path)).toEqual([
      "/",
      "/movies",
      "/movies/genre/comedy",
      "/movies/genre/comedy/2020",
      "/movies/7-parasite",
    ]);
  });

  it("stops at the genre when genre + year is thin, and without facets at the list", () => {
    const thin = movieBreadcrumbs({ ...movie, year: 1950 }, facets, "en");
    expect(thin.map((c) => c.path)).toEqual([
      "/",
      "/movies",
      "/movies/genre/comedy",
      "/movies/7-parasite",
    ]);
    expect(movieBreadcrumbs(movie, null, "en").map((c) => c.path)).toEqual([
      "/",
      "/movies",
      "/movies/7-parasite",
    ]);
  });

  it("a Russian title is the name of the last step, not a part of its address", () => {
    const russian = { ...movie, title: "Паразиты" };
    expect(movieBreadcrumbs(russian, facets, "ru").at(-1)).toEqual({
      name: "Паразиты",
      path: "/movies/7-parasite",
    });
  });

  it("a series page links into /series: the crumbs and the collections", () => {
    const tvFacets: CatalogFacets = { ...facets, type: "tv" };
    const show = { ...movie, type: "tv" as const };
    expect(movieBreadcrumbs(show, tvFacets, "en").map((c) => c.path)).toEqual([
      "/",
      "/series",
      "/series/genre/comedy",
      "/series/genre/comedy/2020",
      "/movies/7-parasite",
    ]);
    expect(movieBreadcrumbs(show, null, "en").map((c) => [c.name, c.path])).toEqual([
      ["CineMate", "/"],
      ["Series", "/series"],
      ["Parasite", "/movies/7-parasite"],
    ]);
    const links = movieCollections(show, tvFacets, "en");
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((l) => l.path.startsWith("/series/"))).toBe(true);
    expect(links[0].label).toBe("Comedy series");
  });

  it("makes a BreadcrumbList with absolute, language-prefixed addresses", () => {
    const ld = breadcrumbJsonLd(
      movieBreadcrumbs(movie, facets, "ru"),
      "ru",
      "https://x.test",
    ) as {
      "@type": string;
      itemListElement: { position: number; item: string }[];
    };
    expect(ld["@type"]).toBe("BreadcrumbList");
    expect(ld.itemListElement.map((i) => i.position)).toEqual([1, 2, 3, 4, 5]);
    expect(ld.itemListElement.at(-1)?.item).toBe(
      "https://x.test/ru/movies/7-parasite",
    );
  });
});

describe("relatedCollections", () => {
  it("links neighbouring years of the genre, other genres of the year, and combinations", () => {
    const links = relatedCollections({ genre: 35, year: 2019 }, facets, "en");
    const found = paths(links);
    expect(found).toContain("/movies/genre/comedy/2020");
    expect(found).toContain("/movies/genre/comedy/2018");
    expect(found).not.toContain("/movies/genre/comedy/2019");
    expect(found).toContain("/movies/genre/comedy/country/united-states");
    expect(links.length).toBeLessThanOrEqual(12);
  });

  it("offers other genres of a year page", () => {
    const found = paths(relatedCollections({ year: 2020 }, facets, "en"));
    expect(found).toContain("/movies/genre/comedy/2020");
    expect(found).toContain("/movies/genre/drama/2020");
    expect(found).not.toContain("/movies/year/2020");
  });

  it("only links indexable pages, each once", () => {
    for (const sel of [{ genre: 35 }, { year: 2020 }, { country: "KR" }, {}]) {
      const found = paths(relatedCollections(sel, facets, "en"));
      expect(new Set(found).size).toBe(found.length);
      expect(found.every((p) => p.startsWith("/movies"))).toBe(true);
      expect(found).not.toContain("/movies/genre/science-fiction");
      expect(found).not.toContain("/movies/year/1950");
      expect(found).not.toContain("/movies/country/iceland");
    }
  });
});

describe("popularCollections", () => {
  it("lists the biggest collections, indexable and capped", () => {
    const links = popularCollections(facets, "en", 8);
    expect(links.length).toBeGreaterThan(0);
    expect(links.length).toBeLessThanOrEqual(8);
    expect(links[0].path).toBe("/movies/genre/drama");
    expect(paths(links)).not.toContain("/movies/genre/science-fiction");
  });

  it("only returns selections that pass the catalogue's indexing rule", () => {
    const thin: CatalogFacets = {
      ...facets,
      min_indexable: 1000,
      genre_year: [],
      genre_country: [],
    };
    expect(popularCollections(thin, "en")).toEqual([]);
    expect(isIndexableSelection({ genre: 18 }, thin)).toBe(false);
  });
});

describe("relatedCollections minimum", () => {
  it("pads a sparse page with the biggest collections without duplicates", () => {
    const rich: CatalogFacets = {
      ...facets,
      genres: Array.from({ length: 10 }, (_, i) => ({
        id: i + 1,
        name_en: `Genre ${i + 1}`,
        name_ru: `жанр ${i + 1}`,
        count: 100 - i,
      })),
      genre_year: [],
      genre_country: [],
    };
    const found = paths(relatedCollections({ country: "KR" }, rich, "en"));
    expect(found.length).toBeGreaterThanOrEqual(6);
    expect(new Set(found).size).toBe(found.length);
    expect(found).not.toContain("/movies/country/south-korea");
  });
});
