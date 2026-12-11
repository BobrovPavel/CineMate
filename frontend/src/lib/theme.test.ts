import { describe, expect, it } from "vitest";

import { DEFAULT_THEME, THEMES, isTheme, pickTheme, themeCookie } from "./theme";

describe("pickTheme", () => {
  it("defaults to dark without a valid cookie", () => {
    expect(DEFAULT_THEME).toBe("dark");
    expect(pickTheme(undefined)).toBe("dark");
    expect(pickTheme(null)).toBe("dark");
    expect(pickTheme("")).toBe("dark");
    expect(pickTheme("neon")).toBe("dark");
  });

  it("returns every valid cookie value, including system", () => {
    for (const theme of THEMES) expect(pickTheme(theme)).toBe(theme);
    expect(pickTheme("system")).toBe("system");
  });
});

describe("isTheme / themeCookie", () => {
  it("validates values", () => {
    expect(isTheme("light")).toBe(true);
    expect(isTheme("auto")).toBe(false);
  });

  it("writes a year-long cookie", () => {
    expect(themeCookie("light")).toBe(
      "cinemate_theme=light; path=/; max-age=31536000; SameSite=Lax",
    );
  });
});
