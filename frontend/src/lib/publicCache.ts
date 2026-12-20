/** How long a cached public page (home, movie) lives before it is rebuilt in the background. */
export const MOVIE_REVALIDATE_SECONDS = 3600;
/** Shorter for the home page: if the API was down at render time the page heals quickly. */
export const HOME_REVALIDATE_SECONDS = 600;

/** Paths (language-free) to rebuild when a movie's data changes. */
export function pathsToRevalidate(movieId: number | null): string[] {
  const paths = ["/"];
  if (movieId !== null) paths.push(`/movies/${movieId}`);
  return paths;
}
