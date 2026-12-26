import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  FLAKE_COUNT,
  inNewYearPeriod,
  loadEnabled,
  makeFlakes,
  newYearAvailable,
  NEWYEAR_KEY,
  parseMode,
  saveEnabled,
  snowLayerMode,
  WIND,
} from "./newyear";

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day, 12);

describe("inNewYearPeriod", () => {
  it.each([
    [d(2026, 12, 15), true],
    [d(2026, 12, 31), true],
    [d(2027, 1, 1), true],
    [d(2027, 1, 15), true],
    [d(2026, 12, 14), false],
    [d(2027, 1, 16), false],
    [d(2026, 7, 1), false],
  ])("%s -> %s", (date, expected) => {
    expect(inNewYearPeriod(date)).toBe(expected);
  });

  it("берёт локальную дату: 23:59 15 января ещё в периоде", () => {
    expect(inNewYearPeriod(new Date(2027, 0, 15, 23, 59))).toBe(true);
    expect(inNewYearPeriod(new Date(2027, 0, 16, 0, 0))).toBe(false);
  });
});

describe("newYearAvailable", () => {
  it("auto следует дате", () => {
    expect(newYearAvailable(d(2026, 12, 20), "auto")).toBe(true);
    expect(newYearAvailable(d(2026, 6, 20), "auto")).toBe(false);
  });
  it("on включает вне периода, off выключает в период", () => {
    expect(newYearAvailable(d(2026, 6, 20), "on")).toBe(true);
    expect(newYearAvailable(d(2026, 12, 20), "off")).toBe(false);
  });
});

describe("parseMode", () => {
  it.each([
    ["on", "on"],
    ["OFF", "off"],
    [" auto ", "auto"],
    ["whatever", "auto"],
    ["", "auto"],
    [undefined, "auto"],
    [null, "auto"],
  ])("%s -> %s", (raw, expected) => {
    expect(parseMode(raw)).toBe(expected);
  });
});

describe("storage", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };

  it("по умолчанию включено, выбор запоминается", () => {
    const s = memory();
    expect(loadEnabled(s)).toBe(true);
    saveEnabled(s, false);
    expect(s.getItem(NEWYEAR_KEY)).toBe("off");
    expect(loadEnabled(s)).toBe(false);
    saveEnabled(s, true);
    expect(loadEnabled(s)).toBe(true);
  });
  it("недоступное хранилище не роняет", () => {
    expect(loadEnabled(broken)).toBe(true);
    expect(() => saveEnabled(broken, false)).not.toThrow();
    expect(loadEnabled(null)).toBe(true);
  });
});

describe("makeFlakes", () => {
  const flakes = makeFlakes();
  it("60 снежинок в заданных пределах", () => {
    expect(flakes).toHaveLength(FLAKE_COUNT);
    for (const f of flakes) {
      expect(f.size).toBeGreaterThanOrEqual(10);
      expect(f.size).toBeLessThanOrEqual(22);
      expect(f.duration).toBeGreaterThanOrEqual(18 - 1e-9);
      expect(f.duration).toBeLessThanOrEqual(36 + 1e-9);
      expect(f.left).toBeGreaterThanOrEqual(0);
      expect(f.left).toBeLessThanOrEqual(100);
      expect(f.delay).toBeLessThanOrEqual(0);
      expect(f.drift).toBeGreaterThanOrEqual(20 * 2 - 1e-9);
    }
  });
  it("ветер слабее: дрейф не больше 70 * WIND", () => {
    expect(WIND).toBe(2);
    for (const f of flakes) expect(f.drift).toBeLessThanOrEqual(70 * WIND + 1e-9);
  });
  it("детерминирована", () => {
    expect(makeFlakes()).toEqual(flakes);
  });
});

// Contrast of the page text on the new-year backgrounds (issue #364: at least 4.5:1).
function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("контраст оформления в globals.css", () => {
  const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
  const token = (theme: "dark" | "light", name: string) => {
    const block = css.split(`[data-newyear="on"][data-theme="${theme}"] {`)[1].split("}")[0];
    return new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)![1];
  };
  const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a: string, b: string, t: number) =>
    "#" +
    hex(a)
      .map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0"))
      .join("");
  // Dark: the gradient box is 112% of the page, so the last 12% of it is never shown.
  const darkEnd = mix("#25405f", "#5b7da0", (1 / 1.12 - 0.55) / 0.45);
  const stops = {
    dark: ["#0d1a30", "#25405f", darkEnd],
    light: ["#7fa7cf", "#b9d2ea", "#e3eef8"],
  } as const;
  it("в CSS задан фактор 112% для тёмного градиента", () => {
    expect(css).toContain("background-size: 100% 112%");
  });
  it("градиенты из задачи есть в CSS", () => {
    for (const stop of ["#0d1a30", "#25405f", "#5b7da0", "#7fa7cf", "#b9d2ea", "#e3eef8"]) {
      expect(css.toLowerCase()).toContain(stop);
    }
  });
  it.each(["dark", "light"] as const)("текст на фоне, тема %s", (theme) => {
    for (const name of ["ink", "ink-2", "ink-3"]) {
      for (const stop of stops[theme]) {
        expect(ratio(token(theme, name), stop), `${name} on ${stop}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // Issue #466: links on the page background and the selected-filter chip.
  const baseAccent = (theme: "dark" | "light") => {
    const block = css.split(`[data-theme="${theme}"] {`)[1].split("}")[0];
    return /--accent:\s*(#[0-9a-fA-F]{6})/.exec(block)![1];
  };
  it("токен --link: в обычном оформлении --accent, в новогоднем --ink", () => {
    for (const theme of ["dark", "light"]) {
      const block = css.split(`[data-theme="${theme}"] {`)[1].split("}")[0];
      expect(block).toContain("--link: var(--accent);");
      expect(block).toContain("--link-strong: var(--accent-strong);");
    }
    for (const theme of ["dark", "light"]) {
      const block = css.split(`[data-newyear="on"][data-theme="${theme}"] {`)[1].split("}")[0];
      expect(block).toContain("--link: var(--ink)");
      expect(block).toContain("--link-strong: var(--ink)");
    }
  });
  it.each(["dark", "light"] as const)("--link (= ink) на всём градиенте, тема %s", (theme) => {
    for (const stop of stops[theme]) {
      expect(ratio(token(theme, "ink"), stop), stop).toBeGreaterThanOrEqual(4.5);
    }
  });
  it.each(["dark", "light"] as const)("accent на сплошном accent-soft, тема %s", (theme) => {
    expect(ratio(baseAccent(theme), token(theme, "accent-soft"))).toBeGreaterThanOrEqual(4.5);
  });
  it("ссылки на фоне страницы не остались text-accent (страж)", () => {
    for (const f of ["catalog/CatalogView.tsx", "catalog/CatalogFeed.tsx", "movie/SimilarPageView.tsx", "movie/SimilarGrid.tsx", "people/PersonView.tsx", "links/CollectionLinks.tsx"]) {
      const src = readFileSync(join(__dirname, "../components", f), "utf8");
      expect(src, f).not.toMatch(/text-accent(-strong)?\b/);
    }
  });
  it("ссылки text-link подчёркнуты в новогоднем оформлении", () => {
    expect(css).toMatch(/\[data-newyear="on"\] \.text-link,\s*\[data-newyear="on"\] \.text-link-strong \{\s*text-decoration: underline/);
  });
});

describe("hatStyle", () => {
  it("scales with the logo height and tilts left", async () => {
    const { hatStyle } = await import("./newyear");
    const a = hatStyle(28);
    const b = hatStyle(40);
    expect(a.transform).toBe("rotate(-15deg)");
    expect(b.width).toBeGreaterThan(a.width);
    expect(a.width / 28).toBeCloseTo(b.width / 40, 1);
    expect(a.top).toBeLessThan(0);
  });
});

describe("snowLayerMode", () => {
  it("на главной снег поверх содержимого", () => {
    expect(snowLayerMode("/")).toBe("front");
  });
  it.each(["/recommendations", "/profile", "/search", "/movie/12", "/onboarding", null, undefined])(
    "на остальных страницах (%s) снег позади",
    (path) => {
      expect(snowLayerMode(path)).toBe("back");
    },
  );
});

describe("sticky bars in the new-year look", () => {
  const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
  it("полоса прилипает ниже гирлянды и стекло на всю ширину окна", () => {
    expect(css).toMatch(/\[data-newyear="on"\] \.ny-bar \{\s*top: calc\(4rem \+ 28px\);/);
    expect(css).toContain("left: calc(50% - 50vw)");
  });
  it("то, что идёт за липкой полосой, получает отступ в 28px гирлянды", () => {
    expect(css).toMatch(
      /\[data-newyear="on"\] \.ny-below-bar \{\s*margin-top: calc\(1\.5rem \+ 28px\);/,
    );
  });
  it("при reduced-transparency и без backdrop-filter фон полосы непрозрачный", () => {
    const block = css.split('.ny-bar.glass::before {')[1].split("/* Snow")[0];
    expect(block).toMatch(/background: var\(--surface\);\s*\n\s*@supports/);
    expect(block).toMatch(/prefers-reduced-transparency: reduce\) \{\s*background: var\(--surface\)/);
    for (const theme of ["dark", "light"]) {
      const vars = css.split(`[data-newyear="on"][data-theme="${theme}"] {`)[1].split("}")[0];
      expect(vars).toContain("--ny-bar-bg");
    }
  });
  it("полосы помечены ny-bar", () => {
    const search = readFileSync(join(__dirname, "../app/[lang]/search/page.tsx"), "utf8");
    const movie = readFileSync(join(__dirname, "../components/MovieView.tsx"), "utf8");
    expect(search).toContain("ny-bar");
    expect(movie).toContain("ny-bar");
  });
});

describe("затухание подсветки без резкой границы (issue #444)", () => {
  const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
  const read = (p: string) => readFileSync(join(__dirname, p), "utf8");

  it("подсветка гаснет маской, а не закрашивается цветом фона", () => {
    expect(css).toMatch(/\.glow-fade\s*\{[^}]*mask-image:\s*linear-gradient\(to bottom, #000, transparent 85%\)/);
    for (const f of ["../components/MovieView.tsx", "../app/[lang]/onboarding/page.tsx"]) {
      const src = read(f);
      expect(src).toContain("glow-fade");
      expect(src).not.toContain("to-canvas to-85%");
    }
  });

  it("светлая новогодняя тема: --glow-opacity 0.08", () => {
    expect(css).toMatch(/\[data-newyear="on"\]\[data-theme="light"\] body \{[^}]*--glow-opacity:\s*0\.08/);
  });

  it("главная: маска на последних 64px только в новогоднем режиме, доп. градиент выключен", () => {
    expect(css).toMatch(/\[data-newyear="on"\] \.hero-island\s*\{[^}]*calc\(100% - 64px\)/);
    expect(css).toMatch(/\[data-newyear="on"\] \.hero-canvas-fade\s*\{[^}]*display:\s*none/);
    const home = read("../app/[lang]/page.tsx");
    expect(home).toContain("hero-island");
    expect(home).toContain("hero-canvas-fade");
  });
});
