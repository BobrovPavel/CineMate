import { afterEach, describe, expect, it, vi } from "vitest";

import {
  collectEntries,
  ENTRIES_PER_PART,
  escapeXml,
  MAX_URLS_PER_SITEMAP,
  renderSitemapIndex,
  renderSitemapPart,
  sitemapSources,
  splitParts,
} from "./sitemap";

const ORIGIN = "https://site.test";
const DATE = new Date("2026-12-01T00:00:00.000Z");

describe("sitemap part", () => {
  it("an English-only page has no Russian address and no hreflang to it", () => {
    const xml = renderSitemapPart(ORIGIN, [
      { path: "/movies/keyword/1-time-travel", langs: ["en"] },
    ]);
    expect(xml).toContain("<loc>https://site.test/movies/keyword/1-time-travel</loc>");
    expect(xml).not.toContain("/ru/");
    expect(xml).not.toContain('hreflang="ru"');
    expect(xml).toContain(
      'hreflang="x-default" href="https://site.test/movies/keyword/1-time-travel"',
    );
    expect(xml.match(/<url>/g)).toHaveLength(1);
  });

  it("lists both versions of a page with hreflang", () => {
    const xml = renderSitemapPart(ORIGIN, [
      { path: "/movies/5", lastmod: DATE },
    ]);
    expect(xml).toContain("<loc>https://site.test/movies/5</loc>");
    expect(xml).toContain("<loc>https://site.test/ru/movies/5</loc>");
    expect(xml).toContain('hreflang="en" href="https://site.test/movies/5"');
    expect(xml).toContain('hreflang="ru" href="https://site.test/ru/movies/5"');
    expect(xml).toContain(
      'hreflang="x-default" href="https://site.test/movies/5"',
    );
    expect(xml).toContain("<lastmod>2026-12-01T00:00:00.000Z</lastmod>");
    expect(xml.match(/<url>/g)).toHaveLength(2);
  });

  it("starts with the XML declaration and the namespaces", () => {
    const xml = renderSitemapPart(ORIGIN, [{ path: "/" }]);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain(
      'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    );
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain("<loc>https://site.test/ru</loc>");
    expect(xml).not.toContain("<lastmod>");
  });

  it("escapes special characters", () => {
    expect(escapeXml(`a&b<c>"d"'e'`)).toBe(
      "a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;",
    );
  });
});

describe("splitting", () => {
  it("keeps every part under 50 000 addresses", () => {
    expect(ENTRIES_PER_PART * 2).toBeLessThanOrEqual(MAX_URLS_PER_SITEMAP);
    const items = Array.from({ length: ENTRIES_PER_PART * 2 + 1 }, (_, i) => i);
    const parts = splitParts(items);
    expect(parts.map((p) => p.length)).toEqual([
      ENTRIES_PER_PART,
      ENTRIES_PER_PART,
      1,
    ]);
  });

  it("has one empty part for no pages", () => {
    expect(splitParts([])).toEqual([[]]);
  });

  it("the index links each part with its newest lastmod", () => {
    const xml = renderSitemapIndex(ORIGIN, [
      [
        { path: "/a", lastmod: new Date("2026-01-01") },
        { path: "/b", lastmod: DATE },
      ],
      [{ path: "/c" }],
    ]);
    expect(xml).toContain("<sitemapindex");
    expect(xml).toContain(
      "<sitemap><loc>https://site.test/sitemaps/1.xml</loc><lastmod>2026-12-01T00:00:00.000Z</lastmod></sitemap>",
    );
    expect(xml).toContain(
      "<sitemap><loc>https://site.test/sitemaps/2.xml</loc></sitemap>",
    );
  });
});

describe("sources", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("the registry holds the home and privacy pages, the public movies, their similar pages and the catalogue", async () => {
    const facets = {
      type: "movie",
      min_indexable: 20,
      genres: [{ id: 35, name_en: "Comedy", name_ru: "комедия", count: 30 }],
      years: [[2020, 25]],
      countries: [["KR", 3]],
      genre_year: [[35, 2020, 21]],
      genre_country: [],
    };
    // Series are counted apart: 20 mystery series of 2023 open the pair, 19 of 2019 do not.
    const seriesFacets = {
      type: "tv",
      min_indexable: 20,
      genres: [{ id: 9648, name_en: "Mystery", name_ru: "детектив", count: 40 }],
      years: [
        [2023, 25],
        [2019, 19],
      ],
      countries: [["KR", 19]],
      genre_year: [[9648, 2023, 20]],
      genre_country: [],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/catalog/facets")
          ? Response.json(String(url).includes("type=tv") ? seriesFacets : facets)
          : String(url).includes("/random/pages")
            ? Response.json({
                series: 5,
                genres: [{ id: 27, name_en: "Horror", name_ru: "ужасы", count: 300 }],
              })
          : String(url).includes("/sitemap/people")
            ? Response.json([{ id: 31, name: "Tom Hanks" }])
          : String(url).includes("/sitemap/keywords")
            ? Response.json([{ id: 4565, name: "time travel" }])
          : String(url).includes("/sitemap/similar")
            ? Response.json([
                {
                  id: 7,
                  title: "Interstellar",
                  original_title: null,
                  lastmod: null,
                },
              ])
            : Response.json([
                {
                  id: 7,
                  title: "Interstellar",
                  original_title: null,
                  lastmod: "2026-12-01T00:00:00Z",
                },
                {
                  id: 8,
                  title: "千と千尋",
                  original_title: "Spirited Away",
                  lastmod: null,
                },
              ]),
      ),
    );
    const entries = await collectEntries(sitemapSources);
    expect(entries.map((e) => e.path)).toEqual([
      "/",
      "/random",
      "/privacy",
      "/random/series",
      "/random/horror",
      "/movies/7-interstellar",
      "/movies/8-spirited-away",
      "/movies/7-interstellar/similar",
      "/movies",
      "/movies/genre/comedy",
      "/movies/year/2020",
      "/movies/genre/comedy/2020",
      "/series",
      "/series/genre/mystery",
      "/series/year/2023",
      "/series/genre/mystery/2023",
      "/people/31-tom-hanks",
      "/movies/keyword/4565-time-travel",
    ]);
    expect(entries.at(-1)?.langs).toEqual(["en"]);
    expect(entries[5].lastmod?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("never puts more than 50 000 addresses in one file, people included", () => {
    const people = Array.from({ length: ENTRIES_PER_PART * 2 }, (_, i) => ({ path: `/people/${i}` }));
    for (const part of splitParts(people)) {
      expect(renderSitemapPart(ORIGIN, part).match(/<url>/g)?.length).toBeLessThanOrEqual(
        MAX_URLS_PER_SITEMAP,
      );
    }
  });

  it("a failing API leaves the fixed pages", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect((await collectEntries(sitemapSources)).map((e) => e.path)).toEqual([
      "/",
      "/random",
      "/privacy",
    ]);
  });

  it("merges sources and drops repeated paths", async () => {
    const entries = await collectEntries([
      () => [{ path: "/" }, { path: "/a" }],
      async () => [{ path: "/a" }, { path: "/b" }],
    ]);
    expect(entries.map((e) => e.path)).toEqual(["/", "/a", "/b"]);
  });
});
