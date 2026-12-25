import { describe, expect, it } from "vitest";

import {
  isoDuration,
  jsonLdScript,
  movieDescription,
  movieJsonLd,
  movieMetadata,
  movieTitleTag,
  type PublicMovie,
} from "./publicMovie";

const MOVIE: PublicMovie = {
  id: 7,
  public: true,
  lang: "en",
  type: "movie",
  title: "Interstellar",
  second_title: null,
  title_en: "Interstellar",
  original_title: "Interstellar",
  year: 2014,
  genres: ["Sci-Fi", "Drama"],
  runtime: 169,
  countries: ["US"],
  directors: [{ id: 1, name: "Christopher Nolan" }],
  cast: [{ id: 2, name: "Matthew McConaughey" }],
  poster_path: "/p.jpg",
  overview: "A team of explorers travels through a wormhole.",
  tagline: null,
  ratings: [
    { source: "imdb", label: "IMDb", value: 8.7, scale: "10", votes: 2000000, url: null },
    { source: "tmdb", label: "TMDB", value: 8.4, scale: "10", votes: 30000, url: null },
    { source: "cinemate", label: "CineMate", value: 91, scale: "%", votes: 40, url: null },
  ],
  cinemate: { like_percent: 91, ratings_count: 40 },
  imdb_id: "tt0816692",
  tmdb_url: "https://www.themoviedb.org/movie/157336",
  wikidata_id: "Q13417189",
  updated_at: null,
  similar_liked_by: 40,
  similar: Array.from({ length: 25 }, (_, i) => ({
    movie_id: 100 + i,
    title: `Similar ${i}`,
    title_ru: null,
    year: 2000,
    poster_path: null,
    percent: 50,
    viewers: 9,
  })),
};

const RU: PublicMovie = { ...MOVIE, lang: "ru", title: "Интерстеллар", second_title: "Interstellar" };
/** «Интерстеллар» transliterates to its English title; this one does not (`forrest-gamp`). */
const RU_GUMP: PublicMovie = {
  ...RU,
  title: "Форрест Гамп",
  title_en: "Forrest Gump",
  original_title: "Forrest Gump",
};

describe("title and description with where to watch", () => {
  it("English with US services: «where to watch» in the title and the description", () => {
    expect(movieTitleTag(MOVIE, "en", true)).toBe(
      "Interstellar (2014) — where to watch, rating and similar movies",
    );
    expect(movieDescription(MOVIE, "en", true)).toBe(
      `Where to watch · ${movieDescription(MOVIE, "en")}`,
    );
    expect(movieMetadata(MOVIE, "en", true).title).toContain("where to watch");
  });

  it("without services they stay as before", () => {
    expect(movieTitleTag(MOVIE, "en", false)).toBe(movieTitleTag(MOVIE, "en"));
    expect(movieDescription(MOVIE, "en", false)).toBe(movieDescription(MOVIE, "en"));
    expect(movieMetadata(MOVIE, "en").title).not.toContain("where to watch");
  });

  it("the Russian page is not changed even when services are passed", () => {
    expect(movieTitleTag(RU, "ru", true)).toBe("Интерстеллар (2014) — рейтинг и похожие фильмы");
    expect(movieDescription(RU, "ru", true)).toBe(movieDescription(RU, "ru"));
  });
});

describe("title and description", () => {
  it("title has the year and the promise", () => {
    expect(movieTitleTag(MOVIE, "en")).toBe("Interstellar (2014) — rating and similar movies");
    expect(movieTitleTag(RU, "ru")).toBe("Интерстеллар (2014) — рейтинг и похожие фильмы");
    expect(movieTitleTag({ ...MOVIE, year: null }, "en")).toBe(
      "Interstellar — rating and similar movies",
    );
  });

  it("description holds the numbers in the language's format", () => {
    expect(movieDescription(MOVIE, "en")).toBe(
      "8.7 on IMDb · liked by 91% of CineMate viewers · 25 similar movies",
    );
    expect(movieDescription(RU, "ru")).toBe(
      "8,7 на IMDb · понравился 91 % зрителей CineMate · 25 похожих фильмов",
    );
  });

  it("uses the right Russian plural and skips what is missing", () => {
    const some = (n: number) => ({ ...RU, ratings: [], cinemate: null, similar: MOVIE.similar.slice(0, n) });
    expect(movieDescription(some(1), "ru")).toBe("1 похожий фильм");
    expect(movieDescription(some(3), "ru")).toBe("3 похожих фильма");
    expect(movieDescription(some(11), "ru")).toBe("11 похожих фильмов");
    expect(movieDescription(some(21), "ru")).toBe("21 похожий фильм");
  });

  it("falls back to the overview when there are no numbers", () => {
    const bare = { ...MOVIE, ratings: [], cinemate: null, similar: [] };
    expect(movieDescription(bare, "en")).toBe(MOVIE.overview);
  });
});

describe("metadata", () => {
  it("canonical points at its own language address, with hreflang for both", () => {
    const en = movieMetadata(MOVIE, "en");
    expect(en.alternates?.canonical).toBe("/movies/7-interstellar");
    expect(en.alternates?.languages).toMatchObject({
      en: "/movies/7-interstellar",
      ru: "/ru/movies/7-interstellar",
      "x-default": "/movies/7-interstellar",
    });
    expect(movieMetadata(RU, "ru").alternates?.canonical).toBe("/ru/movies/7-interstellar");
    expect(en.robots).toBeUndefined();
  });

  it("the Russian page is announced at the address with the English title", () => {
    const head = movieMetadata(RU_GUMP, "ru");
    expect(head.alternates?.canonical).toBe("/ru/movies/7-forrest-gump");
    expect(head.alternates?.languages).toMatchObject({
      en: "/movies/7-forrest-gump",
      ru: "/ru/movies/7-forrest-gump",
    });
    expect(head.openGraph?.url).toBe("/ru/movies/7-forrest-gump");
  });

  it("a movie outside the public set is noindex", () => {
    expect(movieMetadata({ ...MOVIE, public: false }, "en").robots).toEqual({
      index: false,
      follow: true,
    });
  });
});

describe("JSON-LD", () => {
  const ld = movieJsonLd(MOVIE, "en", "https://site.test");

  it("names the Russian page by the address with the English title", () => {
    expect(movieJsonLd(RU_GUMP, "ru", "https://site.test")).toMatchObject({
      name: "Форрест Гамп",
      url: "https://site.test/ru/movies/7-forrest-gump",
    });
  });

  it("describes the movie", () => {
    expect(ld).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Movie",
      name: "Interstellar",
      image: "https://image.tmdb.org/t/p/w500/p.jpg",
      datePublished: "2014",
      duration: "PT2H49M",
      genre: ["Sci-Fi", "Drama"],
      director: [{ "@type": "Person", name: "Christopher Nolan" }],
      actor: [{ "@type": "Person", name: "Matthew McConaughey" }],
      url: "https://site.test/movies/7-interstellar",
      sameAs: [
        "https://www.imdb.com/title/tt0816692/",
        "https://www.themoviedb.org/movie/157336",
        "https://www.wikidata.org/wiki/Q13417189",
      ],
    });
  });

  it("aggregateRating is only our own: share of likes out of 100", () => {
    expect(ld.aggregateRating).toEqual({
      "@type": "AggregateRating",
      ratingValue: 91,
      bestRating: 100,
      worstRating: 0,
      ratingCount: 40,
    });
    // the other sources' values appear nowhere in the markup
    const text = JSON.stringify(ld);
    for (const foreign of ["8.7", "8.4", "2000000", "30000"]) expect(text).not.toContain(foreign);
  });

  it("contentRating and isPartOf only when the data is there", () => {
    const bare = movieJsonLd(MOVIE, "en", "https://site.test");
    expect(bare.contentRating).toBeUndefined();
    expect(bare.isPartOf).toBeUndefined();
    const film = (id: number) => ({
      id, type: "movie" as const, title: "T", title_en: "T", original_title: null,
      year: 2000, poster_path: null, current: id === 1,
    });
    const ld = movieJsonLd(
      { ...MOVIE, certification: "PG-13", franchise: { id: 3, name: "Saga", movies: [film(1), film(2)] } },
      "en",
      "https://site.test",
    );
    expect(ld.contentRating).toBe("PG-13");
    expect(ld.isPartOf).toEqual({ "@type": "MovieSeries", name: "Saga" });
  });

  it("no aggregateRating below 10 ratings or without our rating", () => {
    const few = { ...MOVIE, cinemate: { like_percent: 100, ratings_count: 9 } };
    expect(movieJsonLd(few, "en", "https://site.test").aggregateRating).toBeUndefined();
    expect(
      movieJsonLd({ ...MOVIE, cinemate: null }, "en", "https://site.test").aggregateRating,
    ).toBeUndefined();
  });

  it("omits empty fields and escapes `<` in the script", () => {
    const bare = movieJsonLd(
      { ...MOVIE, imdb_id: null, tmdb_url: null, wikidata_id: null, overview: "</script><b>" },
      "en",
      "https://site.test",
    );
    expect(bare.sameAs).toBeUndefined();
    expect(jsonLdScript(bare)).not.toContain("</script>");
    expect(JSON.parse(jsonLdScript(bare)).description).toBe("</script><b>");
  });

  it("isoDuration", () => {
    expect(isoDuration(45)).toBe("PT45M");
    expect(isoDuration(120)).toBe("PT2H");
    expect(isoDuration(169)).toBe("PT2H49M");
  });
});
