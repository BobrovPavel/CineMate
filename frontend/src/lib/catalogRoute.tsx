import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { CatalogOverviewView } from "@/components/catalog/CatalogOverviewView";
import { CatalogView } from "@/components/catalog/CatalogView";
import { siteUrl } from "./brand";
import {
  carryOver,
  catalogPath,
  effectiveSelection,
  legacyType,
  otherType,
  parseCatalogQuery,
  resolveCatalogSegments,
  sectionRoot,
  switchUrl,
  type CatalogFacets,
  type CatalogPageData,
  type MovieType,
  type Selection,
} from "./catalog";
import { isOverviewRequest, overviewTexts, type CatalogOverview } from "./catalogOverview";
import { catalogMetadata, readCatalogRequest, type CatalogRequest } from "./catalogPage";
import { translate } from "./i18n";
import { localePath } from "./langPath";
import { isLang, type Lang } from "./locale";
import {
  fetchCatalogFacets,
  fetchCatalogOverview,
  fetchCatalogPage,
  fetchShowcaseOnServer,
} from "./serverApi";
import type { Showcase } from "./showcase";
import { buildAlternates } from "./siteMetadata";

export type CatalogRouteProps = {
  params: Promise<{ lang: string; segments?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type Loaded =
  | { lang: Lang; state: "missing" }
  | { lang: Lang; state: "error" }
  | { lang: Lang; state: "redirect"; to: string }
  | {
      lang: Lang;
      state: "overview";
      facets: CatalogFacets;
      /** `null` when it failed to load: the page works without shelves and posters. */
      overview: CatalogOverview | null;
      showcase: Showcase | null;
    }
  | {
      lang: Lang;
      state: "ok";
      request: CatalogRequest;
      data: CatalogPageData;
      /** `null` when the other section's counts failed to load: the page works, no switcher. */
      other: CatalogFacets | null;
    };

type RawParams = Record<string, string | string[] | undefined>;

const first = (params: RawParams, key: string) => {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
};

/** Where an old or foreign address goes (308): to the section it belongs to, the genre, year,
 *  country, decade, sort and page kept, what the section has no page for dropped. */
function redirectTo(
  lang: Lang,
  sel: Selection,
  params: RawParams,
  target: CatalogFacets,
): Loaded {
  // Parsed against the target: a genre or country only that section has must survive.
  const query = parseCatalogQuery(params, target);
  const full = effectiveSelection(sel, query);
  const kept = carryOver(full, target);
  // A reduced selection has other pages: the page number would point past the end.
  const same = (Object.keys(full) as (keyof Selection)[]).every((k) => kept[k] === full[k]);
  const page = same ? Number(first(params, "page")) : undefined;
  const url = switchUrl({ ...full, decade: query.decade, sort: query.sort }, target, page);
  return { lang, state: "redirect", to: localePath(lang, url) };
}

/**
 * One section of the catalogue (`/movies` films, `/series` series). Addresses that belong to the
 * other section are redirected there for good: `?type=tv` on `/movies`, a collection the films do
 * not have but the series do (`/movies/genre/talk`), and `?type=movie` loses its parameter.
 */
async function load(props: CatalogRouteProps, type: MovieType): Promise<Loaded> {
  const { lang: raw, segments = [] } = await props.params;
  const lang: Lang = isLang(raw) ? raw : "en";
  const params = await props.searchParams;
  const [facets, other] = await Promise.all([
    fetchCatalogFacets(type),
    fetchCatalogFacets(otherType(type)),
  ]);
  if (!facets) return { lang, state: "error" };
  const path = resolveCatalogSegments(segments, facets);
  const asked = legacyType(params);
  if (asked || !path) {
    // Redirects need the other section; without it nothing can be decided.
    if (!other) return { lang, state: "error" };
  }
  if (asked) {
    // The old filter: the section it names holds the page, `?type=` itself is gone.
    const sel = path ?? resolveCatalogSegments(segments, other!);
    if (!sel) return { lang, state: "missing" };
    return redirectTo(lang, sel, params, asked === type ? facets : other!);
  }
  if (!path) {
    // Series-only pages used to live under `/movies`; nothing else is redirected.
    const elsewhere = type === "movie" ? resolveCatalogSegments(segments, other!) : null;
    return elsewhere
      ? redirectTo(lang, elsewhere, params, other!)
      : { lang, state: "missing" };
  }
  const canonical = catalogPath(path, facets).split("/").slice(2);
  if (canonical.join("/") !== segments.join("/")) {
    // An old address part (`hong-kong-sar-china`): the current one holds the page for good.
    return redirectTo(lang, path, params, facets);
  }
  if (isOverviewRequest(segments, params)) {
    const [overview, showcase] = await Promise.all([
      fetchCatalogOverview(type, lang),
      fetchShowcaseOnServer(lang),
    ]);
    return { lang, state: "overview", facets, overview, showcase };
  }
  const request = readCatalogRequest(segments, params, facets, lang);
  if (!request) return { lang, state: "missing" };
  const result = await fetchCatalogPage(request.apiQuery, lang);
  if (result.status === "missing") return { lang, state: "missing" };
  if (result.status === "error") return { lang, state: "error" };
  return { lang, state: "ok", request, data: result.data, other };
}

/** Head of the collections page: its own title and description, the canonical address and both
 *  language versions. */
export function overviewMetadata(type: MovieType, lang: Lang): Metadata {
  const { title, description } = overviewTexts(type, lang);
  return {
    title,
    description,
    alternates: buildAlternates(lang, sectionRoot(type)),
    openGraph: {
      type: "website",
      title,
      description,
      url: localePath(lang, sectionRoot(type)),
      locale: lang === "ru" ? "ru_RU" : "en_US",
    },
    twitter: { card: "summary", title, description },
  };
}

export function catalogGenerateMetadata(type: MovieType) {
  return async (props: CatalogRouteProps): Promise<Metadata> => {
    const loaded = await load(props, type);
    if (loaded.state === "redirect") permanentRedirect(loaded.to);
    if (loaded.state === "overview") return overviewMetadata(type, loaded.lang);
    if (loaded.state === "ok") return catalogMetadata(loaded.request, loaded.data, loaded.lang);
    return {
      title: translate(loaded.lang)(type === "tv" ? "catalog.nav.series" : "catalog.nav"),
      robots: { index: false, follow: false },
    };
  };
}

export async function CatalogRoute(props: CatalogRouteProps, type: MovieType) {
  const loaded = await load(props, type);
  if (loaded.state === "redirect") permanentRedirect(loaded.to);
  if (loaded.state === "missing") notFound();
  if (loaded.state === "error") {
    // The API is down: a plain notice instead of a cached empty page.
    return (
      <main className="mx-auto w-full max-w-300 px-4 py-10">
        <p className="text-body text-ink-2">{translate(loaded.lang)("catalog.loadError")}</p>
      </main>
    );
  }
  if (loaded.state === "overview") {
    return (
      <CatalogOverviewView
        type={type}
        facets={loaded.facets}
        overview={loaded.overview}
        showcase={loaded.showcase}
        lang={loaded.lang}
        origin={siteUrl().origin}
      />
    );
  }
  return (
    <CatalogView
      request={loaded.request}
      data={loaded.data}
      other={loaded.other}
      lang={loaded.lang}
      origin={siteUrl().origin}
    />
  );
}
