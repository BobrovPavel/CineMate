"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { ChevronDown, CircleCheck, EyeOff, Heart } from "lucide-react";
import Link from "next/link";

import {
  fetchCategoryMovies,
  fetchCategoryPrefs,
  postCategoryPref,
  postClearRating,
  postRating,
  type CategoryMovie,
  type CategoryPref,
} from "@/lib/api";
import {
  categoryCount,
  categoryId,
  categoryState,
  dislikedMovies,
  MARKS_CHANGED_EVENT,
  sendDislikeAction,
  shouldLoadMovies,
  stateAction,
  toggleLabelKey,
  toggleOpen,
  withCategoryMovieAt,
  withDislikeGone,
  withoutCategoryMovie,
  withShow,
  type DislikeAction,
} from "@/lib/categories";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { IconButton } from "@/components/ui/IconButton";
import { Poster } from "@/components/ui/Poster";
import { useToast } from "@/components/ui/Toast";
import { cx } from "@/lib/cx";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { displayName, displayTitle } from "@/lib/titles";

type MoviesState = {
  status: "loading" | "ready" | "error";
  movies: CategoryMovie[];
};

/** Profile section: categories moved down by the rule or shown by the user, with a switch. */
export function HiddenCategoriesSection() {
  const t = useT();
  const toast = useToast();
  const [prefs, setPrefs] = useState<CategoryPref[] | null>(null);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const [lists, setLists] = useState<Record<string, MoviesState>>({});
  const [ratingPending, setRatingPending] = useState<Set<string>>(new Set());
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const started = useRef(false);

  const load = useCallback(async () => {
    try {
      setPrefs(await fetchCategoryPrefs());
    } catch {
      setMessage(t("categories.loadError"));
    }
  }, [t]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  async function toggle(category: CategoryPref) {
    const id = categoryId(category);
    if (pending.has(id)) return;
    const next = !category.show;
    setMessage(null);
    setPending((s) => new Set(s).add(id));
    setPrefs((prev) => (prev ? withShow(prev, category, next) : prev));
    try {
      await postCategoryPref(category.kind, category.key, next);
    } catch {
      setPrefs((prev) => (prev ? withShow(prev, category, !next) : prev));
      setMessage(t("categories.saveError"));
    } finally {
      setPending((s) => {
        const copy = new Set(s);
        copy.delete(id);
        return copy;
      });
    }
  }

  async function loadMovies(category: CategoryPref) {
    const id = categoryId(category);
    setLists((l) => ({ ...l, [id]: { status: "loading", movies: [] } }));
    try {
      const movies = await fetchCategoryMovies(category.kind, category.key);
      setLists((l) => ({ ...l, [id]: { status: "ready", movies } }));
    } catch {
      setLists((l) => {
        const copy = { ...l };
        delete copy[id]; // not loaded: the next expansion retries
        return { ...copy, [`${id}:error`]: { status: "error", movies: [] } };
      });
    }
  }

  function toggleRow(category: CategoryPref) {
    const id = categoryId(category);
    const open = !openIds.has(id);
    setOpenIds((s) => toggleOpen(s, id));
    setLists((l) => {
      const copy = { ...l };
      delete copy[`${id}:error`];
      return copy;
    });
    if (shouldLoadMovies(open, id in lists, false)) void loadMovies(category);
  }

  /** Optimistic: the movie leaves the list and the count drops at once; a failure undoes both. */
  async function act(
    category: CategoryPref,
    movie: CategoryMovie,
    action: DislikeAction,
  ) {
    const cid = categoryId(category);
    const key = `${cid}:${movie.movie_id}`;
    if (ratingPending.has(key)) return;
    const index =
      lists[cid]?.movies.findIndex((m) => m.movie_id === movie.movie_id) ?? -1;
    setMessage(null);
    setRatingPending((s) => new Set(s).add(key));
    setLists((l) =>
      l[cid]
        ? {
            ...l,
            [cid]: {
              ...l[cid],
              movies: withoutCategoryMovie(l[cid].movies, movie.movie_id),
            },
          }
        : l,
    );
    setPrefs((p) => (p ? withDislikeGone(p, category, action) : p));
    try {
      await sendDislikeAction(movie.movie_id, action, {
        rate: postRating,
        clear: postClearRating,
      });
      if (action !== "like")
        window.dispatchEvent(new Event(MARKS_CHANGED_EVENT));
    } catch {
      setLists((l) =>
        l[cid]
          ? {
              ...l,
              [cid]: {
                ...l[cid],
                movies: withCategoryMovieAt(l[cid].movies, movie, index),
              },
            }
          : l,
      );
      setPrefs((p) => (p ? withDislikeGone(p, category, action, true) : p));
      toast.show({ message: t("categories.actionError") });
    } finally {
      setRatingPending((s) => {
        const copy = new Set(s);
        copy.delete(key);
        return copy;
      });
    }
  }

  if (prefs === null && message === null) return null;

  return (
    <section
      aria-labelledby="hidden-categories-title"
      className="mt-10 flex flex-col gap-3"
    >
      <h2
        id="hidden-categories-title"
        className="text-title font-semibold text-ink"
      >
        {t("categories.title")}
      </h2>
      <p className="text-small text-ink-2">{t("categories.hint")}</p>
      {message && (
        <p
          role="alert"
          className="rounded-md bg-danger-soft p-3 text-small text-danger"
        >
          {message}
        </p>
      )}
      {prefs !== null && prefs.length === 0 && (
        <p className="text-small text-ink-2">{t("categories.empty")}</p>
      )}
      {prefs !== null && prefs.length > 0 && (
        <ul className="flex flex-col gap-2">
          {prefs.map((c) => (
            <li
              key={categoryId(c)}
              className="min-w-0 rounded-lg border border-line bg-surface"
            >
              <CategoryRow
                category={c}
                open={openIds.has(categoryId(c))}
                onToggleOpen={() => toggleRow(c)}
                busy={pending.has(categoryId(c))}
                onToggleShow={() => void toggle(c)}
              >
                <MovieList
                  state={
                    lists[categoryId(c)] ?? lists[`${categoryId(c)}:error`]
                  }
                  category={c}
                  pending={ratingPending}
                  onAct={(m, a) => void act(c, m, a)}
                />
              </CategoryRow>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CategoryRow({
  category,
  open,
  onToggleOpen,
  busy,
  onToggleShow,
  children,
}: {
  category: CategoryPref;
  open: boolean;
  onToggleOpen: () => void;
  busy: boolean;
  onToggleShow: () => void;
  children: ReactNode;
}) {
  const locale = useLocale();
  const t = useT();
  const reduced = useReducedMotion();
  const id = categoryId(category);
  const panelId = `category-panel-${id.replace(/[^\w-]/g, "_")}`;
  const name = displayName(category, locale);
  const action = stateAction(categoryState(category));
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggleOpen}
        className="group flex min-h-14 w-full min-w-0 items-center gap-2 rounded-lg p-2 pl-3 text-left"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <Chip selected={category.show}>{name}</Chip>
          <span className="min-w-0 text-small break-words text-ink-2">
            {categoryCount(locale, category)}
          </span>
        </span>
        <span className="relative inline-flex h-9 shrink-0 items-center justify-center gap-2 overflow-hidden rounded-full bg-surface-3 group-hover:bg-hover px-4 text-small font-medium whitespace-nowrap text-ink">
          {t(toggleLabelKey(open))}
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={cx(
              "shrink-0",
              !reduced && "transition-transform duration-200 ease-standard",
              open && "rotate-180",
            )}
          />
        </span>
      </button>
      <div id={panelId} hidden={!open} className="min-w-0 px-3 pb-3">
        <div className="flex flex-col items-start gap-2 py-2">
          <p className="text-small text-ink-2">{t(action.explain)}</p>
          {action.button && action.label && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              aria-label={t(action.label, { name })}
              onClick={onToggleShow}
            >
              {t(action.button)}
            </Button>
          )}
        </div>
        {open && children}
      </div>
    </>
  );
}

function MovieList({
  state,
  category,
  pending,
  onAct,
}: {
  state: MoviesState | undefined;
  category: CategoryPref;
  pending: Set<string>;
  onAct: (movie: CategoryMovie, action: DislikeAction) => void;
}) {
  const locale = useLocale();
  const t = useT();
  if (!state || state.status === "loading") {
    return <p className="py-2 text-ink-2">{t("categories.moviesLoading")}</p>;
  }
  if (state.status === "error") {
    return (
      <p role="alert" className="py-2 text-danger">
        {t("categories.moviesError")}
      </p>
    );
  }
  const movies = dislikedMovies(state.movies);
  if (movies.length === 0) {
    return <p className="py-2">{t("categories.moviesEmpty")}</p>;
  }
  return (
    <ul
      aria-label={t("categories.movies")}
      className="flex flex-col gap-2 py-2"
    >
      {movies.map((m) => {
        const { primary } = displayTitle(m, locale);
        const busy = pending.has(`${categoryId(category)}:${m.movie_id}`);
        return (
          <li key={m.movie_id} className="flex min-w-0 items-center gap-3">
            <Link
              href={`/movies/${m.movie_id}`}
              tabIndex={-1}
              aria-hidden="true"
              className="block w-10 shrink-0"
            >
              <Poster
                path={m.poster_path}
                title={primary}
                decorative
                width={40}
              />
            </Link>
            <div className="flex min-w-0 flex-1 flex-col">
              <Link
                href={`/movies/${m.movie_id}`}
                className="font-semibold break-words text-ink"
              >
                {primary}
              </Link>
              <span className="text-small text-ink-2">
                {m.year ? `${m.year} · ` : ""}
                <span className="text-rose">{t("reaction.dislike")}</span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <IconButton
                icon={Heart}
                tooltip={t("reaction.like")}
                disabled={busy}
                onClick={() => onAct(m, "like")}
                label={t("categories.actionLike", { title: primary })}
              />
              <IconButton
                icon={EyeOff}
                tooltip={t("reaction.hide")}
                disabled={busy}
                onClick={() => onAct(m, "hide")}
                label={t("categories.actionHide", { title: primary })}
              />
              <IconButton
                icon={CircleCheck}
                tooltip={t("reaction.seenShort")}
                disabled={busy}
                onClick={() => onAct(m, "watched")}
                label={t("categories.actionWatched", { title: primary })}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
