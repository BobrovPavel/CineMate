"use client";

import { useRouter } from "next/navigation";

import {
  filterUrl,
  SORTS,
  type CatalogFacets,
  type MovieType,
  type Selection,
  type Sort,
} from "@/lib/catalog";
import { localePath } from "@/lib/langPath";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { countryNames } from "@/lib/movie";

type Current = Selection & { decade?: number; type?: MovieType; sort: Sort };

const selectClass =
  "h-11 w-full rounded-lg border border-line-strong bg-surface-2 px-3 text-body text-ink";

/** Genre, year, decade, country, type and sort. A change goes to the address of the selection
 *  (a path where the scheme has one, the rest in the query). */
export function CatalogFilters({
  facets,
  current,
  sorts = SORTS,
}: {
  facets: CatalogFacets;
  current: Current;
  /** The sort orders to offer (the ones that change something here). */
  sorts?: readonly Sort[];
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
    // A year and a decade together make no sense: the last choice wins.
    if ("year" in change && change.year !== undefined) delete next.decade;
    if ("decade" in change && change.decade !== undefined) delete next.year;
    router.push(localePath(lang, filterUrl(next, facets)));
  }

  const num = (value: string) => (value === "" ? undefined : Number(value));
  const field = (label: string, control: React.ReactNode) => (
    <label className="flex min-w-36 flex-1 flex-col gap-1 text-caption text-ink-2">
      {label}
      {control}
    </label>
  );
  const any = <option value="">{t("catalog.filter.any")}</option>;

  return (
    <form
      aria-label={t("catalog.filters")}
      onSubmit={(e) => e.preventDefault()}
      className="flex flex-wrap gap-3"
    >
      {field(
        t("catalog.filter.genre"),
        <select
          className={selectClass}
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
          className={selectClass}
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
          className={selectClass}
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
          className={selectClass}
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
      {field(
        t("catalog.filter.type"),
        <select
          className={selectClass}
          value={current.type ?? ""}
          onChange={(e) => go({ type: (e.target.value || undefined) as MovieType | undefined })}
        >
          {any}
          <option value="movie">{t("catalog.type.movie")}</option>
          <option value="tv">{t("catalog.type.tv")}</option>
        </select>,
      )}
      {field(
        t("catalog.filter.sort"),
        <select
          className={selectClass}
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
