import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

import { LocaleProvider } from "@/lib/LocaleProvider";
import type { CatalogFacets } from "@/lib/catalog";
import { EMPTY_SEARCH } from "@/lib/searchFilters";
import { SearchFilters } from "./SearchFilters";

const facets = {
  type: null,
  min_indexable: 0,
  genres: [{ id: 18, name_en: "Drama", name_ru: "драма", count: 5 }],
  years: [[2021, 3], [2012, 2]],
  countries: [["KR", 4]],
  genre_year: [],
  genre_country: [],
} as unknown as CatalogFacets;

const render = (state = EMPTY_SEARCH, sortable = true, lang: "ru" | "en" = "ru") =>
  renderToStaticMarkup(
    <LocaleProvider lang={lang}>
      <SearchFilters facets={facets} state={state} onChange={() => {}} total={214} sortable={sortable} />
    </LocaleProvider>,
  );

describe("SearchFilters", () => {
  it("has all six fields", () => {
    const html = render();
    for (const label of ["Жанр", "Год", "Десятилетие", "Страна", "Тип", "Сортировка"]) {
      expect(html).toContain(label);
    }
  });

  it("hides the sort when there is text", () => {
    expect(render(EMPTY_SEARCH, false)).not.toContain("Сортировка");
  });

  it("outlines only the chosen fields with accent", () => {
    const html = render({ ...EMPTY_SEARCH, genre: 18 });
    expect(html.match(/border-accent/g)).toHaveLength(1);
    expect(render()).not.toContain("border-accent");
  });

  it("shows the number chosen on the button and a chip for each filter", () => {
    const html = render({ ...EMPTY_SEARCH, genre: 18, country: "KR" });
    expect(html).toContain("Фильтры: 2");
    expect(html).toContain("Снять фильтр «драма»");
    expect(html.match(/aria-label="Снять фильтр/g)).toHaveLength(2);
  });

  it("has no chips and no number when nothing is chosen", () => {
    const html = render();
    expect(html).not.toContain("Снять фильтр");
    expect(html).not.toContain("Фильтры: ");
  });

  it("the button opens a dialog", () => {
    expect(render()).toContain('aria-haspopup="dialog"');
  });
});
