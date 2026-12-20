import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CatalogView } from "@/components/catalog/CatalogView";
import { siteUrl } from "./brand";
import type { CatalogPageData } from "./catalog";
import { catalogMetadata, readCatalogRequest, type CatalogRequest } from "./catalogPage";
import { translate } from "./i18n";
import { isLang, type Lang } from "./locale";
import { fetchCatalogFacets, fetchCatalogPage } from "./serverApi";

export type CatalogRouteProps = {
  params: Promise<{ lang: string; segments?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type Loaded =
  | { lang: Lang; state: "missing" }
  | { lang: Lang; state: "error" }
  | { lang: Lang; state: "ok"; request: CatalogRequest; data: CatalogPageData };

async function load(props: CatalogRouteProps): Promise<Loaded> {
  const { lang: raw, segments = [] } = await props.params;
  const lang: Lang = isLang(raw) ? raw : "en";
  const facets = await fetchCatalogFacets();
  if (!facets) return { lang, state: "error" };
  const request = readCatalogRequest(segments, await props.searchParams, facets, lang);
  if (!request) return { lang, state: "missing" };
  const result = await fetchCatalogPage(request.apiQuery, lang);
  if (result.status === "missing") return { lang, state: "missing" };
  if (result.status === "error") return { lang, state: "error" };
  return { lang, state: "ok", request, data: result.data };
}

export async function catalogGenerateMetadata(props: CatalogRouteProps): Promise<Metadata> {
  const loaded = await load(props);
  if (loaded.state === "ok") return catalogMetadata(loaded.request, loaded.data, loaded.lang);
  return {
    title: translate(loaded.lang)("catalog.nav"),
    robots: { index: false, follow: false },
  };
}

export async function CatalogRoute(props: CatalogRouteProps) {
  const loaded = await load(props);
  if (loaded.state === "missing") notFound();
  if (loaded.state === "error") {
    // The API is down: a plain notice instead of a cached empty page.
    return (
      <main className="mx-auto w-full max-w-300 px-4 py-10">
        <p className="text-body text-ink-2">{translate(loaded.lang)("catalog.loadError")}</p>
      </main>
    );
  }
  return (
    <CatalogView
      request={loaded.request}
      data={loaded.data}
      lang={loaded.lang}
      origin={siteUrl().origin}
    />
  );
}
