import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LocaleProvider } from "@/lib/LocaleProvider";
import type { FeedFilterState, FeedOptions } from "@/lib/feedFilters";
import { FeedFilters } from "./FeedFilters";

const options: FeedOptions = {
  genres: [{ id: 35, name: "Comedy", name_ru: "комедия" }],
  types: ["movie", "tv"],
};

const render = (
  state: FeedFilterState = {},
  opts: FeedOptions | null = options,
  lang: "ru" | "en" = "ru",
) =>
  renderToStaticMarkup(
    <LocaleProvider lang={lang}>
      <FeedFilters state={state} options={opts} onChange={() => {}} />
    </LocaleProvider>,
  );

describe("FeedFilters", () => {
  it("shows the five chips in Russian and English", () => {
    const ru = render();
    for (const label of ["Фильмы", "Сериалы", "До 2 часов", "С 2010 года", "Жанр"]) {
      expect(ru).toContain(label);
    }
    const en = render({}, options, "en");
    for (const label of ["Movies", "Series", "Up to 2 hours", "Since 2010", "Genre"]) {
      expect(en).toContain(label);
    }
  });

  it("offers only what the API returned", () => {
    const html = render({}, { genres: [], types: ["movie", "tv"] });
    expect(html).toContain("Фильмы");
    expect(html).toContain("Сериалы");
    expect(html).not.toContain("Жанр");
  });

  it("has no type chips when the API returned one type", () => {
    const html = render({}, { genres: [], types: ["movie"] });
    expect(html).not.toContain("Фильмы");
    expect(html).not.toContain("Сериалы");
    expect(html).toContain("До 2 часов");
  });

  it("puts Genre first", () => {
    const html = render();
    expect(html.indexOf("Жанр")).toBeLessThan(html.indexOf("Фильмы"));
  });

  it("tells a screen reader which chips are on, and gives each a 44 px area", () => {
    const html = render({ maxRuntime: 120 });
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(4);
    expect(html).toContain("h-11");
    expect(html).toContain('role="group"');
  });

  it("shows Reset only while a chip is on", () => {
    expect(render()).not.toContain("Сбросить");
    expect(render({ yearFrom: 2010 })).toContain("Сбросить");
  });

  it("names the chosen genre on its chip", () => {
    expect(render({ genre: 35 })).toContain("комедия");
    expect(render({ genre: 35 }, options, "en")).toContain("Comedy");
  });

  it("keeps the height of the row before the options arrive", () => {
    const html = render({}, null);
    expect(html).toContain("h-11");
    expect(html).toContain("До 2 часов");
    expect(html).toContain("С 2010 года");
    expect(html).not.toContain("Жанр");
    expect(html.match(/aria-hidden="true"/g)).toHaveLength(3);
  });

  it("leaves no stubs once the answer has no options", () => {
    const html = render({}, { genres: [], types: [] });
    expect(html).not.toContain('aria-hidden="true"');
    expect(html.match(/<button/g)).toHaveLength(2);
  });
});
