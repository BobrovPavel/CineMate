import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { PersonView } from "../../../../components/people/PersonView";
import { siteUrl } from "../../../../lib/brand";
import { translate } from "../../../../lib/i18n";
import { isLang } from "../../../../lib/locale";
import {
  englishName,
  parsePageParam,
  parsePersonSegment,
  personCanonicalRedirect,
  personMetadata,
  personPageCount,
} from "../../../../lib/publicPerson";
import { fetchPublicPerson } from "../../../../lib/serverApi";

type Props = {
  params: Promise<{ lang: string; id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

/** Reads `?page=` (long filmographies): rendered per request, the data behind it is cached. */
export const dynamic = "force-dynamic";

async function parse({ params, searchParams }: Props) {
  const raw = await params;
  const parsed = parsePersonSegment(raw.id);
  return {
    lang: isLang(raw.lang) ? raw.lang : ("en" as const),
    segment: raw.id,
    id: parsed?.id ?? NaN,
    page: parsePageParam((await searchParams)?.page),
  };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { lang, id, page } = await parse(props);
  const result = Number.isInteger(id) ? await fetchPublicPerson(id, lang) : null;
  if (result?.status === "ok" && page !== null && page <= personPageCount(result.person)) {
    return personMetadata(result.person, lang, page);
  }
  return { title: translate(lang)("people.tabTitle"), robots: { index: false, follow: false } };
}

export default async function PersonPage(props: Props) {
  const { lang, segment, id, page } = await parse(props);
  if (!Number.isInteger(id) || page === null) notFound();
  const result = await fetchPublicPerson(id, lang);
  // An unknown person is a real 404.
  if (result.status === "missing") notFound();
  // The API is down: fail (not cached) instead of caching an empty page.
  if (result.status === "error") throw new Error("person data unavailable");
  // A wrong name is normally redirected (301) by the middleware; this is the safety net.
  const target = personCanonicalRedirect(lang, segment, id, englishName(result.person));
  if (target) permanentRedirect(target);
  if (page > personPageCount(result.person)) notFound();
  return <PersonView person={result.person} lang={lang} origin={siteUrl().origin} page={page} />;
}
