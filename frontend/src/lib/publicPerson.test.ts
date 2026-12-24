import { describe, expect, it } from "vitest";

import { decidePersonRedirect } from "./personRedirect";
import {
  pageSlice,
  parsePageParam,
  personDescription,
  personJsonLd,
  personMetadata,
  personPageCount,
  personPath,
  personTitleTag,
  type PublicPerson,
  type PublicPersonMovie,
} from "./publicPerson";

const film = (id: number, like: number | null): PublicPersonMovie => ({
  id,
  type: "movie",
  title: `Film ${id}`,
  title_en: `Film ${id}`,
  original_title: null,
  year: 2000,
  poster_path: "/p.jpg",
  role: null,
  cinemate: like === null ? null : { like_percent: like, ratings_count: 50 },
});

const person = (over: Partial<PublicPerson> = {}): PublicPerson => ({
  id: 31,
  public: true,
  lang: "en",
  name: "Tom Hanks",
  second_name: null,
  profile_path: "/hanks.jpg",
  actor: [film(1, 95.4), film(2, 80), film(3, null), film(4, 99)],
  director: [film(5, 70)],
  ...over,
});

const ruPerson = person({ lang: "ru", name: "Том Хэнкс", second_name: "Tom Hanks" });

describe("person page head", () => {
  it("titles do not decline the name", () => {
    expect(personTitleTag(person(), "en")).toBe("Tom Hanks movies: the best films to watch");
    expect(personTitleTag(ruPerson, "ru")).toBe("Том Хэнкс: лучшие фильмы — что посмотреть");
  });

  it("the address slug is the English name in both languages", () => {
    expect(personPath(31, "Tom Hanks")).toBe("/people/31-tom-hanks");
    const ru = personMetadata(ruPerson, "ru");
    expect(ru.alternates?.canonical).toBe("/ru/people/31-tom-hanks");
    expect(ru.alternates?.languages).toMatchObject({
      en: "/people/31-tom-hanks",
      ru: "/ru/people/31-tom-hanks",
      "x-default": "/people/31-tom-hanks",
    });
  });

  it("canonical and hreflang of the English version", () => {
    const meta = personMetadata(person(), "en");
    expect(meta.alternates?.canonical).toBe("/people/31-tom-hanks");
    expect(meta.alternates?.languages).toMatchObject({
      en: "/people/31-tom-hanks",
      ru: "/ru/people/31-tom-hanks",
    });
    expect(meta.robots).toBeUndefined();
  });

  it("a page outside the open set is noindex, follow", () => {
    expect(personMetadata(person({ public: false }), "en").robots).toEqual({
      index: false,
      follow: true,
    });
  });

  it("the second page has its own canonical and title", () => {
    const meta = personMetadata(person(), "en", 2);
    expect(meta.alternates?.canonical).toBe("/people/31-tom-hanks?page=2");
    expect(String(meta.title)).toContain("Page 2 of 1");
  });

  it("description lists the most liked films with their share", () => {
    expect(personDescription(person(), "en")).toContain(
      "Film 4 (99%), Film 1 (95%), Film 2 (80%)",
    );
    expect(personDescription(ruPerson, "ru")).toContain("Film 4 (99 %)");
    expect(personDescription(person({ actor: [film(1, null)], director: [] }), "en")).toContain(
      "Tom Hanks",
    );
  });

  it("JSON-LD holds only what the page shows", () => {
    const ld = personJsonLd(ruPerson, "ru", "https://cinemate.test");
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "Person",
      name: "Том Хэнкс",
      alternateName: "Tom Hanks",
      url: "https://cinemate.test/ru/people/31-tom-hanks",
      image: "https://image.tmdb.org/t/p/w500/hanks.jpg",
    });
    expect(personJsonLd(person({ profile_path: null }), "en", "https://x.test")).not.toHaveProperty(
      "image",
    );
  });
});

describe("pages of the lists", () => {
  it("counts pages by the longest list and slices by 60", () => {
    const many = Array.from({ length: 130 }, (_, i) => film(i + 1, 50));
    expect(personPageCount(person({ actor: many }))).toBe(3);
    expect(personPageCount(person({ actor: many.slice(0, 60) }))).toBe(1);
    expect(personPageCount(person({ actor: [], director: [] }))).toBe(1);
    expect(pageSlice(many, 3)).toHaveLength(10);
    expect(pageSlice(many, 2)[0].id).toBe(61);
  });

  it("?page= accepts only whole numbers from 1", () => {
    expect(parsePageParam(undefined)).toBe(1);
    expect(parsePageParam("2")).toBe(2);
    for (const bad of ["0", "-1", "1.5", "abc", "01", ["1", "2"]]) {
      expect(parsePageParam(bad)).toBeNull();
    }
  });
});

describe("address redirect", () => {
  const lookup = async (id: number) => (id === 31 ? "Tom Hanks" : null);

  it("301 target for a missing or wrong name, same language", async () => {
    expect(await decidePersonRedirect("/people/31", lookup)).toBe("/people/31-tom-hanks");
    expect(await decidePersonRedirect("/ru/people/31-wrong", lookup)).toBe(
      "/ru/people/31-tom-hanks",
    );
  });

  it("leaves right addresses, unknown ids, failures and other pages alone", async () => {
    expect(await decidePersonRedirect("/people/31-tom-hanks", lookup)).toBeNull();
    expect(await decidePersonRedirect("/people/99", lookup)).toBeNull();
    expect(await decidePersonRedirect("/people/1e3", lookup)).toBeNull();
    expect(await decidePersonRedirect("/movies/31", lookup)).toBeNull();
    expect(
      await decidePersonRedirect("/people/31", async () => {
        throw new Error("down");
      }),
    ).toBeNull();
  });
});
