import { describe, expect, it } from "vitest";

import type { FeedRating } from "./api";
import {
  activeState,
  allExplanations,
  cardExplanation,
  cardMeta,
  cardRatings,
  ratingSource,
  reactionRequest,
  TOAST_KEY,
} from "./feedCard";
import { restoreItem } from "./feed";
import { translate } from "./i18n";

const ru = translate("ru");
const en = translate("en");

const base = {
  liked_by: 0,
  because_of: [],
  because_taste: null,
  twin: null,
  collection: null,
};
const titleOf = (m: { title: string }) => m.title;

describe("cardMeta", () => {
  const movie = {
    year: 2021,
    runtime: 155,
    genres: ["фантастика", "драма", "приключения"],
  };
  it("joins year, runtime and at most two genres", () => {
    expect(cardMeta({ type: "movie", movie }, ru, "ru")).toBe(
      "2021 · 2 ч 35 мин · фантастика, драма",
    );
  });
  it("starts a series with its badge and skips missing parts", () => {
    expect(
      cardMeta(
        { type: "tv", movie: { year: null, runtime: null, genres: [] } },
        en,
        "en",
      ),
    ).toBe("Series");
    expect(
      cardMeta(
        { type: "movie", movie: { year: 1999, runtime: null, genres: [] } },
        en,
        "en",
      ),
    ).toBe("1999");
  });
  it("picks the genres of the interface language from the same card", () => {
    const both = { ...movie, genres: ["Sci-Fi", "Drama"], genres_ru: ["фантастика", "драма"] };
    expect(cardMeta({ type: "movie", movie: both }, ru, "ru")).toBe("2021 · 2 ч 35 мин · фантастика, драма");
    expect(cardMeta({ type: "movie", movie: both }, en, "en")).toBe("2021 · 2 h 35 min · Sci-Fi, Drama");
  });
});

describe("ratings", () => {
  const r = (source: string, scale: "10" | "%" = "10"): FeedRating => ({
    source,
    label: source.toUpperCase(),
    value: 7,
    scale,
    votes: null,
    url: null,
  });
  it("keeps two ratings on the 10-point scale", () => {
    expect(
      cardRatings([r("kinopoisk"), r("imdb"), r("tmdb")]).map((x) => x.source),
    ).toEqual(["kinopoisk", "imdb"]);
    expect(
      cardRatings([r("cinemate", "%"), r("imdb")]).map((x) => x.source),
    ).toEqual(["imdb"]);
  });
  it("shortens Kinopoisk", () => {
    expect(ratingSource(r("kinopoisk"), "ru")).toBe("КП");
    expect(ratingSource(r("kinopoisk"), "en")).toBe("KP");
    expect(ratingSource(r("imdb"), "ru")).toBe("IMDB");
  });
});

describe("cardExplanation", () => {
  const full = {
    ...base,
    liked_by: 12,
    because_of: [{ movie_id: 1, title: "Dune", title_ru: null }],
    because_taste: { kind: "genre", id: "1", name: "drama" },
    twin: { common: 5, of: 9 },
    collection: {
      id: 1,
      name: "S",
      parts: 3,
      unseen: 2,
      mode: "next" as const,
      rated_parts: [1],
    },
  };
  const kind = (
    item: typeof full,
    strategy: "collaborative" | "fallback" = "collaborative",
  ) => cardExplanation(item, strategy, "en", titleOf)?.kind;

  it("follows the priority nextPart → twin → collaborative → taste", () => {
    expect(kind(full)).toBe("nextPart");
    expect(kind({ ...full, collection: null as never })).toBe("twin");
    expect(
      kind({ ...full, collection: null as never, twin: null as never }),
    ).toBe("collaborative");
    expect(
      kind({
        ...full,
        collection: null as never,
        twin: null as never,
        liked_by: 0,
      }),
    ).toBe("taste");
  });
  it("gives one explanation with an accent part for the collaborative kind", () => {
    const e = cardExplanation(
      { ...base, liked_by: 12, because_of: full.because_of },
      "collaborative",
      "en",
      titleOf,
    );
    expect(e?.lead).toBe("Liked by 12 people with similar taste");
    expect(e?.accent).toBe("12 people");
    expect(e?.detail).toContain("«Dune»");
  });
  it("shows nothing for a fallback feed without a franchise hint, and when there is no data", () => {
    expect(kind(full, "fallback")).toBe("nextPart");
    expect(cardExplanation(base, "fallback", "en", titleOf)).toBeNull();
    expect(cardExplanation(base, "collaborative", "en", titleOf)).toBeNull();
  });
});

describe("reactionRequest", () => {
  it("maps the four reactions to requests", () => {
    expect(reactionRequest("like", 3, "s")).toEqual({
      kind: "rating",
      movieId: 3,
      value: 1,
      sessionId: "s",
    });
    expect(reactionRequest("dislike", 3, "s")).toMatchObject({
      kind: "rating",
      value: -1,
    });
    expect(reactionRequest("watched", 3, "s")).toMatchObject({
      kind: "seen",
      type: "watched",
    });
    expect(reactionRequest("hide", 3, "s")).toMatchObject({
      kind: "seen",
      type: "not_interested",
    });
  });
  it("maps the bookmark to a want request without a rating", () => {
    expect(reactionRequest("want", 3, "s")).toEqual({ kind: "want", movieId: 3, sessionId: "s" });
  });
  it("has a toast for the bookmark and no reaction state for it", () => {
    expect(TOAST_KEY.want).toBe("feed.toastWant");
    expect(ru("feed.toastWant")).toBe("Добавили в «Буду смотреть»");
    expect(activeState("want")).toEqual({ liked: false, disliked: false, watched: false });
  });
  it("marks only the chosen reaction as active", () => {
    expect(activeState("like")).toEqual({
      liked: true,
      disliked: false,
      watched: false,
    });
    expect(activeState("hide")).toEqual({
      liked: false,
      disliked: false,
      watched: false,
    });
    expect(activeState(undefined).liked).toBe(false);
  });
});

describe("restoreItem", () => {
  const c = (id: number) => ({ movie: { id } });
  it("puts a card back at its place, clamped", () => {
    expect(restoreItem([c(1), c(3)], c(2), 1).map((x) => x.movie.id)).toEqual([
      1, 2, 3,
    ]);
    expect(restoreItem([c(1)], c(2), 99).map((x) => x.movie.id)).toEqual([
      1, 2,
    ]);
    expect(restoreItem([c(1)], c(2), -4).map((x) => x.movie.id)).toEqual([
      2, 1,
    ]);
  });
  it("does not duplicate a card that is already there", () => {
    const list = [c(1), c(2)];
    expect(restoreItem(list, c(2), 0)).toBe(list);
  });
});

describe("allExplanations", () => {
  const item = {
    ...base,
    liked_by: 12,
    because_of: [{ movie_id: 1, title: "Dune", title_ru: null }],
    because_taste: { kind: "genre", id: "18", name: "Drama" },
    twin: { common: 5, of: 8 },
  };

  it("lists every explanation in the priority order", () => {
    const kinds = allExplanations(item, "collaborative", "en", titleOf).map((e) => e.kind);
    expect(kinds).toEqual(["twin", "collaborative", "taste"]);
  });

  it("names the taste feature in the interface language from one cached item", () => {
    const cached = { ...item, because_taste: { kind: "genre", id: "18", name: "Drama", name_ru: "драма" } };
    const taste = (lang: "ru" | "en") =>
      JSON.stringify(allExplanations(cached, "collaborative", lang, titleOf).find((e) => e.kind === "taste"));
    expect(taste("ru")).toContain("драма");
    expect(taste("en")).toContain("Drama");
    expect(taste("en")).not.toContain("драма");
  });

  it("agrees with the single card explanation", () => {
    const [first] = allExplanations(item, "collaborative", "en", titleOf);
    expect(cardExplanation(item, "collaborative", "en", titleOf)).toEqual(first);
  });

  it("has only the franchise line in a fallback feed", () => {
    const withNext = {
      ...item,
      collection: { id: 1, name: "X", parts: 3, unseen: 1, mode: "next" as const, rated_parts: [1] },
    };
    expect(allExplanations(withNext, "fallback", "en", titleOf).map((e) => e.kind)).toEqual([
      "nextPart",
    ]);
    expect(allExplanations(item, "fallback", "en", titleOf)).toEqual([]);
  });
});
