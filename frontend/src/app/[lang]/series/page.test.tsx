import { afterEach, describe, expect, it, vi } from "vitest";

import type { CatalogFacets } from "@/lib/catalog";

const { fetchCatalogFacets, fetchCatalogPage } = vi.hoisted(() => ({
  fetchCatalogFacets: vi.fn(),
  fetchCatalogPage: vi.fn(),
}));
vi.mock("@/lib/serverApi", () => ({ fetchCatalogFacets, fetchCatalogPage }));
vi.mock("@/components/catalog/CatalogView", () => ({ CatalogView: () => null }));

import { CatalogRoute, catalogGenerateMetadata } from "@/lib/catalogRoute";

const MYSTERY = 9648;
const TALK = 10767;
const base = { min_indexable: 20, genre_year: [], genre_country: [] };
const films: CatalogFacets = {
  ...base,
  type: "movie",
  genres: [{ id: MYSTERY, name_en: "Mystery", name_ru: "детектив", count: 90 }],
  years: [[2023, 90]],
  countries: [["US", 90]],
};
const series: CatalogFacets = {
  ...base,
  type: "tv",
  genres: [
    { id: MYSTERY, name_en: "Mystery", name_ru: "детектив", count: 50 },
    { id: TALK, name_en: "Talk", name_ru: "ток-шоу", count: 30 },
  ],
  years: [[2023, 50]],
  countries: [["KR", 40]],
};
const data = { total: 50, page: 1, pages: 3, page_size: 24, items: [], highlights: [] };

afterEach(() => {
  fetchCatalogFacets.mockReset();
  fetchCatalogPage.mockReset();
});

function setup() {
  fetchCatalogFacets.mockImplementation(async (type: string) => (type === "tv" ? series : films));
  fetchCatalogPage.mockResolvedValue({ status: "ok", data });
}
const props = (lang: string, segments: string[], search: Record<string, string> = {}) => ({
  params: Promise.resolve({ lang, segments }),
  searchParams: Promise.resolve(search),
});
const run = (type: "movie" | "tv", ...args: Parameters<typeof props>) =>
  CatalogRoute(props(...args), type);
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };
const redirect = (to: string) => ({
  digest: expect.stringMatching(`^NEXT_REDIRECT;replace;${to};308`),
});

describe("films and series sections", () => {
  it("/series asks the API for series, /movies for films", async () => {
    setup();
    await run("tv", "en", ["genre", "mystery"]);
    expect(new URLSearchParams(fetchCatalogPage.mock.calls[0][0]).get("type")).toBe("tv");
    await run("movie", "en", ["genre", "mystery"]);
    expect(new URLSearchParams(fetchCatalogPage.mock.calls[1][0]).get("type")).toBe("movie");
  });

  it("an unknown genre or year is a 404 in the section", async () => {
    setup();
    await expect(run("tv", "en", ["genre", "nope"])).rejects.toMatchObject(NOT_FOUND);
    await expect(run("tv", "en", ["year", "1999"])).rejects.toMatchObject(NOT_FOUND);
    await expect(run("tv", "en", ["genre", "mystery", "1999"])).rejects.toMatchObject(NOT_FOUND);
    await expect(run("movie", "en", ["genre", "nope"])).rejects.toMatchObject(NOT_FOUND);
    expect(fetchCatalogPage).not.toHaveBeenCalled();
  });

  it("/movies/...?type=tv goes to /series/... for good, both languages", async () => {
    setup();
    await expect(run("movie", "en", ["genre", "mystery"], { type: "tv" })).rejects.toMatchObject(
      redirect("/series/genre/mystery"),
    );
    await expect(
      run("movie", "ru", ["genre", "mystery", "2023"], { type: "tv", sort: "new" }),
    ).rejects.toMatchObject(redirect("/ru/series/genre/mystery/2023\\?sort=new"));
    await expect(run("movie", "en", [], { type: "tv", page: "2" })).rejects.toMatchObject(
      redirect("/series\\?page=2"),
    );
  });

  it("?type=movie loses the parameter, the address stays", async () => {
    setup();
    await expect(run("movie", "en", ["year", "2023"], { type: "movie" })).rejects.toMatchObject(
      redirect("/movies/year/2023"),
    );
    await expect(run("tv", "ru", [], { type: "tv" })).rejects.toMatchObject(redirect("/ru/series"));
  });

  it("?type=movie on /series leads back to /movies", async () => {
    setup();
    await expect(run("tv", "en", ["genre", "mystery"], { type: "movie" })).rejects.toMatchObject(
      redirect("/movies/genre/mystery"),
    );
  });

  it("a selection that has no page in the target section goes to the nearest one", async () => {
    setup();
    await expect(
      run("movie", "en", ["country", "united-states"], { type: "tv" }),
    ).rejects.toMatchObject(redirect("/series"));
  });

  it("a collection only series have (/movies/genre/talk) goes to /series/genre/talk", async () => {
    setup();
    await expect(run("movie", "en", ["genre", "talk"])).rejects.toMatchObject(
      redirect("/series/genre/talk"),
    );
    await expect(run("movie", "ru", ["genre", "talk"], { sort: "new" })).rejects.toMatchObject(
      redirect("/ru/series/genre/talk\\?sort=new"),
    );
  });

  it("metadata of a redirected address redirects too", async () => {
    setup();
    await expect(
      catalogGenerateMetadata("movie")(props("en", ["genre", "talk"])),
    ).rejects.toMatchObject(redirect("/series/genre/talk"));
  });

  it("a failed facets request shows the notice, not a 404", async () => {
    fetchCatalogFacets.mockResolvedValue(null);
    await expect(run("tv", "en", [])).resolves.toBeTruthy();
    expect(fetchCatalogPage).not.toHaveBeenCalled();
  });

  it("series-only filters in the query survive the redirect, the page with them", async () => {
    setup();
    await expect(
      run("movie", "en", [], { type: "tv", genre: "talk", page: "3" }),
    ).rejects.toMatchObject(redirect("/series/genre/talk\\?page=3"));
  });

  it("a reduced selection drops the page number", async () => {
    setup();
    await expect(
      run("movie", "en", ["country", "united-states"], { type: "tv", page: "7" }),
    ).rejects.toMatchObject(redirect("/series;308"));
  });

  it("a film-only genre under /series is a 404, not a redirect", async () => {
    fetchCatalogFacets.mockImplementation(async (type: string) =>
      type === "tv" ? series : { ...films, genres: [{ id: 37, name_en: "Western", name_ru: "вестерн", count: 40 }] },
    );
    await expect(run("tv", "en", ["genre", "western"])).rejects.toMatchObject(NOT_FOUND);
  });

  it("the page renders when only the other section's counts fail", async () => {
    fetchCatalogFacets.mockImplementation(async (type: string) => (type === "tv" ? series : null));
    fetchCatalogPage.mockResolvedValue({ status: "ok", data });
    await expect(run("tv", "en", ["genre", "mystery"])).resolves.toBeTruthy();
  });
});
