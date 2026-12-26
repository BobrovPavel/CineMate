import { describe, expect, it } from "vitest";

import {
  addShown,
  loadSaved,
  MAX_SHOWN,
  parseSaved,
  randomQuery,
  RANDOM_KEY,
  save,
  type RandomMovie,
} from "./randomMovie";

const movie: RandomMovie = {
  id: 7,
  type: "movie",
  title: "Heat",
  original_title: null,
  year: 1995,
  runtime: 170,
  genres: ["Crime"],
  overview: "A heist.",
  poster_path: "/h.jpg",
  ratings: [],
};

describe("randomQuery", () => {
  it("is empty without chips and shown movies", () => {
    expect(randomQuery({}, [])).toBe("");
  });

  it("carries the chips of the feed and repeats shown", () => {
    expect(randomQuery({ type: "tv", genre: 35, maxRuntime: 120, yearFrom: 2010 }, [3, 4])).toBe(
      "type=tv&genre=35&max_runtime=120&year_from=2010&shown=3&shown=4",
    );
  });

  it("passes only the last 50 shown", () => {
    const shown = Array.from({ length: 60 }, (_, i) => i + 1);
    const ids = new URLSearchParams(randomQuery({}, shown)).getAll("shown");
    expect(ids).toHaveLength(MAX_SHOWN);
    expect(ids[0]).toBe("11");
    expect(ids.at(-1)).toBe("60");
  });
});

describe("addShown", () => {
  it("puts the movie last and keeps it once", () => {
    expect(addShown([1, 2, 3], 2)).toEqual([1, 3, 2]);
  });

  it("keeps the last 50", () => {
    const full = Array.from({ length: MAX_SHOWN }, (_, i) => i + 1);
    const next = addShown(full, 99);
    expect(next).toHaveLength(MAX_SHOWN);
    expect(next[0]).toBe(2);
    expect(next.at(-1)).toBe(99);
  });
});

describe("what the tab keeps", () => {
  function storage() {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
  }

  it("brings the same movie, chips and shown back", () => {
    const s = storage();
    save(s, {
      filters: { genre: 18 },
      shown: [1, 7],
      movie,
      wanted: true,
      lang: "ru",
    });
    expect(loadSaved(s)).toEqual({
      filters: { genre: 18 },
      shown: [1, 7],
      movie,
      wanted: true,
      lang: "ru",
    });
  });

  it("reads a record kept without a language as language-less", () => {
    const raw = JSON.stringify({ movie, shown: [], filters: {} });
    expect(parseSaved(raw)?.lang).toBeNull();
  });

  it("ignores anything unexpected", () => {
    expect(parseSaved(null)).toBeNull();
    expect(parseSaved("not json")).toBeNull();
    expect(parseSaved(JSON.stringify({ movie: { id: 1 }, shown: [] }))).toBeNull();
    expect(parseSaved(JSON.stringify({ movie, shown: "x" }))).toBeNull();
  });

  it("survives blocked storage", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    expect(loadSaved(blocked)).toBeNull();
    expect(() =>
      save(blocked, {
        filters: {},
        shown: [],
        movie,
        wanted: false,
        lang: "en",
      }),
    ).not.toThrow();
    expect(RANDOM_KEY).toContain("random");
  });
});
