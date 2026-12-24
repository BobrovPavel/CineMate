import { describe, expect, it } from "vitest";

import { splitLangPath } from "./langPath";
import { navTabActive } from "./navActive";

const browse = (pathname: string) => navTabActive("/movies", splitLangPath(pathname).path);

describe("navTabActive for the browse tab", () => {
  it.each([
    "/movies",
    "/movies/",
    "/movies/genre/comedy",
    "/ru/movies",
    "/ru/movies/year/2020",
    "/movies/country/japan",
    "/series",
    "/ru/series/genre/drama",
  ])("is active on %s", (p) => expect(browse(p)).toBe(true));

  it.each(["/movies/123-title", "/movies/123-title/similar", "/ru/movies/5", "/search", "/profile"])(
    "is not active on %s",
    (p) => expect(browse(p)).toBe(false),
  );

  it("keeps prefix matching for other tabs", () => {
    expect(navTabActive("/search", "/search")).toBe(true);
    expect(navTabActive("/search", "/movies")).toBe(false);
  });
});
