import { describe, expect, it } from "vitest";

import type { CatalogFacets } from "./catalog";
import {
  activeFilters,
  applyFilters,
  changeSearch,
  createLatest,
  EMPTY_SEARCH,
  filterCount,
  isBlank,
  parseSearchParams,
  removeFilter,
  resetFilters,
  searchHref,
  titlesParams,
  usesTitlesApi,
} from "./searchFilters";

const parse = (query: string) => parseSearchParams(new URLSearchParams(query));

const facets = {
  type: "tv",
  min_indexable: 0,
  genres: [{ id: 18, name_en: "Drama", name_ru: "драма", count: 5 }],
  years: [[2021, 3], [2012, 2]],
  countries: [["KR", 4]],
  genre_year: [],
  genre_country: [],
} as CatalogFacets;

describe("the address of the search", () => {
  it("is /search with nothing set", () => {
    expect(searchHref(EMPTY_SEARCH)).toBe("/search");
  });

  it("writes only what is set and reads it back", () => {
    const state = { ...EMPTY_SEARCH, q: "дом", genre: 53, year: 2020, country: "KR", type: "tv" as const };
    const href = searchHref(state);
    expect(href).toBe("/search?q=%D0%B4%D0%BE%D0%BC&genre=53&year=2020&country=KR&type=tv");
    expect(parse(href.split("?")[1])).toEqual(state);
  });

  it("keeps the default sort out and a chosen one in", () => {
    expect(searchHref({ ...EMPTY_SEARCH, genre: 1 })).toBe("/search?genre=1");
    expect(searchHref({ ...EMPTY_SEARCH, genre: 1, sort: "imdb" })).toBe("/search?genre=1&sort=imdb");
  });

  it("ignores malformed values and unknown parameters", () => {
    expect(parse("genre=abc&year=20&decade=2015&country=korea&type=x&sort=bad&utm_source=a")).toEqual(
      EMPTY_SEARCH,
    );
  });

  it("takes the year when both a year and a decade are given", () => {
    expect(parse("year=2021&decade=2020")).toMatchObject({ year: 2021 });
    expect(parse("year=2021&decade=2020").decade).toBeUndefined();
    expect(parse("decade=2020")).toMatchObject({ decade: 2020 });
  });

  it("lower-case country is accepted", () => {
    expect(parse("country=kr").country).toBe("KR");
  });
});

describe("choosing and taking off filters", () => {
  it("a chosen filter changes the address and the request", () => {
    const next = changeSearch({ ...EMPTY_SEARCH, q: "dark" }, { genre: 18 });
    expect(searchHref(next)).toBe("/search?q=dark&genre=18");
    expect(titlesParams(next).toString()).toBe("q=dark&genre=18");
  });

  it("taking a filter off changes both back", () => {
    const state = changeSearch(EMPTY_SEARCH, { genre: 18, country: "KR" });
    const next = removeFilter(state, "genre");
    expect(searchHref(next)).toBe("/search?country=KR");
    expect(titlesParams(next).get("genre")).toBeNull();
  });

  it("an emptied select (undefined) takes the filter off", () => {
    const state = changeSearch(EMPTY_SEARCH, { genre: 18 });
    expect(searchHref(changeSearch(state, { genre: undefined }))).toBe("/search");
  });

  it("a year and a decade exclude each other, the last one wins", () => {
    const withYear = changeSearch(EMPTY_SEARCH, { year: 2021 });
    expect(changeSearch(withYear, { decade: 2010 })).toMatchObject({ decade: 2010 });
    expect(changeSearch(withYear, { decade: 2010 }).year).toBeUndefined();
    const withDecade = changeSearch(EMPTY_SEARCH, { decade: 2010 });
    expect(changeSearch(withDecade, { year: 2021 }).decade).toBeUndefined();
  });

  it("reset all keeps the text and drops filters and sort", () => {
    const state = { ...changeSearch(EMPTY_SEARCH, { genre: 18, type: "tv" }), q: "dark", sort: "new" as const };
    const next = resetFilters(state);
    expect(next).toEqual({ q: "dark", sort: "popular" });
    expect(searchHref(next)).toBe("/search?q=dark");
  });

  it("a changed type drops what the other section has no movies for", () => {
    const state = { ...EMPTY_SEARCH, genre: 35, year: 2021, country: "US" };
    const next = applyFilters(state, { ...state, type: "tv" }, facets);
    expect(next).toMatchObject({ year: 2021, type: "tv" });
    expect(next.genre).toBeUndefined();
    expect(next.country).toBeUndefined();
  });

  it("choosing Any in Type (the key is gone from the change) widens the list", () => {
    const state = { ...EMPTY_SEARCH, type: "tv" as const, genre: 18 };
    const { type: _type, ...withoutType } = state;
    void _type;
    const next = applyFilters(state, { ...withoutType, type: undefined }, facets);
    expect(next.type).toBeUndefined();
    expect(searchHref(next)).toBe("/search?genre=18");
  });

  it("another change leaves the rest alone", () => {
    const state = { ...EMPTY_SEARCH, genre: 35 };
    expect(applyFilters(state, { ...state, country: "KR" }, facets)).toMatchObject({
      genre: 35,
      country: "KR",
    });
  });
});

describe("what the screen does with the state", () => {
  it("is blank without text and filters (recent queries show)", () => {
    expect(isBlank(EMPTY_SEARCH)).toBe(true);
    expect(isBlank({ ...EMPTY_SEARCH, q: "  " })).toBe(true);
    expect(isBlank({ ...EMPTY_SEARCH, sort: "new" })).toBe(true);
    expect(isBlank({ ...EMPTY_SEARCH, genre: 1 })).toBe(false);
    expect(isBlank({ ...EMPTY_SEARCH, q: "a" })).toBe(false);
  });

  it("counts filters, not the sort, and lists them in a fixed order", () => {
    const state = { ...EMPTY_SEARCH, type: "movie" as const, genre: 1, decade: 2010, sort: "new" as const };
    expect(filterCount(state)).toBe(3);
    expect(activeFilters(state)).toEqual(["genre", "decade", "type"]);
  });

  it("asks the whole base only when a filter is set", () => {
    expect(usesTitlesApi({ ...EMPTY_SEARCH, q: "dark" })).toBe(false);
    expect(usesTitlesApi({ ...EMPTY_SEARCH, q: "dark", genre: 1 })).toBe(true);
  });

  it("sends the sort only without text", () => {
    expect(titlesParams({ ...EMPTY_SEARCH, genre: 1, sort: "imdb" }).get("sort")).toBe("imdb");
    expect(titlesParams({ ...EMPTY_SEARCH, q: "x", genre: 1, sort: "imdb" }).get("sort")).toBeNull();
  });
});

describe("a stale answer", () => {
  it("is not the current one once a newer request started", async () => {
    const latest = createLatest();
    const shown: string[] = [];
    const run = async (name: string, delay: number) => {
      const id = latest.next();
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (latest.isCurrent(id)) shown.push(name);
    };
    // the first request answers last: it must not replace the second one
    await Promise.all([run("slow", 30), run("fast", 5)]);
    expect(shown).toEqual(["fast"]);
  });

  it("cancel drops everything in flight", () => {
    const latest = createLatest();
    const id = latest.next();
    latest.cancel();
    expect(latest.isCurrent(id)).toBe(false);
  });
});
