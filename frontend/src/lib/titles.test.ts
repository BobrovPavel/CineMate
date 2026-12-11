import { describe, expect, it } from "vitest";

import { displayGenres, displayName, displayTitle } from "./titles";

const movie = { title: "Home Alone", title_ru: "Один дома" };

describe("displayTitle", () => {
  it("ru: русское название, оригинал ниже", () => {
    expect(displayTitle(movie, "ru")).toEqual({ primary: "Один дома", secondary: "Home Alone" });
  });

  it("ru-RU и регистр не важны", () => {
    expect(displayTitle(movie, "ru-RU").primary).toBe("Один дома");
    expect(displayTitle(movie, "RU").primary).toBe("Один дома");
  });

  it("en-US: только оригинал", () => {
    expect(displayTitle(movie, "en-US")).toEqual({ primary: "Home Alone", secondary: null });
  });

  it("нет title_ru: только оригинал", () => {
    expect(displayTitle({ title: "Alien", title_ru: null }, "ru")).toEqual({
      primary: "Alien",
      secondary: null,
    });
    expect(displayTitle({ title: "Alien", title_ru: "" }, "ru").secondary).toBeNull();
  });

  it("названия совпадают: без secondary", () => {
    expect(displayTitle({ title: "Аватар", title_ru: "Аватар" }, "ru")).toEqual({
      primary: "Аватар",
      secondary: null,
    });
  });
});

describe("displayGenres", () => {
  const genres = { genres: ["Drama", "History"], genres_ru: ["драма", "история"] };

  it("ru: русские жанры, en: английские — из одного и того же ответа", () => {
    expect(displayGenres(genres, "ru")).toEqual(["драма", "история"]);
    expect(displayGenres(genres, "ru-RU")).toEqual(["драма", "история"]);
    expect(displayGenres(genres, "en")).toEqual(["Drama", "History"]);
  });

  it("кэш без genres_ru или с пустым списком: английские", () => {
    expect(displayGenres({ genres: ["Drama"] }, "ru")).toEqual(["Drama"]);
    expect(displayGenres({ genres: ["Drama"], genres_ru: [] }, "ru")).toEqual(["Drama"]);
  });
});

describe("displayName", () => {
  it("название категории на языке интерфейса", () => {
    const category = { name: "Action", name_ru: "боевик" };
    expect(displayName(category, "ru")).toBe("боевик");
    expect(displayName(category, "en")).toBe("Action");
    expect(displayName({ name: "Marvel" }, "ru")).toBe("Marvel");
  });
});
