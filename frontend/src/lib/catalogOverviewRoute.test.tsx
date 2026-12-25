import { afterEach, describe, expect, it, vi } from "vitest";

import type { CatalogFacets } from "@/lib/catalog";

const { fetchCatalogFacets, fetchCatalogPage, fetchCatalogOverview, fetchShowcaseOnServer } =
  vi.hoisted(() => ({
    fetchCatalogFacets: vi.fn(),
    fetchCatalogPage: vi.fn(),
    fetchCatalogOverview: vi.fn(),
    fetchShowcaseOnServer: vi.fn(),
  }));
vi.mock("@/lib/serverApi", () => ({
  fetchCatalogFacets,
  fetchCatalogPage,
  fetchCatalogOverview,
  fetchShowcaseOnServer,
}));
vi.mock("@/components/catalog/CatalogOverviewView", () => ({ CatalogOverviewView: () => null }));
vi.mock("@/components/catalog/CatalogView", () => ({ CatalogView: () => null }));

import { CatalogOverviewView as Overview } from "@/components/catalog/CatalogOverviewView";
import { CatalogView as List } from "@/components/catalog/CatalogView";
import { CatalogRoute, catalogGenerateMetadata } from "@/lib/catalogRoute";
import { buildBaseMetadata } from "@/lib/siteMetadata";

const base = {
  min_indexable: 20,
  genre_year: [],
  genre_country: [
    [9648, "HK", 25],
    [9648, "MO", 22],
    [9648, "PS", 21],
  ] as [number, string, number][],
};
const facets = (type: "movie" | "tv"): CatalogFacets => ({
  ...base,
  type,
  genres: [{ id: 9648, name_en: "Mystery", name_ru: "детектив", count: 90 }],
  years: [[2023, 90]],
  countries: [
    ["US", 90],
    ["HK", 40],
    ["MO", 30],
    ["PS", 25],
  ],
});
const data = { total: 50, page: 1, pages: 3, page_size: 24, items: [], highlights: [] };
const overview = { lang: "en", type: "movie", shelves: [], genres: [] };
const showcase = { posters: [], ratings_count: 5000, movies_count: 636_908 };

afterEach(() => {
  for (const mock of [fetchCatalogFacets, fetchCatalogPage, fetchCatalogOverview])
    mock.mockReset();
  fetchShowcaseOnServer.mockReset();
});

function setup() {
  fetchCatalogFacets.mockImplementation(async (type: "movie" | "tv") => facets(type));
  fetchCatalogPage.mockResolvedValue({ status: "ok", data });
  fetchCatalogOverview.mockResolvedValue(overview);
  fetchShowcaseOnServer.mockResolvedValue(showcase);
}
const props = (lang: string, segments: string[], search: Record<string, string> = {}) => ({
  params: Promise.resolve({ lang, segments }),
  searchParams: Promise.resolve(search),
});
const run = (type: "movie" | "tv", ...args: Parameters<typeof props>) =>
  CatalogRoute(props(...args), type) as Promise<{ type: unknown; props: Record<string, unknown> }>;

describe("the collections page and the list", () => {
  it.each([
    ["movie", "en"],
    ["movie", "ru"],
    ["tv", "en"],
    ["tv", "ru"],
  ] as const)("/%s without parameters is the collections page (%s)", async (type, lang) => {
    setup();
    const page = await run(type, lang, []);
    expect(page.type).toBe(Overview);
    expect(page.props.type).toBe(type);
    expect(page.props.overview).toBe(overview);
    expect(page.props.showcase).toBe(showcase);
    expect(fetchCatalogOverview).toHaveBeenCalledWith(type, lang);
    expect(fetchCatalogPage).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([
    { sort: "new" },
    { page: "2" },
    { decade: "2010" },
    { genre: "mystery" },
  ])(
    "%j opens the list",
    async (search) => {
      setup();
      const page = await run("movie", "en", [], search);
      expect(page.type).toBe(List);
      expect(fetchCatalogOverview).not.toHaveBeenCalled();
    },
  );

  it("a genre is a list too", async () => {
    setup();
    expect((await run("movie", "en", ["genre", "mystery"])).type).toBe(List);
  });

  it("works without the overview and the numbers: the links stay", async () => {
    setup();
    fetchCatalogOverview.mockResolvedValue(null);
    fetchShowcaseOnServer.mockResolvedValue(null);
    const page = await run("movie", "en", []);
    expect(page.type).toBe(Overview);
    expect(page.props.overview).toBeNull();
    expect(page.props.showcase).toBeNull();
  });
});

describe("head of the collections page", () => {
  it("has title, description, canonical and both languages, for both sections", async () => {
    setup();
    const films = await catalogGenerateMetadata("movie")(props("ru", []));
    expect(films.title).toBe("Подборки фильмов: новинки, жанры, годы и страны");
    expect(films.description).toContain("подборки фильмов");
    expect(films.alternates).toEqual({
      canonical: "/ru/movies",
      languages: { en: "/movies", ru: "/ru/movies", "x-default": "/movies" },
    });
    expect(films.robots).toBeUndefined();
    const series = await catalogGenerateMetadata("tv")(props("en", []));
    expect(series.title).toBe(
      "TV series collections: new releases, genres, years and countries",
    );
    expect(series.alternates).toEqual({
      canonical: "/series",
      languages: { en: "/series", ru: "/ru/series", "x-default": "/series" },
    });
    expect(series.openGraph?.url).toBe("/series");
  });

  it.each([
    ["movie", "en"],
    ["movie", "ru"],
    ["tv", "en"],
    ["tv", "ru"],
  ] as const)("the site name is in the %s title (%s) once, from the shared template", async (type, lang) => {
    setup();
    const { title } = await catalogGenerateMetadata(type)(props(lang, []));
    const full = String(title);
    expect(full).not.toContain("CineMate");
    const shown = buildBaseMetadata(lang).title as { template: string };
    expect(shown.template.replace("%s", full).split("CineMate")).toHaveLength(2);
  });

  it("a list keeps its own head", async () => {
    setup();
    const list = await catalogGenerateMetadata("movie")(props("en", [], { sort: "new" }));
    expect(list.robots).toEqual({ index: false, follow: true });
    expect(list.title).not.toContain("collections");
  });
});

describe("countries whose names differ between Node and the browser", () => {
  it.each([
    ["hong-kong", "hong-kong-sar-china"],
    ["macao", "macao-sar-china"],
    ["palestine", "palestinian-territories"],
  ])("/movies/country/%s opens, %s redirects to it", async (slug, old) => {
    setup();
    expect((await run("movie", "en", ["country", slug])).type).toBe(List);
    const redirect = await run("movie", "en", ["country", old]).catch((e: { digest?: string }) => e);
    expect(String((redirect as { digest?: string }).digest)).toContain(`/movies/country/${slug}`);
    expect(String((redirect as { digest?: string }).digest)).toContain("308");
  });

  it.each([
    ["hong-kong", "hong-kong-sar-china"],
    ["macao", "macao-sar-china"],
    ["palestine", "palestinian-territories"],
  ])("genre + country: %s opens, %s redirects", async (slug, old) => {
    setup();
    expect((await run("movie", "ru", ["genre", "mystery", "country", slug])).type).toBe(List);
    const redirect = await run("movie", "ru", ["genre", "mystery", "country", old]).catch(
      (e: { digest?: string }) => e,
    );
    expect(String((redirect as { digest?: string }).digest)).toContain(
      `/ru/movies/genre/mystery/country/${slug}`,
    );
  });
});
