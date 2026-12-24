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
