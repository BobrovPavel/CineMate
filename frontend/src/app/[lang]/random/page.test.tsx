// @vitest-environment jsdom
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CatalogFacets } from "@/lib/catalog";
import type { PublicRandom } from "@/lib/publicRandom";

const { fetchPublicRandom, fetchCatalogFacets, fetchRandomPages } = vi.hoisted(() => ({
  fetchPublicRandom: vi.fn(),
  fetchCatalogFacets: vi.fn(),
  fetchRandomPages: vi.fn(),
}));
vi.mock("@/lib/serverApi", () => ({ fetchPublicRandom, fetchCatalogFacets, fetchRandomPages }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

import { LocaleProvider } from "@/lib/LocaleProvider";
import { buildRobotsTxt } from "@/lib/seo";

import RandomPage, { generateMetadata } from "./page";

const facets: CatalogFacets = {
  min_indexable: 20,
  type: "movie",
  genres: [{ id: 35, name_en: "Comedy", name_ru: "комедия", count: 10 }],
  years: [],
  countries: [],
  genre_year: [],
  genre_country: [],
};

const top = Array.from({ length: 12 }, (_, i) => ({
  id: 100 + i,
  type: "movie" as const,
  title: `Top ${i}`,
  title_en: `Top ${i}`,
  original_title: null,
  year: 2000 + i,
}));

const data: PublicRandom = {
  total: 7600,
  top,
  movie: {
    id: 5,
    type: "movie",
    title: "Heat",
    original_title: null,
    year: 1995,
    runtime: 170,
    genres: ["Crime"],
    overview: "A crew of thieves.",
    poster_path: "/p.jpg",
    ratings: [],
  },
};

afterEach(() => {
  fetchPublicRandom.mockReset();
  fetchCatalogFacets.mockReset();
  fetchRandomPages.mockReset();
});

async function html(lang: "en" | "ru", answer: PublicRandom | null = data) {
  fetchPublicRandom.mockResolvedValue(answer);
  fetchCatalogFacets.mockResolvedValue(facets);
  fetchRandomPages.mockResolvedValue({
    series: 3068,
    genres: [
      { id: 27, name_en: "Horror", name_ru: "ужасы", count: 300 },
      { id: 99, name_en: "Documentary", name_ru: "документальный", count: 300 },
    ],
  });
  const page = await RandomPage({ params: Promise.resolve({ lang }) });
  return renderToString(<LocaleProvider lang={lang}>{page}</LocaleProvider>);
}

describe("/random without JavaScript", () => {
  it.each([
    ["en", "Random movie generator", "/movies/5", "/onboarding", "from 7,600 films"],
    ["ru", "Случайный фильм", "/ru/movies/5", "/ru/onboarding", "7\u00a0600 фильмов"],
  ] as const)("%s: h1, the movie with a link, 12 films, the way to onboarding", async (lang, h1, href, onboarding, n) => {
    const out = await html(lang);
    expect(out).toMatch(new RegExp(`<h1[^>]*>${h1}</h1>`));
    expect(out).toContain(n);
    expect(out).toContain("Heat");
    expect(out).toContain(`href="${href}"`);
    expect(out).toContain("A crew of thieves.");
    expect(out.match(/Top \d+ \(20\d\d\)/g)).toHaveLength(12);
    expect(out).toContain(`href="${onboarding}"`);
    expect(out).not.toContain("noindex");
  });

  it("links to the series and genre pages that exist, in the page language", async () => {
    const en = await html("en");
    expect(en).toContain('href="/random/series"');
    expect(en).toContain(">Random TV Show Generator<");
    expect(en).toContain('href="/random/horror"');
    expect(en).toContain(">Random Horror Movie Generator<");
    expect(en).not.toContain("/random/documentary"); // no text for it, so no page
    const ru = await html("ru");
    expect(ru).toContain('href="/ru/random/horror"');
    expect(ru).toContain(">Случайный фильм ужасов<");
  });

  it("the answer of the API is the number in the sub-heading, not a fixed one", async () => {
    const out = await html("en", { ...data, total: 4321 });
    expect(out).toContain("4,321");
    expect(out).not.toContain("7,600");
  });

  it("an unavailable API still gives the page with its text and the retry button", async () => {
    const out = await html("en", null);
    expect(out).toContain("Random movie generator");
    expect(out).toContain("Could not pick a movie");
    expect(out).toContain("Retry");
  });
});

describe("/random in search engines", () => {
  it("has the texts of the issue, the canonical address and both versions, and no noindex", async () => {
    const en = await generateMetadata({ params: Promise.resolve({ lang: "en" }) });
    expect(en.title).toEqual({ absolute: "Random Movie Generator: Find Something Good to Watch" });
    expect(en.description).toContain("Press the button");
    expect(en.robots).toBeUndefined();
    expect(en.alternates?.canonical).toBe("/random");
    expect(en.alternates?.languages).toMatchObject({ en: "/random", ru: "/ru/random" });
    const ru = await generateMetadata({ params: Promise.resolve({ lang: "ru" }) });
    expect(ru.title).toEqual({ absolute: "Случайный фильм: рандомайзер фильмов и сериалов" });
    expect(ru.alternates?.canonical).toBe("/ru/random");
  });

  it("is not closed in robots.txt", () => {
    expect(buildRobotsTxt("https://x.test")).not.toMatch(/Disallow: .*\/random/);
  });
});
