import { AppLink } from "@/components/ui/AppLink";

import { CatalogFeed } from "@/components/catalog/CatalogFeed";
import { Breadcrumbs } from "@/components/links/Breadcrumbs";
import { CollectionLinks } from "@/components/links/CollectionLinks";
import { SectionSwitch } from "@/components/catalog/SectionSwitch";
import { CatalogFilters } from "@/components/catalog/CatalogFilters";
import {
  breadcrumbJsonLd,
  catalogPath,
  countrySlug,
  DEFAULT_SORT,
  filterUrl,
  genreSlug,
  itemListJsonLd,
  sectionRoot,
  type CatalogFacets,
  type CatalogPageData,
  type Sort,
  switchUrl,
} from "@/lib/catalog";
import { catalogBreadcrumbs, catalogTexts, type CatalogRequest } from "@/lib/catalogPage";
import { relatedCollections } from "@/lib/internalLinks";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { jsonLdScript } from "@/lib/publicMovie";
import { isKnownRandomSlug, randomPagePath } from "@/lib/randomPages";

/** A catalogue page as the server renders it: heading, the intro with our numbers, filters, the
 *  list with infinite scroll, links to the other selections and structured data. */
export function CatalogView({
  request,
  data,
  other,
  lang,
  origin,
}: {
  request: CatalogRequest;
  data: CatalogPageData;
  /** The counts of the other section, to build the address of the switcher. */
  other: CatalogFacets | null;
  lang: Lang;
  origin: string;
}) {
  const t = translate(lang);
  const { heading, intro } = catalogTexts(request, data, lang);
  const { query, full, facets } = request;
  const crumbs = catalogBreadcrumbs(request, lang);
  const path = catalogPath(request.path, facets);
  // What the query keeps on top of the path (also in the links to the other pages of the list).
  const genre = facets.genres.find((g) => g.id === query.extra.genre);
  const filterQuery: Record<string, string> = {
    ...(genre ? { genre: genreSlug(genre) } : {}),
    ...(query.extra.year !== undefined ? { year: String(query.extra.year) } : {}),
    ...(query.extra.country ? { country: countrySlug(query.extra.country) } : {}),
    ...(query.decade ? { decade: String(query.decade) } : {}),
    ...(query.sort !== DEFAULT_SORT ? { sort: query.sort } : {}),
  };
  // The switcher keeps what the other section has: genre, year, country, decade and sort.
  const selfUrl = localePath(
    lang,
    filterUrl({ ...full, decade: query.decade, sort: query.sort }, facets),
  );
  const otherUrl = other
    ? localePath(lang, switchUrl({ ...full, decade: query.decade, sort: query.sort }, other))
    : null;
  const apiParams = new URLSearchParams(request.apiQuery);
  apiParams.delete("page");

  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 pb-24 md:px-6 md:py-8 xl:px-8">
      {[breadcrumbJsonLd(crumbs, lang, origin), itemListJsonLd(data, lang, origin)].map((ld, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }}
        />
      ))}
      <Breadcrumbs crumbs={crumbs} lang={lang} />
      <header className="mb-6 flex flex-col gap-3">
        <h1 className="font-display text-h1 font-semibold break-words text-ink">{heading}</h1>
        <p className="text-body-lg text-ink-2">{intro}</p>
      </header>
      <div className="mb-8 flex flex-col gap-6">
        {otherUrl && (
          <SectionSwitch
            current={request.type}
            movies={request.type === "movie" ? selfUrl : otherUrl}
            series={request.type === "tv" ? selfUrl : otherUrl}
            lang={lang}
          />
        )}
        <CatalogFilters
          facets={{ ...facets, genre_year: [], genre_country: [] }}
          sorts={data.sorts}
          current={{
            ...full,
            sort: (data.sort as Sort) ?? query.sort,
            ...(query.decade ? { decade: query.decade } : {}),
          }}
        />
      </div>
      {data.items.length > 0 ? (
        <CatalogFeed
          key={request.apiQuery}
          initial={data}
          apiParams={apiParams.toString()}
          path={path}
          filterQuery={filterQuery}
        />
      ) : (
        <p className="text-body text-ink-2">{t("catalog.empty")}</p>
      )}
      <AppLink
        href={localePath(lang, "/onboarding")}
        className="press mt-10 inline-flex h-13 w-fit items-center rounded-full bg-accent-strong px-6 text-body font-medium text-on-accent"
      >
        {t("catalog.cta")}
      </AppLink>
      {!request.filtered && request.seo.index && (
        <CollectionLinks
          title={t("links.seeAlso")}
          links={relatedCollections(request.full, facets, lang)}
          lang={lang}
          className="mt-12"
        />
      )}
      {genre && request.type === "movie" && isKnownRandomSlug(genreSlug(genre)) && (
        <p className="mt-8">
          <AppLink
            href={localePath(lang, randomPagePath(genreSlug(genre)))}
            className="text-body font-medium text-link underline"
          >
            {t("random.page.genreLink")}
          </AppLink>
        </p>
      )}
      <p className="mt-8">
        <AppLink
          href={localePath(lang, sectionRoot(request.type))}
          className="text-body font-medium text-link underline"
        >
          {t("catalog.browse.all")}
        </AppLink>
      </p>
    </main>
  );
}
