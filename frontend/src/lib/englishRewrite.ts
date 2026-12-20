/** First segments that are not English pages: other languages, the internal `/en` prefix, route
 *  handlers, build output, the image proxy and the sitemap/IndexNow files. */
export const NON_PAGE_ROOTS = ["ru", "en", "api", "_next", "tmdb", "sitemaps", "indexnow"];

/** Path pattern (path-to-regexp) of the English pages that `next.config.ts` rewrites to `/en/...`.
 *  A path with a dot (a file) is not a page. */
export const ENGLISH_PAGE_PATTERN = `(?!(?:${NON_PAGE_ROOTS.join("|")})(?:/|$)|.*\\.).+`;
