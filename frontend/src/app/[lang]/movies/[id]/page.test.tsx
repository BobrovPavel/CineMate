import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchPublicMovie, fetchWatchOnServer } = vi.hoisted(() => ({
  fetchPublicMovie: vi.fn(),
  fetchWatchOnServer: vi.fn(),
}));
vi.mock("../../../../lib/serverApi", () => ({
  fetchPublicMovie,
  fetchWatchOnServer,
  fetchCatalogFacets: async () => null,
}));
vi.mock("../../../../components/MovieView", () => ({ MovieView: () => null }));
vi.mock("../../../../components/movie/PublicMovieView", () => ({ PublicMovieView: () => null }));

import { decideMovieRedirect } from "../../../../lib/movieRedirect";

import MoviePage, { generateMetadata } from "./page";

afterEach(() => {
  fetchPublicMovie.mockReset();
  fetchWatchOnServer.mockReset();
});

const US_WITH_SERVICES = {
  country: "US",
  link: "https://www.themoviedb.org/movie/5/watch?locale=US",
  checked_at: "2026-12-01T00:00:00Z",
  subscription: [{ id: 8, name: "Netflix", logo_path: null }],
  free: [],
  ads: [],
  rent: [],
  buy: [],
};

const params = (id: string, lang = "en") => Promise.resolve({ lang, id });
const movie = {
  id: 5,
  title: "Interstellar",
  title_en: "Interstellar",
  original_title: null,
  year: 2014,
  type: "movie",
  public: true,
  ratings: [],
  genres: [],
  directors: [],
  cast: [],
  similar: [],
  cinemate: null,
};

describe("movie page", () => {
  it("an unknown movie is a 404", async () => {
    fetchPublicMovie.mockResolvedValue({ status: "missing" });
    await expect(MoviePage({ params: params("5-x") })).rejects.toMatchObject({
      digest: "NEXT_HTTP_ERROR_FALLBACK;404",
    });
  });

  it("an address that is not an id is a 404 without asking the API", async () => {
    await expect(MoviePage({ params: params("abc") })).rejects.toMatchObject({
      digest: "NEXT_HTTP_ERROR_FALLBACK;404",
    });
    expect(fetchPublicMovie).not.toHaveBeenCalled();
  });

  it("a wrong slug is a permanent redirect to the same language's address", async () => {
    fetchPublicMovie.mockResolvedValue({ status: "ok", movie });
    await expect(MoviePage({ params: params("5-wrong", "ru") })).rejects.toMatchObject({
      digest: expect.stringContaining("/ru/movies/5-interstellar"),
    });
  });

  it("the right address renders the page", async () => {
    // The test transform has no automatic JSX runtime: a stand-in for `React.createElement`.
    vi.stubGlobal("React", { createElement: (type: unknown, props: unknown) => ({ type, props }) });
    fetchPublicMovie.mockResolvedValue({ status: "ok", movie });
    await expect(MoviePage({ params: params("5-interstellar") })).resolves.toBeTruthy();
    vi.unstubAllGlobals();
  });

  // «Форрест Гамп» transliterates to `forrest-gamp`. «Интерстеллар» would hide the mistake: its
  // transliteration is the English title.
  it("the Russian page opens at the address the middleware sends to", async () => {
    vi.stubGlobal("React", { createElement: (type: unknown, props: unknown) => ({ type, props }) });
    const names = { title: "Forrest Gump", original_title: "Forrest Gump" };
    const address = await decideMovieRedirect("/ru/movies/315", async () => names);
    expect(address).toBe("/ru/movies/315-forrest-gump");
    fetchPublicMovie.mockResolvedValue({
      status: "ok",
      movie: { ...movie, id: 315, lang: "ru", title: "Форрест Гамп", title_en: "Forrest Gump" },
    });
    await expect(
      MoviePage({ params: params("315-forrest-gump", "ru") }),
    ).resolves.toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("the English head says «where to watch» only when the US has services", async () => {
    fetchPublicMovie.mockResolvedValue({ status: "ok", movie });
    fetchWatchOnServer.mockResolvedValue(US_WITH_SERVICES);
    const withServices = await generateMetadata({ params: params("5-interstellar") });
    expect(withServices.title).toBe("Interstellar (2014) — where to watch, rating and similar movies");
    expect(String(withServices.description)).toContain("Where to watch");

    fetchWatchOnServer.mockResolvedValue({ ...US_WITH_SERVICES, subscription: [] });
    const without = await generateMetadata({ params: params("5-interstellar") });
    expect(without.title).toBe("Interstellar (2014) — rating and similar movies");

    fetchWatchOnServer.mockResolvedValue(null); // no data or a failure
    const failed = await generateMetadata({ params: params("5-interstellar") });
    expect(failed.title).toBe("Interstellar (2014) — rating and similar movies");
  });

  it("the Russian head is unchanged and asks no where-to-watch data", async () => {
    fetchPublicMovie.mockResolvedValue({ status: "ok", movie: { ...movie, lang: "ru" } });
    fetchWatchOnServer.mockResolvedValue(US_WITH_SERVICES);
    const ru = await generateMetadata({ params: params("5-interstellar", "ru") });
    expect(ru.title).toBe("Interstellar (2014) — рейтинг и похожие фильмы");
    expect(fetchWatchOnServer).not.toHaveBeenCalled();
  });
});
