import { describe, expect, it } from "vitest";

import { formatRating, formatRatingValue, formatVotes, ratingTone, toTenScale } from "./rating";

describe("ratingTone", () => {
  it.each([
    [10, "high"],
    [7, "high"],
    [6.9, "mid"],
    [5, "mid"],
    [4.9, "low"],
    [0, "low"],
  ] as const)("%s is %s", (value, tone) => {
    expect(ratingTone(value)).toBe(tone);
  });
});

describe("formatRating", () => {
  it("uses a decimal comma for ru and a point for en", () => {
    expect(formatRating(7.8, "ru")).toBe("7,8");
    expect(formatRating(7.8, "en")).toBe("7.8");
  });

  it("always shows one decimal", () => {
    expect(formatRating(8, "en")).toBe("8.0");
    expect(formatRating(7.84, "en")).toBe("7.8");
  });
});

describe("formatVotes", () => {
  it("groups digits", () => {
    expect(formatVotes(6070726, "en")).toBe("6,070,726");
    expect(formatVotes(6070726, "ru").replace(/\s/g, " ")).toBe("6 070 726");
  });
});

describe("scales", () => {
  it("brings a percentage to the ten-point scale", () => {
    expect(toTenScale(93, "%")).toBe(9.3);
    expect(toTenScale(7.8, "10")).toBe(7.8);
  });

  it("formats a percentage without decimals and a ten-point value with one", () => {
    expect(formatRatingValue(92.6, "%", "en")).toBe("93%");
    expect(formatRatingValue(7.8, "10", "ru")).toBe("7,8");
  });
});
