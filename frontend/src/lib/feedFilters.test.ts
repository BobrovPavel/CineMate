import { describe, expect, it } from "vitest";

import {
  activeChips,
  chosenGenreName,
  feedHref,
  feedQuery,
  filterCount,
  parseFeedParams,
  toggleChip,
  visibleChips,
  type FeedOptions,
} from "./feedFilters";

const parse = (query: string) => parseFeedParams(new URLSearchParams(query));
const OPTIONS: FeedOptions = {
  genres: [{ id: 35, name: "Comedy", name_ru: "комедия" }],
  types: ["movie", "tv"],
};

describe("parseFeedParams", () => {
  it("reads the filters of an address", () => {
    expect(parse("genre=35&max_runtime=120&year_from=2010&type=tv")).toEqual({
      type: "tv",
      genre: 35,
      maxRuntime: 120,
      yearFrom: 2010,
    });
  });

  it("ignores unknown parameters and values the chips cannot make", () => {
    expect(parse("type=anime&genre=abc&max_runtime=999&year_from=1999&x=1")).toEqual({});
    expect(parse("genre=0")).toEqual({});
    expect(parse("genre=-3")).toEqual({});
    expect(parse("genre=1e3")).toEqual({});
    expect(parse("")).toEqual({});
  });
});

describe("feedHref and feedQuery", () => {
  it("writes only what is set, in a fixed order", () => {
    expect(feedHref({})).toBe("/recommendations");
    expect(feedHref({ maxRuntime: 120, genre: 35 })).toBe(
      "/recommendations?genre=35&max_runtime=120",
    );
    expect(feedQuery({ yearFrom: 2010, type: "movie" })).toBe("type=movie&year_from=2010");
  });

  it("round-trips through the parser", () => {
    const state = { type: "tv" as const, genre: 18, maxRuntime: 120, yearFrom: 2010 };
    expect(parse(feedQuery(state))).toEqual(state);
  });
});

describe("toggleChip", () => {
  it("sets a chip and takes it off on a second touch", () => {
    const on = toggleChip({}, "short");
    expect(on).toEqual({ maxRuntime: 120 });
    expect(toggleChip(on, "short")).toEqual({});
    expect(toggleChip(toggleChip({}, "recent"), "recent")).toEqual({});
  });

  it("a type replaces the other one and can be taken off", () => {
    const movies = toggleChip({}, "movie");
    expect(toggleChip(movies, "tv")).toEqual({ type: "tv" });
    expect(toggleChip(movies, "movie")).toEqual({});
  });

  it("sets and takes off the chosen genre; without a genre nothing is set", () => {
    const comedy = toggleChip({ maxRuntime: 120 }, "genre", 35);
    expect(comedy).toEqual({ maxRuntime: 120, genre: 35 });
    expect(toggleChip(comedy, "genre")).toEqual({ maxRuntime: 120 });
    expect(toggleChip({}, "genre")).toEqual({});
  });

  it("does not change the state it was given", () => {
    const state = { genre: 35 };
    toggleChip(state, "genre");
    expect(state).toEqual({ genre: 35 });
  });
});

describe("chips", () => {
  it("counts and lists the chosen ones in the order of the row", () => {
    const state = { genre: 35, type: "tv" as const, yearFrom: 2010 };
    expect(activeChips(state)).toEqual(["genre", "tv", "recent"]);
    expect(filterCount(state)).toBe(3);
    expect(filterCount({})).toBe(0);
  });

  it("shows a type or a genre only when the API offered it", () => {
    expect(visibleChips(OPTIONS)).toEqual(["genre", "movie", "tv", "short", "recent"]);
    expect(visibleChips({ genres: [], types: ["movie"] })).toEqual(["short", "recent"]);
    expect(visibleChips({ genres: [], types: ["tv"] }, { type: "tv" })).toEqual([
      "tv",
      "short",
      "recent",
    ]);
    expect(visibleChips({ genres: [], types: [] })).toEqual(["short", "recent"]);
  });

  it("names the chosen genre in the language of the page", () => {
    expect(chosenGenreName({ genre: 35 }, OPTIONS, "ru")).toBe("комедия");
    expect(chosenGenreName({ genre: 35 }, OPTIONS, "en")).toBe("Comedy");
    expect(chosenGenreName({ genre: 99 }, OPTIONS, "en")).toBeNull();
    expect(chosenGenreName({}, OPTIONS, "en")).toBeNull();
  });
});
