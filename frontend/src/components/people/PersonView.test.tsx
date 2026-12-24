import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => (
    <a href={String(props.href)} rel={props.rel as string | undefined}>
      {props.children as never}
    </a>
  ),
}));

import type { PublicPerson } from "@/lib/publicPerson";

import { PersonView } from "./PersonView";

const film = (id: number, title: string, like: number | null) => ({
  id,
  type: "movie" as const,
  title,
  title_en: title,
  original_title: null,
  year: 1994,
  poster_path: "/p.jpg",
  role: id === 1 ? "Forrest" : null,
  cinemate: like === null ? null : { like_percent: like, ratings_count: 50 },
});

const person: PublicPerson = {
  id: 31,
  public: true,
  lang: "en",
  name: "Tom Hanks",
  second_name: null,
  profile_path: "/hanks.jpg",
  actor: [film(1, "Forrest Gump", 95.4)],
  director: [film(2, "That Thing You Do!", null)],
};

describe("PersonView", () => {
  it("the HTML has the name, the films, links to them, the percent and the onboarding call", () => {
    const html = renderToStaticMarkup(
      <PersonView person={person} lang="en" origin="https://cinemate.test" />,
    );
    expect(html).toContain("<h1");
    expect(html).toContain("Tom Hanks");
    expect(html).toContain('href="/movies/1-forrest-gump"');
    expect(html).toContain("Forrest Gump (1994)");
    expect(html).toContain("liked by 95% of viewers");
    expect(html).toContain("as Forrest");
    expect(html).toContain("Director");
    expect(html).toContain('href="/movies/2-that-thing-you-do"');
    expect(html).toContain('href="/onboarding"');
    expect(html).toContain("application/ld+json");
    expect(html).not.toContain("page=");
  });

  it("the Russian version links under /ru", () => {
    const html = renderToStaticMarkup(
      <PersonView
        person={{ ...person, lang: "ru", name: "Том Хэнкс", second_name: "Tom Hanks" }}
        lang="ru"
        origin="https://cinemate.test"
      />,
    );
    expect(html).toContain("Том Хэнкс");
    expect(html).toContain('href="/ru/movies/1-forrest-gump"');
    expect(html).toContain('href="/ru/onboarding"');
    expect(html).toContain("понравился 95 % зрителей");
  });

  it("a long filmography gets links to the other pages", () => {
    const many = Array.from({ length: 70 }, (_, i) => film(i + 10, `Film ${i}`, null));
    const html = renderToStaticMarkup(
      <PersonView person={{ ...person, actor: many }} lang="en" origin="https://x.test" page={2} />,
    );
    expect(html).toContain("Page 2 of 2");
    expect(html).toContain('href="/people/31-tom-hanks"');
    expect(html).toContain('rel="prev"');
    expect(html).toContain("Film 69");
    expect(html).not.toContain("Film 0<");
  });
});
