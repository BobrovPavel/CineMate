"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ChevronDown, Heart, ThumbsDown } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Poster } from "@/components/ui/Poster";
import { useToast } from "@/components/ui/Toast";
import { deleteSeen, fetchMarks, postRating, type WatchlistItem } from "@/lib/api";
import { toggleLabelKey, toggleOpen } from "@/lib/categories";
import { cx } from "@/lib/cx";
import { EXCLUDED_MARK, hasExcluded, withMovieAt, withoutMovie, type ExcludedList } from "@/lib/excluded";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { displayTitle } from "@/lib/titles";
import { useReducedMotion } from "@/lib/useReducedMotion";

type Lists = Record<ExcludedList, WatchlistItem[]>;

const ORDER: ExcludedList[] = ["hidden", "watched"];

/** Profile section: movies hidden or marked watched without a rating, to bring back or rate. */
export function ExcludedSection() {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const reduced = useReducedMotion();
  const [lists, setLists] = useState<Lists | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const started = useRef(false);

  const load = useCallback(async () => {
    try {
      const [hidden, watched] = await Promise.all([
        fetchMarks(EXCLUDED_MARK.hidden),
        fetchMarks(EXCLUDED_MARK.watched),
      ]);
      setLists({ hidden, watched });
    } catch {
      toast.show({ message: t("excluded.loadError") });
    }
  }, [t, toast]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  /** Optimistic: the movie leaves the list at once; a failure puts it back and shows a toast. */
  async function change(list: ExcludedList, movie: WatchlistItem, save: () => Promise<unknown>) {
    const key = `${list}:${movie.movie_id}`;
    if (pending.has(key) || !lists) return;
    const index = lists[list].findIndex((m) => m.movie_id === movie.movie_id);
    setPending((s) => new Set(s).add(key));
    setLists((l) => (l ? { ...l, [list]: withoutMovie(l[list], movie.movie_id) } : l));
    try {
      await save();
    } catch {
      setLists((l) => (l ? { ...l, [list]: withMovieAt(l[list], movie, index) } : l));
      toast.show({ message: t("excluded.saveError") });
    } finally {
      setPending((s) => {
        const copy = new Set(s);
        copy.delete(key);
        return copy;
      });
    }
  }

  if (lists === null || !hasExcluded(lists)) return null;

  return (
    <section aria-labelledby="excluded-title" className="mt-10 flex flex-col gap-3">
      <h2 id="excluded-title" className="text-title font-semibold text-ink">
        {t("excluded.title")}
      </h2>
      <p className="text-small text-ink-2">{t("excluded.hint")}</p>
      <ul className="flex flex-col gap-2">
        {ORDER.filter((list) => lists[list].length > 0).map((list) => {
          const isOpen = open.has(list);
          const panelId = `excluded-panel-${list}`;
          const name = t(`excluded.${list}`);
          return (
            <li key={list} className="min-w-0 rounded-lg border border-line bg-surface">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpen((s) => toggleOpen(s, list))}
                className="group flex min-h-14 w-full min-w-0 items-center gap-2 rounded-lg p-2 pl-3 text-left"
              >
                <span className="min-w-0 flex-1 font-semibold break-words text-ink">
                  {name} · {lists[list].length}
                </span>
                <span className="relative inline-flex h-9 shrink-0 items-center justify-center gap-2 overflow-hidden rounded-full bg-surface-3 px-4 text-small font-medium whitespace-nowrap text-ink group-hover:bg-hover">
                  {t(toggleLabelKey(isOpen))}
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className={cx(
                      "shrink-0",
                      !reduced && "transition-transform duration-200 ease-standard",
                      isOpen && "rotate-180",
                    )}
                  />
                </span>
              </button>
              <div id={panelId} hidden={!isOpen} className="min-w-0 px-3 pb-3">
                {isOpen && (
                  <ul aria-label={t("excluded.list", { name })} className="flex flex-col gap-3 py-2">
                    {lists[list].map((m) => {
                      const { primary } = displayTitle(m, locale);
                      const busy = pending.has(`${list}:${m.movie_id}`);
                      return (
                        <li key={m.movie_id} className="flex min-w-0 flex-wrap items-center gap-3">
                          <Link
                            href={`/movies/${m.movie_id}`}
                            aria-label={t("excluded.itemLabel", { title: primary })}
                            className="block w-10 shrink-0"
                          >
                            <Poster path={m.poster_path} title={primary} decorative width={40} />
                          </Link>
                          <div className="flex min-w-0 flex-1 flex-col">
                            <Link
                              href={`/movies/${m.movie_id}`}
                              className="font-semibold break-words text-ink"
                            >
                              {primary}
                            </Link>
                            {m.year && <span className="text-small text-ink-2">{m.year}</span>}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {list === "watched" && (
                              <>
                                <IconButton
                                  icon={Heart}
                                  disabled={busy}
                                  onClick={() =>
                                    void change(list, m, () => postRating(m.movie_id, 1))
                                  }
                                  label={t("excluded.rateLabel", {
                                    title: primary,
                                    value: t("reaction.like"),
                                  })}
                                />
                                <IconButton
                                  icon={ThumbsDown}
                                  disabled={busy}
                                  onClick={() =>
                                    void change(list, m, () => postRating(m.movie_id, -1))
                                  }
                                  label={t("excluded.rateLabel", {
                                    title: primary,
                                    value: t("reaction.dislike"),
                                  })}
                                />
                              </>
                            )}
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              aria-label={t("excluded.backLabel", { title: primary })}
                              onClick={() => void change(list, m, () => deleteSeen(m.movie_id))}
                            >
                              {t("excluded.back")}
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
