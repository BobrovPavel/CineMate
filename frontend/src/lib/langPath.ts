import { isLang, type Lang } from "./locale";

/**
 * Addresses of the two language versions: English lives at the root (`/`, `/movies/5`), every
 * other language under its code (`/ru`, `/ru/movies/5`). The language of the interface is taken
 * only from the address (DESIGN.md, "Языки и адреса").
 */
// A literal, not `FALLBACK_LANG`: locale.ts and this file import each other, and reading a constant
// of the other module while the modules load fails depending on the bundle order.
export const DEFAULT_LANG: Lang = "en";

/** Request headers set by the middleware for server components: language and language-free path. */
export const LANG_HEADER = "x-lang";
export const PATH_HEADER = "x-path";

/** Prefix of the internal English routes; the public English address has none (middleware). */
export const INTERNAL_DEFAULT_PREFIX = `/${DEFAULT_LANG}`;

/** A site path (`/movies/5?x=1#y`) in the given language. */
export function localePath(lang: Lang, path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (lang === DEFAULT_LANG) return normalized;
  if (normalized === "/") return `/${lang}`;
  return `/${lang}${normalized}`;
}

/** The language and the language-free path of a pathname: `/ru/movies/5` → `ru`, `/movies/5`. */
export function splitLangPath(pathname: string): { lang: Lang; path: string } {
  const [, first = "", ...rest] = pathname.split("/");
  if (first !== DEFAULT_LANG && isLang(first)) {
    return { lang: first, path: `/${rest.join("/")}` };
  }
  if (first === DEFAULT_LANG) return { lang: DEFAULT_LANG, path: `/${rest.join("/")}` };
  return { lang: DEFAULT_LANG, path: pathname || "/" };
}

/** The same page in another language. */
export function switchLangPath(pathname: string, lang: Lang): string {
  const { path } = splitLangPath(pathname);
  // Keyword collections exist in English only: another language goes to the movie list.
  if (lang !== DEFAULT_LANG && path.startsWith("/movies/keyword/")) {
    return localePath(lang, "/movies");
  }
  return localePath(lang, path);
}

/** Language of an address; used by client code that has no React context. */
export function langFromPathname(pathname: string): Lang {
  return splitLangPath(pathname).lang;
}
