import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { MANIFEST_COLOR, THEME_COLORS } from "./brand";

// DESIGN.md section 16.1: colours come only from design tokens.
const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const PREFIXES =
  "bg|text|border|ring|ring-offset|outline|fill|stroke|from|via|to|divide|decoration|accent|caret|shadow|placeholder";

// `rose` is both a Tailwind palette name and our token, so it is only forbidden with a shade.
const FORBIDDEN: { name: string; pattern: RegExp }[] = [
  {
    name: "Tailwind palette class",
    pattern: new RegExp(
      `(?<![\\w-])(?:${PREFIXES})-(?:(?:${PALETTE.replace("|rose", "")})-\\d{2,3}|rose-\\d{2,3})(?:/\\d+)?(?![\\w-])`,
    ),
  },
  {
    name: "black/white colour class",
    pattern: new RegExp(`(?<![\\w-])(?:${PREFIXES})-(?:black|white)(?:/\\d+)?(?![\\w-])`),
  },
  { name: "hex colour", pattern: /#[0-9a-fA-F]{3,8}(?![\w-])/ },
];

export function findViolations(source: string): string[] {
  const found: string[] = [];
  source.split("\n").forEach((line, index) => {
    for (const { name, pattern } of FORBIDDEN) {
      const match = pattern.exec(line);
      if (match) found.push(`line ${index + 1}: ${name} "${match[0]}"`);
    }
  });
  return found;
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

describe("findViolations", () => {
  it.each([
    'className="bg-gray-200"',
    'className="text-red-900"',
    'className="hover:bg-amber-100/50"',
    'className="bg-black"',
    'className="text-white"',
    'className="bg-black/80"',
    'const c = "#fff";',
    'style={{ color: "#a1B2c3" }}',
    'className="bg-rose-500"',
  ])("flags %s", (source) => {
    expect(findViolations(source)).not.toEqual([]);
  });

  it.each([
    'className="bg-surface-2 text-ink"',
    'className="text-rose bg-rose-soft"',
    'className="bg-accent-strong text-on-accent"',
    'href="/search#results"',
    'className="text-ink-2 border-line"',
  ])("allows %s", (source) => {
    expect(findViolations(source)).toEqual([]);
  });
});

describe("design tokens", () => {
  it("uses no palette classes or hex colours in .tsx files", () => {
    const violations = tsxFiles(join(__dirname, "..")).flatMap((file) =>
      findViolations(readFileSync(file, "utf8")).map((v) => `${file}: ${v}`),
    );
    expect(violations).toEqual([]);
  });
});

const DARK_SELECTOR = ":root,\n[data-theme=\"dark\"]";

function canvasOf(selector: string): string {
  const css = readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8");
  const block = css.slice(css.indexOf(`${selector} {`));
  const match = /--canvas:\s*(#[0-9a-fA-F]{6})/.exec(block);
  if (!match) throw new Error(`no --canvas in ${selector}`);
  return match[1].toUpperCase();
}

describe("browser-bar colours", () => {
  it("match --canvas of each theme", () => {
    expect(THEME_COLORS.dark).toBe(canvasOf(DARK_SELECTOR));
    expect(THEME_COLORS.light).toBe(canvasOf('[data-theme="light"]'));
  });

  it("gives the manifest the dark canvas", () => {
    expect(MANIFEST_COLOR).toBe(canvasOf(DARK_SELECTOR));
  });

  it("takes the viewport theme-color from THEME_COLORS", () => {
    const source = readFileSync(join(__dirname, "..", "app", "[lang]", "layout.tsx"), "utf8");
    expect(source).toMatch(/themeColor: THEME_COLORS\[/);
  });

  it("takes manifest colours only from brand.ts", () => {
    const source = readFileSync(join(__dirname, "..", "app", "manifest.ts"), "utf8");
    expect(source).toMatch(/background_color: MANIFEST_COLOR/);
    expect(source).toMatch(/theme_color: MANIFEST_COLOR/);
  });
});

describe("dark island", () => {
  const css = readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8");

  it("applies the dark tokens to [data-theme=\"dark\"] as well as :root", () => {
    expect(css).toMatch(/:root,\s*\[data-theme="dark"\]\s*\{\s*color-scheme: dark;/);
  });

  it("marks the home hero as a dark island", () => {
    const page = readFileSync(join(__dirname, "..", "app", "[lang]", "page.tsx"), "utf8");
    expect(page).toMatch(/data-theme="dark"/);
  });
});
