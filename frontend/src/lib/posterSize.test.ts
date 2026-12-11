import { describe, expect, it } from "vitest";

import { posterSize, posterSrcSet } from "./posterSize";

describe("posterSize", () => {
  it.each([
    [48, "w92"],
    [96, "w185"],
    [130, "w185"],
    [230, "w342"],
    [360, "w500"],
    [480, "w780"],
    [2000, "w780"],
  ] as const)("%s px → %s", (width, size) => {
    expect(posterSize(width)).toBe(size);
  });
});

describe("posterSrcSet", () => {
  it("lists sizes from the base one up to 2x of the maximum width", () => {
    expect(posterSrcSet("/a.jpg", 360, 400)).toBe(
      "/tmdb/t/p/w500/a.jpg 500w, /tmdb/t/p/w780/a.jpg 780w",
    );
  });

  it("includes the 2x size for retina screens", () => {
    expect(posterSrcSet("/a.jpg", 48)).toBe("/tmdb/t/p/w92/a.jpg 92w, /tmdb/t/p/w185/a.jpg 185w");
  });
});
