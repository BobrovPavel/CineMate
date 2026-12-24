import { NextResponse, type NextRequest } from "next/server";

import {
  INTERNAL_DEFAULT_PREFIX,
  LANG_HEADER,
  PATH_HEADER,
  splitLangPath,
} from "./lib/langPath";
import { decideRoot, SESSION_COOKIE } from "./lib/langRouting";
import { LANG_COOKIE } from "./lib/locale";
import { cachedLookup, decideMovieRedirect, type NamesLookup } from "./lib/movieRedirect";
import {
  cachedPersonLookup,
  decidePersonRedirect,
  type PersonNameLookup,
} from "./lib/personRedirect";

const DEFAULT_API_INTERNAL_URL = "http://127.0.0.1:8000";
const POOL_TIMEOUT_MS = 1500;

async function fetchPool(request: NextRequest): Promise<string | null> {
  const base = (process.env.API_INTERNAL_URL || DEFAULT_API_INTERNAL_URL).replace(/\/+$/, "");
  const response = await fetch(`${base}/api/me`, {
    headers: { cookie: `${SESSION_COOKIE}=${request.cookies.get(SESSION_COOKIE)?.value ?? ""}` },
    cache: "no-store",
    signal: AbortSignal.timeout(POOL_TIMEOUT_MS),
  });
  if (!response.ok) return null;
  const me = (await response.json()) as { pool?: string };
  return me.pool ?? null;
}

/** Titles of a movie for its address slug; `null` for an unknown movie, a throw on any failure. */
const fetchNames: NamesLookup = async (id) => {
  const base = (process.env.API_INTERNAL_URL || DEFAULT_API_INTERNAL_URL).replace(/\/+$/, "");
  const response = await fetch(`${base}/api/public/movies/${id}/names`, {
    cache: "no-store",
    signal: AbortSignal.timeout(POOL_TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`names ${response.status}`);
  return (await response.json()) as { title: string; original_title: string | null };
};
const namesLookup = cachedLookup(fetchNames, 10 * 60 * 1000);

/** English name of a person for the address slug (the same in every language version). */
const fetchPersonName: PersonNameLookup = async (id) => {
  const base = (process.env.API_INTERNAL_URL || DEFAULT_API_INTERNAL_URL).replace(/\/+$/, "");
  const response = await fetch(`${base}/api/public/people/${id}?lang=en`, {
    cache: "no-store",
    signal: AbortSignal.timeout(POOL_TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`person ${response.status}`);
  return ((await response.json()) as { name: string }).name;
};
const personNameLookup = cachedPersonLookup(fetchPersonName, 10 * 60 * 1000);

function withHeaders(request: NextRequest, lang: string, path: string): Headers {
  const headers = new Headers(request.headers);
  headers.set(LANG_HEADER, lang);
  headers.set(PATH_HEADER, path);
  return headers;
}

/**
 * English lives at the root, Russian under `/ru`. Pages are routes of one `[lang]` segment, so
 * the English address is rewritten to `/en/...` inside the app (`next.config.ts`; the visitor never
 * sees it).
 * The only redirect is `/` → `/ru` (see `decideRoot`); `/ru/...` is never redirected.
 */
export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const { lang, path } = splitLangPath(pathname);

  // The internal English prefix is not a public address.
  if (pathname === INTERNAL_DEFAULT_PREFIX || pathname.startsWith(`${INTERNAL_DEFAULT_PREFIX}/`)) {
    const url = request.nextUrl.clone();
    url.pathname = path;
    return NextResponse.redirect(url, 308);
  }

  // `/movies/<id>`, `/people/<id>` and a wrong slug: one permanent redirect to the canonical address.
  const target =
    (await decideMovieRedirect(pathname, namesLookup)) ??
    (await decidePersonRedirect(pathname, personNameLookup));
  if (target) {
    const url = request.nextUrl.clone();
    url.pathname = target;
    return NextResponse.redirect(url, 301);
  }

  if (lang === "ru") {
    return NextResponse.next({ request: { headers: withHeaders(request, "ru", path) } });
  }

  if (pathname === "/") {
    const decision = await decideRoot({
      cookieLang: request.cookies.get(LANG_COOKIE)?.value,
      hasSession: request.cookies.has(SESSION_COOKIE),
      fetchPool: () => fetchPool(request),
    });
    if (decision === "redirect-ru") {
      const url = request.nextUrl.clone();
      url.pathname = "/ru";
      const response = NextResponse.redirect(url, 307);
      // Never in a shared cache: it would send everyone, robots included, to /ru.
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
  }

  // The English address is rewritten to `/en/...` by `next.config.ts`: a rewrite made here would
  // keep the page out of the cache.
  return NextResponse.next();
}

export const config = {
  // Pages only: not the API proxy, build output, the image proxy or files with an extension.
  matcher: ["/((?!api/|_next/|tmdb/|.*\\..*).*)"],
};
