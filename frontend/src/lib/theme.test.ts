import { describe, expect, it } from "vitest";

import {
  DEFAULT_THEME,
  THEMES,
  isTheme,
  pickTheme,
  themeCookie,
  themeFromCookieString,
  toggleTheme,
} from "./theme";

describe("pickTheme", () => {
  it("defaults to dark without a valid cookie", () => {
    expect(DEFAULT_THEME).toBe("dark");
    expect(pickTheme(undefined)).toBe("dark");
    expect(pickTheme(null)).toBe("dark");
    expect(pickTheme("")).toBe("dark");
    expect(pickTheme("neon")).toBe("dark");
  });

  it("returns every valid cookie value", () => {
    expect([...THEMES]).toEqual(["dark", "light"]);
    for (const theme of THEMES) expect(pickTheme(theme)).toBe(theme);
  });

  it("reads the retired system value as dark", () => {
    expect(pickTheme("system")).toBe("dark");
    expect(isTheme("system")).toBe(false);
  });
});

describe("toggleTheme", () => {
  it("switches between dark and light", () => {
    expect(toggleTheme("dark")).toBe("light");
    expect(toggleTheme("light")).toBe("dark");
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

describe("themeFromCookieString", () => {
  it("reads the saved theme among other cookies", () => {
    expect(themeFromCookieString("a=1; cinemate_theme=light; b=2")).toBe("light");
    expect(themeFromCookieString("cinemate_theme=dark")).toBe("dark");
  });

  it("falls back to dark", () => {
    expect(themeFromCookieString("")).toBe("dark");
    expect(themeFromCookieString("cinemate_theme=neon")).toBe("dark");
    expect(themeFromCookieString("x_cinemate_theme=light")).toBe("dark");
  });
});
