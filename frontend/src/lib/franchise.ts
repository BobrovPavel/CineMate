/** The franchise is shown from this many public films. */
export const MIN_FRANCHISE_MOVIES = 2;

/** A film of the franchise block; `current` is the movie of the page. */
export type FranchiseMovie = {
  id: number;
  type: "movie" | "tv";
  title: string;
  title_en: string;
  original_title: string | null;
  year: number | null;
  poster_path: string | null;
  current: boolean;
};

/** The public films of the movie's collection, by release year (the server sends two or more). */
export type Franchise = { id: number; name: string; movies: FranchiseMovie[] };
