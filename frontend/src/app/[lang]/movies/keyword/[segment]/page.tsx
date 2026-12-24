import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { KeywordView } from "@/components/catalog/KeywordView";
import { siteUrl } from "@/lib/brand";
import { translate } from "@/lib/i18n";
import {
  KEYWORD_LANG,
  keywordCanonicalRedirect,
  keywordMetadata,
  parseKeywordSegment,
} from "@/lib/keywords";
import { isLang } from "@/lib/locale";
import { parsePageParam } from "@/lib/publicPerson";
import { fetchCatalogPage } from "@/lib/serverApi";

type Props = {
  params: Promise<{ lang: string; segment: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

/** Reads `?page=`: rendered per request, the data behind it is cached. */
export const dynamic = "force-dynamic";

async function parse({ params, searchParams }: Props) {
  const raw = await params;
  const parsed = parseKeywordSegment(raw.segment);
  return {
    lang: isLang(raw.lang) ? raw.lang : KEYWORD_LANG,
    segment: raw.segment,
    id: parsed?.id ?? NaN,
    page: parsePageParam((await searchParams)?.page),
  };
}

const query = (id: number, page: number) =>
  new URLSearchParams({ lang: KEYWORD_LANG, keyword: String(id), page: String(page) }).toString();

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { lang, id, page } = await parse(props);
  if (lang !== KEYWORD_LANG || !Number.isInteger(id) || page === null) {
    return { title: translate(lang)("catalog.nav"), robots: { index: false, follow: false } };
  }
  const result = await fetchCatalogPage(query(id, page), KEYWORD_LANG);
  if (result.status === "ok" && result.data.keyword) {
    return keywordMetadata(result.data.keyword, result.data, page);
  }
  return { title: translate(lang)("catalog.nav"), robots: { index: false, follow: false } };
}

export default async function KeywordPage(props: Props) {
  const { lang, segment, id, page } = await parse(props);
  // Keywords exist in English only: there is no page under another language.
  if (lang !== KEYWORD_LANG || !Number.isInteger(id) || page === null) notFound();
  const result = await fetchCatalogPage(query(id, page), KEYWORD_LANG);
  if (result.status === "missing" || (result.status === "ok" && !result.data.keyword)) notFound();
  // The API is down: fail (not cached) instead of caching an empty page.
  if (result.status === "error") throw new Error("keyword data unavailable");
  const keyword = result.data.keyword!;
  const target = keywordCanonicalRedirect(segment, keyword);
  if (target) permanentRedirect(target);
  return <KeywordView keyword={keyword} data={result.data} origin={siteUrl().origin} />;
}
