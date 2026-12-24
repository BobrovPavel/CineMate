"use client";

import { useRouter } from "next/navigation";

import {
  listUrl,
  SORTS,
  type CatalogFacets,
  type MovieType,
  type Selection,
  type Sort,
} from "@/lib/catalog";
import { localePath } from "@/lib/langPath";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { countryNames } from "@/lib/movie";

export type FiltersCurrent = Selection & { decade?: number; sort: Sort; type?: MovieType };
type Current = FiltersCurrent;

const selectClass =
  "h-11 w-full rounded-lg border bg-surface-2 px-3 text-body text-ink";
const plainBorder = "border-line-strong";
const chosenBorder = "border-accent";

/** Genre, year, decade, country and sort. A change goes to the address of the selection (a path
 *  where the scheme has one, the rest in the query), always inside the current section: films and
 *  series are switched by `SectionSwitch`. */
export function CatalogFilters({
  facets,
  current,
  sorts = SORTS,
  onChange,
  withType = false,
  highlight = false,
  stacked = false,
}: {
  facets: CatalogFacets;
  current: Current;
  /** The sort orders to offer (the ones that change something here); none hides the field. */
  sorts?: readonly Sort[];
  /** Takes the new selection instead of going to its catalogue address (the search screen). */
  onChange?: (next: Current) => void;
  /** Adds the "Type" field (films / series). */
  withType?: boolean;
  /** Outlines the chosen fields with the `accent` colour. */
  highlight?: boolean;
  /** One field per row (the sheet on a phone). */
  stacked?: boolean;
}) {
  const t = useT();
  const lang = useLocale();
  const router = useRouter();
  const names = new Map(
    facets.countries.map(([code]) => [code, countryNames([code], lang)[0]] as const),
  );
  const countries = [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], lang));
  const decades = [...new Set(facets.years.map(([y]) => Math.floor(y / 10) * 10))].sort(
    (a, b) => b - a,
  );

  function go(change: Partial<Current>) {
    const next = { ...current, ...change };
    if ("type" in change && change.type === undefined) delete next.type;
    // A year and a decade together make no sense: the last choice wins.
    if ("year" in change && change.year !== undefined) delete next.decade;
    if ("decade" in change && change.decade !== undefined) delete next.year;
    if (onChange) onChange(next);
    else router.push(localePath(lang, listUrl(next, facets)));
  }

  const num = (value: string) => (value === "" ? undefined : Number(value));
  const border = (chosen: boolean) =>
    `${selectClass} ${highlight && chosen ? chosenBorder : plainBorder}`;
  const field = (label: string, control: React.ReactNode) => (
    <label
      className={`flex flex-col gap-1 text-caption text-ink-2 ${stacked ? "w-full" : "min-w-36 flex-1"}`}
    >
      {label}
      {control}
    </label>
  );
  const any = <option value="">{t("catalog.filter.any")}</option>;

  return (
    <form
      aria-label={t("catalog.filters")}
      onSubmit={(e) => e.preventDefault()}
      className={stacked ? "flex flex-col gap-3" : "flex flex-wrap gap-3"}
    >
      {field(
        t("catalog.filter.genre"),
        <select
          className={border(current.genre !== undefined)}
          value={current.genre ?? ""}
          onChange={(e) => go({ genre: num(e.target.value) })}
        >
          {any}
          {facets.genres.map((g) => (
            <option key={g.id} value={g.id}>
              {lang === "ru" ? g.name_ru : g.name_en}
            </option>
          ))}
        </select>,
      )}
      {field(
        t("catalog.filter.year"),
        <select
          className={border(current.year !== undefined)}
          value={current.year ?? ""}
          onChange={(e) => go({ year: num(e.target.value) })}
        >
          {any}
          {facets.years.map(([year]) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </select>,
      )}
      {field(
        t("catalog.filter.decade"),
        <select
          className={border(current.decade !== undefined)}
          value={current.decade ?? ""}
          onChange={(e) => go({ decade: num(e.target.value) })}
        >
          {any}
          {decades.map((d) => (
            <option key={d} value={d}>
              {d}s
            </option>
          ))}
        </select>,
      )}
      {field(
        t("catalog.filter.country"),
        <select
          className={border(current.country !== undefined)}
          value={current.country ?? ""}
          onChange={(e) => go({ country: e.target.value || undefined })}
        >
          {any}
          {countries.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>,
      )}
      {withType &&
        field(
          t("catalog.filter.type"),
          <select
            className={border(current.type !== undefined)}
            value={current.type ?? ""}
            onChange={(e) =>
              go({ type: e.target.value === "" ? undefined : (e.target.value as MovieType) })
            }
          >
            {any}
            <option value="movie">{t("catalog.type.movie")}</option>
            <option value="tv">{t("catalog.type.tv")}</option>
          </select>,
        )}
      {sorts.length > 0 &&
        field(
          t("catalog.filter.sort"),
          <select
            className={border(false)}
            value={current.sort}
            onChange={(e) => go({ sort: e.target.value as Sort })}
          >
            {sorts.map((sort) => (
              <option key={sort} value={sort}>
                {t(`catalog.sort.${sort}`)}
              </option>
            ))}
          </select>,
        )}
    </form>
  );
}
