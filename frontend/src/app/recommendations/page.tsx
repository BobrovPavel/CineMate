"use client";

import { Popcorn } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { MovieCard, MovieCardSkeleton } from "@/components/MovieCard";
import { SavePromptCard } from "@/components/SavePromptCard";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import {
  ApiError,
  fetchMe,
  fetchRecommendations,
  postReactionRating,
  postReactionSeen,
  postWatchlist,
  type RecommendationItem,
} from "@/lib/api";
import { cx } from "@/lib/cx";
import {
  canRequestPage,
  clearFeed,
  loadFeed,
  mergePage,
  needsRefill,
  restoreItem,
  saveFeed,
} from "@/lib/feed";
import {
  ACTIVE_MS,
  activeState,
  cardExplanation,
  cardMeta,
  cardRatings,
  COLLAPSE_MS,
  reactionRequest,
  TOAST_KEY,
  type CardAction,
  type ReactionRequest,
} from "@/lib/feedCard";
import { plural } from "@/lib/i18n";
import { clearAnchor } from "@/lib/scrollAnchor";
import { useScrollAnchor } from "@/lib/useScrollAnchor";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { WANT_LIST_HREF } from "@/lib/profile";
import { ReactionQueue, type SendOptions } from "@/lib/reactionQueue";
import { displayTitle } from "@/lib/titles";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { useSavePrompt } from "@/lib/useSavePrompt";

const LIMIT = 20;
const ANCHOR_KEY = "feed";
const PRELOAD_MARGIN = "600px 0px";
const GRID = "grid grid-cols-1 md:grid-cols-3 md:gap-x-6 xl:grid-cols-4";

type Status = "loading" | "ready" | "error";
type MoreState = "idle" | "loading" | "error";
type Shown = RecommendationItem & { sessionId: string };
/** A reaction between the click and the moment the card is gone. */
type Entry = {
  item: Shown;
  reaction: CardAction;
  timer: ReturnType<typeof setTimeout> | null;
  committed: boolean;
  /** "Undo" was pressed: the card must stay. */
  cancelled: boolean;
};

export default function RecommendationsPage() {
  return (
    <ToastProvider>
      <Feed />
    </ToastProvider>
  );
}

function Feed() {
  const router = useRouter();
  const locale = useLocale();
  const t = useT();
  const toast = useToast();
  const reducedMotion = useReducedMotion();
  const [status, setStatus] = useState<Status>("loading");
  const [strategy, setStrategy] = useState<"collaborative" | "fallback">(
    "collaborative",
  );
  const [items, setItems] = useState<Shown[]>([]);
  const [ratedCount, setRatedCount] = useState<number | null>(null);
  const savePrompt = useSavePrompt();
  const savePromptRef = useRef(savePrompt);
  savePromptRef.current = savePrompt;
  const profile = useRef({ rated: 0, saved: true });
  const [more, setMore] = useState<MoreState>("idle");
  const [hasMore, setHasMore] = useState(true);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const started = useRef(false);
  const inflight = useRef(false);
  const sessionId = useRef<string | null>(null);
  const offset = useRef(0);
  const sentinel = useRef<HTMLDivElement | null>(null);
  // Movies reacted to in this page lifetime; never re-added by a later page or the saved feed.
  const reacted = useRef<Set<number>>(new Set());
  const entries = useRef<Map<number, Entry>>(new Map());
  const collapsing = useRef<Set<number>>(new Set());
  const latest = useRef({ items, hasMore, strategy, ready: false });
  latest.current = { items, hasMore, strategy, ready: status === "ready" };
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tRef = useRef(t);
  tRef.current = t;
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;

  // Sends one reaction; a failure offers "Retry" (silent after `keepalive`: nobody would see it).
  const deliver = useCallback(
    (request: ReactionRequest, options: SendOptions): Promise<boolean> => {
      const send =
        request.kind === "rating"
          ? postReactionRating(
              request.movieId,
              request.value,
              request.sessionId,
              options.keepalive,
            )
          : request.kind === "want"
            ? postWatchlist(
                request.movieId,
                request.sessionId,
                options.keepalive,
              )
            : postReactionSeen(
                request.movieId,
                request.type,
                request.sessionId,
                options.keepalive,
              );
      // Resolves to `false` on a failure, so a link waiting for the send does not navigate.
      return send.then(
        () => true,
        (e: unknown) => {
          if (options.keepalive) return false;
          if (e instanceof ApiError && e.status === 401) {
            router.replace("/onboarding");
            return false;
          }
          toastRef.current.show({
            message: tRef.current("recommendations.reactError"),
            actionLabel: tRef.current("common.retry"),
            onAction: () => void deliver(request, { keepalive: false }),
          });
          return false;
        },
      );
    },
    [router],
  );
  const queue = useRef<ReactionQueue<ReactionRequest> | null>(null);
  if (queue.current === null)
    queue.current = new ReactionQueue<ReactionRequest>(deliver);

  // One request at a time. ``reset`` starts a new feed session.
  const fetchPage = useCallback(
    async (reset: boolean) => {
      if (inflight.current) return;
      inflight.current = true;
      let restart = false;
      const first = reset || sessionId.current === null;
      if (reset) {
        clearFeed(window.sessionStorage);
        clearAnchor(window.sessionStorage, ANCHOR_KEY);
        sessionId.current = null;
        offset.current = 0;
        reacted.current = new Set();
        // An old "Undo" must not bring a card of the previous feed back.
        toastRef.current.dismiss();
        setItems([]);
        setHasMore(true);
      }
      if (first) setStatus("loading");
      else setMore("loading");
      try {
        const page =
          first || sessionId.current === null
            ? undefined
            : { sessionId: sessionId.current, offset: offset.current };
        const data = await fetchRecommendations(LIMIT, page);
        const sid = data.session_id;
        sessionId.current = sid;
        offset.current = data.next_offset;
        setStrategy(data.strategy);
        setHasMore(data.has_more);
        setItems((prev) =>
          mergePage(
            first ? [] : prev,
            data.items.map((it) => ({ ...it, sessionId: sid })),
            reacted.current,
          ),
        );
        setStatus("ready");
        setMore("idle");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          router.replace("/onboarding");
          return;
        }
        if (e instanceof ApiError && e.status === 404 && !first) {
          // The feed session is unknown to the server: start a new one.
          restart = true;
        } else if (first) setStatus("error");
        else setMore("error");
      } finally {
        inflight.current = false;
      }
      if (restart) void fetchPage(true);
    },
    [router],
  );

  const loadMore = useCallback(() => {
    void fetchPage(false);
  }, [fetchPage]);

  // First load: restore the saved feed (back from a movie page) or start a new one.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    fetchMe()
      .then((me) => {
        setRatedCount(me.rated_count);
        profile.current = { rated: me.rated_count, saved: me.saved !== false };
        savePromptRef.current.request({ ...profile.current });
      })
      .catch(() => {});
    const saved = loadFeed<Shown>(window.sessionStorage);
    if (saved) {
      sessionId.current = saved.sessionId;
      offset.current = saved.offset;
      setStrategy(saved.strategy);
      setItems(saved.items);
      setHasMore(saved.hasMore);
      setStatus("ready");
      return;
    }
    void fetchPage(true);
  }, [fetchPage]);

  // Keep the feed state in sessionStorage (cards and offset). `scrollY` is stored for
  // compatibility only: the position comes from the scroll anchor, not from here.
  useEffect(() => {
    function save() {
      const cur = latest.current;
      if (!cur.ready || sessionId.current === null) return;
      saveFeed<Shown>(window.sessionStorage, {
        sessionId: sessionId.current,
        items: cur.items.filter((i) => !reacted.current.has(i.movie.id)),
        offset: offset.current,
        hasMore: cur.hasMore,
        strategy: cur.strategy,
        scrollY: window.scrollY,
      });
    }
    let timer: number | undefined;
    function onScroll() {
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 150);
    }
    save();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [items, hasMore, status, strategy]);

  const canLoad = canRequestPage({
    loading: status !== "ready" || more === "loading",
    hasMore,
    failed: more === "error",
  });

  // Next page when the sentinel (~600 px before the end of the list) scrolls into view.
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !canLoad || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(
      (observed) => {
        if (observed.some((e) => e.isIntersecting)) loadMore();
      },
      { rootMargin: PRELOAD_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canLoad, loadMore, items.length]);

  // Too few cards left after reactions: load the next page.
  useEffect(() => {
    if (canLoad && needsRefill(items.length)) loadMore();
  }, [canLoad, items.length, loadMore]);

  // The card leaves: the reaction goes to the deferred queue and "Undo" is offered.
  const commit = useCallback(
    (entry: Entry, index: number) => {
      if (entry.committed) return;
      entry.committed = true;
      const { item, reaction } = entry;
      const id = item.movie.id;
      const title = displayTitle(item.movie, locale).primary;
      queue.current?.enqueue(reactionRequest(reaction, id, item.sessionId));
      if (reaction === "like" || reaction === "dislike") {
        profile.current.rated += 1;
        savePromptRef.current.request({
          ...profile.current,
          justLiked: reaction === "like",
        });
      }
      toastRef.current.show({
        message: tRef.current(TOAST_KEY[reaction], { title }),
        // The list opens only after the reaction has reached the server (DESIGN.md 18.3).
        link:
          reaction === "want"
            ? {
                text: tRef.current("feed.toastWantLink"),
                href: WANT_LIST_HREF,
                beforeNavigate: () => queue.current?.flush(),
              }
            : undefined,
        actionLabel: tRef.current("ui.undo"),
        onAction: () => {
          // Nothing was sent yet: no request and no event (DESIGN.md 18.3).
          if (
            queue.current?.cancel() === null ||
            item.sessionId !== sessionId.current
          ) {
            // Too late: say so (after this toast has closed, which would close a new one).
            setTimeout(
              () =>
                toastRef.current.show({
                  message: tRef.current("feed.undoLate"),
                }),
              0,
            );
            return;
          }
          entry.cancelled = true;
          reacted.current.delete(id);
          setItems((prev) => restoreItem(prev, item, index));
          if (!collapsing.current.has(id)) {
            entries.current.delete(id);
            rerender();
          }
        },
      });
    },
    [locale],
  );

  const react = useCallback(
    (item: Shown, reaction: CardAction) => {
      const id = item.movie.id;
      if (entries.current.has(id)) return;
      reacted.current.add(id);
      const entry: Entry = {
        item,
        reaction,
        timer: null,
        committed: false,
        cancelled: false,
      };
      entries.current.set(id, entry);
      rerender();
      // 300 ms of the active state (the pulse of "Like"), then the card collapses.
      entry.timer = setTimeout(() => {
        entry.timer = null;
        const index = latest.current.items.findIndex((i) => i.movie.id === id);
        commit(entry, Math.max(index, 0));
        const finish = () => {
          collapsing.current.delete(id);
          entries.current.delete(id);
          if (entry.cancelled) {
            rerender();
            return;
          }
          setItems((prev) => prev.filter((p) => p.movie.id !== id));
        };
        if (reducedRef.current) {
          finish();
          return;
        }
        collapsing.current.add(id);
        rerender();
        setTimeout(finish, COLLAPSE_MS);
      }, ACTIVE_MS);
    },
    [commit],
  );

  // Leaving the page: reactions still in their 300 ms are committed, then everything is sent.
  useEffect(() => {
    const live = entries.current;
    const q = queue.current;
    function flushAll() {
      for (const entry of live.values()) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = null;
        if (!entry.committed) {
          entry.committed = true;
          q?.enqueue(
            reactionRequest(
              entry.reaction,
              entry.item.movie.id,
              entry.item.sessionId,
            ),
          );
        }
      }
      q?.flush({ keepalive: true });
    }
    // Back from the back/forward cache: the cards that were reacted to just go away.
    function onShow(e: PageTransitionEvent) {
      if (!e.persisted || live.size === 0) return;
      const ids = new Set(live.keys());
      live.clear();
      collapsing.current.clear();
      setItems((prev) => prev.filter((p) => !ids.has(p.movie.id)));
    }
    window.addEventListener("pagehide", flushAll);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", flushAll);
      window.removeEventListener("pageshow", onShow);
      flushAll();
    };
  }, []);

  // Back from a movie: the same card at the same place (see useScrollAnchor).
  useScrollAnchor(ANCHOR_KEY, status === "ready" && items.length > 0);

  const ratings = ratedCount ?? 0;

  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 md:px-6 xl:px-8">
      <h1 className="text-h1 font-semibold">{t("recommendations.title")}</h1>
      {ratedCount !== null && ratedCount > 0 && (
        <p className="mt-1 mb-4 text-small text-ink-2">
          {t("feed.basedOn", {
            n: ratings,
            ratings: plural(locale, "rating", ratings),
          })}
        </p>
      )}
      {(ratedCount === null || ratedCount === 0) && <div className="mb-4" />}

      {savePrompt.reason && (
        <SavePromptCard
          reason={savePrompt.reason}
          rated={profile.current.rated}
          onSave={savePrompt.click}
          onLater={savePrompt.dismiss}
        />
      )}

      {status === "loading" && (
        <div className={cx(GRID, "gap-y-3 md:gap-y-6")}>
          {Array.from({ length: 4 }, (_, i) => (
            <MovieCardSkeleton key={i} />
          ))}
        </div>
      )}

      {status === "error" && (
        <ErrorState
          text={t("recommendations.loadError")}
          onRetry={() => void fetchPage(true)}
        />
      )}

      {status === "ready" && items.length > 0 && (
        <ul className={GRID}>
          {items.map((item, index) => {
            const id = item.movie.id;
            const entry = entries.current.get(id);
            const gone = collapsing.current.has(id);
            const { primary, secondary } = displayTitle(item.movie, locale);
            return (
              <li
                key={id}
                data-anchor-id={id}
                className={cx(
                  "grid min-w-0 grid-cols-1 transition-[grid-template-rows,opacity] duration-200",
                  // Desktop: the card fades out, then the grid rebuilds; mobile collapses by height.
                  "sg:row-span-6 sg:grid-rows-subgrid sg:pb-6",
                  gone
                    ? "grid-rows-[0fr] opacity-0"
                    : "grid-rows-[1fr] opacity-100",
                )}
              >
                <div
                  className={cx(
                    "min-h-0 pb-3 md:pb-6 sg:contents",
                    gone && "overflow-hidden",
                  )}
                >
                  <MovieCard
                    id={id}
                    title={primary}
                    secondaryTitle={secondary}
                    posterPath={item.movie.poster_path}
                    kind={item.type}
                    meta={cardMeta(item, t, locale)}
                    ratings={cardRatings(item.ratings)}
                    explanation={cardExplanation(
                      item,
                      strategy,
                      locale,
                      (b) => displayTitle(b, locale).primary,
                    )}
                    state={activeState(entry?.reaction)}
                    priority={index < 2}
                    className="h-full"
                    onLike={() => react(item, "like")}
                    onDislike={() => react(item, "dislike")}
                    onWatched={() => react(item, "watched")}
                    onHide={() => react(item, "hide")}
                    onWant={() => react(item, "want")}
                    wanted={entry?.reaction === "want"}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {status === "ready" && more === "loading" && (
        <div className={cx(GRID, "mt-3 gap-y-3 md:mt-0 md:gap-y-6")}>
          {Array.from({ length: 4 }, (_, i) => (
            <MovieCardSkeleton key={i} />
          ))}
        </div>
      )}

      {status === "ready" && more === "error" && (
        <ErrorState text={t("recommendations.moreError")} onRetry={loadMore} />
      )}

      {status === "ready" && hasMore && (
        <div ref={sentinel} aria-hidden="true" />
      )}

      {status === "ready" && !hasMore && (
        <EmptyState
          icon={Popcorn}
          title={t("feed.endTitle")}
          text={t("feed.endText")}
          action={
            <Button variant="primary" onClick={() => void fetchPage(true)}>
              {t("recommendations.refresh")}
            </Button>
          }
        />
      )}
    </main>
  );
}
