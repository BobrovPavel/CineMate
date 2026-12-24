import { splitLangPath } from "./langPath";
import { parsePersonSegment, personCanonicalRedirect } from "./publicPerson";

/** The English name of a person; `null` for an unknown id, a throw on any failure. */
export type PersonNameLookup = (id: number) => Promise<string | null>;

const PERSON_PATH = /^\/people\/([^/]+)\/?$/;

/**
 * Where a request for a person page must be redirected (301): `/people/<id>` and a wrong name go to
 * `/people/<id>-<slug>` in the same language. `null` leaves the request alone: not a person page,
 * an unknown id (the page answers 404) or a lookup failure.
 */
export async function decidePersonRedirect(
  pathname: string,
  lookup: PersonNameLookup,
): Promise<string | null> {
  const { lang, path } = splitLangPath(pathname);
  const segment = PERSON_PATH.exec(path)?.[1];
  if (!segment) return null;
  const parsed = parsePersonSegment(segment);
  if (!parsed) return null;
  try {
    const name = await lookup(parsed.id);
    return name === null ? null : personCanonicalRedirect(lang, segment, parsed.id, name);
  } catch {
    return null;
  }
}

/** Remembers names for `ttlMs` (unknown ids and failures are not remembered). */
export function cachedPersonLookup(
  lookup: PersonNameLookup,
  ttlMs: number,
  now: () => number = Date.now,
  maxEntries = 5000,
): PersonNameLookup {
  const memo = new Map<number, { name: string; until: number }>();
  return async (id) => {
    const hit = memo.get(id);
    if (hit && hit.until > now()) return hit.name;
    const name = await lookup(id);
    if (name !== null) {
      if (memo.size >= maxEntries) memo.clear();
      memo.set(id, { name, until: now() + ttlMs });
    }
    return name;
  };
}
