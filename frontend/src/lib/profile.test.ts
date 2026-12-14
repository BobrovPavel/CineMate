import { describe, expect, it } from "vitest";

import type { ProfileItem, WatchlistItem } from "./api";
import {
  capitalize,
  filterBySegment,
  initialSegment,
  loginUrl,
  emailRequestResult,
  isRedirectProvider,
  looksLikeEmail,
  oauthNotice,
  listUrl,
  parseListParam,
  withoutParams,
  oauthProviders,
  oauthStartUrl,
  profileStats,
  ratedFromWatchlist,
  restartKeepsSaved,
  saveCardState,
  segmentCounts,
  tokenFromParam,
  withoutWatchlistItem,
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
    expect(profileStats([withRu], "ru").favoriteGenre).toBe("Драма");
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

const want = (id: number): WatchlistItem => ({
  movie_id: id,
  title: `W${id}`,
  title_ru: `Ц${id}`,
  year: 2020,
  poster_path: "/p.jpg",
  genres: ["Drama"],
  genres_ru: ["драма"],
  added_at: null,
});

describe("watchlist tab", () => {
  it("capitalizes the favourite genre only", () => {
    expect(capitalize("боевик")).toBe("Боевик");
    expect(capitalize("Sci-Fi")).toBe("Sci-Fi");
    expect(capitalize("")).toBe("");
    expect(profileStats([item(1, 1, ["боевик"])], "ru").favoriteGenre).toBe("Боевик");
    expect(profileStats([], "ru").favoriteGenre).toBeNull();
  });

  it("counts the movies of every tab", () => {
    const items = [item(1, 1), item(2, -1), item(3, 1)];
    expect(segmentCounts(items, [want(7)])).toEqual({ all: 3, liked: 2, disliked: 1, want: 1 });
    expect(segmentCounts([], [])).toEqual({ all: 0, liked: 0, disliked: 0, want: 0 });
  });

  it("keeps the list out of the rated tabs", () => {
    const items = [item(1, 1), item(2, -1)];
    expect(filterBySegment(items, "want")).toEqual([]);
    expect(filterBySegment(items, "all")).toEqual(items);
  });

  it("takes a movie off the list or turns it into a rating", () => {
    const list = [want(1), want(2)];
    expect(withoutWatchlistItem(list, 1)).toEqual([list[1]]);
    expect(withoutWatchlistItem(list, 9)).toEqual(list);
    expect(ratedFromWatchlist(list[0], -1)).toMatchObject({
      movie_id: 1,
      title: "W1",
      title_ru: "Ц1",
      value: -1,
      genres_ru: ["драма"],
    });
  });

  it("opens the list first when there are no ratings", () => {
    expect(initialSegment([], [want(1)])).toBe("want");
    expect(initialSegment([item(1, 1)], [want(1)])).toBe("all");
    expect(initialSegment([], [])).toBe("all");
  });
});

describe("oauth sign-in", () => {
  it("offers only known providers the server lists, in a fixed order", () => {
    expect(oauthProviders(undefined)).toEqual([]);
    expect(oauthProviders([])).toEqual([]);
    expect(oauthProviders(["vk", "yandex", "google", "apple"])).toEqual(["yandex", "vk", "google"]);
    expect(oauthProviders(["telegram", "google"])).toEqual(["google", "telegram"]);
    expect(oauthProviders(["vk"])).toEqual(["vk"]);
  });

  it("builds the start address; Telegram is a widget, not a redirect", () => {
    expect(oauthStartUrl("yandex")).toBe("/api/oauth/yandex/start");
    expect(oauthStartUrl("google")).toBe("/api/oauth/google/start");
    expect(isRedirectProvider("google")).toBe(true);
    expect(isRedirectProvider("telegram")).toBe(false);
    expect(isRedirectProvider("email")).toBe(false);
  });

  it("reads the result of the return trip", () => {
    expect(oauthNotice("")).toBeNull();
    expect(oauthNotice("?oauth=ok")).toEqual({ kind: "ok" });
    expect(oauthNotice("?oauth_error=denied")).toEqual({ kind: "error", reason: "denied" });
    expect(oauthNotice("?oauth_error=state")).toEqual({ kind: "error", reason: "failed" });
    expect(oauthNotice("?oauth_error=session")).toEqual({ kind: "error", reason: "failed" });
  });
});

describe("email sign-in", () => {
  it("lists email among the providers the server offers", () => {
    expect(oauthProviders(["email", "google"])).toEqual(["google", "email"]);
  });

  it("checks that the text looks like an address", () => {
    expect(looksLikeEmail(" a@b.co ")).toBe(true);
    for (const bad of ["", "a", "a@b", "a b@c.de", "a@b.c,d@e.fg"]) {
      expect(looksLikeEmail(bad)).toBe(false);
    }
  });

  it("maps the answer of the request to a message", () => {
    expect(emailRequestResult(200)).toBe("sent");
    expect(emailRequestResult(422)).toBe("invalid");
    expect(emailRequestResult(429)).toBe("limit");
    expect(emailRequestResult(503)).toBe("error");
    expect(emailRequestResult(null)).toBe("error");
  });
});

describe("parseListParam", () => {
  it("accepts the four tabs", () => {
    for (const tab of ["all", "liked", "disliked", "want"] as const) {
      expect(parseListParam(`?list=${tab}`)).toBe(tab);
    }
  });

  it("treats unknown, empty and missing values as no parameter", () => {
    expect(parseListParam("?list=hidden")).toBeNull();
    expect(parseListParam("?list=")).toBeNull();
    expect(parseListParam("?list=WANT")).toBeNull();
    expect(parseListParam("?oauth=ok")).toBeNull();
    expect(parseListParam("")).toBeNull();
  });
});

describe("listUrl", () => {
  it("sets the tab and keeps other parameters and the hash", () => {
    expect(listUrl("/profile", "?oauth=ok&list=all", "#save", "want")).toBe(
      "/profile?oauth=ok&list=want#save",
    );
    expect(listUrl("/profile", "", "", "liked")).toBe("/profile?list=liked");
  });
});

describe("withoutParams", () => {
  it("drops only the named parameters", () => {
    expect(withoutParams("?oauth=ok&list=want", ["oauth", "oauth_error"])).toBe("?list=want");
    expect(withoutParams("?oauth_error=denied", ["oauth", "oauth_error"])).toBe("");
    expect(withoutParams("", ["oauth"])).toBe("");
  });
});
