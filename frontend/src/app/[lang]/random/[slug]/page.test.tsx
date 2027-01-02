// @vitest-environment jsdom
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CatalogFacets } from "@/lib/catalog";
import type { PublicRandom } from "@/lib/publicRandom";
import { RANDOM_GENRE_H1_RU, randomPagePaths, type RandomPages } from "@/lib/randomPages";

const { fetchRandomPage, fetchRandomPages, fetchCatalogFacets } = vi.hoisted(() => ({
  fetchRandomPage: vi.fn(),
  fetchRandomPages: vi.fn(),
  fetchCatalogFacets: vi.fn(),
}));
vi.mock("@/lib/serverApi", () => ({ fetchRandomPage, fetchRandomPages, fetchCatalogFacets }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

import { LocaleProvider } from "@/lib/LocaleProvider";

import RandomKindPage, { generateMetadata } from "./page";

// The genres of the issue's table by their English names (TMDB ids).
const GENRES: [number, string, string][] = [
  [28, "Action", "боевик"],
  [12, "Adventure", "приключения"],
  [16, "Animation", "мультфильм"],
  [35, "Comedy", "комедия"],
  [80, "Crime", "криминал"],
  [18, "Drama", "драма"],
  [10751, "Family", "семейный"],
  [14, "Fantasy", "фэнтези"],
  [36, "History", "история"],
  [27, "Horror", "ужасы"],
  [9648, "Mystery", "детектив"],
  [10749, "Romance", "мелодрама"],
  [878, "Science Fiction", "фантастика"],
  [53, "Thriller", "триллер"],
  [10752, "War", "военный"],
  [99, "Documentary", "документальный"], // enough films, but not in the table: no page
];

const facets: CatalogFacets = {
  min_indexable: 20,
  type: "movie",
  genres: GENRES.map(([id, name_en, name_ru]) => ({ id, name_en, name_ru, count: 500 })),
  years: [],
  countries: [],
  genre_year: [],
  genre_country: [],
};

const pages: RandomPages = {
  series: 3068,
  genres: GENRES.map(([id, name_en, name_ru]) => ({ id, name_en, name_ru, count: 300 })),
};

function answer(kind: string, total = 244): PublicRandom {
  return {
    total,
    top: Array.from({ length: 12 }, (_, i) => ({
      id: 100 + i,
      type: kind === "series" ? ("tv" as const) : ("movie" as const),
      title: `${kind} top ${i}`,
      title_en: `${kind} top ${i}`,
      original_title: null,
      year: 2000 + i,
    })),
    movie: {
      id: 5,
      type: kind === "series" ? "tv" : "movie",
      title: `The ${kind} pick`,
      original_title: null,
      year: 1995,
      runtime: 100,
      genres: [kind],
      overview: `About the ${kind} pick.`,
      poster_path: "/p.jpg",
      ratings: [],
    },
  };
}

afterEach(() => {
  fetchRandomPage.mockReset();
  fetchRandomPages.mockReset();
  fetchCatalogFacets.mockReset();
});

function setup(result: PublicRandom | "missing" | null = answer("x")) {
  fetchRandomPage.mockResolvedValue(result);
  fetchRandomPages.mockResolvedValue(pages);
  fetchCatalogFacets.mockResolvedValue(facets);
}

async function html(lang: "en" | "ru", slug: string) {
  const page = await RandomKindPage({ params: Promise.resolve({ lang, slug }) });
  return renderToString(<LocaleProvider lang={lang}>{page}</LocaleProvider>);
}

describe("/random/<genre> and /random/series without JavaScript", () => {
  it("a genre page has a film of the genre, 12 films under it and the links", async () => {
    setup(answer("horror", 244));
    const out = await html("en", "horror");
    expect(fetchRandomPage).toHaveBeenCalledWith("en", { type: "movie", genre: 27 });
    expect(out).toMatch(/<h1[^>]*>Random Horror Movie Generator<\/h1>/);
    expect(out).toContain("The horror pick");
    expect(out).toContain('href="/movies/5"');
    expect(out).toContain("244 horror films");
    expect(out.match(/horror top \d+ \(20\d\d\)/g)).toHaveLength(12);
    // the other random pages (not itself), the general one and the catalogue of the genre
    expect(out).toContain('href="/random"');
    expect(out).toContain('href="/random/series"');
    expect(out).toContain('href="/random/comedy"');
    expect(out).not.toContain('href="/random/horror"');
    expect(out).not.toContain("/random/documentary");
    expect(out).toContain('href="/movies/genre/horror"');
    expect(out).not.toContain("noindex");
  });

  it("the series page asks for series and lists series", async () => {
    setup(answer("series", 3068));
    const out = await html("en", "series");
    expect(fetchRandomPage).toHaveBeenCalledWith("en", { type: "tv" });
    expect(out).toMatch(/<h1[^>]*>Random TV Show Generator<\/h1>/);
    expect(out).toContain("The series pick");
    expect(out).toContain("3,068 series");
    expect(out.match(/series top \d+ \(20\d\d\)/g)).toHaveLength(12);
    expect(out).toContain('href="/series"');
    expect(out).toContain('href="/random/horror"');
  });

  it("Russian pages are under /ru with the headings of the issue", async () => {
    setup(answer("series", 3068));
    const out = await html("ru", "series");
    expect(out).toMatch(/<h1[^>]*>Случайный сериал<\/h1>/);
    expect(out).toContain('href="/ru/random/comedy"');
    expect(out).toContain('href="/ru/series"');
    expect(out).toContain("3\u00a0068 сериалов");
    setup(answer("horror", 244));
    const genre = await html("ru", "horror");
    expect(genre).toContain('href="/ru/movies/genre/horror"');
    expect(genre).toContain("фильмов жанра «ужасы»");
  });
});

describe("pages that do not exist", () => {
  it("a genre with too few films (404 of the API) is a 404", async () => {
    setup("missing");
    await expect(html("en", "war")).rejects.toThrow();
  });

  it.each(["nope", "documentary", "Horror", "movie"])(
    "an address that is not a page (%s) is a 404 and asks nothing",
    async (slug) => {
      setup();
      await expect(html("en", slug)).rejects.toThrow();
      expect(fetchRandomPage).not.toHaveBeenCalled();
    },
  );

  it("a genre the catalogue does not know is a 404", async () => {
    setup();
    fetchCatalogFacets.mockResolvedValue({ ...facets, genres: [] });
    await expect(html("en", "horror")).rejects.toThrow();
  });

  it("an API failure is not a 404: the page throws instead of being cached as missing", async () => {
    setup();
    fetchCatalogFacets.mockResolvedValue(null);
    await expect(html("en", "horror")).rejects.toThrow(/not available/);
  });

  it("the sitemap lists only the pages that exist", () => {
    const paths = randomPagePaths({
      series: 10,
      genres: pages.genres.filter((g) => g.name_en === "Horror" || g.name_en === "Documentary"),
    });
    expect(paths).toEqual(["/random/series", "/random/horror"]);
    expect(randomPagePaths({ series: 0, genres: [] })).toEqual([]);
    expect(randomPagePaths(pages)).toHaveLength(16);
  });
});

describe("the head of every page", () => {
  const slugs = ["series", ...Object.keys(RANDOM_GENRE_H1_RU)];

  it.each(["en", "ru"] as const)(
    "%s: title, h1 and description differ between pages",
    async (lang) => {
      setup();
      const titles = new Set<string>();
      const descriptions = new Set<string>();
      const headings = new Set<string>();
      for (const slug of slugs) {
        const meta = await generateMetadata({ params: Promise.resolve({ lang, slug }) });
        titles.add((meta.title as { absolute: string }).absolute);
        descriptions.add(String(meta.description));
        expect(meta.alternates?.canonical).toBe(
          lang === "ru" ? `/ru/random/${slug}` : `/random/${slug}`,
        );
        expect(meta.alternates?.languages).toMatchObject({
          en: `/random/${slug}`,
          ru: `/ru/random/${slug}`,
        });
        expect(meta.robots).toBeUndefined();
        const out = await html(lang, slug);
        headings.add(/<h1[^>]*>(.*?)<\/h1>/.exec(out)?.[1] ?? "");
      }
      expect(titles.size).toBe(16);
      expect(descriptions.size).toBe(16);
      expect(headings.size).toBe(16);
    },
  );

  it("English titles start with the heading of the issue", async () => {
    setup();
    const horror = await generateMetadata({
      params: Promise.resolve({ lang: "en", slug: "horror" }),
    });
    expect((horror.title as { absolute: string }).absolute).toMatch(
      /^Random Horror Movie Generator/,
    );
    const series = await generateMetadata({
      params: Promise.resolve({ lang: "en", slug: "series" }),
    });
    expect((series.title as { absolute: string }).absolute).toMatch(/^Random TV Show Generator/);
  });

  it("the Russian headings are exactly those of the issue", async () => {
    setup();
    const expected: Record<string, string> = {
      series: "Случайный сериал",
      action: "Случайный боевик",
      adventure: "Случайный приключенческий фильм",
      animation: "Случайный мультфильм",
      comedy: "Случайная комедия",
      crime: "Случайный криминальный фильм",
      drama: "Случайная драма",
      family: "Случайный семейный фильм",
      fantasy: "Случайное фэнтези",
      history: "Случайный исторический фильм",
      horror: "Случайный фильм ужасов",
      mystery: "Случайный детектив",
      romance: "Случайная мелодрама",
      "science-fiction": "Случайный фантастический фильм",
      thriller: "Случайный триллер",
      war: "Случайный военный фильм",
    };
    for (const [slug, h1] of Object.entries(expected)) {
      const out = await html("ru", slug);
      expect(out).toMatch(new RegExp(`<h1[^>]*>${h1}</h1>`));
    }
  });

  it("an unknown address has no head", async () => {
    setup();
    expect(
      await generateMetadata({ params: Promise.resolve({ lang: "en", slug: "nope" }) }),
    ).toEqual({});
  });
});
