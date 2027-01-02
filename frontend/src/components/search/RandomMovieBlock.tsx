"use client";

import { Dices, SearchX } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { FeedFilters } from "@/components/FeedFilters";
import { AppLink } from "@/components/ui/AppLink";
import { BookmarkButton } from "@/components/ui/BookmarkButton";
import { Button } from "@/components/ui/Button";
import { Poster } from "@/components/ui/Poster";
import { RatingBadge } from "@/components/ui/RatingBadge";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { deleteWatchlist, getRandom, postWatchlist } from "@/lib/api";
import { GOALS, trackGoal } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { cardRatings, ratingSource } from "@/lib/feedCard";
import type { FeedFilterState, FeedOptions } from "@/lib/feedFilters";
import { useHref, useLocale, useT } from "@/lib/LocaleProvider";
import { formatRuntime } from "@/lib/movie";
import { WANT_LIST_HREF } from "@/lib/profile";
import { addShown, loadSaved, randomKey, save, type RandomMovie } from "@/lib/randomMovie";
import { planSearchAction } from "@/lib/search";
import { useDeferredAction } from "@/lib/useDeferredAction";

type Status = "loading" | "ready" | "empty" | "error";

/** "Series · 2021 · 2 h 35 min · Drama, Thriller": parts without data are left out. */
function meta(movie: RandomMovie, t: ReturnType<typeof useT>): string {
  return [
    movie.type === "tv" ? t("ui.seriesBadge") : null,
    movie.year,
    formatRuntime(movie.runtime, t),
    movie.genres.slice(0, 3).join(", ") || null,
  ]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
}

/**
 * "Not sure what to watch?" on the empty search page: one random good movie with the chips of
 * the feed above it. The previous card stays on the screen while the next one is asked for, so
 * nothing jumps; the focus stays on "Another movie" and a polite live region reads the new
 * title. The movie shown (and the chips) are kept in the tab, so "Back" from the movie page
 * brings the same one. Must be used under a `ToastProvider`.
 */
export function RandomMovieBlock({
  options,
  page = "search",
  initial,
  fixed,
  label,
}: {
  options: FeedOptions | null;
  /** Where the block stands; sent with the `random_movie` goal. */
  page?: "search" | "random";
  /**
   * `/random` only: the movie that is already in the server HTML (a card, so nothing jumps when
   * the script starts), or `null` when the server could not get one (the block asks itself).
   * Without it the block starts empty, as on the search page.
   */
  initial?: RandomMovie | null;
  /**
   * `/random/series` and `/random/<genre>`: the type or genre the page is about. The chips are
   * not shown (the choice is made), every draw keeps this filter, and what the tab keeps is
   * kept apart from the other pages.
   */
  fixed?: FeedFilterState;
  /** The accessible name of the block on a page of its own (the heading of the page). */
  label?: string;
}) {
  const t = useT();
  const lang = useLocale();
  const toHref = useHref();
  const toast = useToast();
  const deferred = useDeferredAction();
  const base = useMemo<FeedFilterState>(() => fixed ?? {}, [fixed]);
  const storeKey = randomKey(fixed);
  const [filters, setFilters] = useState<FeedFilterState>(base);
  const standalone = page === "random";
  const [movie, setMovie] = useState<RandomMovie | null>(initial ?? null);
  const [wanted, setWanted] = useState(false);
  const [status, setStatus] = useState<Status>(
    initial ? "ready" : initial === null ? "error" : "loading",
  );
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState("");
  const shown = useRef<number[]>([]);
  const controller = useRef<AbortController | null>(null);
  const seq = useRef(0);

  function draw(next: FeedFilterState, byUser: boolean) {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const id = ++seq.current;
    setBusy(true);
    if (byUser) trackGoal(GOALS.randomMovie, lang, undefined, { page });
    getRandom(next, shown.current, abort.signal)
      .then((answer) => {
        if (id !== seq.current) return;
        setBusy(false);
        if (!answer.movie) {
          setMovie(null);
          setStatus("empty");
          return;
        }
        shown.current = addShown(shown.current, answer.movie.id);
        setMovie(answer.movie);
        setWanted(false);
        setStatus("ready");
        if (byUser) setAnnounce(t("search.random.announce", { title: answer.movie.title }));
      })
      .catch(() => {
        if (abort.signal.aborted || id !== seq.current) return;
        setBusy(false);
        // A card that is on the screen stays; a failure while it is shown is only told.
        setStatus((s) => {
          if (s === "ready") toast.show({ message: t("search.random.error") });
          return s === "ready" ? s : "error";
        });
      });
  }

  // First paint: what the tab kept ("Back" from the movie), otherwise a new movie.
  useEffect(() => {
    const saved = loadSaved(window.sessionStorage, storeKey);
    if (saved && saved.lang !== lang) {
      // The movie was loaded in another language (or without one): keep the chips, ask anew.
      const kept = { ...saved.filters, ...base };
      setFilters(kept);
      draw(kept, false);
    } else if (saved) {
      shown.current = saved.shown;
      setFilters({ ...saved.filters, ...base });
      setMovie(saved.movie);
      setWanted(saved.wanted);
      setStatus("ready");
    } else if (initial) {
      // The movie of the server HTML stays; it counts as shown.
      shown.current = addShown([], initial.id);
    } else {
      draw(base, false);
    }
    return () => controller.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status === "ready" && movie) {
      save(window.sessionStorage, { filters, shown: shown.current, movie, wanted, lang }, storeKey);
    }
  }, [status, movie, filters, wanted, lang, storeKey]);

  function change(next: FeedFilterState) {
    setFilters(next);
    draw(next, true);
  }

  function again() {
    // `aria-busy` instead of `disabled`: a disabled button would lose the keyboard focus.
    if (!busy) draw(filters, true);
  }

  function toggleWant(item: RandomMovie) {
    const plan = planSearchAction({ user_value: null, wanted }, "want");
    if (!plan) return;
    deferred.run({
      message: t(plan.toast, { title: item.title }),
      link: plan.wantLink ? { text: t("feed.toastWantLink"), href: WANT_LIST_HREF } : undefined,
      errorMessage: t("search.saveError"),
      apply: () => setWanted(plan.patch.wanted === true),
      rollback: () => setWanted(plan.back.wanted === true),
      send: async ({ keepalive }) => {
        if (plan.request.kind === "want") await postWatchlist(item.id, undefined, keepalive);
        else await deleteWatchlist(item.id, keepalive);
      },
    });
  }

  const ratings = movie ? cardRatings(movie.ratings) : [];

  return (
    <section
      aria-labelledby={standalone ? undefined : "random-title"}
      aria-label={standalone ? (label ?? t("random.h1")) : undefined}
      className={cx("max-w-180", !standalone && "mb-6")}
    >
      {!standalone && (
        <>
          <h2 id="random-title" className="text-title font-semibold text-ink">
            {t("search.random.title")}
          </h2>
          <p className="mb-3 text-small text-ink-2">{t("search.random.hint")}</p>
        </>
      )}
      {!fixed && (
        <FeedFilters state={filters} options={options} onChange={(next) => change(next)} />
      )}

      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>

      {status === "loading" && <CardSkeleton />}

      {status === "error" && (
        <div className="flex flex-col items-start gap-3 py-4">
          <p className="text-body text-ink-2">{t("search.random.error")}</p>
          <Button variant="secondary" icon={Dices} onClick={() => draw(filters, true)}>
            {t("common.retry")}
          </Button>
        </div>
      )}

      {status === "empty" && (
        <div className="flex flex-col items-center gap-3 rounded-lg bg-surface-2 px-4 py-8 text-center">
          <SearchX size={24} aria-hidden="true" className="text-ink-2" />
          <p className="text-body font-medium text-ink">{t("feed.filter.emptyTitle")}</p>
          <Button variant="secondary" onClick={() => change(base)}>
            {t("feed.filter.reset")}
          </Button>
        </div>
      )}

      {status === "ready" && movie && (
        <article
          aria-busy={busy || undefined}
          className={cx(
            "grid grid-cols-[112px_1fr] gap-x-4 gap-y-3 md:grid-cols-[176px_1fr] md:gap-x-6",
            "transition-opacity duration-150",
            busy && "opacity-60",
          )}
        >
          <div className="relative row-span-1 md:row-span-3">
            <AppLink
              href={toHref(`/movies/${movie.id}`)}
              tabIndex={-1}
              aria-hidden="true"
              className="block"
            >
              <Poster
                path={movie.poster_path}
                title={movie.title}
                kind={movie.type}
                width={176}
                maxWidth={176}
                decorative
              />
            </AppLink>
            <BookmarkButton
              title={movie.title}
              pressed={wanted}
              onClick={() => toggleWant(movie)}
            />
          </div>
          <div className="min-w-0 md:self-start">
            {standalone ? (
              <h2 className="line-clamp-3 text-title font-semibold text-ink">
                <AppLink href={toHref(`/movies/${movie.id}`)}>{movie.title}</AppLink>
              </h2>
            ) : (
              <h3 className="line-clamp-3 text-title font-semibold text-ink">
                <AppLink href={toHref(`/movies/${movie.id}`)}>{movie.title}</AppLink>
              </h3>
            )}
            <p className="mt-1 text-small text-ink-2">{meta(movie, t)}</p>
            {ratings.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {ratings.map((r) => (
                  <RatingBadge key={r.source} source={ratingSource(r, lang)} value={r.value} />
                ))}
              </div>
            )}
          </div>
          <p className="col-span-2 line-clamp-3 min-h-18 text-body leading-6 text-ink-2 md:col-span-1 md:col-start-2 md:line-clamp-4 md:min-h-24">
            {movie.overview}
          </p>
          <div className="col-span-2 flex flex-wrap items-center gap-3 md:col-span-1 md:col-start-2 md:self-end">
            <Button
              variant="primary"
              icon={Dices}
              aria-busy={busy || undefined}
              onClick={again}
              className={cx(busy && "[&_svg]:animate-spin-fast")}
            >
              {t("search.random.again")}
            </Button>
            <AppLink
              href={toHref(`/movies/${movie.id}`)}
              className="press inline-flex h-11 items-center rounded-full bg-surface-3 px-5 text-body font-medium text-ink hover:bg-hover"
            >
              {t("search.random.open")}
            </AppLink>
          </div>
        </article>
      )}
      {!standalone && (
        <AppLink
          href={toHref("/random")}
          className="mt-3 inline-block text-small font-medium text-link hover:underline"
        >
          {t("random.link")}
        </AppLink>
      )}
    </section>
  );
}

function CardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-[112px_1fr] gap-x-4 gap-y-3 md:grid-cols-[176px_1fr] md:gap-x-6"
    >
      <Skeleton className="row-span-1 aspect-[2/3] w-full md:row-span-3" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
      <Skeleton className="col-span-2 h-18 md:col-span-1 md:col-start-2 md:h-24" />
      <Skeleton className="col-span-2 h-11 w-48 md:col-span-1 md:col-start-2" />
    </div>
  );
}
