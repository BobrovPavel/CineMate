import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { SimilarPageView } from "../../../../../components/movie/SimilarPageView";
import { siteUrl } from "../../../../../lib/brand";
import { translate } from "../../../../../lib/i18n";
import { isLang } from "../../../../../lib/locale";
import { parseMovieSegment } from "../../../../../lib/movieSlug";
import { fetchSimilarPage } from "../../../../../lib/serverApi";
import { similarCanonicalRedirect, similarMetadata } from "../../../../../lib/similarPage";

type Props = { params: Promise<{ lang: string; id: string }> };

/** The same HTML for every visitor of a language, rebuilt in the background at most this often. */
export const revalidate = 3600; // = MOVIE_REVALIDATE_SECONDS (route config must be a literal)

/** Built on first request, then cached. */
export function generateStaticParams() {
  return [];
}

function parse(params: { lang: string; id: string }) {
  const parsed = parseMovieSegment(params.id);
  return {
    lang: isLang(params.lang) ? params.lang : ("en" as const),
    segment: params.id,
    id: parsed?.id ?? NaN,
  };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, id } = parse(await params);
  const result = Number.isInteger(id) ? await fetchSimilarPage(id, lang) : null;
  if (result?.status === "ok") return similarMetadata(result.page, lang);
  return { title: translate(lang)("movie.tabTitle"), robots: { index: false, follow: false } };
}

export default async function SimilarPage({ params }: Props) {
  const { lang, segment, id } = parse(await params);
  if (!Number.isInteger(id)) notFound();
  const result = await fetchSimilarPage(id, lang);
  // No data (or not among the pages): a real 404, never cached as a page.
  if (result.status === "missing") notFound();
  if (result.status === "error") {
    return (
      <main className="mx-auto w-full max-w-300 px-4 py-10">
        <p className="text-body text-ink-2">{translate(lang)("similar.loadError")}</p>
      </main>
    );
  }
  const target = similarCanonicalRedirect(lang, segment, id, result.page);
  if (target) permanentRedirect(target);
  return <SimilarPageView page={result.page} lang={lang} origin={siteUrl().origin} />;
}
