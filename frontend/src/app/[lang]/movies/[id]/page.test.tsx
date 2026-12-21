import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchPublicMovie } = vi.hoisted(() => ({ fetchPublicMovie: vi.fn() }));
vi.mock("../../../../lib/serverApi", () => ({
  fetchPublicMovie,
  fetchCatalogFacets: async () => null,
}));
vi.mock("../../../../components/MovieView", () => ({ MovieView: () => null }));
vi.mock("../../../../components/movie/PublicMovieView", () => ({ PublicMovieView: () => null }));

import MoviePage from "./page";

afterEach(() => fetchPublicMovie.mockReset());

const params = (id: string, lang = "en") => Promise.resolve({ lang, id });
const movie = {
  id: 5,
  title: "Interstellar",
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
});
