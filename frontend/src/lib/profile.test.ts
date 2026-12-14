import { describe, expect, it } from "vitest";

import type { ProfileItem } from "./api";
import {
  filterBySegment,
  loginUrl,
  oauthNotice,
  oauthProviders,
  oauthStartUrl,
  profileStats,
  restartKeepsSaved,
  saveCardState,
  tokenFromParam,
  withValue,
} from "./profile";

const item = (id: number, value: 1 | -1, genres: string[] = []): ProfileItem => ({
  movie_id: id,
  title: `T${id}`,
  title_ru: null,
  year: null,
  poster_path: null,
  value,
  genres,
});

describe("profileStats", () => {
  it("любимый жанр на языке интерфейса", () => {
    const withRu = { ...item(1, 1, ["Drama"]), genres_ru: ["драма"] };
    expect(profileStats([withRu], "ru").favoriteGenre).toBe("драма");
    expect(profileStats([withRu], "en").favoriteGenre).toBe("Drama");
  });

  it("считает оценки и лайки", () => {
    const stats = profileStats([item(1, 1), item(2, -1), item(3, 1)], "en");
    expect(stats).toMatchObject({ total: 3, liked: 2 });
  });

  it("любимый жанр — самый частый среди понравившихся, дизлайки не считаются", () => {
    const stats = profileStats([
      item(1, 1, ["Драма", "Комедия"]),
      item(2, 1, ["Комедия"]),
      item(3, -1, ["Драма"]),
      item(4, -1, ["Драма"]),
    ], "en");
    expect(stats.favoriteGenre).toBe("Комедия");
  });

  it("при равенстве берёт жанр, встреченный раньше", () => {
    const stats = profileStats([item(1, 1, ["B"]), item(2, 1, ["A"])], "en");
    expect(stats.favoriteGenre).toBe("B");
  });

  it("жанр фильма считается один раз, даже если повторён", () => {
    const stats = profileStats([item(1, 1, ["A", "A"]), item(2, 1, ["B"]), item(3, 1, ["B"])], "en");
    expect(stats.favoriteGenre).toBe("B");
  });

  it("без лайков или жанров любимого жанра нет", () => {
    expect(profileStats([], "en").favoriteGenre).toBeNull();
    expect(profileStats([item(1, -1, ["A"])], "en").favoriteGenre).toBeNull();
    expect(profileStats([item(1, 1)], "en").favoriteGenre).toBeNull();
  });
});

describe("filterBySegment", () => {
  const items = [item(1, 1), item(2, -1), item(3, 1)];

  it("all возвращает тот же список", () => {
    expect(filterBySegment(items, "all")).toBe(items);
  });

  it("liked и disliked фильтруют по значению", () => {
    expect(filterBySegment(items, "liked").map((i) => i.movie_id)).toEqual([1, 3]);
    expect(filterBySegment(items, "disliked").map((i) => i.movie_id)).toEqual([2]);
  });
});

describe("withValue", () => {
  it("меняет только нужный фильм и не мутирует исходный список", () => {
    const items = [item(1, 1), item(2, -1)];
    const out = withValue(items, 2, 1);
    expect(out[0]).toBe(items[0]);
    expect(out[1].value).toBe(1);
    expect(items[1].value).toBe(-1);
  });
});

describe("secret link helpers", () => {
  it("builds the personal link from the origin and token", () => {
    expect(loginUrl("https://cinemate.example", "abc_DEF-123")).toBe(
      "https://cinemate.example/login/abc_DEF-123",
    );
    expect(loginUrl("https://cinemate.example/", "t")).toBe("https://cinemate.example/login/t");
  });

  it("accepts only token-shaped path segments", () => {
    const token = "A".repeat(43);
    expect(tokenFromParam(token)).toBe(token);
    expect(tokenFromParam([token])).toBe(token);
    expect(tokenFromParam("short")).toBeNull();
    expect(tokenFromParam(undefined)).toBeNull();
    expect(tokenFromParam("%E0%A4%A")).toBeNull();
    expect(tokenFromParam("a/b".padEnd(30, "x"))).toBeNull();
  });

  it("shows the offer until the profile is saved", () => {
    expect(saveCardState(false)).toBe("offer");
    expect(saveCardState(true)).toBe("saved");
  });

  it("warns on restart only for a saved profile", () => {
    expect(restartKeepsSaved(true)).toBe(true);
    expect(restartKeepsSaved(false)).toBe(false);
  });
});

describe("oauth sign-in", () => {
  it("offers only known providers the server lists, in a fixed order", () => {
    expect(oauthProviders(undefined)).toEqual([]);
    expect(oauthProviders([])).toEqual([]);
    expect(oauthProviders(["vk", "yandex", "google"])).toEqual(["yandex", "vk"]);
    expect(oauthProviders(["vk"])).toEqual(["vk"]);
  });

  it("builds the start address", () => {
    expect(oauthStartUrl("yandex")).toBe("/api/oauth/yandex/start");
  });

  it("reads the result of the return trip", () => {
    expect(oauthNotice("")).toBeNull();
    expect(oauthNotice("?oauth=ok")).toEqual({ kind: "ok" });
    expect(oauthNotice("?oauth_error=denied")).toEqual({ kind: "error", reason: "denied" });
    expect(oauthNotice("?oauth_error=state")).toEqual({ kind: "error", reason: "failed" });
    expect(oauthNotice("?oauth_error=session")).toEqual({ kind: "error", reason: "failed" });
  });
});
