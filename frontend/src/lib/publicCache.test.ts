import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PRIVATE_PREFIXES } from "./seo";
import { pathsToRevalidate } from "./publicCache";
import { themeInitScript } from "./theme";

const APP = join(__dirname, "..", "app", "[lang]");
const read = (...parts: string[]) => readFileSync(join(APP, ...parts), "utf8");

describe("cache headers of pages", () => {
  it.each(PRIVATE_PREFIXES)("%s is rendered per request (no-store) and noindex", (prefix) => {
    const layout = read(prefix.slice(1), "layout.tsx");
    expect(layout).toContain('export const dynamic = "force-dynamic"');
    expect(layout).toContain("index: false");
  });

  it("the home and movie pages are cached and rebuilt in the background", () => {
    expect(read("page.tsx")).toMatch(/export const revalidate = 600;/);
    expect(read("movies", "[id]", "page.tsx")).toMatch(/export const revalidate = 3600;/);
    expect(read("page.tsx")).not.toContain("force-dynamic");
  });
});

describe("nothing personal in cached HTML", () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return PRIVATE_PREFIXES.some((p) => `/${name}` === p) ? [] : sources(path);
      return /\.tsx?$/.test(name) && !name.includes(".test.") && !name.includes("not-found") ? [path] : [];
    });
  }

  it("public pages and the shared layout never read cookies or headers", () => {
    const files = [...sources(APP), join(__dirname, "serverApi.ts")];
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/from "next\/headers"/);
      expect(text, file).not.toMatch(/\bcookies\(\)|\bheaders\(\)/);
    }
  });

  it("the server fetches for cached pages send no visitor data", () => {
    const text = readFileSync(join(__dirname, "serverApi.ts"), "utf8");
    expect(text).not.toMatch(/cookie/i);
    expect(text).not.toContain("no-store");
  });
});

describe("pathsToRevalidate", () => {
  it("is the home page, plus the movie when given", () => {
    expect(pathsToRevalidate(null)).toEqual(["/"]);
    expect(pathsToRevalidate(5)).toEqual(["/", "/movies/5"]);
  });
});

describe("themeInitScript", () => {
  it("reads the theme cookie and defaults to dark", () => {
    const script = themeInitScript();
    expect(script).toContain("cinemate_theme");
    expect(script).toContain('"dark"');
    expect(() => new Function(script)).not.toThrow();
  });
});
