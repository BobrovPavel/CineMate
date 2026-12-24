import { describe, expect, it } from "vitest";

import {
  keywordCanonicalRedirect,
  keywordHeading,
  keywordIndexable,
  keywordMetadata,
  keywordPath,
  movieKeywordLinks,
  parseKeywordSegment,
} from "./keywords";

const keyword = { id: 4565, name: "time travel", count: 40, indexable: true };
const data = {
  lang: "en" as const,
  total: 40,
  page: 1,
  pages: 2,
  page_size: 24,
  sort: "liked",
  sorts: [],
  items: [],
  highlights: [],
  highlights_by: "popularity" as const,
};

describe("keyword addresses", () => {
  it("is /movies/keyword/<id>-<slug>", () => {
    expect(keywordPath(4565, "time travel")).toBe("/movies/keyword/4565-time-travel");
    expect(keywordPath(7, "и")).toBe("/movies/keyword/7-i");
  });

  it("parses only a whole id; a wrong slug is redirected to the right one", () => {
    expect(parseKeywordSegment("4565-whatever")?.id).toBe(4565);
    expect(parseKeywordSegment("1e3")).toBeNull();
    expect(keywordCanonicalRedirect("4565-time-travel", keyword)).toBeNull();
    expect(keywordCanonicalRedirect("4565-x", keyword)).toBe(
      "/movies/keyword/4565-time-travel",
    );
  });
});

describe("keyword head", () => {
  it("heading, canonical and breadcrumbs of the English page; no hreflang", () => {
    expect(keywordHeading(keyword, "en")).toBe("Time travel movies");
    const meta = keywordMetadata(keyword, data, 1);
    expect(meta.alternates).toEqual({ canonical: "/movies/keyword/4565-time-travel" });
    expect(meta.robots).toBeUndefined();
    expect(String(meta.title)).toContain("Time travel movies");
  });

  it("pagination has its own canonical and neighbours", () => {
    const meta = keywordMetadata(keyword, data, 2);
    expect(meta.alternates?.canonical).toBe("/movies/keyword/4565-time-travel?page=2");
    expect(meta.pagination).toEqual({
      previous: "/movies/keyword/4565-time-travel",
      next: null,
    });
  });

  it("a word below the threshold is noindex, follow", () => {
    const thin = { ...keyword, count: 19, indexable: false };
    expect(keywordMetadata(thin, data, 1).robots).toEqual({ index: false, follow: true });
    expect(keywordIndexable(thin, "4565-time-travel")).toBe(false);
    expect(keywordIndexable(keyword, "4565-time-travel")).toBe(true);
    expect(keywordIndexable(keyword, "4565-wrong")).toBe(false);
  });
});

describe("keyword links of a movie page", () => {
  const words = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `word ${i + 1}` }));

  it("at most 8, English version only", () => {
    expect(movieKeywordLinks(words, "en")).toHaveLength(8);
    expect(movieKeywordLinks(words, "ru")).toEqual([]);
    expect(movieKeywordLinks(undefined, "en")).toEqual([]);
  });

  it("each link is the keyword page address", () => {
    expect(movieKeywordLinks([{ id: 4565, name: "time travel" }], "en")[0].href).toBe(
      "/movies/keyword/4565-time-travel",
    );
  });
});
