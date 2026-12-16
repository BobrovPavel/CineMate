"use client";

import { ArrowLeft, Bookmark, Film } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ClampedText } from "@/components/ClampedText";
import { EXPLANATION_ICONS } from "@/components/MovieCard";
import { ActionStrip } from "@/components/ui/ActionStrip";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { Explanation } from "@/components/ui/Explanation";
import { Poster } from "@/components/ui/Poster";
import { RatingBadge } from "@/components/ui/RatingBadge";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip } from "@/components/ui/Tooltip";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import {
  ApiError,
  deleteWatchlist,
  fetchMovie,
  postReactionRating,
  deleteSeen,
  postReactionSeen,
  postWatchlist,
  TMDB_PROFILE_BASE,
  type MovieDetail,
} from "@/lib/api";
import { allExplanations, ratingSource, reactionRequest, type FeedReaction } from "@/lib/feedCard";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { backTarget, factRows, pillLabels } from "@/lib/movie";
import {
  feedItemFor,
  canWant,
  initials,
  isMarkToggle,
  isReactionSet,
  isWanted,
  movieMeta,
  reactionState,
  rollbackReaction,
  titleInBar,
  withoutSeenMark,
  withReaction,
  withWanted,
} from "@/lib/movieView";
import { tmdbImage } from "@/lib/tmdbImage";
import { WANT_LIST_HREF } from "@/lib/profile";
import { wantTooltip } from "@/lib/tooltip";
import { displayGenres, displayTitle } from "@/lib/titles";
import { cx } from "@/lib/cx";

type Status = "loading" | "ready" | "error" | "notFound";

/** Height of the global header (`h-16`) the page bar sticks under. */
const HEADER_PX = 64;
const CAST_LIMIT = 15;

export function MovieView({ movieId }: { movieId: number }) {
  return (
    <ToastProvider>
      <MovieScreen movieId={movieId} />
    </ToastProvider>
  );
}

function MovieScreen({ movieId }: { movieId: number }) {
  const router = useRouter();
  const lang = useLocale();
  const t = useT();
  const toast = useToast();
  const [status, setStatus] = useState<Status>("loading");
  const [movie, setMovie] = useState<MovieDetail | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [titleShown, setTitleShown] = useState(false);
  const sessionId = useRef("");
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    sessionId.current = crypto.randomUUID();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    fetchMovie(movieId)
      .then((data) => {
        if (cancelled) return;
        setMovie(data);
        setStatus("ready");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 401) {
          router.replace("/onboarding");
        } else {
          setStatus(e instanceof ApiError && e.status === 404 ? "notFound" : "error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [movieId, attempt, router]);

  // The title appears in the bar once the h1 has scrolled up under it.
  useEffect(() => {
    if (status !== "ready") return;
    const update = () => {
      const el = heading.current;
      if (el) setTitleShown(titleInBar(el.getBoundingClientRect().bottom, HEADER_PX + 44));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [status]);

  const explanations = useMemo(() => {
    if (status !== "ready" || typeof window === "undefined") return [];
    const found = feedItemFor(window.sessionStorage, movieId);
    if (!found) return [];
    return allExplanations(found.item, found.strategy, lang, (b) => displayTitle(b, lang).primary);
  }, [status, movieId, lang]);

  const goBack = () => {
    if (backTarget(window.history.length) === "history") router.back();
    else router.push("/recommendations");
  };

  const react = useCallback(
    async (reaction: FeedReaction) => {
      if (!movie || inFlight.current) return;
      if (isMarkToggle(movie, reaction)) {
        // the pressed "Смотрел" / "Скрыть" again: take the mark off
        inFlight.current = true;
        const previous = movie;
        setMovie(withoutSeenMark(movie));
        try {
          await deleteSeen(movie.id);
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) {
            router.replace("/onboarding");
            return;
          }
          if (e instanceof ApiError && e.status === 404) return; // already off: as wanted
          setMovie((current) => (current ? { ...current, user_mark: previous.user_mark } : current));
          toast.show({
            message: t("movie.saveError"),
            actionLabel: t("common.retry"),
            onAction: () => void react(reaction),
          });
        } finally {
          inFlight.current = false;
        }
        return;
      }
      if (isReactionSet(movie, reaction)) return;
      inFlight.current = true;
      const previous = movie;
      setMovie(withReaction(movie, reaction));
      const request = reactionRequest(reaction, movie.id, sessionId.current);
      try {
        if (request.kind === "rating") {
          await postReactionRating(request.movieId, request.value, request.sessionId);
        } else if (request.kind === "seen") {
          await postReactionSeen(request.movieId, request.type, request.sessionId);
        }
        if (reaction === "hide") {
          toast.show({ message: t("feed.toastHide", { title: movie.display_title }) });
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          router.replace("/onboarding");
          return;
        }
        setMovie((current) => (current ? rollbackReaction(current, previous, reaction) : current));
        toast.show({
          message: t("movie.saveError"),
          actionLabel: t("common.retry"),
          onAction: () => void react(reaction),
        });
      } finally {
        inFlight.current = false;
      }
    },
    [movie, router, t, toast],
  );

  /** The "Буду смотреть" toggle: optimistic, rolled back on a failure. */
  const toggleWant = useCallback(async () => {
    if (!movie || inFlight.current) return;
    inFlight.current = true;
    const previous = movie;
    const on = !isWanted(movie);
    setMovie(withWanted(movie, on));
    try {
      if (on) await postWatchlist(movie.id, sessionId.current);
      else await deleteWatchlist(movie.id);
      toast.show({
        message: t(on ? "feed.toastWant" : "want.removed"),
        link: on ? { text: t("feed.toastWantLink"), href: WANT_LIST_HREF } : undefined,
        actionLabel: on ? t("ui.undo") : undefined,
        onAction: on
          ? () => {
              setMovie((current) => (current ? withWanted(current, false) : current));
              void deleteWatchlist(previous.id).catch(() =>
                toast.show({ message: t("movie.saveError") }),
              );
            }
          : undefined,
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      setMovie((current) => (current ? { ...current, user_mark: previous.user_mark } : current));
      toast.show({
        message: t("movie.saveError"),
        actionLabel: t("common.retry"),
        onAction: () => void toggleWant(),
      });
    } finally {
      inFlight.current = false;
    }
  }, [movie, router, t, toast]);

  const backButton = (
    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={goBack} className="-ml-2">
      {t("movie.back")}
    </Button>
  );

  if (status === "loading") {
    return (
      <main className="mx-auto w-full max-w-300 px-4 py-3 md:px-6 xl:px-8" aria-busy="true">
        {backButton}
        <div className="mt-3 flex flex-col gap-6 md:flex-row md:gap-10">
          <Skeleton className="mx-auto aspect-[2/3] w-60 shrink-0 md:mx-0 md:w-75" />
          <div className="flex flex-1 flex-col gap-3">
            <Skeleton className="h-9 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-20 w-full" />
          </div>
        </div>
        <p className="sr-only">{t("common.loading")}</p>
      </main>
    );
  }

  if (status !== "ready" || !movie) {
    return (
      <main className="mx-auto w-full max-w-300 px-4 py-3 md:px-6 xl:px-8">
        {backButton}
        {status === "notFound" ? (
          <EmptyState
            icon={Film}
            title={t("movie.notFound")}
            action={
              <Link
                href="/recommendations"
                className="press inline-flex h-11 items-center rounded-full bg-accent-strong px-5 text-on-accent"
              >
                {t("movie.toFeed")}
              </Link>
            }
          />
        ) : (
          <ErrorState text={t("movie.loadError")} onRetry={() => setAttempt((n) => n + 1)} />
        )}
      </main>
    );
  }

  const facts = factRows(movie, lang, t).filter((f) => f.key !== "movie.genres");
  const chips = pillLabels(displayGenres(movie, lang), movie.keywords);
  const cast = movie.cast.slice(0, CAST_LIMIT);
  const kind = movie.type;
  const strip = (className: string) => (
    <ActionStrip
      className={className}
      label={movie.display_title}
      state={reactionState(movie)}
      onLike={() => void react("like")}
      onDislike={() => void react("dislike")}
      onWatched={() => void react("watched")}
      onHide={() => void react("hide")}
    />
  );
  const meta = movieMeta(movie, lang, t);
  const wanted = isWanted(movie);
  const wantTip = wantTooltip(t, wanted);
  // Rated means watched: the bookmark is only for a movie that has not been rated.
  const wantButton = (className: string) =>
    canWant(movie) ? (
      <Tooltip title={wantTip.title} text={wantTip.text}>
        {(trigger) => (
          <button
            type="button"
            aria-pressed={wanted}
            onClick={() => void toggleWant()}
            className={cx(
              "press inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 font-medium whitespace-nowrap",
              wanted ? "bg-accent-soft text-accent" : "bg-surface-3 text-ink hover:bg-hover",
              className,
            )}
            {...trigger}
          >
            <Bookmark size={20} aria-hidden="true" fill={wanted ? "currentColor" : "none"} />
            {t("want.label")}
          </button>
        )}
      </Tooltip>
    ) : null;

  return (
    <main className="relative isolate overflow-clip pb-56 md:pb-12">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-136 overflow-hidden">
        {movie.poster_path && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={tmdbImage(movie.poster_path, "w92")}
            alt=""
            className="poster-glow absolute inset-0 size-full scale-125 object-cover"
            style={{ opacity: "var(--glow-opacity)" }}
          />
        )}
        <div className="absolute inset-0 bg-linear-to-b from-transparent to-canvas to-85%" />
        <div className="film-grain absolute inset-0" />
      </div>

      <div className="mx-auto w-full max-w-300 px-4 md:px-6 xl:px-8">
        <div
          className={cx(
            "sticky top-16 z-10 -mx-4 flex h-11 items-center gap-2 border-b px-4 md:-mx-6 md:px-6 xl:-mx-8 xl:px-8",
            titleShown ? "glass" : "border-transparent",
          )}
        >
          {backButton}
          <p
            aria-hidden={!titleShown}
            className={cx(
              "min-w-0 truncate text-small font-semibold transition-opacity duration-200",
              titleShown ? "opacity-100" : "opacity-0",
            )}
          >
            {movie.display_title}
          </p>
        </div>

        <article className="mt-4 flex flex-col gap-8 md:mt-6 md:flex-row md:gap-10">
          <div className="mx-auto w-60 shrink-0 md:mx-0 md:w-75">
            <Poster
              path={movie.poster_path}
              title={movie.display_title}
              kind={kind}
              width={300}
              maxWidth={300}
              priority
              className="shadow-card-hover"
            />
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-6">
            <header className="flex flex-col gap-2">
              <h1
                ref={heading}
                className="font-display text-h1 font-semibold break-words text-ink"
              >
                {movie.display_title}
              </h1>
              {movie.second_title && (
                <p className="text-body break-words text-ink-2">{movie.second_title}</p>
              )}
              {meta && <p className="text-small text-ink-2">{meta}</p>}
              {movie.tagline && (
                <p className="text-small text-ink-2 italic">{movie.tagline}</p>
              )}
            </header>

            {movie.ratings.length > 0 && (
              <section aria-label={t("movie.ratings")}>
                <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
                  {movie.ratings.map((r) => (
                    <li key={r.source} className="shrink-0">
                      <RatingBadge
                        variant="tile"
                        source={ratingSource(r, lang)}
                        value={r.value}
                        scale={r.scale}
                        votes={r.votes}
                        href={r.url}
                        className="min-w-28"
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="hidden items-center gap-3 md:flex">
              {strip("max-w-md -ml-2 flex-1")}
              {wantButton("shrink-0")}
            </div>

            {explanations.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="text-h2 font-semibold">{t("movie.why")}</h2>
                {explanations.map((e) => (
                  <Explanation
                    key={e.kind}
                    lead={e.lead}
                    accent={e.accent || undefined}
                    detail={e.detail}
                    icon={EXPLANATION_ICONS[e.kind]}
                  />
                ))}
              </section>
            )}

            {movie.overview && (
              <section className="flex flex-col gap-1">
                <h2 className="text-h2 font-semibold">{t("movie.overview")}</h2>
                <ClampedText text={movie.overview} className="text-body-lg" />
              </section>
            )}

            {cast.length > 0 && (
              <section>
                <h2 className="mb-3 text-h2 font-semibold">{t("movie.cast")}</h2>
                <ul className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0">
                  {cast.map((p) => (
                    <li key={p.id} className="w-20 shrink-0 text-center">
                      <div className="mx-auto size-16 overflow-hidden rounded-full bg-surface-3">
                        {p.profile_path ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`${TMDB_PROFILE_BASE}${p.profile_path}`}
                            alt={t("movie.photoAlt", { name: p.name })}
                            loading="lazy"
                            decoding="async"
                            className="size-full object-cover"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="flex size-full items-center justify-center text-small font-semibold text-ink-2"
                          >
                            {initials(p.name)}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-small font-medium break-words text-ink">{p.name}</p>
                      {p.character && (
                        <p className="text-caption break-words text-ink-2">{p.character}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {facts.length > 0 && (
              <section>
                <h2 className="mb-3 text-h2 font-semibold">{t("movie.facts")}</h2>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-small">
                  {facts.map((f) => (
                    <div key={f.key} className="min-w-0">
                      <dt className="text-ink-2">{t(f.key)}</dt>
                      <dd className="break-words text-ink">{f.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {chips.length > 0 && (
              <section aria-label={t("movie.tags")}>
                <ul className="flex flex-wrap gap-2">
                  {chips.map((label) => (
                    <li key={label}>
                      <Chip>{label}</Chip>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </article>
      </div>

      <div className="glass fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 border-t px-2 md:hidden">
        {canWant(movie) && <div className="mx-auto max-w-md pt-2">{wantButton("w-full")}</div>}
        {strip("mx-auto max-w-md")}
      </div>
    </main>
  );
}
