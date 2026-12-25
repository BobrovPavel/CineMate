"use client";

import { useEffect, useRef, useState } from "react";

import { apiFetch } from "@/lib/api";
import { GOALS, trackGoal } from "@/lib/analytics";
import { countryName } from "@/lib/countries";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { tmdbImage } from "@/lib/tmdbImage";
import {
  DEFAULT_WATCH_COUNTRY,
  countryOptions,
  planWatch,
  saveCountry,
  watchGroups,
  watchUrl,
  watchState,
  type WatchData,
} from "@/lib/watch";

function storage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * «Where to watch» under the description (English pages only). The server puts the services for
 * the US (`initial`) into the HTML, because crawlers do not call `/api/`; the browser then picks
 * the visitor's country (chosen earlier, else by its time zone) and, if it is not the US, loads
 * that country and swaps the list. Only the country code is sent; the IP address is not used.
 *
 * The block keeps the height of the list it replaces while the next one loads, so the page below
 * does not jump. The services are one link to the movie's page on TMDB (it has the direct links);
 * the source (JustWatch) and the country shown are always next to them.
 */
export function WatchBlock({
  movieId,
  title,
  initial,
}: {
  movieId: number;
  title: string;
  /** The server's US data. Absent (the logged-in page, or the server's request failed): the
   *  browser loads it. A movie never checked has no data in any country, so nothing is loaded. */
  initial?: WatchData;
}) {
  const t = useT();
  const lang = useLocale();
  const [data, setData] = useState<WatchData | null>(initial ?? null);
  const [choice, setChoice] = useState(initial?.country ?? DEFAULT_WATCH_COUNTRY);
  const [loading, setLoading] = useState(initial === undefined);
  const box = useRef<HTMLElement>(null);
  // Height of the list being replaced: kept so the page below does not jump (a shorter list
  // leaves a little empty space until the next country change; that is the cheaper evil).
  const [minHeight, setMinHeight] = useState<number | undefined>(undefined);
  const latest = useRef(0);

  const load = (code: string) => {
    const ticket = ++latest.current;
    if (box.current) setMinHeight(box.current.offsetHeight);
    setChoice(code);
    setLoading(true);
    apiFetch<WatchData>(watchUrl(movieId, code))
      .then((next) => {
        if (ticket !== latest.current) return;
        setData(next);
        setChoice(next.country);
        setLoading(false);
      })
      .catch(() => {
        if (ticket !== latest.current) return;
        setChoice((current) => (data ? data.country : current)); // keep what is shown
        setLoading(false);
      });
  };

  useEffect(() => {
    const { load: code } = planWatch(
      initial,
      storage(),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    if (code) load(code);
    // Runs once per movie: the first paint is the server's HTML.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movieId]);

  const state = watchState(data);
  if (state === "hidden" && !loading) return null;

  const shown = data?.country ?? choice;
  const name = countryName(shown, "en");
  return (
    <section
      ref={box}
      aria-label={t("watch.title")}
      aria-busy={loading}
      style={{ minHeight }}
      className="flex flex-col gap-2"
    >
      <h2 className="text-h2 font-semibold">{t("watch.title")}</h2>
      {state === "services" && data && (
        <a
          href={data.link ?? undefined}
          target="_blank"
          rel="noopener nofollow"
          onClick={() => trackGoal(GOALS.watchOpen, lang)}
          className={`flex flex-col gap-3 rounded-lg bg-surface-2 p-4 transition-opacity ${
            loading ? "opacity-60" : ""
          }`}
        >
          <span className="sr-only">{t("watch.link", { title })}</span>
          {watchGroups(data).map(({ group, services }) => (
            <div key={group} className="flex flex-col gap-2">
              <p className="text-caption font-medium text-ink-2">{t(`watch.${group}`)}</p>
              <ul className="flex flex-wrap gap-3">
                {services.map((s) => (
                  <li key={s.id} className="flex w-16 flex-col items-center gap-1 text-center">
                    {s.logo_path ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={tmdbImage(s.logo_path, "w92")}
                        alt={s.name}
                        width={40}
                        height={40}
                        loading="lazy"
                        className="size-10 rounded-lg bg-surface-3 object-cover"
                      />
                    ) : (
                      <span aria-hidden="true" className="size-10 rounded-lg bg-surface-3" />
                    )}
                    <span aria-hidden={!!s.logo_path} className="text-caption break-words text-ink">
                      {s.name}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </a>
      )}
      {state === "none" && (
        <p className="rounded-lg bg-surface-2 p-4 text-small text-ink">
          {t("watch.none", { country: name })}
        </p>
      )}
      {state === "hidden" && <div aria-hidden="true" className="h-24 rounded-lg bg-surface-2" />}
      {state !== "hidden" && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-2">
          <span>{t("watch.shownFor", { country: name })}</span>
          <label className="inline-flex items-center gap-1">
            <span className="sr-only">{t("watch.country")}</span>
            <select
              value={choice}
              onChange={(e) => {
                saveCountry(storage(), e.target.value);
                load(e.target.value);
              }}
              className="h-9 rounded-lg bg-surface-3 px-2 text-small text-ink"
            >
              {countryOptions(shown).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <span>{t("watch.source")}</span>
        </div>
      )}
    </section>
  );
}
