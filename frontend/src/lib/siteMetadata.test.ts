import { afterEach, describe, expect, it, vi } from "vitest";

import { buildSiteMetadata } from "./siteMetadata";

afterEach(() => vi.unstubAllEnvs());

describe("buildSiteMetadata", () => {
  it("has the title template and the description in both languages", () => {
    const en = buildSiteMetadata("en", "/");
    const ru = buildSiteMetadata("ru", "/");
    expect(en.title).toMatchObject({ template: "%s | CineMate" });
    expect(ru.title).toMatchObject({ template: "%s | CineMate" });
    expect(en.description).not.toBe(ru.description);
  });

  it.each(["/recommendations", "/profile", "/search", "/login", "/onboarding"])(
    "%s is noindex",
    (path) => {
      expect(buildSiteMetadata("en", path).robots).toEqual({ index: false, follow: false });
      expect(buildSiteMetadata("ru", path).robots).toEqual({ index: false, follow: false });
    },
  );

  it("the home page is indexable and names both versions", () => {
    const meta = buildSiteMetadata("ru", "/");
    expect(meta.robots).toBeUndefined();
    expect(meta.alternates?.canonical).toBe("/ru");
    expect(meta.alternates?.languages).toMatchObject({ en: "/", ru: "/ru", "x-default": "/" });
  });

  it("outputs verification codes from the environment", () => {
    vi.stubEnv("GOOGLE_SITE_VERIFICATION", "g-code");
    vi.stubEnv("YANDEX_VERIFICATION", "");
    expect(buildSiteMetadata("en", "/").verification).toEqual({ google: "g-code" });
  });
});

describe("buildBaseMetadata", () => {
  it("depends on the language only: no per-page parts", async () => {
    const { buildBaseMetadata } = await import("./siteMetadata");
    const meta = buildBaseMetadata("ru");
    expect(meta.alternates).toBeUndefined();
    expect(meta.robots).toBeUndefined();
    expect(meta.title).toMatchObject({ template: "%s | CineMate" });
  });
});
