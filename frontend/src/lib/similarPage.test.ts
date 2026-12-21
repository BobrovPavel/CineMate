import { describe, expect, it } from "vitest";

import {
  similarBreadcrumbJsonLd,
  similarCanonicalRedirect,
  similarDescription,
  similarHeading,
  similarItemListJsonLd,
  similarMetadata,
  similarPath,
  type PublicSimilarPage,
} from "./similarPage";

const item = (id: number, title: string) => ({
  id,
  type: "movie" as const,
  title,
  title_en: title,
  original_title: null,
  year: 2010,
  poster_path: "/p.jpg",
  percent: 78,
  viewers: 40,
  ratings: [],
  similar_page: false,
});

const page = (lang: "en" | "ru" = "en"): PublicSimilarPage => ({
  id: 157336,
  lang,
  type: "movie",
  title: lang === "ru" ? "Интерстеллар" : "Interstellar",
  title_en: "Interstellar",
  original_title: "Interstellar",
  year: 2014,
  liked_by: 51,
  items: [item(27205, "Inception"), item(155, "The Dark Knight")],
});

describe("similar page", () => {
  it("path is the movie address plus /similar", () => {
    expect(similarPath(157336, { title: "Interstellar" })).toBe("/movies/157336-interstellar/similar");
  });

  it("h1 for each language", () => {
    expect(similarHeading("Interstellar", "en")).toBe("Movies like Interstellar");
    expect(similarHeading("Интерстеллар", "ru")).toBe("Фильмы, похожие на «Интерстеллар»");
  });

  it("metadata: title, description, canonical and hreflang", () => {
    const en = similarMetadata(page("en"), "en");
    expect(en.title).toBe("Movies like Interstellar (2014)");
    expect(en.description).toContain("Interstellar");
    expect(en.alternates?.canonical).toBe("/movies/157336-interstellar/similar");
    expect(en.alternates?.languages).toEqual({
      en: "/movies/157336-interstellar/similar",
      ru: "/ru/movies/157336-interstellar/similar",
      "x-default": "/movies/157336-interstellar/similar",
    });
    expect(en.robots).toBeUndefined();
    const ru = similarMetadata(page("ru"), "ru");
    expect(ru.title).toBe("Фильмы, похожие на «Интерстеллар» (2014)");
    expect(ru.alternates?.canonical).toBe("/ru/movies/157336-interstellar/similar");
    expect(similarDescription(page("ru"), "ru")).toContain("Интерстеллар");
  });

  it("ItemList lists the movie addresses in order", () => {
    const ld = similarItemListJsonLd(page(), "ru", "https://cinemate.example") as {
      "@type": string;
      numberOfItems: number;
      itemListElement: { position: number; url: string }[];
    };
    expect(ld["@type"]).toBe("ItemList");
    expect(ld.numberOfItems).toBe(2);
    expect(ld.itemListElement.map((e) => [e.position, e.url])).toEqual([
      [1, "https://cinemate.example/ru/movies/27205-inception"],
      [2, "https://cinemate.example/ru/movies/155-the-dark-knight"],
    ]);
  });

  it("BreadcrumbList: home, the movie, the similar page", () => {
    const ld = similarBreadcrumbJsonLd(page(), "en", "https://cinemate.example", {
      home: "CineMate",
      similar: "Similar movies",
    }) as { "@type": string; itemListElement: { name: string; item: string }[] };
    expect(ld["@type"]).toBe("BreadcrumbList");
    expect(ld.itemListElement.map((e) => [e.name, e.item])).toEqual([
      ["CineMate", "https://cinemate.example/"],
      ["Interstellar (2014)", "https://cinemate.example/movies/157336-interstellar"],
      ["Similar movies", "https://cinemate.example/movies/157336-interstellar/similar"],
    ]);
  });

  it("a wrong slug is redirected to the canonical address of the same language", () => {
    expect(similarCanonicalRedirect("ru", "157336-x", 157336, page())).toBe(
      "/ru/movies/157336-interstellar/similar",
    );
    expect(similarCanonicalRedirect("en", "157336-interstellar", 157336, page())).toBeNull();
  });
});
