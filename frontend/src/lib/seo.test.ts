import { describe, expect, it } from "vitest";

import { buildRobotsTxt, indexNowKey, isPrivatePath, robotsMeta, verificationMeta } from "./seo";

describe("robots.txt", () => {
  const lines = buildRobotsTxt("https://site.test").split("\n");

  it.each([
    "/api/",
    "/dev",
    "/recommendations",
    "/profile",
    "/search",
    "/login",
    "/onboarding",
    "/ru/dev",
    "/ru/recommendations",
    "/ru/profile",
    "/ru/search",
    "/ru/login",
    "/ru/onboarding",
  ])("closes %s", (path) => {
    expect(lines).toContain(`Disallow: ${path}`);
  });

  it("keeps the home pages and movies open", () => {
    expect(lines).not.toContain("Disallow: /");
    expect(lines).not.toContain("Disallow: /ru");
    expect(lines.some((l) => l.startsWith("Disallow: /movies"))).toBe(false);
  });

  it("has Clean-param for Yandex and the sitemap link", () => {
    expect(lines.find((l) => l.startsWith("Clean-param:"))).toMatch(
      /^Clean-param: utm_source&.*utm_medium.*&yclid.* \/$/,
    );
    expect(lines).toContain("Sitemap: https://site.test/sitemap.xml");
  });
});

describe("noindex", () => {
  it.each(["/recommendations", "/profile", "/search", "/login", "/login/abc", "/login/email/x", "/onboarding"])(
    "%s is personal",
    (path) => {
      expect(isPrivatePath(path)).toBe(true);
      expect(robotsMeta(path)).toEqual({ index: false, follow: false });
    },
  );

  it.each(["/", "/movies/5", "/searching"])("%s stays indexable", (path) => {
    expect(isPrivatePath(path)).toBe(false);
    expect(robotsMeta(path)).toBeUndefined();
  });
});

describe("verification codes", () => {
  it("is absent when the variables are empty", () => {
    expect(verificationMeta({ GOOGLE_SITE_VERIFICATION: " ", YANDEX_VERIFICATION: "" })).toBeUndefined();
  });

  it("maps each code to its tag", () => {
    expect(
      verificationMeta({ GOOGLE_SITE_VERIFICATION: "g", YANDEX_VERIFICATION: "y", BING_VERIFICATION: "b" }),
    ).toEqual({ google: "g", yandex: "y", other: { "msvalidate.01": "b" } });
  });
});

describe("indexNowKey", () => {
  it("accepts a valid key only", () => {
    expect(indexNowKey({ INDEXNOW_KEY: "abcdef0123456789" })).toBe("abcdef0123456789");
    expect(indexNowKey({ INDEXNOW_KEY: "short" })).toBeNull();
    expect(indexNowKey({})).toBeNull();
  });
});
