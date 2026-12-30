import { AppLink } from "@/components/ui/AppLink";

import { CatalogFilters } from "@/components/catalog/CatalogFilters";
import { SectionSwitch } from "@/components/catalog/SectionSwitch";
import { Breadcrumbs } from "@/components/links/Breadcrumbs";
import {
  catalogPath,
  CATALOG_ROOT,
  DEFAULT_SORT,
  formatCount,
  SERIES_ROOT,
  SORTS,
  sectionRoot,
  type CatalogFacets,
  type CatalogItem,
  type MovieType,
} from "@/lib/catalog";
import {
  countryGroups,
  decadeGroups,
  genreTiles,
  OPEN_DECADES,
  overviewJsonLd,
  overviewNote,
  overviewTexts,
  shelfHref,
  shelfMeta,
  shelfTitleKey,
  type CatalogOverview,
  type GenreTile,
  type ShelfKey,
} from "@/lib/catalogOverview";
import { plural, translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { countryNames } from "@/lib/movie";
import { moviePath } from "@/lib/movieSlug";
import { jsonLdScript } from "@/lib/publicMovie";
import type { Showcase } from "@/lib/showcase";
import { tmdbImage } from "@/lib/tmdbImage";

const linkClass = "text-small text-ink underline";

function Shelf({
  shelfKey,
  items,
  type,
  lang,
}: {
  shelfKey: ShelfKey;
  items: CatalogItem[];
  type: MovieType;
  lang: Lang;
}) {
  const t = translate(lang);
  const title = t(shelfTitleKey(shelfKey));
  const id = `shelf-${shelfKey}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id={id} className="font-display text-h2 font-semibold text-ink">
          {title}
        </h2>
        <AppLink
          href={localePath(lang, shelfHref(type, shelfKey))}
          aria-label={t("catalog.shelf.allOf", { shelf: title })}
          className="shrink-0 text-small font-medium text-link underline"
        >
          {t("catalog.shelf.all")}
        </AppLink>
      </div>
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 md:-mx-6 md:scroll-px-6 md:px-6 xl:mx-0 xl:scroll-px-0 xl:px-0">
        {items.map((item) => (
          <li key={item.id} className="w-32 shrink-0 snap-start md:w-40">
            <AppLink
              prefetchOnHover
              href={localePath(
                lang,
                moviePath(item.id, {
                  title: item.title_en,
                  original_title: item.original_title,
                }),
              )}
              className="flex flex-col gap-2"
            >
              {item.poster_path ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={tmdbImage(item.poster_path, "w342")}
                  alt=""
                  loading="lazy"
                  width={160}
                  height={240}
                  className="aspect-[2/3] w-full rounded-md bg-surface-3 object-cover"
                />
              ) : (
                <span className="block aspect-[2/3] w-full rounded-md bg-surface-3" />
              )}
              <span className="line-clamp-2 text-small font-medium break-words text-ink">
                {item.title}
              </span>
              <span className="text-caption text-ink-2 tabular-nums">
                {shelfMeta(item, shelfKey, lang)}
              </span>
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A genre: the name and the count at the top left, two well-known posters at the bottom right,
 *  overlapping, tilted and cut by the lower edge. The text has its own band above the posters, so
 *  it never lies on a poster (on a light one it could not be read). */
function GenreTileLink({
  tile,
  href,
  type,
  lang,
}: {
  tile: GenreTile;
  href: string;
  type: MovieType;
  lang: Lang;
}) {
  const noun = type === "tv" ? "series" : "movie";
  return (
    <li>
      <AppLink
        href={href}
        className="press relative block h-32 overflow-hidden rounded-lg border border-line bg-surface p-3"
      >
        <span className="line-clamp-2 text-small font-semibold break-words text-ink">
          {tile.name}
        </span>
        <span className="block text-caption text-ink-2 tabular-nums">
          {formatCount(tile.count, lang)} {plural(lang, noun, tile.count)}
        </span>
        {tile.posters.map((poster, index) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={poster.id}
            src={tmdbImage(poster.poster_path, "w185")}
            alt=""
            aria-hidden="true"
            loading="lazy"
            width={56}
            height={84}
            className={`absolute top-18 aspect-[2/3] w-14 rounded-sm bg-surface-3 object-cover shadow-pop ${
              index === 0 ? "right-9 -rotate-6" : "right-2 rotate-6"
            }`}
          />
        ))}
      </AppLink>
    </li>
  );
}

function Years({ facets, lang }: { facets: CatalogFacets; lang: Lang }) {
  const t = translate(lang);
  const groups = decadeGroups(facets);
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="overview-years" className="flex flex-col gap-3">
      <h2
        id="overview-years"
        className="font-display text-h2 font-semibold text-ink"
      >
        {t("catalog.overview.years")}
      </h2>
      <div className="flex flex-col gap-2">
        {groups.map(({ decade, years }, index) => (
          <details
            key={decade}
            open={index < OPEN_DECADES}
            className="rounded-lg border border-line bg-surface px-4 py-3"
          >
            <summary className="cursor-pointer text-body font-medium text-ink">
              {t("catalog.overview.decade", { decade })}
            </summary>
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              {years.map((year) => (
                <li key={year}>
                  <AppLink
                    href={localePath(lang, catalogPath({ year }, facets))}
                    className={linkClass}
                  >
                    {year}
                  </AppLink>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}

function Countries({ facets, lang }: { facets: CatalogFacets; lang: Lang }) {
  const t = translate(lang);
  const { shown, rest } = countryGroups(facets);
  if (shown.length === 0) return null;
  const link = (code: string) => (
    <li key={code}>
      <AppLink
        href={localePath(lang, catalogPath({ country: code }, facets))}
        className={linkClass}
      >
        {countryNames([code], lang)[0]}
      </AppLink>
    </li>
  );
  return (
    <section
      aria-labelledby="overview-countries"
      className="flex flex-col gap-3"
    >
      <h2
        id="overview-countries"
        className="font-display text-h2 font-semibold text-ink"
      >
        {t("catalog.overview.countries")}
      </h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-2">{shown.map(link)}</ul>
      {rest.length > 0 && (
        <details>
          <summary className="cursor-pointer text-small font-medium text-link">
            {t("catalog.overview.moreCountries")}
          </summary>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
            {rest.map(link)}
          </ul>
        </details>
      )}
    </section>
  );
}

/** `/movies` and `/series` without a filter: the shelves, then the genres, years and countries
 *  (all of them plain links, so they are in the HTML without JavaScript). */
export function CatalogOverviewView({
  type,
  facets,
  overview,
  showcase,
  lang,
  origin,
}: {
  type: MovieType;
  facets: CatalogFacets;
  /** `null` when it could not be loaded: the page then has no shelves and no posters on tiles. */
  overview: CatalogOverview | null;
  /** The numbers of the home page; `null` when they could not be loaded. */
  showcase: Showcase | null;
  lang: Lang;
  origin: string;
}) {
  const t = translate(lang);
  const { heading } = overviewTexts(type, lang);
  const crumbs = [
    { name: "CineMate", path: "/" },
    { name: heading, path: sectionRoot(type) },
  ];
  const tiles = genreTiles(facets, overview, lang);
  const hasLiked = overview?.shelves.some((s) => s.key === "liked") ?? false;
  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 pb-24 md:px-6 md:py-8 xl:px-8">
      {overviewJsonLd(overview, type, lang, origin, crumbs).map((ld, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }}
        />
      ))}
      <Breadcrumbs crumbs={crumbs} lang={lang} />
      <header className="mb-6 flex flex-col gap-3">
        <h1 className="font-display text-h1 font-semibold break-words text-ink">
          {heading}
        </h1>
        <p className="text-body-lg text-ink-2">
          {overviewNote(showcase, lang)}{" "}
          <AppLink
            href={localePath(lang, "/search")}
            className="text-link underline"
          >
            {t("catalog.overview.search")}
          </AppLink>
          .{" "}
          <AppLink href={localePath(lang, "/random")} className="text-link underline">
            {t("random.link")}
          </AppLink>
        </p>
      </header>
      <div className="mb-10 flex flex-col gap-6">
        <SectionSwitch
          current={type}
          movies={localePath(lang, CATALOG_ROOT)}
          series={localePath(lang, SERIES_ROOT)}
          lang={lang}
        />
        <CatalogFilters
          facets={{ ...facets, genre_year: [], genre_country: [] }}
          sorts={hasLiked ? SORTS : SORTS.filter((s) => s !== "liked")}
          current={{ sort: DEFAULT_SORT }}
        />
      </div>
      <div className="flex flex-col gap-10">
        {overview?.shelves.map((shelf) => (
          <Shelf
            key={shelf.key}
            shelfKey={shelf.key}
            items={shelf.items}
            type={type}
            lang={lang}
          />
        ))}
        {tiles.length > 0 && (
          <section
            aria-labelledby="overview-genres"
            className="flex flex-col gap-3"
          >
            <h2
              id="overview-genres"
              className="font-display text-h2 font-semibold text-ink"
            >
              {t("catalog.overview.genres")}
            </h2>
            <ul className="grid grid-cols-2 gap-3 lg:grid-cols-6">
              {tiles.map((tile) => (
                <GenreTileLink
                  key={tile.id}
                  tile={tile}
                  type={type}
                  lang={lang}
                  href={localePath(
                    lang,
                    catalogPath({ genre: tile.id }, facets),
                  )}
                />
              ))}
            </ul>
          </section>
        )}
        <Years facets={facets} lang={lang} />
        <Countries facets={facets} lang={lang} />
      </div>
      <AppLink
        href={localePath(lang, "/onboarding")}
        className="press mt-10 inline-flex h-13 w-fit items-center rounded-full bg-accent-strong px-6 text-body font-medium text-on-accent"
      >
        {t("catalog.cta")}
      </AppLink>
    </main>
  );
}
