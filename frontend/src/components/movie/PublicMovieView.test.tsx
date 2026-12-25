import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => (
    <a href={String(props.href)} data-prefetch={String(props.prefetch)}>
      {props.children as never}
    </a>
  ),
}));
vi.mock("@/components/movie/GuestActions", () => ({ GuestActions: () => null }));

import type { PublicMovie } from "@/lib/publicMovie";

import { PublicMovieView } from "./PublicMovieView";

afterEach(() => vi.unstubAllGlobals());

const movie = {
  id: 5,
  public: true,
  lang: "en",
  type: "movie",
  title: "Interstellar",
  second_title: null,
  title_en: "Interstellar",
  original_title: null,
  year: 2014,
  genres: [],
  runtime: null,
  countries: [],
  directors: [{ id: 525, name: "Christopher Nolan" }],
  cast: [
    { id: 10297, name: "Matthew McConaughey", profile_path: "/mm.jpg" },
    { id: 83, name: "Anne Hathaway", profile_path: null },
  ],
  poster_path: null,
  overview: null,
  tagline: null,
  ratings: [],
  cinemate: null,
  imdb_id: null,
  tmdb_url: null,
  wikidata_id: null,
  updated_at: null,
  similar_liked_by: 0,
  similar: [],
} as PublicMovie;

describe("public movie page people", () => {
  it("links cast and director in the HTML, to the final address, with a photo from our domain", () => {
    const html = renderToStaticMarkup(<PublicMovieView movie={movie} lang="ru" />);
    expect(html).toContain('href="/ru/people/525-christopher-nolan"');
    expect(html).toContain('href="/ru/people/10297-matthew-mcconaughey"');
    expect(html).toContain('src="/tmdb/t/p/w185/mm.jpg"');
    expect(html).not.toContain("image.tmdb.org/t/p/w185");
    expect(html).toContain("AH"); // initials for the actor without a photo
  });

  it("rendering the page asks the server for no person page and does not prefetch the links", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const html = renderToStaticMarkup(<PublicMovieView movie={movie} lang="en" />);
    expect(fetchSpy).not.toHaveBeenCalled();
    const peopleLinks = html.match(/<a href="\/people\/[^"]*"[^>]*>/g) ?? [];
    expect(peopleLinks).toHaveLength(3);
    for (const link of peopleLinks) expect(link).toContain('data-prefetch="false"');
  });
});

describe("public movie page franchise and age rating", () => {
  const film = (id: number, year: number | null, current = false) => ({
    id,
    type: "movie" as const,
    title: `Part ${id}`,
    title_en: `Part ${id}`,
    original_title: null,
    year,
    poster_path: "/x.jpg",
    current,
  });

  it("writes the age rating next to year and runtime", () => {
    const html = renderToStaticMarkup(
      <PublicMovieView movie={{ ...movie, runtime: 100, certification: "12+" }} lang="ru" />,
    );
    expect(html).toContain("2014 · 1 ч 40 мин · 12+");
  });

  it("lists the films of the series in the HTML, the current one marked and not linked", () => {
    const franchise = { id: 1, name: "Saga", movies: [film(1, 2001), film(5, 2005, true), film(7, 2009)] };
    const html = renderToStaticMarkup(<PublicMovieView movie={{ ...movie, franchise }} lang="en" />);
    expect(html).toContain("All movies in the series");
    expect(html).toContain('href="/movies/1-part-1"');
    expect(html).toContain('href="/movies/7-part-7"');
    expect(html).not.toContain('href="/movies/5-part-5"');
    expect(html).toContain('aria-current="page"');
    expect(html.indexOf("Part 1 (2001)")).toBeLessThan(html.indexOf("Part 7 (2009)"));
  });

  it("shows no block for a series of one film or none", () => {
    const one = { id: 1, name: "Saga", movies: [film(5, 2005, true)] };
    expect(renderToStaticMarkup(<PublicMovieView movie={{ ...movie, franchise: one }} lang="en" />)).not.toContain(
      "All movies in the series",
    );
    expect(renderToStaticMarkup(<PublicMovieView movie={movie} lang="en" />)).not.toContain(
      "All movies in the series",
    );
  });

  it("marks an English text on the Russian page with lang=en and shows no block when empty", () => {
    const english = {
      ...movie,
      overview: "English text",
      overview_lang: "en",
      tagline: "Tag",
      tagline_lang: "en",
    } as PublicMovie;
    const ru = renderToStaticMarkup(<PublicMovieView movie={english} lang="ru" />);
    expect(ru).toContain('lang="en"');
    expect(ru).toContain("English text");
    const same = renderToStaticMarkup(<PublicMovieView movie={english} lang="en" />);
    expect(same).not.toContain('lang="en"');
    const none = renderToStaticMarkup(<PublicMovieView movie={movie} lang="en" />);
    expect(none).not.toContain("Overview");
  });
});
