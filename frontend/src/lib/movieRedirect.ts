import { canonicalRedirect, parseMovieSegment, type SlugNames } from "./movieSlug";
import { splitLangPath } from "./langPath";

export type NamesLookup = (id: number) => Promise<SlugNames | null>;

const MOVIE_PATH = /^\/movies\/([^/]+)\/?$/;

/**
 * Where a request for a movie page must be redirected (301): `/movies/<id>` and a wrong slug go to
 * `/movies/<id>-<slug>` in the same language. `null` leaves the request alone: not a movie page,
 * an unknown movie (the page answers 404) or a lookup failure.
 */
export async function decideMovieRedirect(
  pathname: string,
  lookup: NamesLookup,
): Promise<string | null> {
  const { lang, path } = splitLangPath(pathname);
  const segment = MOVIE_PATH.exec(path)?.[1];
  if (!segment) return null;
  const parsed = parseMovieSegment(segment);
  if (!parsed) return null;
  let names: SlugNames | null = null;
  try {
    names = await lookup(parsed.id);
  } catch {
    return null;
  }
  return names ? canonicalRedirect(lang, segment, parsed.id, names) : null;
}

/** Remembers answers for `ttlMs`, so crawling wrong addresses does not hit the API every time.
 *  Unknown movies and failures are not remembered. */
export function cachedLookup(
  lookup: NamesLookup,
  ttlMs: number,
  now: () => number = Date.now,
  maxEntries = 5000,
): NamesLookup {
  const memo = new Map<number, { names: SlugNames; until: number }>();
  return async (id) => {
    const hit = memo.get(id);
    if (hit && hit.until > now()) return hit.names;
    const names = await lookup(id);
    if (names) {
      if (memo.size >= maxEntries) memo.clear();
      memo.set(id, { names, until: now() + ttlMs });
    }
    return names;
  };
}
