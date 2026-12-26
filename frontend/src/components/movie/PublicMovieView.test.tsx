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

import { LocaleProvider } from "@/lib/LocaleProvider";
import type { PublicMovie } from "@/lib/publicMovie";
import type { WatchData } from "@/lib/watch";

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

  it("frames only the poster of the current film, with room for the frame inside the row", () => {
    const franchise = {
      id: 1,
      name: "Saga",
      movies: [film(1, 2001, true), { ...film(5, 2005), poster_path: null }, film(7, 2009)],
    };
    const html = renderToStaticMarkup(<PublicMovieView movie={{ ...movie, franchise }} lang="en" />);
    const current = html.slice(html.indexOf('aria-current="page"'));
    const wrapper = current.slice(0, current.indexOf(">"));
    expect(wrapper).not.toMatch(/outline|ring/);
    expect(current.match(/<img[^>]*outline-offset-2[^>]*>/)).not.toBeNull();
    expect((html.match(/outline-offset-2/g) ?? []).length).toBe(1);
    expect(html).not.toContain("ring-2");
    const textSpans = current.match(/<span[^>]*>[^<]*<\/span>/g) ?? [];
    expect(textSpans.length).toBeGreaterThan(0);
    for (const span of textSpans) expect(span).not.toContain("outline");
    const row = html.match(/<ul class="([^"]*overflow-x-auto[^"]*)"/)?.[1] ?? "";
    for (const c of ["pt-1", "px-4", "md:px-1", "md:-mx-1"]) expect(row.split(" ")).toContain(c);
  });

  it("frames a current film without a poster too", () => {
    const franchise = {
      id: 1,
      name: "Saga",
      movies: [{ ...film(1, 2001, true), poster_path: null }, film(7, 2009)],
    };
    const html = renderToStaticMarkup(<PublicMovieView movie={{ ...movie, franchise }} lang="en" />);
    expect(html).toMatch(/<div class="[^"]*bg-surface-3[^"]*outline-offset-2/);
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

describe("public movie page block order and long lists", () => {
  const similar = Array.from({ length: 20 }, (_, i) => ({
    movie_id: 100 + i,
    title: `Similar ${i}`,
    title_ru: null,
    poster_path: null,
    year: 2000,
    percent: 50,
  }));
  const long = "A long overview. ".repeat(40);
  const franchise = {
    id: 1,
    name: "Saga",
    movies: [1, 5, 7].map((id) => ({
      id,
      type: "movie" as const,
      title: `Part ${id}`,
      title_en: `Part ${id}`,
      original_title: null,
      year: 2000 + id,
      poster_path: "/x.jpg",
      current: id === 5,
    })),
  };
  const full = {
    ...movie,
    overview: long,
    overview_lang: "en",
    similar,
    franchise,
    keywords: [{ id: 1, name: "space" }],
    countries: ["US"],
  } as never;

  it("orders description, series, similar, cast, facts and keywords", () => {
    const html = renderToStaticMarkup(<PublicMovieView movie={full} lang="en" />);
    const order = ["Overview", "Part 1", "Similar 0", "Matthew McConaughey", "Country"].map((s) =>
      html.indexOf(s),
    );
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain(long.trim());
  });

  it("keeps links to all similar movies in the HTML, hiding only those after the eighth", () => {
    const html = renderToStaticMarkup(<PublicMovieView movie={full} lang="en" />);
    for (let i = 0; i < 20; i++) expect(html).toContain(`Similar ${i}`);
    expect(html.match(/<li class="hidden">/g)).toHaveLength(12);
    expect(html).toContain("Show all 20");
    expect(html).toContain("line-clamp-4");
  });

  it("shows no «Show all» button and no overview block when there is nothing to show", () => {
    const html = renderToStaticMarkup(
      <PublicMovieView movie={{ ...movie, similar: similar.slice(0, 5) } as never} lang="en" />,
    );
    expect(html).not.toContain("Show all");
    expect(html).not.toContain("Overview");
    expect(html).not.toContain("line-clamp");
  });
});

describe("where to watch on the open page", () => {
  const watch: WatchData = {
    country: "US",
    source: "JustWatch",
    link: "https://www.themoviedb.org/movie/5/watch?locale=US",
    checked_at: "2026-12-01T00:00:00Z",
    subscription: [{ id: 8, name: "Netflix", logo_path: "/n.png" }],
    free: [],
    ads: [],
    rent: [{ id: 2, name: "Apple TV", logo_path: null }],
    buy: [],
  };
  const render = (lang: "en" | "ru", w: WatchData | null | undefined) =>
    renderToStaticMarkup(
      <LocaleProvider lang={lang}>
        <PublicMovieView movie={movie} lang={lang} watch={w} />
      </LocaleProvider>,
    );

  it("US services and «Data by JustWatch» are in the HTML without JavaScript", () => {
    const html = render("en", watch);
    expect(html).toContain("Where to watch");
    expect(html).toContain("Netflix");
    expect(html).toContain("Apple TV");
    expect(html).toContain("Data by JustWatch");
    expect(html).toContain("United States");
    expect(html).toContain('src="/tmdb/t/p/w92/n.png"'); // logos through our domain
    expect(html).toContain('alt="Netflix"');
  });

  it("the block is one link to TMDB in a new tab", () => {
    const html = render("en", watch);
    expect(html).toContain('href="https://www.themoviedb.org/movie/5/watch?locale=US"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener nofollow"');
    expect(html).toContain("Stream");
    expect(html).toContain("Rent");
  });

  it("the country selector is a labelled select", () => {
    const html = render("en", watch);
    expect(html).toContain("<select");
    expect(html).toContain("Country");
  });

  it("a movie that is nowhere to stream says so for the country", () => {
    const html = render("en", { ...watch, subscription: [], rent: [] });
    expect(html).toContain("Not available to stream in United States");
    expect(html).toContain("<select");
    expect(html).toContain("Data by JustWatch");
  });

  it("without data (or never checked) there is no block", () => {
    expect(render("en", { ...watch, link: null })).not.toContain("Where to watch");
    expect(render("en", { ...watch, checked_at: null })).not.toContain("Where to watch");
  });

  it("the Russian page has no block", () => {
    const html = render("ru", watch);
    expect(html).not.toContain("Netflix");
    expect(html).not.toContain("JustWatch");
  });

  it("the block comes right after the overview", () => {
    const html = renderToStaticMarkup(
      <LocaleProvider lang="en">
        <PublicMovieView movie={{ ...movie, overview: "Space." }} lang="en" watch={watch} />
      </LocaleProvider>,
    );
    expect(html.indexOf("Overview")).toBeLessThan(html.indexOf("Where to watch"));
    expect(html.indexOf("Where to watch")).toBeLessThan(html.indexOf("Matthew McConaughey"));
  });
});
