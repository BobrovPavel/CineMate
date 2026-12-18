"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Heart, ThumbsDown } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Poster } from "@/components/ui/Poster";
import { useToast } from "@/components/ui/Toast";
import { deleteSeen, fetchMarks, postRating, type WatchlistItem } from "@/lib/api";
import { MARKS_CHANGED_EVENT } from "@/lib/categories";
import {
  EXCLUDED_MARK,
  hasMovies,
  VISIBLE_LIMIT,
  visibleMovies,
  withMovieAt,
  withoutMovie,
  type ExcludedList,
} from "@/lib/excluded";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { displayTitle } from "@/lib/titles";

/** Profile section for one list: movies hidden, or watched without a rating (to bring back or rate). */
export function ExcludedSection({ list }: { list: ExcludedList }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const [movies, setMovies] = useState<WatchlistItem[] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState<Set<number>>(new Set());
  const started = useRef(false);

  const load = useCallback(async () => {
    try {
      setMovies(await fetchMarks(EXCLUDED_MARK[list]));
    } catch {
      toast.show({ message: t("excluded.loadError") });
    }
  }, [list, t, toast]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  // Another profile section (hidden categories) set a mark: reload without a page refresh.
  useEffect(() => {
    const reload = () => void load();
    window.addEventListener(MARKS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(MARKS_CHANGED_EVENT, reload);
  }, [load]);

  /** Optimistic: the movie leaves the list at once; a failure puts it back and shows a toast. */
  async function change(movie: WatchlistItem, save: () => Promise<unknown>) {
    if (pending.has(movie.movie_id) || !movies) return;
    const index = movies.findIndex((m) => m.movie_id === movie.movie_id);
    setPending((s) => new Set(s).add(movie.movie_id));
    setMovies((l) => (l ? withoutMovie(l, movie.movie_id) : l));
    try {
      await save();
    } catch {
      setMovies((l) => (l ? withMovieAt(l, movie, index) : l));
      toast.show({ message: t("excluded.saveError") });
    } finally {
      setPending((s) => {
        const copy = new Set(s);
        copy.delete(movie.movie_id);
        return copy;
      });
    }
  }

  if (movies === null || !hasMovies(movies)) return null;

  const titleId = `excluded-title-${list}`;
  const listId = `excluded-list-${list}`;
  const shown = visibleMovies(movies, expanded);

  return (
    <section aria-labelledby={titleId} className="mt-10 flex flex-col gap-3">
      <h2 id={titleId} className="text-title font-semibold text-ink">
        {t(`excluded.${list}`)} · {movies.length}
      </h2>
      <p className="text-small text-ink-2">{t(`excluded.${list}Hint`)}</p>
      <ul id={listId} className="flex flex-col gap-3">
        {shown.map((m) => {
          const { primary } = displayTitle(m, locale);
          const busy = pending.has(m.movie_id);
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
                <Link href={`/movies/${m.movie_id}`} className="font-semibold break-words text-ink">
                  {primary}
                </Link>
                {m.year && <span className="text-small text-ink-2">{m.year}</span>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {list === "watched" && (
                  <>
                    <IconButton
                      icon={Heart}
                      tooltip={t("reaction.like")}
                      disabled={busy}
                      onClick={() => void change(m, () => postRating(m.movie_id, 1))}
                      label={t("excluded.rateLabel", {
                        title: primary,
                        value: t("reaction.like"),
                      })}
                    />
                    <IconButton
                      icon={ThumbsDown}
                      tooltip={t("reaction.dislike")}
                      disabled={busy}
                      onClick={() => void change(m, () => postRating(m.movie_id, -1))}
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
                  onClick={() => void change(m, () => deleteSeen(m.movie_id))}
                >
                  {t("excluded.back")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {movies.length > VISIBLE_LIMIT && (
        <div>
          <Button
            variant="secondary"
            size="sm"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? t("excluded.collapse") : t("excluded.showAll", { n: movies.length })}
          </Button>
        </div>
      )}
    </section>
  );
}
