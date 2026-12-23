import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchSitemapMovies, SITEMAP_PAGE } from "./serverFetch";

const movie = (id: number) => ({ id, title: `M${id}`, original_title: null, lastmod: null });
const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => movie(from + i));

afterEach(() => vi.unstubAllGlobals());

describe("fetchSitemapMovies", () => {
  it("reads the set page by page until a short page", async () => {
    const urls: string[] = [];
    const pages = [page(0, SITEMAP_PAGE), page(SITEMAP_PAGE, 3)];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        return { ok: true, json: async () => pages[urls.length - 1] };
      }),
    );
    const all = await fetchSitemapMovies();
    expect(all).toHaveLength(SITEMAP_PAGE + 3);
    expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
    expect(urls[1]).toContain(`offset=${SITEMAP_PAGE}`);
    expect(urls).toHaveLength(2);
  });

  it("returns an empty list when a page fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    expect(await fetchSitemapMovies()).toEqual([]);
  });

  it("returns an empty list when the second page fails", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        ++calls === 1 ? { ok: true, json: async () => page(0, SITEMAP_PAGE) } : { ok: false },
      ),
    );
    expect(await fetchSitemapMovies()).toEqual([]);
  });
});
