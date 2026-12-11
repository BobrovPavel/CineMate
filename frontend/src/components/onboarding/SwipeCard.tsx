"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";

import { Poster } from "@/components/ui/Poster";
import type { OnboardingCard } from "@/lib/api";
import {
  FLY_OUT_MS,
  labelOpacity,
  tiltDegrees,
  decideSwipe,
  type AnswerKind,
} from "@/lib/deck";
import { cx } from "@/lib/cx";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { displayGenres, displayTitle } from "@/lib/titles";

export const CARD_INFO_HEIGHT = 76;
const POSTER_WIDTH = 360;

function CardFace({ card, priority }: { card: OnboardingCard; priority: boolean }) {
  const locale = useLocale();
  const { primary, secondary } = displayTitle(card, locale);
  const meta = [card.year, displayGenres(card, locale).slice(0, 3).join(", ")]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <Poster
        path={card.poster_path}
        title={primary}
        width={POSTER_WIDTH}
        maxWidth={POSTER_WIDTH}
        priority={priority}
        loading="eager"
        className="rounded-none"
      />
      <div
        className="flex flex-col justify-center gap-0.5 px-4"
        style={{ height: CARD_INFO_HEIGHT }}
      >
        <h2 className="line-clamp-2 text-title font-semibold">{primary}</h2>
        <p className="truncate text-small text-ink-2">
          {[secondary, meta].filter(Boolean).join(" · ")}
        </p>
      </div>
    </>
  );
}

const SHELL =
  "absolute inset-0 overflow-hidden rounded-xl border border-line bg-surface select-none";

type SwipeCardProps = {
  card: OnboardingCard;
  /** 0 is the top card, 1 and 2 wait underneath. */
  depth: number;
  priority: boolean;
  reducedMotion: boolean;
  onSwipe: (kind: AnswerKind, dx: number) => void;
};

/** A card of the deck. The top one follows the finger (Pointer Events) with a tilt and labels. */
export function SwipeCard({ card, depth, priority, reducedMotion, onSwipe }: SwipeCardProps) {
  const t = useT();
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; time: number; id: number } | null>(null);
  const top = depth === 0;

  function onPointerDown(e: PointerEvent<HTMLElement>) {
    if (!top || (e.pointerType === "mouse" && e.button !== 0)) return;
    start.current = { x: e.clientX, y: e.clientY, time: e.timeStamp, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  }

  function onPointerMove(e: PointerEvent<HTMLElement>) {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    setDx(e.clientX - s.x);
  }

  function finish(e: PointerEvent<HTMLElement>, cancelled: boolean) {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    setDragging(false);
    const moved = e.clientX - s.x;
    const decision = cancelled
      ? null
      : decideSwipe(moved, e.clientY - s.y, e.timeStamp - s.time);
    if (decision) {
      setDx(0);
      onSwipe(decision, moved);
    } else {
      setDx(0);
    }
  }

  // Stack: the second card is scaled down and shifted by 12 px; the third hides behind it.
  const rest = top
    ? "none"
    : `translateY(12px) scale(0.95)`;
  const tilt = reducedMotion ? 0 : tiltDegrees(dx);
  const transform = top ? `translateX(${dx}px) rotate(${tilt}deg)` : rest;

  return (
    <article
      aria-hidden={top ? undefined : true}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, true)}
      className={cx(
        SHELL,
        top ? "cursor-grab touch-pan-y active:cursor-grabbing" : "pointer-events-none",
        depth > 1 && "opacity-0",
        top && reducedMotion && "animate-fade-in",
        !dragging && !reducedMotion && "transition-transform duration-250 ease-out-soft",
      )}
      style={{ transform, zIndex: 3 - depth }}
    >
      <CardFace card={card} priority={priority} />
      {top && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-6 left-4 -rotate-12 rounded-md border-2 border-accent px-3 py-1 font-display text-title font-semibold text-accent"
            style={{ opacity: labelOpacity(dx, "like") }}
          >
            {t("onboarding.likeLabel")}
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-6 right-4 rotate-12 rounded-md border-2 border-rose px-3 py-1 font-display text-title font-semibold text-rose"
            style={{ opacity: labelOpacity(dx, "dislike") }}
          >
            {t("onboarding.nopeLabel")}
          </span>
        </>
      )}
    </article>
  );
}

type LeavingCardProps = { card: OnboardingCard; kind: AnswerKind; startDx: number };

/** The card that has just been answered: flies away in 250 ms while the next one rises. */
export function LeavingCard({ card, kind, startDx }: LeavingCardProps) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setGone(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const side = kind === "dislike" ? -1 : 1;
  const from = `translateX(${startDx}px) rotate(${tiltDegrees(startDx)}deg)`;
  const to =
    kind === "not_seen"
      ? "translateY(48px) scale(0.95)"
      : `translateX(${side * 150}vw) rotate(${side * 12}deg)`;
  return (
    <article
      aria-hidden="true"
      className={cx(SHELL, "pointer-events-none ease-out-soft")}
      style={{
        zIndex: 4,
        transform: gone ? to : from,
        opacity: gone && kind === "not_seen" ? 0 : 1,
        transition: `transform ${FLY_OUT_MS}ms var(--ease-out-soft), opacity ${FLY_OUT_MS}ms var(--ease-out-soft)`,
      }}
    >
      <CardFace card={card} priority={false} />
    </article>
  );
}
