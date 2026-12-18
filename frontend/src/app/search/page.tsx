"use client";

import { CloudOff, SearchX, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { MovieRow } from "@/components/MovieRow";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { SearchField } from "@/components/ui/SearchField";
import { Tooltip } from "@/components/ui/Tooltip";
import { Skeleton } from "@/components/ui/Skeleton";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import {
  ApiError,
  deleteWatchlist,
  postRating,
  postWatchlist,
  resolveMovie,
  searchMovies,
  type SearchResult,
} from "@/lib/api";
import { useScrollAnchor } from "@/lib/useScrollAnchor";
import { loadAnchor } from "@/lib/scrollAnchor";
import { addRecent, loadRecent, removeRecent, saveRecent } from "@/lib/recentSearches";
import {
  isSearchable,
  normalizeQuery,
  resultKey,
  SEARCH_DEBOUNCE_MS,
  updateResult,
} from "@/lib/search";
import { WANT_LIST_HREF } from "@/lib/profile";
import { displayTitle } from "@/lib/titles";
import { useLocale, useT } from "@/lib/LocaleProvider";

const ANCHOR_KEY = "search";
const QUERY_KEY = "cinemate.search.query";

type Status = "idle" | "loading" | "ready" | "unavailable" | "error";

export default function SearchPage() {
  return (
    <ToastProvider>
      <Search />
    </ToastProvider>
  );
}

function Search() {
  const router = useRouter();
  const locale = useLocale();
  const t = useT();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState<string[]>([]);
  const field = useRef<HTMLDivElement>(null);

  useEffect(() => {
    field.current?.querySelector("input")?.focus();
    setRecent(loadRecent(window.localStorage));
    // Back from a movie: the same query, so the same results (and the card) come back.
    if (loadAnchor(window.sessionStorage, ANCHOR_KEY)) {
      try {
        const saved = window.sessionStorage.getItem(QUERY_KEY);
        if (saved) setQuery(saved);
      } catch {
        // Storage blocked: start with an empty query.
      }
    }
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(QUERY_KEY, query);
    } catch {
      // ignore
    }
  }, [query]);

  useScrollAnchor(ANCHOR_KEY, status === "ready" && results.length > 0);

  function store(list: string[]) {
    setRecent(list);
    saveRecent(window.localStorage, list);
  }

  /** A query is kept only once the user commits to it (Enter, open or rate a result). */
  function commit() {
    if (isSearchable(query)) store(addRecent(recent, normalizeQuery(query)));
  }

  useEffect(() => {
    if (!isSearchable(query)) {
      setStatus("idle");
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus("loading");
      try {
        const found = await searchMovies(normalizeQuery(query), controller.signal);
        setResults(found);
        setStatus("ready");
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) {
          router.replace("/onboarding");
        } else if (e instanceof ApiError && e.status === 503) {
          setStatus("unavailable");
        } else {
          setStatus("error");
        }
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, router]);

  function track(key: string, on: boolean) {
    setPending((s) => {
      const copy = new Set(s);
      if (on) copy.add(key);
      else copy.delete(key);
      return copy;
    });
  }

  /** Open the movie page; a result not yet in our catalog is added first. */
  async function open(event: React.MouseEvent, item: SearchResult) {
    commit();
    if (item.movie_id !== null) return;
    event.preventDefault();
    const key = resultKey(item);
    if (pending.has(key)) return;
    track(key, true);
    try {
      const id = (await resolveMovie(item.tmdb_type, item.tmdb_id)).id;
      setResults((prev) => updateResult(prev, key, { movie_id: id }));
      router.push(`/movies/${id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      toast.show({ message: t("search.saveError") });
    } finally {
      track(key, false);
    }
  }

  async function rate(item: SearchResult, value: 1 | -1) {
    const key = resultKey(item);
    if (pending.has(key) || item.user_value === value) return;
    commit();
    track(key, true);
    try {
      let movieId = item.movie_id;
      if (movieId === null) {
        movieId = (await resolveMovie(item.tmdb_type, item.tmdb_id)).id;
        setResults((prev) => updateResult(prev, key, { movie_id: movieId }));
      }
      await postRating(movieId, value);
      // a rating takes the movie off the list
      setResults((prev) => updateResult(prev, key, { user_value: value, wanted: false }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      toast.show({ message: t("search.saveError") });
    } finally {
      track(key, false);
    }
  }

  /** The bookmark: put the movie on the "Буду смотреть" list or take it off. */
  async function want(item: SearchResult) {
    const key = resultKey(item);
    if (pending.has(key)) return;
    commit();
    track(key, true);
    const on = !item.wanted;
    try {
      let movieId = item.movie_id;
      if (movieId === null) {
        movieId = (await resolveMovie(item.tmdb_type, item.tmdb_id)).id;
        setResults((prev) => updateResult(prev, key, { movie_id: movieId }));
      }
      if (on) await postWatchlist(movieId);
      else await deleteWatchlist(movieId);
      setResults((prev) => updateResult(prev, key, { wanted: on }));
      toast.show({
        message: t(on ? "feed.toastWant" : "want.removed"),
        link: on ? { text: t("feed.toastWantLink"), href: WANT_LIST_HREF } : undefined,
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      toast.show({ message: t("search.saveError") });
    } finally {
      track(key, false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-200 px-4 pb-6 md:px-6">
      <div className="glass sticky top-16 z-10 -mx-4 border-b px-4 py-3 md:-mx-6 md:px-6">
        <div
          ref={field}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
        >
          <SearchField
            value={query}
            onValueChange={setQuery}
            maxLength={100}
            placeholder={t("search.label")}
            aria-label={t("search.label")}
          />
        </div>
      </div>

      <div className="mt-4">
        {status === "idle" && (
          <>
            {recent.length > 0 && (
              <section aria-labelledby="recent-title" className="mb-4">
                <h2 id="recent-title" className="mb-2 text-small font-medium text-ink-2">
                  {t("search.recent")}
                </h2>
                <ul className="flex flex-wrap gap-2">
                  {recent.map((q) => (
                    <li key={q} className="inline-flex items-center">
                      <Chip onClick={() => setQuery(q)} className="rounded-r-none pr-2">
                        {q}
                      </Chip>
                      <Tooltip title={t("ui.removeQuery")}>
                        {(trigger) => (
                          <button
                            type="button"
                            aria-label={t("search.removeRecent", { query: q })}
                            onClick={() => store(removeRecent(recent, q))}
                            ref={trigger.ref}
                            className="press inline-flex h-8 w-8 items-center justify-center rounded-r-full bg-surface-3 text-ink-3 hover:bg-hover hover:text-ink"
                          >
                            <X size={14} aria-hidden="true" />
                          </button>
                        )}
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {status === "loading" && (
          <div aria-busy="true" role="status">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex h-22 items-center gap-3 border-b border-line py-2">
                <Skeleton className="aspect-[2/3] w-12 shrink-0" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-4 w-1/3" />
                </div>
              </div>
            ))}
            <p className="sr-only">{t("search.searching")}</p>
          </div>
        )}

        {status === "unavailable" && (
          <EmptyState icon={CloudOff} title={t("search.unavailable")} />
        )}
        {status === "error" && <EmptyState icon={CloudOff} title={t("search.error")} />}
        {status === "ready" && results.length === 0 && (
          <EmptyState
            icon={SearchX}
            title={t("search.emptyTitle")}
            text={t("search.emptyText")}
          />
        )}

        {status === "ready" && results.length > 0 && (
          <ul aria-label={t("search.results")}>
            {results.map((item) => {
              const key = resultKey(item);
              const { primary, secondary } = displayTitle(
                { title: item.title, title_ru: null },
                locale,
              );
              const original =
                item.original_title && item.original_title !== item.title
                  ? item.original_title
                  : secondary;
              return (
                <li key={key} data-anchor-id={key}>
                  <MovieRow
                    title={primary}
                    secondaryTitle={original}
                    posterPath={item.poster_path}
                    kind={item.tmdb_type}
                    meta={[item.tmdb_type === "tv" ? t("ui.seriesBadge") : null, item.year]
                      .filter(Boolean)
                      .join(" · ")}
                    ratings={item.ratings}
                    href={item.movie_id === null ? "#" : `/movies/${item.movie_id}`}
                    onOpen={(e) => void open(e, item)}
                    value={item.user_value}
                    disabled={pending.has(key)}
                    onLike={() => void rate(item, 1)}
                    onDislike={() => void rate(item, -1)}
                    onWant={item.user_value === null ? () => void want(item) : undefined}
                    wanted={item.wanted === true}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
