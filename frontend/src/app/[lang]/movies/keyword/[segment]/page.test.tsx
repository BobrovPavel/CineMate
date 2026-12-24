import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchCatalogPage } = vi.hoisted(() => ({ fetchCatalogPage: vi.fn() }));
vi.mock("@/lib/serverApi", () => ({ fetchCatalogPage }));
vi.mock("@/components/catalog/KeywordView", () => ({ KeywordView: () => null }));

import KeywordPage, { generateMetadata } from "./page";

afterEach(() => fetchCatalogPage.mockReset());

const props = (segment: string, lang = "en", search: Record<string, string> = {}) => ({
  params: Promise.resolve({ lang, segment }),
  searchParams: Promise.resolve(search),
});
const keyword = { id: 4565, name: "time travel", count: 25, indexable: true };
const data = {
  total: 25,
  page: 1,
  pages: 2,
  page_size: 24,
  items: [],
  highlights: [],
  highlights_by: "popularity",
  keyword,
};
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };

describe("keyword page", () => {
  it("under /ru it is a 404 without asking the API, and has no robots-open head", async () => {
    await expect(KeywordPage(props("4565-time-travel", "ru"))).rejects.toMatchObject(NOT_FOUND);
    const meta = await generateMetadata(props("4565-time-travel", "ru"));
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.alternates).toBeUndefined();
    expect(fetchCatalogPage).not.toHaveBeenCalled();
  });

  it("an unknown or excluded keyword (API 404) is a 404", async () => {
    fetchCatalogPage.mockResolvedValue({ status: "missing" });
    await expect(KeywordPage(props("1-x"))).rejects.toMatchObject(NOT_FOUND);
  });

  it("a bad id or ?page= is a 404 without asking the API", async () => {
    await expect(KeywordPage(props("abc"))).rejects.toMatchObject(NOT_FOUND);
    await expect(KeywordPage(props("1-x", "en", { page: "0" }))).rejects.toMatchObject(NOT_FOUND);
    expect(fetchCatalogPage).not.toHaveBeenCalled();
  });

  it("a wrong slug is a permanent redirect to the right address", async () => {
    fetchCatalogPage.mockResolvedValue({ status: "ok", data });
    await expect(KeywordPage(props("4565-wrong"))).rejects.toMatchObject({
      digest: expect.stringContaining("/movies/keyword/4565-time-travel"),
    });
  });

  it("the right address renders; the head has a canonical and no hreflang", async () => {
    fetchCatalogPage.mockResolvedValue({ status: "ok", data });
    await expect(KeywordPage(props("4565-time-travel"))).resolves.toBeTruthy();
    const meta = await generateMetadata(props("4565-time-travel"));
    expect(meta.alternates).toEqual({ canonical: "/movies/keyword/4565-time-travel" });
  });
});
