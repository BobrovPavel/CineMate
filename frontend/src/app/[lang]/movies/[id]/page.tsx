import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { MovieView } from "@/components/MovieView";
import { translate } from "@/lib/i18n";
import { isLang } from "@/lib/locale";
import { fetchMovieOnServer } from "@/lib/serverApi";
import { buildAlternates } from "@/lib/siteMetadata";

type Props = { params: Promise<{ lang: string; id: string }> };

/** The same HTML for every visitor of a language, rebuilt in the background at most this often. */
export const revalidate = 3600; // = MOVIE_REVALIDATE_SECONDS (route config must be a literal)

/** Movie pages are built on first request, then cached. */
export function generateStaticParams() {
  return [];
}

function parse(params: { lang: string; id: string }) {
  // Digits only: `1e3` must not become a second cached copy of movie 1000.
  const id = /^\d+$/.test(params.id) ? Number(params.id) : NaN;
  return { lang: isLang(params.lang) ? params.lang : ("en" as const), id };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, id } = parse(await params);
  const t = translate(lang);
  const result = Number.isInteger(id) ? await fetchMovieOnServer(id, lang) : null;
  return {
    title: result?.status === "ok" ? result.movie.display_title : t("movie.tabTitle"),
    alternates: buildAlternates(lang, `/movies/${id}`),
  };
}

export default async function MoviePage({ params }: Props) {
  const { lang, id } = parse(await params);
  if (!Number.isInteger(id) || id < 1) notFound();
  // An unknown movie is a real 404 (and is not cached as a page).
  if ((await fetchMovieOnServer(id, lang)).status === "missing") notFound();
  return <MovieView movieId={id} />;
}
