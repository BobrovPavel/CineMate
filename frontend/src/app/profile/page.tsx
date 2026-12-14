"use client";

import { Bookmark, Film, Heart, ThumbsDown } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { HiddenCategoriesSection } from "@/components/HiddenCategoriesSection";
import { SaveCard } from "@/components/SaveCard";
import { ActionStrip } from "@/components/ui/ActionStrip";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { Poster } from "@/components/ui/Poster";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Sheet } from "@/components/ui/Sheet";
import { Skeleton } from "@/components/ui/Skeleton";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import {
  ApiError,
  deleteWatchlist,
  fetchProfile,
  fetchWatchlist,
  logout,
  postRating,
  resetSession,
  type ProfileItem,
  type WatchlistItem,
} from "@/lib/api";
import { cx } from "@/lib/cx";
import { LANGUAGES, setLanguage } from "@/lib/locale";
import { useLocale, useT } from "@/lib/LocaleProvider";
import {
  filterBySegment,
  initialSegment,
  listUrl,
  oauthNotice,
  parseListParam,
  withoutParams,
  oauthProviders,
  profileStats,
  ratedFromWatchlist,
  restartKeepsSaved,
  segmentCounts,
  withoutWatchlistItem,
  withValue,
  type OAuthProvider,
  type ProfileSegment,
} from "@/lib/profile";
import { useSavePrompt } from "@/lib/useSavePrompt";
import { useScrollAnchor } from "@/lib/useScrollAnchor";
import { displayGenres, displayTitle } from "@/lib/titles";

type Status = "loading" | "ready" | "error";

export default function ProfilePage() {
  return (
    <ToastProvider>
      <Profile />
    </ToastProvider>
  );
}

function Profile() {
  const router = useRouter();
  const lang = useLocale();
  const t = useT();
  const toast = useToast();
  const [status, setStatus] = useState<Status>("loading");
  const [items, setItems] = useState<ProfileItem[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [saved, setSaved] = useState(false);
  const [oauth, setOauth] = useState<OAuthProvider[]>([]);
  const [segment, setSegment] = useState<ProfileSegment>("all");
  const [openId, setOpenId] = useState<number | null>(null);
  const [openWantId, setOpenWantId] = useState<number | null>(null);
  const [pending, setPending] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const started = useRef(false);
  const savePrompt = useSavePrompt();

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const [profile, list] = await Promise.all([fetchProfile(), fetchWatchlist()]);
      setItems(profile.items);
      setWatchlist(list);
      // `?list=` (a link from the toast, a reload, a return from a movie) beats the default tab.
      setSegment(
        parseListParam(window.location.search) ?? initialSegment(profile.items, list),
      );
      setSaved(profile.saved);
      setOauth(oauthProviders(profile.oauth_providers));
      setStatus("ready");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      setStatus("error");
    }
  }, [router]);

  // "/profile#save" (from the offer in the feed): the content loads later than the hash.
  useEffect(() => {
    if (status === "ready" && window.location.hash === "#save") {
      document.getElementById("save")?.scrollIntoView();
    }
  }, [status]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const notice = oauthNotice(window.location.search);
    if (notice) {
      // Only the sign-in result goes away; other parameters (`?list=`) and the hash stay.
      const search = withoutParams(window.location.search, ["oauth", "oauth_error"]);
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${search}${window.location.hash}`,
      );
      toast.show({
        message:
          notice.kind === "ok"
            ? t("profile.oauthOk")
            : notice.reason === "denied"
              ? t("profile.oauthDenied")
              : t("profile.oauthFailed"),
      });
    }
    void load();
  }, [load, t, toast]);

  const openIdRef = useRef<number | null>(null);
  openIdRef.current = openId;
  // The movie link sits in the bottom sheet; the anchor is the poster that opened it.
  useScrollAnchor(
    "profile",
    status === "ready" && items.length > 0,
    () => (openIdRef.current === null ? null : String(openIdRef.current)),
  );

  // The tab lives in the address (`router.replace`: no new history entries).
  const changeSegment = useCallback(
    (next: ProfileSegment) => {
      setSegment(next);
      router.replace(
        listUrl(window.location.pathname, window.location.search, window.location.hash, next),
        { scroll: false },
      );
    },
    [router],
  );

  const stats = useMemo(() => profileStats(items, lang), [items, lang]);
  const shown = useMemo(() => filterBySegment(items, segment), [items, segment]);
  const counts = useMemo(() => segmentCounts(items, watchlist), [items, watchlist]);
  const opened = items.find((item) => item.movie_id === openId) ?? null;
  const openedWant = watchlist.find((item) => item.movie_id === openWantId) ?? null;

  async function rate(item: ProfileItem, next: 1 | -1) {
    const id = item.movie_id;
    if (pending.has(id) || item.value === next) return;
    const previous = item.value;
    setPending((s) => new Set(s).add(id));
    setItems((prev) => withValue(prev, id, next));
    try {
      await postRating(id, next);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      setItems((prev) => withValue(prev, id, previous));
      toast.show({ message: t("profile.saveError") });
    } finally {
      setPending((s) => {
        const copy = new Set(s);
        copy.delete(id);
        return copy;
      });
    }
  }

  function track(id: number, on: boolean) {
    setPending((s) => {
      const copy = new Set(s);
      if (on) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  }

  /** Watched it: the rating takes the movie off the list (the server does the same). */
  async function rateFromList(item: WatchlistItem, value: 1 | -1) {
    const id = item.movie_id;
    if (pending.has(id)) return;
    track(id, true);
    setOpenWantId(null);
    setWatchlist((prev) => withoutWatchlistItem(prev, id));
    setItems((prev) => [ratedFromWatchlist(item, value), ...prev]);
    try {
      await postRating(id, value);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      setItems((prev) => prev.filter((p) => p.movie_id !== id));
      setWatchlist((prev) => [item, ...prev]);
      toast.show({ message: t("profile.saveError") });
    } finally {
      track(id, false);
    }
  }

  async function removeFromList(item: WatchlistItem) {
    const id = item.movie_id;
    if (pending.has(id)) return;
    track(id, true);
    setOpenWantId(null);
    setWatchlist((prev) => withoutWatchlistItem(prev, id));
    try {
      await deleteWatchlist(id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/onboarding");
        return;
      }
      setWatchlist((prev) => [item, ...prev]);
      toast.show({ message: t("profile.saveError") });
    } finally {
      track(id, false);
    }
  }

  // Before starting over, offer to save the profile (inside the sheet, not blocking).
  function openRestart() {
    savePrompt.request({ saved, rated: items.length, restarting: true });
    setConfirming(true);
  }

  function saveInstead() {
    savePrompt.click();
    setConfirming(false);
    document.getElementById("save")?.scrollIntoView({ behavior: "smooth" });
  }

  function closeRestart() {
    // Left without choosing: not a "Not now", the offer just goes away.
    savePrompt.leave();
    setConfirming(false);
  }

  async function restart() {
    savePrompt.dismiss();
    setRestarting(true);
    try {
      await resetSession();
      router.push("/onboarding");
    } catch {
      toast.show({ message: t("profile.restartError") });
      setRestarting(false);
      setConfirming(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await logout();
      router.push("/onboarding");
    } catch {
      toast.show({ message: t("profile.signOutError") });
      setSigningOut(false);
    }
  }

  const withCount = (value: ProfileSegment, label: string) => ({
    value,
    label: t("profile.segCount", { label, n: counts[value] }),
  });
  const segments = [
    withCount("all", t("profile.segAll")),
    withCount("liked", t("reaction.like")),
    withCount("disliked", t("reaction.dislike")),
    withCount("want", t("want.label")),
  ];

  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 md:px-6 xl:px-8">
      <h1 className="mb-4 font-display text-h1 font-semibold text-ink">{t("profile.title")}</h1>

      {status === "loading" && (
        <div aria-busy="true">
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <div className="mt-6 grid grid-cols-3 gap-3 md:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="aspect-[2/3]" />
            ))}
          </div>
          <p className="sr-only">{t("common.loading")}</p>
        </div>
      )}

      {status === "error" && (
        <ErrorState text={t("profile.loadError")} onRetry={() => void load()} />
      )}

      {status === "ready" && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <StatTile value={String(stats.total)} label={t("profile.statRated")} />
            <StatTile value={String(stats.liked)} label={t("profile.statLiked")} />
            <StatTile value={stats.favoriteGenre ?? "—"} label={t("profile.statGenre")} text />
          </div>

          <div id="save" className="scroll-mt-24" />
          <SaveCard
            saved={saved}
            oauth={oauth}
            signingOut={signingOut}
            onSaved={() => setSaved(true)}
            onSignOut={() => void signOut()}
          />

          {items.length === 0 && watchlist.length === 0 ? (
            <EmptyState
              icon={Film}
              title={t("profile.empty")}
              action={
                <Link
                  href="/onboarding"
                  className="press inline-flex h-11 items-center rounded-full bg-accent-strong px-5 text-on-accent"
                >
                  {t("profile.rate")}
                </Link>
              }
            />
          ) : (
            <section className="mt-6">
              <SegmentedControl
                label={t("profile.lists")}
                segments={segments}
                value={segment}
                onChange={changeSegment}
              />
              {segment === "want" ? (
                watchlist.length === 0 ? (
                  <p className="py-10 text-center text-ink-2">{t("profile.emptyWant")}</p>
                ) : (
                  <ul className="mt-4 grid grid-cols-3 gap-3 md:grid-cols-6">
                    {watchlist.map((item) => {
                      const { primary } = displayTitle(item, lang);
                      return (
                        <li key={item.movie_id} className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setOpenWantId(item.movie_id)}
                            aria-label={t("profile.itemLabelWant", { title: primary })}
                            className="press group relative block w-full rounded-md text-left"
                          >
                            <Poster
                              path={item.poster_path}
                              title={primary}
                              decorative
                              width={160}
                              maxWidth={240}
                            />
                            <span
                              aria-hidden="true"
                              className="absolute top-1.5 right-1.5 inline-flex size-7 items-center justify-center rounded-full bg-surface/85 text-accent backdrop-blur-sm"
                            >
                              <Bookmark size={16} fill="currentColor" />
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : shown.length === 0 ? (
                <p className="py-10 text-center text-ink-2">{t("profile.emptySegment")}</p>
              ) : (
                <ul className="mt-4 grid grid-cols-3 gap-3 md:grid-cols-6">
                  {shown.map((item) => {
                    const { primary } = displayTitle(item, lang);
                    const liked = item.value === 1;
                    const value = liked ? t("reaction.like") : t("reaction.dislike");
                    return (
                      <li key={item.movie_id} data-anchor-id={String(item.movie_id)} className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setOpenId(item.movie_id)}
                          aria-label={t("profile.itemLabel", { title: primary, value })}
                          className="press group relative block w-full rounded-md text-left"
                        >
                          <Poster
                            path={item.poster_path}
                            title={primary}
                            decorative
                            width={160}
                            maxWidth={240}
                          />
                          <span
                            aria-hidden="true"
                            className={cx(
                              "absolute top-1.5 right-1.5 inline-flex size-7 items-center justify-center rounded-full bg-surface/85 backdrop-blur-sm",
                              liked ? "text-accent" : "text-rose",
                            )}
                          >
                            {liked ? (
                              <Heart size={16} fill="currentColor" />
                            ) : (
                              <ThumbsDown size={16} fill="currentColor" />
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <HiddenCategoriesSection />

          <section className="mt-10 flex flex-col gap-4 border-t border-line pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-title font-semibold text-ink">{t("profile.language")}</h2>
              <SegmentedControl
                label={t("nav.language")}
                segments={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))}
                value={lang}
                onChange={(code) => {
                  if (code !== lang) setLanguage(code);
                }}
              />
            </div>
            <div>
              <Button variant="danger" onClick={openRestart}>
                {t("profile.restart")}
              </Button>
            </div>
          </section>
        </>
      )}

      <Sheet
        open={opened !== null}
        onClose={() => setOpenId(null)}
        title={opened ? displayTitle(opened, lang).primary : ""}
      >
        {opened && (
          <div className="flex flex-col gap-4">
            <div className="flex gap-4">
              <div className="w-24 shrink-0">
                <Poster
                  path={opened.poster_path}
                  title={displayTitle(opened, lang).primary}
                  decorative
                  width={96}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1 text-small text-ink-2">
                {displayTitle(opened, lang).secondary && (
                  <p className="break-words">{displayTitle(opened, lang).secondary}</p>
                )}
                {opened.year && <p>{opened.year}</p>}
                {displayGenres(opened, lang).length > 0 && (
                  <p>{displayGenres(opened, lang).slice(0, 3).join(", ")}</p>
                )}
              </div>
            </div>
            <ActionStrip
              label={displayTitle(opened, lang).primary}
              state={{ liked: opened.value === 1, disliked: opened.value === -1 }}
              disabled={pending.has(opened.movie_id)}
              onLike={() => void rate(opened, 1)}
              onDislike={() => void rate(opened, -1)}
            />
            <Link
              href={`/movies/${opened.movie_id}`}
              className="press inline-flex h-11 items-center justify-center rounded-full border border-line-strong px-5 text-ink"
            >
              {t("profile.open")}
            </Link>
          </div>
        )}
      </Sheet>

      <Sheet
        open={openedWant !== null}
        onClose={() => setOpenWantId(null)}
        title={openedWant ? displayTitle(openedWant, lang).primary : ""}
      >
        {openedWant && (
          <div className="flex flex-col gap-4">
            <div className="flex gap-4">
              <div className="w-24 shrink-0">
                <Poster
                  path={openedWant.poster_path}
                  title={displayTitle(openedWant, lang).primary}
                  decorative
                  width={96}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1 text-small text-ink-2">
                {displayTitle(openedWant, lang).secondary && (
                  <p className="break-words">{displayTitle(openedWant, lang).secondary}</p>
                )}
                {openedWant.year && <p>{openedWant.year}</p>}
                {displayGenres(openedWant, lang).length > 0 && (
                  <p>{displayGenres(openedWant, lang).slice(0, 3).join(", ")}</p>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Button
                variant="secondary"
                icon={Heart}
                disabled={pending.has(openedWant.movie_id)}
                onClick={() => void rateFromList(openedWant, 1)}
              >
                {t("profile.watchedLike")}
              </Button>
              <Button
                variant="secondary"
                icon={ThumbsDown}
                disabled={pending.has(openedWant.movie_id)}
                onClick={() => void rateFromList(openedWant, -1)}
              >
                {t("profile.watchedDislike")}
              </Button>
              <Button
                variant="outline"
                disabled={pending.has(openedWant.movie_id)}
                onClick={() => void removeFromList(openedWant)}
              >
                {t("profile.removeFromList")}
              </Button>
            </div>
            <Link
              href={`/movies/${openedWant.movie_id}`}
              className="press inline-flex h-11 items-center justify-center rounded-full border border-line-strong px-5 text-ink"
            >
              {t("profile.open")}
            </Link>
          </div>
        )}
      </Sheet>

      <Sheet open={confirming} onClose={() => !restarting && closeRestart()} title={t("profile.restartTitle")}>
        {savePrompt.reason === "before_restart" && (
          <div className="mb-4 rounded-xl bg-surface-3 p-3">
            <p className="text-small text-ink">{t("savePrompt.before_restart")}</p>
            <Button size="sm" className="mt-2" onClick={saveInstead}>
              {t("savePrompt.action")}
            </Button>
          </div>
        )}
        <p className="text-ink-2">
          {restartKeepsSaved(saved) ? t("profile.restartConfirmSaved") : t("profile.restartConfirm")}
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
          <Button
            variant="danger"
            loading={restarting}
            disabled={restarting}
            onClick={() => void restart()}
            className="bg-danger-soft"
          >
            {t("profile.restart")}
          </Button>
          <Button variant="secondary" disabled={restarting} onClick={closeRestart}>
            {t("profile.restartCancel")}
          </Button>
        </div>
      </Sheet>
    </main>
  );
}

function StatTile({ value, label, text = false }: { value: string; label: string; text?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-surface-2 p-3 md:p-4">
      <span
        title={value}
        className={cx(
          "font-display font-semibold text-ink tabular-nums",
          text ? "line-clamp-2 text-base leading-6 break-words md:text-2xl md:leading-8" : "text-[28px] leading-8",
        )}
      >
        {value}
      </span>
      <span className="text-small text-ink-2">{label}</span>
    </div>
  );
}
