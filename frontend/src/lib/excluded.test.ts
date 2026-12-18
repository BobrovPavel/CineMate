import { describe, expect, it } from "vitest";

import type { WatchlistItem } from "./api";
import {
  EXCLUDED_MARK,
  EXCLUDED_TOAST,
  excludedRequest,
  leaveList,
  hasMovies,
  hiddenCount,
  SECTION_ORDER,
  VISIBLE_LIMIT,
  visibleMovies,
  withMovieAt,
  withoutMovie,
} from "./excluded";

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

  it("shows a section only when it has movies", () => {
    expect(hasMovies(null)).toBe(false);
    expect(hasMovies([])).toBe(false);
    expect(hasMovies([item(1)])).toBe(true);
  });

  it("orders sections: watched first, hidden next", () => {
    expect(SECTION_ORDER).toEqual(["watched", "hidden"]);
  });

  it("shows the first 5 movies and the rest after expanding", () => {
    const six = [1, 2, 3, 4, 5, 6].map(item);
    expect(VISIBLE_LIMIT).toBe(5);
    expect(visibleMovies(six, false).map((i) => i.movie_id)).toEqual([1, 2, 3, 4, 5]);
    expect(hiddenCount(six, false)).toBe(1);
    expect(visibleMovies(six, true)).toHaveLength(6);
    expect(hiddenCount(six, true)).toBe(0);
    expect(hiddenCount(six.slice(0, 5), false)).toBe(0);
  });

  it("a movie leaves its list after a rating or a return to the feed", () => {
    const six = [1, 2, 3, 4, 5, 6].map(item);
    const after = withoutMovie(six, 2);
    expect(visibleMovies(after, false).map((i) => i.movie_id)).toEqual([1, 3, 4, 5, 6]);
    expect(hiddenCount(after, false)).toBe(0);
  });
});

describe("leaveList (the undo of a profile section action)", () => {
  const list = [item(1), item(2), item(3)];

  it("фильм уходит из списка, а «Отменить» возвращает его на прежнее место", () => {
    const plan = leaveList(list, 2)!;
    expect(plan.next.map((m) => m.movie_id)).toEqual([1, 3]);
    expect(plan.back(plan.next).map((m) => m.movie_id)).toEqual([1, 2, 3]);
  });

  it("фильма нет в списке — нет и действия", () => {
    expect(leaveList(list, 9)).toBeNull();
  });
});

describe("excludedRequest", () => {
  it("оценка — запрос оценки, «Вернуть в ленту» — снятие отметки", async () => {
    const calls: unknown[][] = [];
    const api = {
      rate: async (...a: [number, 1 | -1, boolean]) => void calls.push(["rate", ...a]),
      unmark: async (...a: [number, boolean]) => void calls.push(["unmark", ...a]),
    };
    await excludedRequest("like", 5, api, false);
    await excludedRequest("dislike", 5, api, true);
    await excludedRequest("back", 5, api, false);
    expect(calls).toEqual([
      ["rate", 5, 1, false],
      ["rate", 5, -1, true],
      ["unmark", 5, false],
    ]);
  });

  it("тосты — как в ленте, плюс «Вернули в ленту»", () => {
    expect(EXCLUDED_TOAST).toEqual({
      like: "feed.toastLike",
      dislike: "feed.toastDislike",
      back: "excluded.toastBack",
    });
  });
});
