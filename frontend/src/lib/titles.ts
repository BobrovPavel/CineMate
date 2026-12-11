export type DisplayTitle = { primary: string; secondary: string | null };

/** Russian title first (original below) when the browser language is Russian. */
export function displayTitle(
  movie: { title: string; title_ru: string | null },
  locale: string,
): DisplayTitle {
  if (locale.toLowerCase().startsWith("ru") && movie.title_ru) {
    return {
      primary: movie.title_ru,
      secondary: movie.title_ru === movie.title ? null : movie.title,
    };
  }
  return { primary: movie.title, secondary: null };
}

/**
 * Genres in the interface language. The API sends both lists (same order), so a cached feed still
 * switches with the language; an answer cached before `genres_ru` existed falls back to `genres`.
 */
export function displayGenres(
  movie: { genres: string[]; genres_ru?: string[] },
  locale: string,
): string[] {
  if (locale.toLowerCase().startsWith("ru") && movie.genres_ru && movie.genres_ru.length > 0) {
    return movie.genres_ru;
  }
  return movie.genres;
}

/** Name of a category (genre, anime, ...) in the interface language; `name_ru` may be missing in a cached answer. */
export function displayName(
  category: { name: string; name_ru?: string },
  locale: string,
): string {
  return locale.toLowerCase().startsWith("ru") && category.name_ru ? category.name_ru : category.name;
}
