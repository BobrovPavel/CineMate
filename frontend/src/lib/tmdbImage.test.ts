import { describe, expect, it } from "vitest";

import { isAllowedTmdbImagePath, tmdbImage } from "./tmdbImage";

describe("tmdbImage", () => {
  it("builds an address on our domain", () => {
    expect(tmdbImage("/abc123.jpg", "w500")).toBe("/tmdb/t/p/w500/abc123.jpg");
    expect(tmdbImage("/abc123.jpg", "w185")).toBe("/tmdb/t/p/w185/abc123.jpg");
  });

  it("tolerates a path without the leading slash", () => {
    expect(tmdbImage("abc123.png", "w92")).toBe("/tmdb/t/p/w92/abc123.png");
  });

  it("never mentions TMDB's host", () => {
    expect(tmdbImage("/a.jpg", "w780")).not.toContain("image.tmdb.org");
  });
});

describe("isAllowedTmdbImagePath", () => {
  it.each(["w92", "w185", "w342", "w500", "w780", "h632"])("allows size %s", (size) => {
    expect(isAllowedTmdbImagePath(`/tmdb/t/p/${size}/AbC123.jpg`)).toBe(true);
  });

  it.each(["jpg", "jpeg", "png"])("allows extension %s", (ext) => {
    expect(isAllowedTmdbImagePath(`/tmdb/t/p/w92/abc.${ext}`)).toBe(true);
  });

  it.each([
    "/tmdb/t/p/original/abc.jpg",
    "/tmdb/t/p/w999/abc.jpg",
    "/tmdb/t/p/w92/abc.gif",
    "/tmdb/t/p/w92/abc.svg",
    "/tmdb/t/p/w92/abc",
    "/tmdb/t/p/w92/a-b.jpg",
    "/tmdb/t/p/w92/../abc.jpg",
    "/tmdb/t/p/w92/%2e%2e.jpg",
    "/tmdb/t/p/w92/a/b.jpg",
    "/tmdb/t/p/w92/abc.jpg/extra",
    "/tmdb/t/p/w92/.jpg",
    "/tmdb/t/p/w92/abc.jpg?x=1",
    "/tmdb/other/w92/abc.jpg",
    "/t/p/w92/abc.jpg",
  ])("rejects %s", (path) => {
    expect(isAllowedTmdbImagePath(path)).toBe(false);
  });
});
