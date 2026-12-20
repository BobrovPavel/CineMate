/** How long a cached public page (home, movie) lives before it is rebuilt in the background. */
export const MOVIE_REVALIDATE_SECONDS = 3600;
/** Catalogue pages: the data behind them is cached this long (the page itself is rendered per
 *  request because it reads `?page=`/filters). */
export const CATALOG_REVALIDATE_SECONDS = 3600;
/** Shorter for the home page: if the API was down at render time the page heals quickly. */
export const HOME_REVALIDATE_SECONDS = 600;

/** Paths (language-free) to rebuild when a movie's data changes; `moviePath` is its address with
 *  the slug (`/movies/5-name`) when known. */
export function pathsToRevalidate(movieId: number | null, moviePath?: string): string[] {
  const paths = ["/"];
  if (movieId !== null) paths.push(moviePath ?? `/movies/${movieId}`);
  return paths;
}
