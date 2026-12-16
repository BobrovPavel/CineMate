import { describe, expect, it } from "vitest";

import type { WatchlistItem } from "./api";
import { EXCLUDED_MARK, hasExcluded, withMovieAt, withoutMovie } from "./excluded";

const item = (id: number): WatchlistItem => ({
  movie_id: id,
  title: `M${id}`,
  title_ru: null,
  year: 2000,
  poster_path: null,
  genres: [],
  added_at: null,
});

describe("excluded lists", () => {
  it("maps lists to server marks", () => {
    expect(EXCLUDED_MARK).toEqual({ hidden: "not_interested", watched: "watched" });
  });

  it("removes one movie without mutating", () => {
    const items = [item(1), item(2), item(3)];
    expect(withoutMovie(items, 2).map((i) => i.movie_id)).toEqual([1, 3]);
    expect(items).toHaveLength(3);
    expect(withoutMovie(items, 9)).toBe(items);
  });

  it("puts a movie back at its place", () => {
    const rest = [item(1), item(3)];
    expect(withMovieAt(rest, item(2), 1).map((i) => i.movie_id)).toEqual([1, 2, 3]);
    expect(withMovieAt(rest, item(2), 99).map((i) => i.movie_id)).toEqual([1, 3, 2]);
    expect(withMovieAt(rest, item(1), 0)).toBe(rest);
  });

  it("shows the section only when something is in a list", () => {
    expect(hasExcluded({ hidden: [], watched: [] })).toBe(false);
    expect(hasExcluded({ hidden: [], watched: [item(1)] })).toBe(true);
  });
});
