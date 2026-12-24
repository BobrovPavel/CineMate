import { describe, expect, it } from "vitest";

import {
  carryOver,
  catalogHeading,
  catalogIntro,
  catalogPath,
  catalogSitemapPaths,
  decideCatalogSeo,
  formatCount,
  isIndexableSelection,
  legacyType,
  parseCatalogQuery,
  resolveCatalogSegments,
  selectionLabels,
  switchUrl,
  type CatalogFacets,
} from "./catalog";
import { catalogBreadcrumbs, catalogMetadata, catalogTexts, readCatalogRequest } from "./catalogPage";
import { translate } from "./i18n";

const MYSTERY = 9648;
const DRAMA = 18;
const TALK = 10767;

/** Films: mystery 2023 has 19 titles (thin), drama 2023 has 20. */
const films: CatalogFacets = {
  type: "movie",
  min_indexable: 20,
  genres: [
    { id: MYSTERY, name_en: "Mystery", name_ru: "детектив", count: 300 },
    { id: DRAMA, name_en: "Drama", name_ru: "драма", count: 900 },
  ],
  years: [
    [2023, 400],
    [2019, 90],
  ],
  countries: [
    ["US", 500],
    ["KR", 30],
  ],
  genre_year: [[DRAMA, 2023, 20]],
  genre_country: [],
};

/** Series: mystery 2023 has exactly 20 (open); talk exists only here; 2019 has 19 (thin). */
const series: CatalogFacets = {
  type: "tv",
  min_indexable: 20,
  genres: [
    { id: MYSTERY, name_en: "Mystery", name_ru: "детектив", count: 200 },
    { id: TALK, name_en: "Talk", name_ru: "ток-шоу", count: 25 },
  ],
  years: [
    [2023, 100],
    [2019, 19],
  ],
  countries: [["KR", 40]],
  genre_year: [[MYSTERY, 2023, 20]],
  genre_country: [[MYSTERY, "KR", 20]],
};

describe("series addresses", () => {
  it("use the same scheme under /series", () => {
    expect(catalogPath({}, series)).toBe("/series");
    expect(catalogPath({ genre: MYSTERY, year: 2023 }, series)).toBe("/series/genre/mystery/2023");
    expect(catalogPath({ year: 2023 }, series)).toBe("/series/year/2023");
    expect(catalogPath({ country: "KR" }, series)).toBe("/series/country/south-korea");
    expect(catalogPath({ genre: MYSTERY, year: 2023 }, films)).toBe("/movies/genre/mystery/2023");
  });

  it("resolve only what the section has: unknown genre or year is a 404", () => {
    expect(resolveCatalogSegments(["genre", "mystery", "2023"], series)).toEqual({
      genre: MYSTERY,
      year: 2023,
    });
    expect(resolveCatalogSegments(["genre", "talk"], films)).toBeNull();
    expect(resolveCatalogSegments(["genre", "talk"], series)).toEqual({ genre: TALK });
    expect(resolveCatalogSegments(["genre", "mystery", "2010"], series)).toBeNull();
    expect(resolveCatalogSegments(["year", "2010"], series)).toBeNull();
    expect(resolveCatalogSegments(["genre", "nope"], series)).toBeNull();
    expect(resolveCatalogSegments(["country", "japan"], series)).toBeNull();
  });
});

describe("series indexing: the threshold is 20 per section", () => {
  it("19 series are closed, 20 are open and in the sitemap", () => {
    expect(isIndexableSelection({ year: 2019 }, series)).toBe(false); // 19
    expect(isIndexableSelection({ year: 2023 }, series)).toBe(true);
    expect(isIndexableSelection({ genre: MYSTERY, year: 2023 }, series)).toBe(true); // 20
    expect(isIndexableSelection({ genre: MYSTERY, year: 2023 }, films)).toBe(false); // films: no pair
    const paths = catalogSitemapPaths(series);
    expect(paths).toContain("/series/genre/mystery/2023");
    expect(paths).toContain("/series");
    expect(paths).not.toContain("/series/year/2019");
    expect(paths.every((p) => p.startsWith("/series"))).toBe(true);
    expect(catalogSitemapPaths(films).every((p) => p.startsWith("/movies"))).toBe(true);
  });

  it("a thin series page is noindex with the canonical of the nearest open page", () => {
    const query = parseCatalogQuery({}, series);
    expect(
      decideCatalogSeo({ path: { year: 2019 }, query, filtered: false, facets: series }),
    ).toEqual({ index: false, canonical: "/series" });
    expect(
      decideCatalogSeo({ path: { genre: MYSTERY, year: 2023 }, query, filtered: false, facets: series }),
    ).toEqual({ index: true, canonical: "/series/genre/mystery/2023" });
  });
});

describe("series texts", () => {
  const en = translate("en");
  const ru = translate("ru");

  it("headings say what is on the page", () => {
    const head = (lang: "en" | "ru", sel: Parameters<typeof selectionLabels>[0]) =>
      catalogHeading(selectionLabels(sel, series, lang), lang === "en" ? en : ru, "tv");
    expect(head("en", { genre: MYSTERY, year: 2023 })).toBe("Mystery series of 2023");
    expect(head("ru", { genre: MYSTERY, year: 2023 })).toBe("Сериалы 2023 года: детектив");
    expect(head("en", { country: "KR" })).toBe("Series from South Korea");
    expect(head("en", { genre: TALK })).toBe("Talk series");
    expect(head("ru", {})).toBe("Сериалы");
    expect(catalogHeading({}, en)).toBe("Movies");
  });

  it("numbers have a thousands separator and the noun agrees", () => {
    expect(formatCount(18174, "en")).toBe("18,174");
    expect(formatCount(18174, "ru").replace(/\s/g, " ")).toBe("18 174");
    const data = {
      highlights: [{ title: "A", year: 2023 }] as never,
      highlights_by: "popularity" as const,
    };
    const word = (n: number) => (n === 1 ? "movie" : "movies");
    expect(catalogIntro({ ...data, total: 18174 }, "X", "en", en, word)).toContain("18,174 movies");
    const wordRu = (n: number) => (n % 10 === 4 ? "фильма" : "фильмов");
    expect(
      catalogIntro({ ...data, total: 18174 }, "X", "ru", ru, wordRu).replace(/\s/g, " "),
    ).toContain("18 174 фильма");
  });

  it("the page text, title, description and crumbs are about series", () => {
    const request = readCatalogRequest(["genre", "mystery", "2023"], {}, series, "en")!;
    const data = {
      total: 1234,
      highlights: [{ title: "Dark", year: 2017 }] as never,
      highlights_by: "popularity" as const,
    };
    const { heading, intro, title } = catalogTexts(request, data, "en");
    expect(heading).toBe("Mystery series of 2023");
    expect(intro).toBe(
      "1,234 series in “Mystery series of 2023”. Most popular right now: Dark (2017).",
    );
    expect(title).toContain("Mystery series of 2023");
    expect(catalogTexts(request, { ...data, total: 0, highlights: [] }, "en").intro).toBe(
      "There are no series in “Mystery series of 2023” yet.",
    );
    expect(catalogBreadcrumbs(request, "en").map((c) => [c.name, c.path])).toEqual([
      ["CineMate", "/"],
      ["Series", "/series"],
      ["Mystery", "/series/genre/mystery"],
      ["2023", "/series/genre/mystery/2023"],
    ]);
    const ru = readCatalogRequest(["genre", "mystery", "2023"], {}, series, "ru")!;
    expect(catalogBreadcrumbs(ru, "ru")[1]).toEqual({ name: "Сериалы", path: "/series" });
  });

  it("canonical and hreflang of both language versions", () => {
    const data = { total: 20, pages: 1, page: 1 } as never;
    for (const lang of ["en", "ru"] as const) {
      const request = readCatalogRequest(["genre", "mystery", "2023"], {}, series, lang)!;
      const meta = catalogMetadata(request, { ...(data as object), highlights: [], items: [] } as never, lang);
      expect(meta.robots).toBeUndefined();
      expect(meta.alternates).toEqual({
        canonical: lang === "en" ? "/series/genre/mystery/2023" : "/ru/series/genre/mystery/2023",
        languages: {
          en: "/series/genre/mystery/2023",
          ru: "/ru/series/genre/mystery/2023",
          "x-default": "/series/genre/mystery/2023",
        },
      });
    }
  });

  it("asks the API for series only", () => {
    const request = readCatalogRequest(["genre", "mystery", "2023"], {}, series, "en")!;
    expect(new URLSearchParams(request.apiQuery).get("type")).toBe("tv");
    const film = readCatalogRequest([], {}, films, "en")!;
    expect(new URLSearchParams(film.apiQuery).get("type")).toBe("movie");
  });
});

describe("the switcher between sections", () => {
  it("keeps genre, year, country, decade and sort", () => {
    expect(
      switchUrl({ genre: MYSTERY, year: 2023, sort: "new" }, series),
    ).toBe("/series/genre/mystery/2023?sort=new");
    expect(switchUrl({ genre: MYSTERY, country: "KR", decade: 2020 }, series)).toBe(
      "/series/genre/mystery/country/south-korea?decade=2020",
    );
    expect(switchUrl({ genre: MYSTERY, year: 2023, country: "KR" }, films)).toBe(
      "/movies/genre/mystery/2023?country=south-korea",
    );
  });

  it("drops what the other section has no page for: the nearest page opens", () => {
    expect(carryOver({ genre: DRAMA, year: 2023, country: "US" }, series)).toEqual({ year: 2023 });
    expect(switchUrl({ genre: DRAMA, year: 2023 }, series)).toBe("/series/year/2023");
    expect(switchUrl({ genre: DRAMA }, series)).toBe("/series");
    expect(switchUrl({ genre: TALK }, films)).toBe("/movies");
    expect(switchUrl({ year: 2023 }, series, 3)).toBe("/series/year/2023?page=3");
  });

  it("reads the old ?type=", () => {
    expect(legacyType({ type: "tv" })).toBe("tv");
    expect(legacyType({ type: ["movie", "tv"] })).toBe("movie");
    expect(legacyType({ type: "x" })).toBeUndefined();
    expect(legacyType({})).toBeUndefined();
  });
});
