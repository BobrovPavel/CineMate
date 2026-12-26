"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { ChevronDown, CircleCheck, EyeOff, Heart } from "lucide-react";
import { AppLink } from "@/components/ui/AppLink";

import {
  fetchCategoryMovies,
  fetchCategoryPrefs,
  postCategoryMode,
  postClearRating,
  postRating,
  type CategoryMovie,
} from "@/lib/api";
import {
  categoryCount,
  categoryId,
  categoryState,
  DISLIKE_TOAST,
  dislikedMovies,
  dropInFeed,
  leaveCategory,
  MARKS_CHANGED_EVENT,
  mergeLoaded,
  restoreRow,
  returnToFeed,
  sendDislikeAction,
  shouldLoadMovies,
  stateAction,
  toggleLabelKey,
  toggleOpen,
  withDislikeGone,
  withoutCategoryMovie,
  type DislikeAction,
  type ListedCategory,
} from "@/lib/categories";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { IconButton } from "@/components/ui/IconButton";
import { Poster } from "@/components/ui/Poster";
import { useDeferredAction } from "@/lib/useDeferredAction";
import { cx } from "@/lib/cx";
import { useHref, useLocale, useT } from "@/lib/LocaleProvider";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { displayName, displayTitle } from "@/lib/titles";

type MoviesState = {
  status: "loading" | "ready" | "error";
  movies: CategoryMovie[];
};

/**
 * Profile section: the categories moved down in the feed right now (by the rule or by hand).
 * A returned category leaves the list at once ("Undo" for 5 s). A category that stops being
 * hidden because of the user's changes in its open movie list stays, saying so, until the list
 * is closed.
 */
export function HiddenCategoriesSection() {
  const t = useT();
  const deferred = useDeferredAction();
  const locale = useLocale();
  const [prefs, setPrefs] = useState<ListedCategory[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [lists, setLists] = useState<Record<string, MoviesState>>({});
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const openRef = useRef(openIds);
  openRef.current = openIds;
  const started = useRef(false);

  const load = useCallback(async () => {
    try {
      const loaded = await fetchCategoryPrefs();
      setPrefs((current) => mergeLoaded(loaded, current ?? [], openRef.current));
    } catch {
      setMessage(t("categories.loadError"));
    }
  }, [t]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  /** The row leaves the list at once; "Undo" puts it back, with no request. */
  function bringBack(category: ListedCategory) {
    const id = categoryId(category);
    const index = (prefs ?? []).findIndex((c) => categoryId(c) === id);
    const wasOpen = openRef.current.has(id);
    setMessage(null);
    deferred.run({
      message: t("categories.toastBack", {
        name: displayName(category, locale),
      }),
      errorMessage: t("categories.saveError"),
      apply: () => {
        setOpenIds((s) => {
          const copy = new Set(s);
          copy.delete(id); // a closed row is not kept by the reload after the request
          return copy;
        });
        setPrefs((p) => (p ? returnToFeed(p, category, false) : p));
      },
      rollback: () => {
        if (wasOpen) setOpenIds((s) => new Set(s).add(id));
        setPrefs((p) => (p ? restoreRow(p, category, index) : p));
      },
      send: async ({ keepalive }) => {
        await postCategoryMode(category.kind, category.key, "show", keepalive);
        await load();
      },
    });
  }

  async function loadMovies(category: ListedCategory) {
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

  function toggleRow(category: ListedCategory) {
    const id = categoryId(category);
    const open = !openIds.has(id);
    setOpenIds((s) => toggleOpen(s, id));
    if (!open) setPrefs((p) => (p ? dropInFeed(p, category) : p));
    setLists((l) => {
      const copy = { ...l };
      delete copy[`${id}:error`];
      return copy;
    });
    if (shouldLoadMovies(open, id in lists, false)) void loadMovies(category);
  }

  /** The movie leaves the list and the count drops at once, with "Undo"; the request is deferred. */
  function act(
    category: ListedCategory,
    movie: CategoryMovie,
    action: DislikeAction,
  ) {
    const cid = categoryId(category);
    const plan = leaveCategory(
      lists,
      prefs ?? [],
      category,
      movie.movie_id,
      action,
    );
    if (!plan) return;
    setMessage(null);
    const setMovies = (update: (movies: CategoryMovie[]) => CategoryMovie[]) =>
      setLists((l) =>
        l[cid]
          ? { ...l, [cid]: { ...l[cid], movies: update(l[cid].movies) } }
          : l,
      );
    deferred.run({
      message: t(DISLIKE_TOAST[action], {
        title: displayTitle(movie, locale).primary,
      }),
      errorMessage: t("categories.actionError"),
      apply: () => {
        setMovies((m) => withoutCategoryMovie(m, movie.movie_id));
        setPrefs((p) => (p ? withDislikeGone(p, category, action) : p));
      },
      rollback: () => {
        setMovies(plan.backMovies);
        setPrefs((p) => (p ? plan.backPrefs(p) : p));
      },
      send: async ({ keepalive }) => {
        await sendDislikeAction(
          movie.movie_id,
          action,
          { rate: postRating, clear: postClearRating },
          keepalive,
        );
        // The other sections of the profile show the new mark only after it is saved.
        if (action !== "like")
          window.dispatchEvent(new Event(MARKS_CHANGED_EVENT));
        // The state and counts come from the API, not from the frontend.
        await load();
      },
    });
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
                onBringBack={() => bringBack(c)}
              >
                <MovieList
                  state={
                    lists[categoryId(c)] ?? lists[`${categoryId(c)}:error`]
                  }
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
  onBringBack,
  children,
}: {
  category: ListedCategory;
  open: boolean;
  onToggleOpen: () => void;
  onBringBack: () => void;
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
          <Chip>{name}</Chip>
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
          <p className="text-small text-ink-2">
            {t(action.explain)}
          </p>
          {action.button && action.label && (
            <Button
              variant="secondary"
              size="sm"
              aria-label={t(action.label, { name })}
              onClick={onBringBack}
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
  onAct,
}: {
  state: MoviesState | undefined;
  onAct: (movie: CategoryMovie, action: DislikeAction) => void;
}) {
  const locale = useLocale();
  const t = useT();
  const toHref = useHref();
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
        return (
          <li key={m.movie_id} className="flex min-w-0 items-center gap-3">
            <AppLink prefetchOnHover
              href={toHref(`/movies/${m.movie_id}`)}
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
            </AppLink>
            <div className="flex min-w-0 flex-1 flex-col">
              <AppLink prefetchOnHover
                href={toHref(`/movies/${m.movie_id}`)}
                className="font-semibold break-words text-ink"
              >
                {primary}
              </AppLink>
              <span className="text-small text-ink-2">
                {m.year ? `${m.year} · ` : ""}
                <span className="text-rose">{t("reaction.dislike")}</span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <IconButton
                icon={Heart}
                tooltip={t("reaction.like")}
                onClick={() => onAct(m, "like")}
                label={t("categories.actionLike", { title: primary })}
              />
              <IconButton
                icon={EyeOff}
                tooltip={t("reaction.hide")}
                onClick={() => onAct(m, "hide")}
                label={t("categories.actionHide", { title: primary })}
              />
              <IconButton
                icon={CircleCheck}
                tooltip={t("reaction.seenShort")}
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
