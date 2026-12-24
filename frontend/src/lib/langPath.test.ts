import { describe, expect, it } from "vitest";

import { langFromPathname, localePath, splitLangPath, switchLangPath } from "./langPath";

describe("localePath", () => {
  it.each([
    ["en", "/", "/"],
    ["en", "/recommendations", "/recommendations"],
    ["en", "/movies/5", "/movies/5"],
    ["ru", "/", "/ru"],
    ["ru", "/recommendations", "/ru/recommendations"],
    ["ru", "/movies/5", "/ru/movies/5"],
    ["ru", "/profile#save", "/ru/profile#save"],
    ["ru", "/profile?list=want", "/ru/profile?list=want"],
    ["ru", "profile", "/ru/profile"],
  ] as const)("%s %s -> %s", (lang, path, expected) => {
    expect(localePath(lang, path)).toBe(expected);
  });
});

describe("splitLangPath", () => {
  it.each([
    ["/", "en", "/"],
    ["/movies/5", "en", "/movies/5"],
    ["/ru", "ru", "/"],
    ["/ru/", "ru", "/"],
    ["/ru/movies/5", "ru", "/movies/5"],
    ["/en/movies/5", "en", "/movies/5"],
    ["/russia", "en", "/russia"],
    ["/movies/ru", "en", "/movies/ru"],
  ] as const)("%s -> %s %s", (pathname, lang, path) => {
    expect(splitLangPath(pathname)).toEqual({ lang, path });
  });

  it("langFromPathname", () => {
    expect(langFromPathname("/ru/search")).toBe("ru");
    expect(langFromPathname("/search")).toBe("en");
  });
});

describe("switchLangPath", () => {
  it("ведёт на тот же путь в другой версии", () => {
    expect(switchLangPath("/ru/movies/5", "en")).toBe("/movies/5");
    expect(switchLangPath("/movies/5", "ru")).toBe("/ru/movies/5");
    expect(switchLangPath("/ru", "en")).toBe("/");
    expect(switchLangPath("/", "ru")).toBe("/ru");
    expect(switchLangPath("/ru/profile", "ru")).toBe("/ru/profile");
  });
});

describe("DEFAULT_LANG", () => {
  it("is the fallback language of the locale module", async () => {
    const { FALLBACK_LANG } = await import("./locale");
    const { DEFAULT_LANG } = await import("./langPath");
    expect(DEFAULT_LANG).toBe(FALLBACK_LANG);
  });
});

describe("switching language on a keyword page", () => {
  it("never leads to the missing Russian address", () => {
    expect(switchLangPath("/movies/keyword/4565-time-travel", "ru")).toBe("/ru/movies");
    expect(switchLangPath("/movies/5-x", "ru")).toBe("/ru/movies/5-x");
  });
});
