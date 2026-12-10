"use client";

import { Heart, Undo2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { LeavingCard, SwipeCard, CARD_INFO_HEIGHT } from "@/components/onboarding/SwipeCard";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import {
  fetchOnboarding,
  openSession,
  postNotSeen,
  postRating,
  type OnboardingCard,
} from "@/lib/api";
import {
  FLY_OUT_MS,
  INITIAL_DECK,
  answerCard,
  answerForKey,
  answeredCount,
  canShowEnough,
  isFinished,
  undoAnswer,
  type Answer,
  type AnswerKind,
} from "@/lib/deck";
import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";
import { ReactionQueue, type SendOptions } from "@/lib/reactionQueue";
import { tmdbImage } from "@/lib/tmdbImage";
import { useReducedMotion } from "@/lib/useReducedMotion";

const CARDS_LIMIT = 20;
/** How long to wait for the last answer before leaving the page anyway. */
const LEAVE_WAIT_MS = 3000;

type Status = "loading" | "ready" | "error";
type Leaving = { id: number; card: OnboardingCard; kind: AnswerKind; dx: number };

function sendAnswer(answer: Answer, { keepalive }: SendOptions) {
  return answer.kind === "not_seen"
    ? postNotSeen(answer.movieId, keepalive)
    : postRating(answer.movieId, answer.kind === "like" ? 1 : -1, keepalive);
}

export default function OnboardingPage() {
  return (
    <ToastProvider>
      <Onboarding />
    </ToastProvider>
  );
}

function Onboarding() {
  const router = useRouter();
  const t = useT();
  const toast = useToast();
  const reducedMotion = useReducedMotion();
  const [status, setStatus] = useState<Status>("loading");
  const [cards, setCards] = useState<OnboardingCard[]>([]);
  const [deck, setDeck] = useState(INITIAL_DECK);
  const [canUndo, setCanUndo] = useState(false);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const started = useRef(false);
  const leavingId = useRef(0);
  const inflight = useRef(new Set<Promise<unknown>>());
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // Sends one answer; a failure offers "Retry" (the queue itself ignores errors).
  const deliver = useCallback((answer: Answer, options: SendOptions) => {
    const request = sendAnswer(answer, options).catch(() => {
      if (options.keepalive) return;
      toastRef.current.show({
        message: t("onboarding.saveError"),
        actionLabel: t("common.retry"),
        onAction: () => void deliver(answer, { keepalive: false }),
      });
    });
    inflight.current.add(request);
    void request.finally(() => inflight.current.delete(request));
    return request;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const queue = useMemo(
    () =>
      new ReactionQueue<Answer>((answer, options) => {
        setCanUndo(false);
        return deliver(answer, options);
      }),
    [deliver],
  );

  useEffect(() => {
    const detach = queue.attachPageHide(window);
    return () => {
      detach();
      queue.flush({ keepalive: true });
    };
  }, [queue]);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      await openSession();
      const loaded = await fetchOnboarding(CARDS_LIMIT);
      setCards(loaded);
      setDeck(INITIAL_DECK);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    // Guard against the double effect run in dev (StrictMode) creating two sessions.
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  // Sends the last answer and waits for it (briefly), so the next page sees it.
  const leave = useCallback(async () => {
    queue.flush();
    await Promise.race([
      Promise.allSettled([...inflight.current]),
      new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS)),
    ]);
    router.push("/recommendations");
  }, [queue, router]);

  const total = cards.length;
  const ready = status === "ready";
  const finished = ready && (total === 0 || isFinished(deck, total));
  const current = ready ? cards[deck.index] : undefined;

  useEffect(() => {
    if (finished) void leave();
  }, [finished, leave]);

  const answer = useCallback(
    (kind: AnswerKind, dx = 0) => {
      if (!current) return;
      queue.enqueue({ movieId: current.movie_id, kind });
      setCanUndo(true);
      setDeck((state) => answerCard(state, current.movie_id, kind));
      if (!reducedMotion) {
        const id = ++leavingId.current;
        setLeaving({ id, card: current, kind, dx });
        setTimeout(() => setLeaving((l) => (l?.id === id ? null : l)), FLY_OUT_MS);
      }
    },
    [current, queue, reducedMotion],
  );

  const undo = useCallback(() => {
    if (!queue.cancel()) return;
    const result = undoAnswer(deck);
    if (!result) return;
    setDeck(result.state);
    setCanUndo(false);
    setLeaving(null);
  }, [queue, deck]);

  useEffect(() => {
    if (!current) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const kind = answerForKey(e.key);
      if (!kind) return;
      e.preventDefault();
      answer(kind);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [current, answer]);

  const answered = answeredCount(deck);
  const progress = ready && total > 0 ? Math.min(deck.index + 1, total) : 0;
  const glowCards = ready ? cards.slice(Math.max(0, deck.index - 1), deck.index + 2) : [];

  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        {glowCards.map((card) =>
          card.poster_path ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={card.movie_id}
              src={tmdbImage(card.poster_path, "w92")}
              alt=""
              className="poster-glow absolute inset-x-0 top-0 h-3/4 w-full scale-125 object-cover"
              style={{ opacity: card.movie_id === current?.movie_id ? "var(--glow-opacity)" : 0 }}
            />
          ) : null,
        )}
        <div className="absolute inset-0 bg-linear-to-b from-transparent to-canvas to-85%" />
        <div className="film-grain absolute inset-0" />
      </div>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pt-3 pb-6">
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-24">
              {answered > 0 && (
                <Button variant="ghost" size="sm" icon={Undo2} disabled={!canUndo} onClick={undo}>
                  {t("onboarding.undo")}
                </Button>
              )}
            </div>
            <span
              aria-live="polite"
              className="font-display text-small font-semibold"
            >
              {ready && !finished ? t("onboarding.progress", { current: progress, total }) : " "}
            </span>
            <div className="flex min-w-24 justify-end">
              <Button variant="ghost" size="sm" onClick={() => void leave()}>
                {t("onboarding.skip")}
              </Button>
            </div>
          </div>
          <div
            role="progressbar"
            aria-label={t("onboarding.progress", { current: progress, total })}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={deck.index}
            className="h-1 overflow-hidden rounded-full bg-surface-3"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{ width: total ? `${(deck.index / total) * 100}%` : "0%" }}
            />
          </div>
        </header>

        {status === "loading" && (
          <div className="flex flex-1 items-center justify-center">
            <div
              aria-busy="true"
              className="mx-auto w-(--w) animate-pulse rounded-xl bg-surface-2 [--w:min(360px,calc(100vw-2rem),calc((100dvh-340px)/1.5))]"
              style={{ height: `calc(var(--w) * 1.5 + ${CARD_INFO_HEIGHT}px)` }}
            >
              <span className="sr-only">{t("common.loading")}</span>
            </div>
          </div>
        )}

        {status === "error" && (
          <div role="alert" className="flex flex-col items-center gap-4 py-10 text-center">
            <p>{t("onboarding.loadError")}</p>
            <Button variant="primary" onClick={() => void load()}>
              {t("common.retry")}
            </Button>
          </div>
        )}

        {finished && (
          <p role="status" className="py-10 text-center text-title">
            {t("onboarding.done")}
          </p>
        )}

        {current && (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-3">
              <div
                role="group"
                aria-label={t("onboarding.deck")}
                className="relative w-(--w) [--w:min(360px,calc(100vw-2rem),calc((100dvh-340px)/1.5))]"
                style={{ height: `calc(var(--w) * 1.5 + ${CARD_INFO_HEIGHT}px)` }}
              >
                {[2, 1, 0].map((depth) => {
                  const card = cards[deck.index + depth];
                  return card ? (
                    <SwipeCard
                      key={card.movie_id}
                      card={card}
                      depth={depth}
                      priority={deck.index + depth === 0}
                      reducedMotion={reducedMotion}
                      onSwipe={answer}
                    />
                  ) : null;
                })}
                {leaving && (
                  <LeavingCard
                    key={leaving.id}
                    card={leaving.card}
                    kind={leaving.kind}
                    startDx={leaving.dx}
                  />
                )}
              </div>
              <p
                className={cx(
                  "text-small text-ink-3",
                  answered > 0 && "invisible",
                )}
                aria-hidden={answered > 0}
              >
                {t("onboarding.hint")}
              </p>
            </div>

            {canShowEnough(deck) && (
              <Button variant="secondary" size="lg" className="self-center" onClick={() => void leave()}>
                {t("onboarding.enough")}
              </Button>
            )}

            <div className="flex items-center justify-center gap-5">
              <IconButton
                label={t("reaction.dislike")}
                title={t("reaction.dislike")}
                icon={X}
                iconSize={28}
                className="size-16!"
                onClick={() => answer("dislike")}
              />
              <Button variant="outline" size="lg" onClick={() => answer("not_seen")}>
                {t("reaction.notSeen")}
              </Button>
              <IconButton
                label={t("reaction.like")}
                title={t("reaction.like")}
                icon={Heart}
                iconSize={28}
                className="size-16! bg-accent-strong! text-on-accent"
                onClick={() => answer("like")}
              />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
