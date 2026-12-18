import type { CategoryMode, CategoryMovie, CategoryPref } from "./api";
import { translate, type MessageKey } from "./i18n";
import type { Lang } from "./locale";

type CategoryId = Pick<CategoryPref, "kind" | "key">;

export function categoryId(c: CategoryId): string {
  return `${c.kind}:${c.key}`;
}

/** «вы дизлайкнули 5 из 5» */
export function categoryCount(lang: Lang, c: CategoryPref): string {
  return translate(lang)("categories.count", { n: c.disliked, total: c.rated });
}

/** What the user sees for a category; the API decides it, the frontend never recomputes the rule. */
export type CategoryState = CategoryPref["state"];

export function categoryState(c: CategoryPref): CategoryState {
  return c.state;
}

const STATE_ORDER: Record<CategoryState, number> = {
  hidden: 0,
  hidden_manual: 1,
  shown: 2,
  kept: 3,
};

/** The section order: by the rule, by hand, returned by hand, kept. Stable; does not mutate. */
export function orderCategories(prefs: CategoryPref[]): CategoryPref[] {
  return [...prefs].sort(
    (a, b) => STATE_ORDER[categoryState(a)] - STATE_ORDER[categoryState(b)],
  );
}

/** The movie list is fetched on the first expansion only, never while loading or loaded. */
export function shouldLoadMovies(
  expanded: boolean,
  loaded: boolean,
  loading: boolean,
): boolean {
  return expanded && !loaded && !loading;
}

/** `[...open]` with `id` toggled; does not mutate. */
export function toggleOpen(open: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(open);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** The row button label: the action depends on whether the list is open. */
export function toggleLabelKey(
  open: boolean,
): "categories.close" | "categories.open" {
  return open ? "categories.close" : "categories.open";
}

/** The explanation, the action button and the mode it sets, shown above the movie list. */
export function stateAction(state: CategoryState): {
  explain:
    | "categories.explainHidden"
    | "categories.explainShown"
    | "categories.explainManual"
    | "categories.explainKept";
  button:
    | "categories.bringBack"
    | "categories.moveDown"
    | "categories.stopHide"
    | "categories.hideNow";
  label:
    | "categories.bringBackLabel"
    | "categories.moveDownLabel"
    | "categories.stopHideLabel"
    | "categories.hideNowLabel";
  mode: CategoryMode;
} {
  switch (state) {
    case "hidden":
      return {
        explain: "categories.explainHidden",
        button: "categories.bringBack",
        label: "categories.bringBackLabel",
        mode: "show",
      };
    case "hidden_manual":
      return {
        explain: "categories.explainManual",
        button: "categories.stopHide",
        label: "categories.stopHideLabel",
        mode: "auto",
      };
    case "kept":
      return {
        explain: "categories.explainKept",
        button: "categories.hideNow",
        label: "categories.hideNowLabel",
        mode: "hide",
      };
    default:
      return {
        explain: "categories.explainShown",
        button: "categories.moveDown",
        label: "categories.moveDownLabel",
        mode: "auto",
      };
  }
}

/** What happens to a disliked movie of a category from its list. */
export type DislikeAction = "like" | "hide" | "watched";

/** Only the movies the user disliked: the list explains why the category is lowered. */
export function dislikedMovies(movies: CategoryMovie[]): CategoryMovie[] {
  return movies.filter((m) => m.value === -1);
}

/** The list without one movie (it left the category's dislikes); does not mutate. */
export function withoutCategoryMovie(
  movies: CategoryMovie[],
  movieId: number,
): CategoryMovie[] {
  return movies.filter((m) => m.movie_id !== movieId);
}

/** The list with a movie put back at `index` (rollback), or at the end if out of range. */
export function withCategoryMovieAt(
  movies: CategoryMovie[],
  movie: CategoryMovie,
  index: number,
): CategoryMovie[] {
  if (movies.some((m) => m.movie_id === movie.movie_id)) return movies;
  const copy = [...movies];
  copy.splice(Math.max(0, Math.min(index, copy.length)), 0, movie);
  return copy;
}

/**
 * Counts «N из M» when a disliked movie leaves the category's dislikes: a like keeps it rated,
 * «Скрыть» / «Смотрел» drop the rating (`rated` also falls). `undo` reverses it (rollback).
 */
export function withDislikeGone(
  prefs: CategoryPref[],
  id: CategoryId,
  action: DislikeAction,
  undo = false,
): CategoryPref[] {
  const step = undo ? -1 : 1;
  return prefs.map((c) => {
    if (categoryId(c) !== categoryId(id)) return c;
    const rated = action === "like" ? c.rated : c.rated - step;
    return {
      ...c,
      disliked: Math.max(0, c.disliked - step),
      rated: Math.max(0, rated),
    };
  });
}

/** Browser event: the profile marks lists («Скрытые», «Смотрел без оценки») must reload. */
export const MARKS_CHANGED_EVENT = "cinemate:marks-changed";

/** Sends one action of a disliked movie: a like is a rating, the others clear it with a mark. */
export async function sendDislikeAction(
  movieId: number,
  action: DislikeAction,
  api: {
    rate: (movieId: number, value: 1, keepalive: boolean) => Promise<unknown>;
    clear: (
      movieId: number,
      mark: "watched" | "not_interested",
      keepalive: boolean,
    ) => Promise<unknown>;
  },
  keepalive = false,
): Promise<void> {
  if (action === "like") await api.rate(movieId, 1, keepalive);
  else
    await api.clear(
      movieId,
      action === "hide" ? "not_interested" : "watched",
      keepalive,
    );
}

/** The toast text of an action on a disliked movie (the same words as in the feed). */
export const DISLIKE_TOAST: Record<DislikeAction, MessageKey> = {
  like: "feed.toastLike",
  hide: "feed.toastHide",
  watched: "feed.toastWatched",
};

/**
 * One action on a disliked movie of a category: what the lists look like after it (the movie
 * leaves its list, the counts drop) and how to put them back ("Undo" or a failed request).
 * `null` when the category list is not loaded.
 */
export function leaveCategory(
  lists: Record<string, { movies: CategoryMovie[] } | undefined>,
  prefs: CategoryPref[],
  category: CategoryId,
  movieId: number,
  action: DislikeAction,
): {
  nextMovies: CategoryMovie[];
  nextPrefs: CategoryPref[];
  backMovies: (current: CategoryMovie[]) => CategoryMovie[];
  backPrefs: (current: CategoryPref[]) => CategoryPref[];
} | null {
  const list = lists[categoryId(category)];
  const index = list
    ? list.movies.findIndex((m) => m.movie_id === movieId)
    : -1;
  if (!list || index < 0) return null;
  const movie = list.movies[index];
  return {
    nextMovies: withoutCategoryMovie(list.movies, movieId),
    nextPrefs: withDislikeGone(prefs, category, action),
    backMovies: (current) => withCategoryMovieAt(current, movie, index),
    backPrefs: (current) => withDislikeGone(current, category, action, true),
  };
}
