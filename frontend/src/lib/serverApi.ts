import { HOME_REVALIDATE_SECONDS, MOVIE_REVALIDATE_SECONDS } from "./publicCache";
import type { Lang } from "./locale";
import type { PublicMovie } from "./publicMovie";
import type { Showcase } from "./showcase";

const DEFAULT_API_INTERNAL_URL = "http://127.0.0.1:8000";

function apiBase(): string {
  return (process.env.API_INTERNAL_URL || DEFAULT_API_INTERNAL_URL).replace(/\/+$/, "");
}

/** Only the page language is sent: these answers end up in cached HTML shared by all visitors, so
 *  nothing of the visitor may reach them (and nothing personal may come back). */
function publicHeaders(lang: Lang): Headers {
  return new Headers({ "x-page-lang": lang });
}

export type PublicMovieOnServer =
  | { status: "ok"; movie: PublicMovie }
  | { status: "missing" }
  | { status: "error" };

/** The open data of a movie for the page, its head and the 404 check, fetched with nothing of the
 *  visitor. A failure is not an answer about the movie. */
export async function fetchPublicMovie(id: number, lang: Lang): Promise<PublicMovieOnServer> {
  try {
    const response = await fetch(`${apiBase()}/api/public/movies/${id}?lang=${lang}`, {
      headers: publicHeaders(lang),
      next: { revalidate: MOVIE_REVALIDATE_SECONDS },
    });
    if (response.status === 404) return { status: "missing" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", movie: (await response.json()) as PublicMovie };
  } catch {
    return { status: "error" };
  }
}

/** Posters and totals of the home page, in the page language; `null` on any failure. */
export async function fetchShowcaseOnServer(lang: Lang): Promise<Showcase | null> {
  try {
    const response = await fetch(`${apiBase()}/api/showcase`, {
      headers: publicHeaders(lang),
      next: { revalidate: HOME_REVALIDATE_SECONDS },
    });
    return response.ok ? ((await response.json()) as Showcase) : null;
  } catch {
    return null;
  }
}
