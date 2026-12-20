import { describe, expect, it } from "vitest";

import { ENGLISH_PAGE_PATTERN } from "./englishRewrite";

const matches = (path: string) => new RegExp(`^/(${ENGLISH_PAGE_PATTERN})$`).test(path);

describe("English pages rewritten to /en", () => {
  it.each(["/movies/5", "/profile", "/search", "/login/abc", "/recommendations", "/russia"])(
    "%s is a page",
    (path) => expect(matches(path)).toBe(true),
  );

  it.each([
    "/ru",
    "/ru/movies/5",
    "/en",
    "/en/movies/5",
    "/api/health",
    "/_next/static/a.js",
    "/tmdb/t/p/w92/a.jpg",
    "/sitemaps/1.xml",
    "/indexnow/key",
    "/robots.txt",
    "/manifest.webmanifest",
    "/icons/a.png",
  ])("%s is not", (path) => expect(matches(path)).toBe(false));
});
