import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchSimilarPage } = vi.hoisted(() => ({ fetchSimilarPage: vi.fn() }));
vi.mock("../../../../../lib/serverApi", () => ({ fetchSimilarPage }));
vi.mock("../../../../../components/movie/SimilarPageView", () => ({
  SimilarPageView: () => null,
}));

import SimilarPage, { generateMetadata } from "./page";

afterEach(() => fetchSimilarPage.mockReset());

const params = (id: string, lang = "en") => Promise.resolve({ lang, id });
const page = {
  id: 5,
  lang: "en",
  type: "movie",
  title: "Interstellar",
  title_en: "Interstellar",
  original_title: null,
  year: 2014,
  liked_by: 20,
  items: [],
};
const notFound = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };

describe("similar page route", () => {
  it("a movie without data is a 404", async () => {
    fetchSimilarPage.mockResolvedValue({ status: "missing" });
    await expect(SimilarPage({ params: params("5-x") })).rejects.toMatchObject(notFound);
  });

  it("an address that is not an id is a 404 without asking the API", async () => {
    await expect(SimilarPage({ params: params("abc") })).rejects.toMatchObject(notFound);
    expect(fetchSimilarPage).not.toHaveBeenCalled();
  });

  it("a wrong slug is a permanent redirect to the same language's address", async () => {
    fetchSimilarPage.mockResolvedValue({ status: "ok", page });
    await expect(SimilarPage({ params: params("5-wrong", "ru") })).rejects.toMatchObject({
      digest: expect.stringContaining("/ru/movies/5-interstellar/similar"),
    });
  });

  it("the right address renders the page", async () => {
    vi.stubGlobal("React", { createElement: (type: unknown, props: unknown) => ({ type, props }) });
    fetchSimilarPage.mockResolvedValue({ status: "ok", page });
    await expect(SimilarPage({ params: params("5-interstellar") })).resolves.toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("an API failure throws, so no empty page is cached", async () => {
    fetchSimilarPage.mockResolvedValue({ status: "error" });
    await expect(SimilarPage({ params: params("5-x") })).rejects.toThrow();
  });

  it("the head of a missing page is noindex", async () => {
    fetchSimilarPage.mockResolvedValue({ status: "missing" });
    expect((await generateMetadata({ params: params("5-x") })).robots).toEqual({
      index: false,
      follow: false,
    });
  });
});
