"use client";

import { CloudOff, SearchX, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

import { MovieRow } from "@/components/MovieRow";
import { RandomMovieBlock } from "@/components/search/RandomMovieBlock";
import { SearchFilters } from "@/components/search/SearchFilters";
import { AppLink } from "@/components/ui/AppLink";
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
  searchFacets,
  searchMovies,
  searchTitles,
  type SearchResult,
} from "@/lib/api";
import type { CatalogFacets } from "@/lib/catalog";
import { useDeferredAction } from "@/lib/useDeferredAction";
import { useScrollAnchor } from "@/lib/useScrollAnchor";
import { clearAnchor, loadAnchor } from "@/lib/scrollAnchor";
import { addRecent, loadRecent, removeRecent, saveRecent } from "@/lib/recentSearches";
import {
  isSearchable,
  normalizeQuery,
  planSearchAction,
  resultKey,
  SEARCH_DEBOUNCE_MS,
  type SearchAction,
  updateResult,
} from "@/lib/search";
import {
  createLatest,
  filterCount,
  hasText,
  isBlank,
  parseSearchParams,
  resetFilters,
  searchHref,
  titlesParams,
  usesTitlesApi,
  type SearchState,
} from "@/lib/searchFilters";
import type { FeedOptions } from "@/lib/feedFilters";
import { WANT_LIST_HREF } from "@/lib/profile";
import { displayTitle } from "@/lib/titles";
import { GOALS, trackGoal } from "@/lib/analytics";
import { useHref, useLocale, useT } from "@/lib/LocaleProvider";

const ANCHOR_KEY = "search";

/** The chips of "Not sure what to watch?" offer the genres of the catalogue (both sections). */
function randomOptions(facets: CatalogFacets | null): FeedOptions | null {
  if (!facets) return null;
  return {
    genres: facets.genres.map((g) => ({ id: g.id, name: g.name_en, name_ru: g.name_ru })),
    types: ["movie", "tv"],
  };
}
/** How many pages of which address were loaded: "Back" from a movie brings the same list. */
const PAGES_KEY = "cinemate.search.pages";

type Status = "idle" | "loading" | "ready" | "unavailable" | "error";

export default function SearchPage() {
  return (
    <ToastProvider>
      <Suspense>
        <Search />
      </Suspense>
    </ToastProvider>
  );
}

function savedPages(): { href: string; pages: number } | null {
  try {
    const raw = window.sessionStorage.getItem(PAGES_KEY);
    const data = raw ? (JSON.parse(raw) as { href?: unknown; pages?: unknown }) : null;
    if (data && typeof data.href === "string" && typeof data.pages === "number" && data.pages >= 1) {
      return { href: data.href, pages: Math.min(Math.floor(data.pages), 50) };
    }
  } catch {
    // Storage blocked: the list starts from the first page.
  }
  return null;
}

const savedHref = () => savedPages()?.href ?? null;

/** Pages to bring back: those that were on the screen when a movie was opened from this list. */
function loadedPages(href: string): number {
  const saved = savedPages();
  const back = loadAnchor(window.sessionStorage, ANCHOR_KEY) !== null;
  return back && saved && saved.href === href ? saved.pages : 1;
}

function savePages(href: string, pages: number) {
  try {
    window.sessionStorage.setItem(PAGES_KEY, JSON.stringify({ href, pages }));
  } catch {
    // ignore
  }
}

function Search() {
  const router = useRouter();
  const locale = useLocale();
  const t = useT();
  const toHref = useHref();
  const toast = useToast();
  const deferred = useDeferredAction();
  const params = useSearchParams();
  // The address is the state: the first one is read from it, later ones are written to it.
  const [state, setState] = useState<SearchState>(() => parseSearchParams(params));
  const [status, setStatus] = useState<Status>("idle");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState<"idle" | "loading" | "error">("idle");
  const [facets, setFacets] = useState<CatalogFacets | null>(null);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState<string[]>([]);
  const field = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const latest = useRef(createLatest());
  const facetCache = useRef(new Map<string, CatalogFacets>());
  const restored = useRef(false);

  const href = searchHref(state);
  const titlesMode = usesTitlesApi(state);

  useEffect(() => {
    field.current?.querySelector("input")?.focus();
    setRecent(loadRecent(window.localStorage));
    // A saved position belongs to the list it was saved from, not to another address.
    if (savedHref() !== href) clearAnchor(window.sessionStorage, ANCHOR_KEY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function update(next: SearchState) {
    setState(next);
    window.history.replaceState(window.history.state, "", toHref(searchHref(next)));
  }

  useScrollAnchor(ANCHOR_KEY, status === "ready" && results.length > 0);

  function store(list: string[]) {
    setRecent(list);
    saveRecent(window.localStorage, list);
  }

  /** A query is kept only once the user commits to it (Enter, open or rate a result). */
  function commit() {
    if (isSearchable(state.q)) store(addRecent(recent, normalizeQuery(state.q)));
  }

  // The options of the filters: those of the chosen section, kept once fetched.
  useEffect(() => {
    const key = state.type ?? "all";
    const cached = facetCache.current.get(key);
    if (cached) {
      setFacets(cached);
      return;
    }
    const controller = new AbortController();
    searchFacets(state.type, controller.signal)
      .then((data) => {
        facetCache.current.set(key, data);
        setFacets(data);
      })
      .catch(() => {
        // No options: the filters stay hidden, the text search still works.
      });
    return () => controller.abort();
  }, [state.type]);

  useEffect(() => {
    const id = latest.current.next();
    setMore("idle");
    if (isBlank(state) || (!titlesMode && !isSearchable(state.q))) {
      setStatus("idle");
      setResults([]);
      setTotal(0);
      return;
    }
    const controller = new AbortController();
    const fail = (e: unknown) => {
      if (controller.signal.aborted || !latest.current.isCurrent(id)) return;
      if (e instanceof ApiError && e.status === 401) {
        router.replace(toHref("/onboarding"));
      } else if (e instanceof ApiError && e.status === 503) {
        setStatus("unavailable");
      } else {
        setStatus("error");
      }
    };
    const timer = setTimeout(
      async () => {
        setStatus("loading");
        try {
          const wanted = restored.current || !titlesMode ? 1 : null;
          restored.current = true;
          if (!titlesMode) {
            const found = await searchMovies(normalizeQuery(state.q), controller.signal);
            if (!latest.current.isCurrent(id)) return;
            setResults(found);
            setTotal(found.length);
            setPages(1);
            setPage(1);
            setStatus("ready");
            return;
          }
          const query = titlesParams(state);
          const first = await searchTitles(query, 1, controller.signal);
          let items = first.items;
          let last = 1;
          // Back from a movie: the pages that were on the screen come back with the list.
          const pagesWanted = wanted ?? Math.min(loadedPages(href), first.pages);
          while (last < pagesWanted) {
            const next = await searchTitles(query, last + 1, controller.signal);
            items = [...items, ...next.items];
            last = next.page;
          }
          if (!latest.current.isCurrent(id)) return;
          setResults(items);
          setTotal(first.total);
          setPages(first.pages);
          setPage(last);
          setStatus("ready");
        } catch (e) {
          fail(e);
        }
      },
      hasText(state) ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `state` is the whole input; `href` stands for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [href, router, toHref]);

  // What is on the screen, for "Back" from a movie.
  useEffect(() => {
    if (status === "ready") savePages(href, page);
  }, [status, href, page]);

  const loadMore = useCallback(async () => {
    if (more === "loading" || page >= pages || !titlesMode) return;
    const id = latest.current.current();
    setMore("loading");
    try {
      const next = await searchTitles(titlesParams(state), page + 1);
      if (!latest.current.isCurrent(id)) return;
      setResults((prev) => {
        const seen = new Set(prev.map(resultKey));
        return [...prev, ...next.items.filter((r) => !seen.has(resultKey(r)))];
      });
      setPage(next.page);
      setMore("idle");
    } catch {
      if (latest.current.isCurrent(id)) setMore("error");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [more, page, pages, href, titlesMode]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || status !== "ready" || more !== "idle" || page >= pages || !titlesMode) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadMore, status, more, page, pages, titlesMode]);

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
    trackGoal(GOALS.searchMovieOpen, locale);
    if (item.movie_id !== null) return;
    event.preventDefault();
    const key = resultKey(item);
    if (pending.has(key)) return;
    track(key, true);
    try {
      const id = (await resolveMovie(item.tmdb_type, item.tmdb_id)).id;
      setResults((prev) => updateResult(prev, key, { movie_id: id }));
      router.push(toHref(`/movies/${id}`));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace(toHref("/onboarding"));
        return;
      }
      toast.show({ message: t("search.saveError") });
    } finally {
      track(key, false);
    }
  }

  /** Rating or the bookmark: shown at once, with "Undo"; the request leaves when the toast closes. */
  function act(item: SearchResult, action: SearchAction) {
    const plan = planSearchAction(item, action);
    if (!plan) return;
    const key = resultKey(item);
    commit();
    const { primary } = displayTitle({ title: item.title, title_ru: null }, locale);
    let movieId = item.movie_id;
    deferred.run({
      message: t(plan.toast, { title: primary }),
      link: plan.wantLink ? { text: t("feed.toastWantLink"), href: WANT_LIST_HREF } : undefined,
      errorMessage: t("search.saveError"),
      apply: () => setResults((prev) => updateResult(prev, key, plan.patch)),
      rollback: () => setResults((prev) => updateResult(prev, key, plan.back)),
      send: async ({ keepalive }) => {
        if (movieId === null) {
          // a result not yet in our catalog is added when the action is sent
          const id = (await resolveMovie(item.tmdb_type, item.tmdb_id)).id;
          movieId = id;
          setResults((prev) => updateResult(prev, key, { movie_id: id }));
        }
        const { request } = plan;
        if (request.kind === "rating") await postRating(movieId, request.value, keepalive);
        else if (request.kind === "want") await postWatchlist(movieId, undefined, keepalive);
        else await deleteWatchlist(movieId, keepalive);
      },
    });
  }

  return (
    <main className="mx-auto w-full max-w-240 px-4 pb-6 md:px-6">
      <div className="glass ny-bar sticky top-16 z-10 -mx-4 border-b px-4 py-3 md:-mx-6 md:px-6">
        <div
          ref={field}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
        >
          <SearchField
            value={state.q}
            onValueChange={(q) => update({ ...state, q })}
            maxLength={100}
            placeholder={t("search.label")}
            aria-label={t("search.label")}
          />
        </div>
      </div>

      {facets && (
        <div className="ny-below-bar mt-6">
          <SearchFilters
            facets={facets}
            state={state}
            onChange={update}
            total={total}
            sortable={!hasText(state)}
          />
        </div>
      )}

      <div className="mt-4">
        {status === "ready" && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p role="status" className="text-small text-ink-2">
              {t("search.found", { count: total.toLocaleString(locale) })}
            </p>
            {filterCount(state) > 0 && (
              <button
                type="button"
                onClick={() => update(resetFilters(state))}
                className="press inline-flex h-11 items-center px-1 text-small font-medium text-link hover:underline"
              >
                {t("search.resetAll")}
              </button>
            )}
          </div>
        )}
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
                      <Chip onClick={() => update({ ...state, q })} className="rounded-r-none pr-2">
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
            {isBlank(state) && <RandomMovieBlock options={randomOptions(facets)} />}
            <AppLink href={toHref("/movies")} className="text-small font-medium text-link hover:underline">
              {t("catalog.browse.all")}
            </AppLink>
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
                    href={item.movie_id === null ? "#" : toHref(`/movies/${item.movie_id}`)}
                    onOpen={(e) => void open(e, item)}
                    value={item.user_value}
                    disabled={pending.has(key)}
                    onLike={() => act(item, "like")}
                    onDislike={() => act(item, "dislike")}
                    onWant={item.user_value === null ? () => act(item, "want") : undefined}
                    wanted={item.wanted === true}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {status === "ready" && results.length > 0 && (
          <>
            <div ref={sentinel} aria-hidden="true" />
            {more === "loading" && (
              <p role="status" className="py-3 text-small text-ink-2">
                {t("search.loadingMore")}
              </p>
            )}
            {more === "error" && (
              <button
                type="button"
                onClick={() => void loadMore()}
                className="press my-3 w-fit rounded-full bg-surface-3 px-4 py-2 text-small text-ink"
              >
                {t("catalog.loadError")}
              </button>
            )}
          </>
        )}
      </div>
    </main>
  );
}
