import { describe, expect, it } from "vitest";

import {
  MAX_WALL_POSTERS,
  formatCompact,
  showTrustNumbers,
  splitColumns,
  wallPosters,
} from "./showcase";

const posters = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    movie_id: i,
    poster_path: `/p${i}.jpg`,
  }));

describe("wallPosters", () => {
  it("пусто, если постеров мало", () => {
    expect(wallPosters(posters(11))).toEqual([]);
  });
  it("не больше максимума", () => {
    expect(wallPosters(posters(40))).toHaveLength(MAX_WALL_POSTERS);
    expect(wallPosters(posters(12))).toHaveLength(12);
  });
});

describe("splitColumns", () => {
  it("раскладывает по кругу", () => {
    expect(splitColumns([1, 2, 3, 4, 5], 2)).toEqual([
      [1, 3, 5],
      [2, 4],
    ]);
  });
});

describe("formatCompact", () => {
  it("ru: млн и тыс.", () => {
    expect(formatCompact("ru", 6_070_726)).toBe("6,1\u00a0млн");
    expect(formatCompact("ru", 637_000)).toMatch(/^637 тыс\.$/);
  });
  it("en: M и K", () => {
    expect(formatCompact("en", 6_070_726)).toBe("6.1M");
    expect(formatCompact("en", 637_412)).toBe("637K");
  });
});

describe("showTrustNumbers", () => {
  it("скрывает маленькие цифры", () => {
    expect(
      showTrustNumbers({ posters: [], ratings_count: 5, movies_count: 3 }),
    ).toBe(false);
    expect(
      showTrustNumbers({
        posters: [],
        ratings_count: 6_000_000,
        movies_count: 637_000,
      }),
    ).toBe(true);
  });
});
