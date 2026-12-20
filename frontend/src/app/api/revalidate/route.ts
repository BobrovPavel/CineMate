import { timingSafeEqual } from "node:crypto";

import { revalidatePath } from "next/cache";

import { LANGUAGES } from "../../../lib/locale";
import { siteUrl } from "../../../lib/brand";
import { movieIndexNowUrls, pingIndexNow } from "../../../lib/indexnow";
import { pathsToRevalidate } from "../../../lib/publicCache";
import { indexNowKey } from "../../../lib/seo";
import { moviePath } from "../../../lib/movieSlug";
import { fetchMovieNames } from "../../../lib/serverFetch";

function tokenMatches(given: string | null, expected: string | undefined): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Rebuild cached public pages right now, e.g. after a movie's data changed:
 * `POST /api/revalidate` with header `x-revalidate-token` (env `REVALIDATE_TOKEN`) and an
 * optional JSON body `{"movie_id": 5}`; with `INDEXNOW_KEY` set, a public movie is also sent to IndexNow. Without the variable set the endpoint is closed.
 */
export async function POST(request: Request): Promise<Response> {
  if (!tokenMatches(request.headers.get("x-revalidate-token"), process.env.REVALIDATE_TOKEN)) {
    return Response.json({ detail: "Forbidden" }, { status: 403 });
  }
  let movieId: number | null = null;
  try {
    const body = (await request.json()) as { movie_id?: unknown };
    if (Number.isInteger(body.movie_id) && (body.movie_id as number) > 0) {
      movieId = body.movie_id as number;
    }
  } catch {
    // No body: only the home page.
  }
  const names = movieId !== null ? await fetchMovieNames(movieId) : null;
  const paths = pathsToRevalidate(
    movieId,
    movieId !== null && names ? moviePath(movieId, names) : undefined,
  ).flatMap((path) =>
    // Internal routes: English pages are cached as `/en/...` (the public address is a rewrite).
    LANGUAGES.map(({ code }) => (path === "/" ? `/${code}` : `/${code}${path}`)),
  );
  for (const path of paths) revalidatePath(path);
  // A public movie changed: tell Yandex and Bing about both versions of its page.
  let indexNow = false;
  const key = indexNowKey();
  if (key && movieId !== null) {
    if (names?.public) {
      const origin = siteUrl().origin;
      indexNow = await pingIndexNow(movieIndexNowUrls(origin, movieId, names), key, origin);
    }
  }
  return Response.json({ revalidated: paths, indexnow: indexNow });
}
