"use client";

import { SlidersHorizontal, X } from "lucide-react";
import { useRef, useState } from "react";

import { CatalogFilters, type FiltersCurrent } from "@/components/catalog/CatalogFilters";
import { Sheet } from "@/components/ui/Sheet";
import { SORTS, type CatalogFacets, type Sort } from "@/lib/catalog";
import { useLocale, useT } from "@/lib/LocaleProvider";
import {
  activeFilters,
  applyFilters,
  filterCount,
  filterLabel,
  removeFilter,
  type SearchFilterKey,
  type SearchState,
} from "@/lib/searchFilters";

type Props = {
  facets: CatalogFacets;
  state: SearchState;
  /** The new state after a change (the address and the list follow it). */
  onChange: (next: SearchState) => void;
  /** The number the sheet's button offers to show. */
  total: number;
  /** Sort only orders a list without text; with text the order is by match. */
  sortable: boolean;
};

/**
 * The filters under the search field. From 768 px the fields of `CatalogFilters` stand in a
 * row, the chosen ones outlined with `accent`. On a phone one "Filters" button with the number
 * chosen opens a `Sheet` with the same fields; the chosen ones are chips under the button, and
 * each chip takes its filter off.
 */
export function SearchFilters({ facets, state, onChange, total, sortable }: Props) {
  const t = useT();
  const lang = useLocale();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const count = filterCount(state);
  const sorts: readonly Sort[] = sortable ? SORTS : [];

  const current: FiltersCurrent = {
    genre: state.genre,
    year: state.year,
    decade: state.decade,
    country: state.country,
    type: state.type,
    sort: state.sort,
  };
  const apply = (next: FiltersCurrent) => onChange(applyFilters(state, next, facets));
  const typeLabel = (type: "movie" | "tv") => t(`catalog.type.${type}`);
  const chips = activeFilters(state);

  function close() {
    setOpen(false);
    // Safari does not focus a button on click, so the sheet cannot hand the focus back itself.
    window.requestAnimationFrame(() => button.current?.focus());
  }

  return (
    <div>
      <div className="hidden md:block">
        <CatalogFilters
          facets={facets}
          current={current}
          sorts={sorts}
          onChange={apply}
          withType
          highlight
        />
      </div>

      <div className="md:hidden">
        <button
          ref={button}
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="press inline-flex h-11 items-center gap-2 rounded-full bg-surface-3 px-4 text-body font-medium text-ink hover:bg-hover"
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
          {count > 0 ? t("search.filtersButtonCount", { count }) : t("search.filtersButton")}
        </button>
        {chips.length > 0 && (
          <ul aria-label={t("search.chosenFilters")} className="mt-3 flex flex-wrap gap-2">
            {chips.map((key: SearchFilterKey) => {
              const name = filterLabel(key, state, facets, lang, typeLabel);
              return (
                <li key={key}>
                  <button
                    type="button"
                    aria-label={t("search.removeFilter", { name })}
                    onClick={() => onChange(removeFilter(state, key))}
                    className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-accent-soft pr-2 pl-3 text-small font-medium text-accent"
                  >
                    {name}
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <Sheet open={open} onClose={close} title={t("catalog.filters")}>
          <CatalogFilters
            facets={facets}
            current={current}
            sorts={sorts}
            onChange={apply}
            withType
            highlight
            stacked
          />
          <button
            type="button"
            onClick={close}
            className="press mt-4 inline-flex h-12 w-full items-center justify-center rounded-full bg-accent-strong text-body font-medium text-on-accent"
          >
            {t("search.show", { count: total.toLocaleString(lang) })}
          </button>
        </Sheet>
      </div>
    </div>
  );
}
