"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { AppLink } from "@/components/ui/AppLink";
import { ToastProvider } from "@/components/ui/Toast";
import { fetchMe, fetchReactions, openSession, REACTIONS_BATCH } from "@/lib/api";
import { chunk } from "@/lib/chunk";
import { localePath } from "@/lib/langPath";
import { useLocale, useT } from "@/lib/LocaleProvider";
import type { Marked } from "@/lib/movieView";
import { useDeferredAction } from "@/lib/useDeferredAction";

type Marks = Record<number, Marked>;

type Value = {
  marks: Marks;
  setMark: (id: number, update: (current: Marked | undefined) => Marked) => void;
  /** Creates the profile of a visitor who has none; runs when a reaction is sent. */
  ensureSession: () => Promise<unknown>;
  /** A reaction has reached the server. */
  sent: () => void;
  saved: boolean;
  /** The profile already has ratings: no onboarding offer. */
  hadRatings: boolean;
  deferred: ReturnType<typeof useDeferredAction>;
};

const Context = createContext<Value | null>(null);

export function useCatalogReactions(): Value {
  const value = useContext(Context);
  if (!value) throw new Error("useCatalogReactions must be used inside CatalogReactionsProvider");
  return value;
}

/**
 * Reactions of the cards of a selection. The page is the same for everybody and comes from the
 * cache, so what the visitor already did is asked in the browser: one request per batch of
 * cards, and none without a profile. Reactions go through the toast with "Undo" (DESIGN.md 11).
 */
export function CatalogReactionsProvider({
  ids,
  children,
}: {
  ids: number[];
  children: ReactNode;
}) {
  return (
    <ToastProvider>
      <Inner ids={ids}>{children}</Inner>
    </ToastProvider>
  );
}

function Inner({ ids, children }: { ids: number[]; children: ReactNode }) {
  const deferred = useDeferredAction();
  const [marks, setMarks] = useState<Marks>({});
  const [profile, setProfile] = useState<"unknown" | "yes" | "no">("unknown");
  const [hadRatings, setHadRatings] = useState(false);
  const [saved, setSaved] = useState(false);
  const hasSession = useRef(false);
  const asked = useRef(new Set<number>());

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((me) => {
        if (!alive) return;
        hasSession.current = true;
        setHadRatings(me.rated_count > 0);
        setProfile("yes");
      })
      .catch(() => alive && setProfile("no"));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (profile !== "yes") return;
    const fresh = ids.filter((id) => !asked.current.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => asked.current.add(id));
    for (const batch of chunk(fresh, REACTIONS_BATCH)) {
      fetchReactions(batch)
        .then((rows) =>
          // What the visitor has pressed in the meantime is newer than the answer.
          setMarks((current) => {
            const next = { ...current };
            for (const row of rows) {
              next[row.movie_id] ??= {
                id: row.movie_id,
                user_value: row.user_value,
                user_mark: row.user_mark,
              };
            }
            return next;
          }),
        )
        .catch(() => batch.forEach((id) => asked.current.delete(id)));
    }
  }, [profile, ids]);

  const setMark = useCallback<Value["setMark"]>((id, update) => {
    setMarks((current) => ({ ...current, [id]: update(current[id]) }));
  }, []);
  const ensureSession = useCallback(async () => {
    if (hasSession.current) return;
    await openSession();
    hasSession.current = true;
  }, []);
  const sent = useCallback(() => setSaved(true), []);

  const value = useMemo(
    () => ({ marks, setMark, ensureSession, sent, saved, hadRatings, deferred }),
    [marks, setMark, ensureSession, sent, saved, hadRatings, deferred],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** "Saved. Want movies picked for your taste?" — only for a visitor who has no ratings yet. */
export function CatalogSavedPrompt() {
  const { saved, hadRatings } = useCatalogReactions();
  const lang = useLocale();
  const t = useT();
  if (!saved || hadRatings) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-3 text-small text-ink-2">
      {t("movie.guestSaved")}
      <AppLink
        href={localePath(lang, "/onboarding")}
        className="press inline-flex h-9 items-center rounded-full bg-accent-strong px-4 text-on-accent"
      >
        {t("movie.guestContinue")}
      </AppLink>
    </p>
  );
}
