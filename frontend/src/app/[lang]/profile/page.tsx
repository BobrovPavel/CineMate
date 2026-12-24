"use client";

import { Bookmark, Film, Heart, ThumbsDown } from "lucide-react";
import { AppLink } from "@/components/ui/AppLink";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ExcludedSection } from "@/components/ExcludedSection";
import { HiddenCategoriesSection } from "@/components/HiddenCategoriesSection";
import { SaveCard } from "@/components/SaveCard";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { Poster } from "@/components/ui/Poster";
import { PoolSettings } from "@/components/PoolSettings";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Sheet } from "@/components/ui/Sheet";
import { Skeleton } from "@/components/ui/Skeleton";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import {
  ApiError,
  fetchMe,
  fetchProfile,
  fetchWatchlist,
  logout,
  resetSession,
  type Me,
  type ProfileItem,
  type WatchlistItem,
} from "@/lib/api";
import { cx } from "@/lib/cx";
import { SECTION_ORDER } from "@/lib/excluded";
import { LANGUAGES, setLanguage } from "@/lib/locale";
import { useHref, useLocale, useT } from "@/lib/LocaleProvider";
import {
  filterBySegment,
  initialSegment,
  listUrl,
  oauthNotice,
  parseListParam,
  withoutParams,
  oauthProviders,
  profileStats,
  restartKeepsSaved,
  segmentCounts,
  type OAuthProvider,
  type ProfileSegment,
} from "@/lib/profile";
import { showLanguageAndPoolSettings } from "@/lib/profileSettings";
import { useSavePrompt } from "@/lib/useSavePrompt";
import { useScrollAnchor } from "@/lib/useScrollAnchor";
import { displayTitle } from "@/lib/titles";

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
  const toHref = useHref();
  const toast = useToast();
  const [status, setStatus] = useState<Status>("loading");
  const [items, setItems] = useState<ProfileItem[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [saved, setSaved] = useState(false);
  const [oauth, setOauth] = useState<OAuthProvider[]>([]);
  const [pool, setPool] = useState<Me["pool"] | null>(null);
  const [segment, setSegment] = useState<ProfileSegment>("all");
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
        router.replace(toHref("/onboarding"));
        return;
      }
      setStatus("error");
    }
  }, [router, toHref]);

  // The pool decides whether the language and base rows are shown; unknown: they stay hidden.
  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((me) => {
        if (alive) setPool(me.pool);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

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

  // The poster is the link: the anchor is the poster that was clicked.
  useScrollAnchor("profile", status === "ready" && (items.length > 0 || watchlist.length > 0));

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
      router.push(toHref("/onboarding"));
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
      router.push(toHref("/onboarding"));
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
                <AppLink
                  href={toHref("/onboarding")}
                  className="press inline-flex h-11 items-center rounded-full bg-accent-strong px-5 text-on-accent"
                >
                  {t("profile.rate")}
                </AppLink>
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
                        <li key={item.movie_id} data-anchor-id={String(item.movie_id)} className="min-w-0">
                          <AppLink prefetchOnHover
                            href={toHref(`/movies/${item.movie_id}`)}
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
                          </AppLink>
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
                        <AppLink prefetchOnHover
                          href={toHref(`/movies/${item.movie_id}`)}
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
                        </AppLink>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {SECTION_ORDER.map((list) => (
            <ExcludedSection key={list} list={list} />
          ))}

          <HiddenCategoriesSection />

          <section className="mt-10 flex flex-col gap-3 border-t border-line pt-6">
            <h2 className="text-title font-semibold text-ink">{t("import.profileTitle")}</h2>
            <p className="text-ink-2">{t("import.profileText")}</p>
            <div>
              <AppLink
                href={toHref("/import")}
                className="press inline-flex h-11 items-center rounded-full bg-surface-3 px-5 text-ink"
              >
                {t("import.profileAction")}
              </AppLink>
            </div>
          </section>

          <section className="mt-10 flex flex-col gap-4 border-t border-line pt-6">
            {showLanguageAndPoolSettings(pool, lang) && pool !== null && (
              <>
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
                <PoolSettings pool={pool} onChange={setPool} />
              </>
            )}
            <div>
              <Button variant="danger" onClick={openRestart}>
                {t("profile.restart")}
              </Button>
            </div>
          </section>
        </>
      )}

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
