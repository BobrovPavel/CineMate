import { describe, expect, it } from "vitest";

import type { MovieDetail, RecommendationItem } from "./api";
import { FEED_STORAGE_KEY, FEED_VERSION } from "./feed";
import { translate } from "./i18n";
import {
  canWant,
  feedItemFor,
  initials,
  isMarkToggle,
  isReactionSet,
  isWanted,
  movieMeta,
  planMovieAction,
  reactionState,
  rollbackReaction,
  titleInBar,
  withoutSeenMark,
  withReaction,
  withWanted,
} from "./movieView";

const ru = translate("ru");
const en = translate("en");

const meta = {
  type: "movie" as const,
  year: 2021,
  runtime: 155,
  number_of_seasons: null,
  number_of_episodes: null,
  genres: ["фантастика", "драма", "приключения"],
  certification: "12+",
};

describe("movieMeta", () => {
  it("joins year, runtime, two genres and the age rating", () => {
    expect(movieMeta(meta, "ru", ru)).toBe("2021 · 2 ч 35 мин · фантастика, драма · 12+");
  });

  it("starts a series with its badge and shows seasons instead of runtime", () => {
    const tv = { ...meta, type: "tv" as const, number_of_seasons: 2, number_of_episodes: 16 };
    expect(movieMeta(tv, "en", en)).toBe("Series · 2021 · 2 seasons, 16 episodes · фантастика, драма · 12+");
  });

  it("leaves out missing parts", () => {
    const bare = { ...meta, year: null, runtime: null, genres: [], certification: null };
    expect(movieMeta(bare, "en", en)).toBe("");
  });
});

const movie = { user_value: null, user_mark: null } as Pick<MovieDetail, "user_value" | "user_mark">;

describe("reactions", () => {
  it("reads the pressed state from the saved values", () => {
    expect(reactionState({ user_value: 1, user_mark: null })).toEqual({
      liked: true,
      disliked: false,
      watched: false,
    });
    expect(reactionState({ user_value: -1, user_mark: "watched" })).toEqual({
      liked: false,
      disliked: true,
      watched: true,
    });
  });

  it("knows which reaction is already set", () => {
    expect(isReactionSet({ user_value: 1, user_mark: null }, "like")).toBe(true);
    expect(isReactionSet({ user_value: 1, user_mark: null }, "dislike")).toBe(false);
    expect(isReactionSet({ user_value: null, user_mark: "not_interested" }, "hide")).toBe(true);
    expect(isReactionSet(movie, "watched")).toBe(false);
  });

  it("applies a reaction and lets a like be changed to a dislike", () => {
    const liked = withReaction(movie as MovieDetail, "like");
    expect(liked.user_value).toBe(1);
    expect(withReaction(liked, "dislike").user_value).toBe(-1);
    expect(withReaction(liked, "watched").user_mark).toBe("watched");
    expect(withReaction(liked, "hide").user_mark).toBe("not_interested");
  });

  it("rolls back only the failed field", () => {
    const previous = { user_value: 1, user_mark: null } as MovieDetail;
    const current = { user_value: -1, user_mark: "watched" } as MovieDetail;
    expect(rollbackReaction(current, previous, "dislike")).toMatchObject({
      user_value: 1,
      user_mark: "watched",
    });
    expect(rollbackReaction(current, previous, "watched")).toMatchObject({
      user_value: -1,
      user_mark: null,
    });
  });
});

describe("watchlist on the movie page", () => {
  const plain = { user_value: null, user_mark: null } as MovieDetail;
  const wanted = { user_value: null, user_mark: "want" } as MovieDetail;

  it("puts the movie on the list and takes it off", () => {
    expect(isWanted(plain)).toBe(false);
    expect(withWanted(plain, true).user_mark).toBe("want");
    expect(isWanted(withWanted(plain, true))).toBe(true);
    expect(withWanted(wanted, false).user_mark).toBeNull();
  });

  it("takes off only its own mark", () => {
    const watched = { ...plain, user_mark: "watched" } as MovieDetail;
    expect(withWanted(watched, false)).toBe(watched);
    expect(withWanted(watched, true).user_mark).toBe("want");
  });

  it("is offered only for a movie without a rating", () => {
    expect(canWant(plain)).toBe(true);
    expect(canWant({ user_value: 1 })).toBe(false);
    expect(canWant({ user_value: -1 })).toBe(false);
  });

  it("a rating takes the movie off the list, other marks stay", () => {
    expect(withReaction(wanted, "like")).toMatchObject({ user_value: 1, user_mark: null });
    expect(withReaction(wanted, "dislike")).toMatchObject({ user_value: -1, user_mark: null });
    const hidden = { ...plain, user_mark: "not_interested" } as MovieDetail;
    expect(withReaction(hidden, "like").user_mark).toBe("not_interested");
  });

  it("a failed rating brings the movie back to the list", () => {
    const liked = withReaction(wanted, "like");
    expect(rollbackReaction(liked, wanted, "like")).toMatchObject({
      user_value: null,
      user_mark: "want",
    });
  });

  it("watched or hide replaces the list mark", () => {
    expect(withReaction(wanted, "watched").user_mark).toBe("watched");
    expect(withReaction(wanted, "hide").user_mark).toBe("not_interested");
  });
});

describe("initials", () => {
  it("takes the first and the last word", () => {
    expect(initials("Тимоти Шаламе")).toBe("ТШ");
    expect(initials("Mary Jane Watson")).toBe("MW");
    expect(initials("  cher ")).toBe("C");
    expect(initials("")).toBe("");
  });
});

describe("titleInBar", () => {
  it("shows the title once the heading is under the bar", () => {
    expect(titleInBar(200, 108)).toBe(false);
    expect(titleInBar(108, 108)).toBe(true);
    expect(titleInBar(-30, 108)).toBe(true);
  });
});

describe("feedItemFor", () => {
  const item = { movie: { id: 7 } } as RecommendationItem;
  const store = (value: string | null) => ({
    getItem: (key: string) => (key === FEED_STORAGE_KEY ? value : null),
    setItem: () => {},
    removeItem: () => {},
  });
  const saved = JSON.stringify({
    version: FEED_VERSION,
    savedAt: Date.now(),
    sessionId: "s",
    items: [item],
    offset: 1,
    hasMore: false,
    strategy: "collaborative",
    scrollY: 0,
  });

  it("finds the card the feed showed", () => {
    expect(feedItemFor(store(saved), 7)).toEqual({ item, strategy: "collaborative" });
  });

  it("is null for another movie or without a saved feed", () => {
    expect(feedItemFor(store(saved), 8)).toBeNull();
    expect(feedItemFor(store(null), 7)).toBeNull();
  });
});

describe("taking a seen mark off", () => {
  it("toggles only an active watched / hide", () => {
    expect(isMarkToggle({ user_value: null, user_mark: "watched" }, "watched")).toBe(true);
    expect(isMarkToggle({ user_value: null, user_mark: "not_interested" }, "hide")).toBe(true);
    expect(isMarkToggle({ user_value: null, user_mark: "watched" }, "hide")).toBe(false);
    expect(isMarkToggle({ user_value: null, user_mark: null }, "watched")).toBe(false);
    expect(isMarkToggle({ user_value: 1, user_mark: null }, "like")).toBe(false);
  });

  it("clears watched and not_interested but keeps the rating and the watchlist", () => {
    const base = { user_value: -1, user_mark: "watched" } as MovieDetail;
    expect(withoutSeenMark(base)).toMatchObject({ user_value: -1, user_mark: null });
    const hidden = { user_value: null, user_mark: "not_interested" } as MovieDetail;
    expect(withoutSeenMark(hidden).user_mark).toBeNull();
    const want = { user_value: null, user_mark: "want" } as MovieDetail;
    expect(withoutSeenMark(want)).toBe(want);
  });
});

describe("planMovieAction (страница фильма, «Отменить»)", () => {
  const m = (over: Partial<MovieDetail> = {}) =>
    ({ id: 7, user_value: null, user_mark: null, ...over }) as MovieDetail;

  it("«Нравится»: оценка сразу, запрос с session_id, «Отменить» возвращает прежнюю", () => {
    const plan = planMovieAction(m({ user_mark: "want" }), "like", "s1")!;
    expect(plan.next).toMatchObject({ user_value: 1, user_mark: null });
    expect(plan.request).toEqual({ kind: "rating", movieId: 7, value: 1, sessionId: "s1" });
    expect(plan.toast).toBe("feed.toastLike");
    expect(plan.back(plan.next)).toMatchObject({ user_value: null, user_mark: "want" });
    expect(planMovieAction(m({ user_value: 1 }), "like", "s1")).toBeNull();
  });

  it("«Не нравится», «Смотрел», «Скрыть» — тосты и запросы ленты", () => {
    expect(planMovieAction(m(), "dislike", "s")).toMatchObject({
      toast: "feed.toastDislike",
      request: { kind: "rating", value: -1 },
    });
    expect(planMovieAction(m(), "watched", "s")).toMatchObject({
      toast: "feed.toastWatched",
      request: { kind: "seen", type: "watched" },
    });
    const hide = planMovieAction(m(), "hide", "s")!;
    expect(hide.toast).toBe("feed.toastHide");
    expect(hide.request).toMatchObject({ kind: "seen", type: "not_interested" });
    expect(hide.back(hide.next).user_mark).toBeNull();
  });

  it("повторный «Скрыть» снимает отметку; «Отменить» возвращает её", () => {
    const plan = planMovieAction(m({ user_mark: "not_interested" }), "hide", "s")!;
    expect(plan.next.user_mark).toBeNull();
    expect(plan.toast).toBe("excluded.toastBack");
    expect(plan.request).toEqual({ kind: "unseen", movieId: 7 });
    expect(plan.back(plan.next).user_mark).toBe("not_interested");
  });

  it("«Буду смотреть»: добавить (со ссылкой) и убрать, оба раза с «Отменить»", () => {
    const add = planMovieAction(m(), "want", "s")!;
    expect(add.next.user_mark).toBe("want");
    expect(add).toMatchObject({ toast: "feed.toastWant", wantLink: true });
    expect(add.request).toEqual({ kind: "want", movieId: 7, sessionId: "s" });
    expect(add.back(add.next).user_mark).toBeNull();

    const remove = planMovieAction(m({ user_mark: "want" }), "want", "s")!;
    expect(remove.next.user_mark).toBeNull();
    expect(remove).toMatchObject({ toast: "want.removed", wantLink: false });
    expect(remove.request).toEqual({ kind: "unwant", movieId: 7 });
    expect(remove.back(remove.next).user_mark).toBe("want");
  });

  it("оценённый фильм нельзя добавить в «Буду смотреть»", () => {
    expect(planMovieAction(m({ user_value: 1 }), "want", "s")).toBeNull();
  });
});
