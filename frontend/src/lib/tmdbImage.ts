/**
 * Images are served through our own domain (`/tmdb/t/p/...`): image.tmdb.org is unreachable
 * from some networks. The proxy itself is configured in `next.config.ts`, which reuses the
 * rules below, so the allow-list lives in one place.
 */

export const TMDB_IMAGE_PROXY_PREFIX = "/tmdb/t/p";

/** Sizes the proxy serves. `original` is deliberately absent: those files are megabytes. */
export const TMDB_IMAGE_SIZES = ["w92", "w185", "w342", "w500", "w780", "h632"] as const;

export type TmdbImageSize = (typeof TMDB_IMAGE_SIZES)[number];

/** Source of the file-name rule: `abc123.jpg` (without the leading slash). */
export const TMDB_FILE_PATTERN = "[A-Za-z0-9]+\\.(?:jpg|jpeg|png)";

const FILE_RE = new RegExp(`^${TMDB_FILE_PATTERN}$`);

/** Value for `Cache-Control`: TMDB image paths are content-addressed, so they never change. */
export const TMDB_IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** Whether `/tmdb/t/p/{size}/{file}` may be fetched from TMDB through the proxy. */
export function isAllowedTmdbImagePath(path: string): boolean {
  const prefix = `${TMDB_IMAGE_PROXY_PREFIX}/`;
  if (!path.startsWith(prefix)) return false;
  const parts = path.slice(prefix.length).split("/");
  if (parts.length !== 2) return false;
  const [size, file] = parts;
  return (TMDB_IMAGE_SIZES as readonly string[]).includes(size) && FILE_RE.test(file);
}

/** Address of a TMDB image on our domain; `path` is TMDB's `/abc.jpg`. */
export function tmdbImage(path: string, size: TmdbImageSize): string {
  return `${TMDB_IMAGE_PROXY_PREFIX}/${size}${path.startsWith("/") ? path : `/${path}`}`;
}
