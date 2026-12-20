import { describe, expect, it } from "vitest";

import { cachedLookup, decideMovieRedirect } from "./movieRedirect";
import {
  canonicalRedirect,
  movieSegment,
  movieSlug,
  parseMovieSegment,
  slugify,
} from "./movieSlug";

describe("slugify", () => {
  it("makes lowercase Latin words joined by single dashes", () => {
    expect(slugify("Interstellar")).toBe("interstellar");
    expect(slugify("The Lord of the Rings: The Two Towers")).toBe(
      "the-lord-of-the-rings-the-two-towers",
    );
    expect(slugify("  Amélie  ")).toBe("amelie");
    expect(slugify("Tom & Jerry")).toBe("tom-and-jerry");
    expect(slugify("Ocean's Eleven")).toBe("oceans-eleven");
  });

  it("transliterates Cyrillic and drops what cannot be written in Latin", () => {
    expect(slugify("Левиафан")).toBe("leviafan");
    expect(slugify("Ёжик в тумане")).toBe("ezhik-v-tumane");
    expect(slugify("千と千尋の神隠し")).toBe("");
    expect(slugify(null)).toBe("");
  });

  it("is capped without a trailing dash", () => {
    const slug = slugify("word ".repeat(30));
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("movieSlug and segment", () => {
  it("takes the English title, else the original; one slug for both languages", () => {
    expect(movieSlug({ title: "Leviathan", original_title: "Левиафан" })).toBe("leviathan");
    expect(movieSlug({ title: "千と千尋の神隠し", original_title: "Spirited Away" })).toBe(
      "spirited-away",
    );
    expect(movieSegment(7, { title: "Interstellar" })).toBe("7-interstellar");
    expect(movieSegment(7, { title: "千と千尋" })).toBe("7");
  });

  it("parses `<id>` and `<id>-<slug>`, digits only", () => {
    expect(parseMovieSegment("42-the-matrix")).toEqual({ id: 42, slug: "the-matrix" });
    expect(parseMovieSegment("42")).toEqual({ id: 42, slug: "" });
    for (const bad of ["abc", "1e3", "0", "0-x", "-5", "4 2", "42/"]) {
      expect(parseMovieSegment(bad)).toBeNull();
    }
  });
});

describe("redirect to the canonical address", () => {
  const names = { title: "Interstellar", original_title: null };

  it("sends a bare id and a wrong slug to the right address of the same language", () => {
    expect(canonicalRedirect("en", "5", 5, names)).toBe("/movies/5-interstellar");
    expect(canonicalRedirect("ru", "5-wrong", 5, names)).toBe("/ru/movies/5-interstellar");
    expect(canonicalRedirect("ru", "05-interstellar", 5, names)).toBe("/ru/movies/5-interstellar");
  });

  it("leaves the right address alone", () => {
    expect(canonicalRedirect("en", "5-interstellar", 5, names)).toBeNull();
  });

  it("decideMovieRedirect handles only movie pages and survives failures", async () => {
    const lookup = async () => names;
    expect(await decideMovieRedirect("/movies/5", lookup)).toBe("/movies/5-interstellar");
    expect(await decideMovieRedirect("/ru/movies/5-x", lookup)).toBe("/ru/movies/5-interstellar");
    expect(await decideMovieRedirect("/ru/movies/5-interstellar", lookup)).toBeNull();
    expect(await decideMovieRedirect("/profile", lookup)).toBeNull();
    expect(await decideMovieRedirect("/movies/abc", lookup)).toBeNull();
    expect(await decideMovieRedirect("/movies/5", async () => null)).toBeNull();
    expect(
      await decideMovieRedirect("/movies/5", async () => {
        throw new Error("down");
      }),
    ).toBeNull();
  });

  it("cachedLookup remembers answers for a while, but not misses", async () => {
    let calls = 0;
    let known = false;
    let now = 0;
    const lookup = cachedLookup(
      async () => {
        calls += 1;
        return known ? names : null;
      },
      1000,
      () => now,
    );
    expect(await lookup(1)).toBeNull();
    known = true;
    expect(await lookup(1)).toEqual(names);
    expect(await lookup(1)).toEqual(names);
    expect(calls).toBe(2);
    now = 2000;
    await lookup(1);
    expect(calls).toBe(3);
  });
});
