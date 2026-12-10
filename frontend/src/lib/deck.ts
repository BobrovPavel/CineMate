/** Pure logic of the onboarding deck (DESIGN.md sections 8 and 12): gestures and answer history. */

export type AnswerKind = "like" | "dislike" | "not_seen";

export const SWIPE_THRESHOLD_PX = 100;
export const MAX_TILT_DEG = 12;
/** The label appears after 30 % of the way to the threshold. */
export const LABEL_START = 0.3;
/** A fast flick commits at a shorter distance. */
export const FAST_SWIPE_MIN_PX = 40;
export const FAST_SWIPE_SPEED = 0.5; // px per ms
/** After this many answers "Enough, show my picks" appears. */
export const MIN_ANSWERS = 5;
export const FLY_OUT_MS = 250;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Signed progress towards the threshold, -1..1. */
export function swipeProgress(dx: number): number {
  return clamp(dx / SWIPE_THRESHOLD_PX, -1, 1);
}

/** Card tilt for a horizontal shift: up to ±12°, full at the threshold. */
export function tiltDegrees(dx: number): number {
  return swipeProgress(dx) * MAX_TILT_DEG;
}

/** Opacity (0..1) of the "like" (dx > 0) or "nope" (dx < 0) label; hidden below 30 % of the way. */
export function labelOpacity(dx: number, side: "like" | "dislike"): number {
  const p = swipeProgress(dx);
  const along = side === "like" ? p : -p;
  if (along <= LABEL_START) return 0;
  return (along - LABEL_START) / (1 - LABEL_START);
}

/** What a finished drag means: past the threshold, or a quick flick; otherwise nothing. */
export function decideSwipe(dx: number, dy: number, elapsedMs: number): "like" | "dislike" | null {
  const distance = Math.abs(dx);
  if (distance <= Math.abs(dy)) return null; // mostly vertical: it is a scroll, not a swipe
  const fast =
    distance >= FAST_SWIPE_MIN_PX && distance / Math.max(elapsedMs, 1) >= FAST_SWIPE_SPEED;
  if (distance < SWIPE_THRESHOLD_PX && !fast) return null;
  return dx > 0 ? "like" : "dislike";
}

export type Answer = { movieId: number; kind: AnswerKind };

export type DeckState = {
  /** Position of the top card. Moves right away on an answer, without waiting for the server. */
  index: number;
  answers: Answer[];
};

export const INITIAL_DECK: DeckState = { index: 0, answers: [] };

export function answerCard(state: DeckState, movieId: number, kind: AnswerKind): DeckState {
  return { index: state.index + 1, answers: [...state.answers, { movieId, kind }] };
}

/** Takes back the last answer; `null` if there is nothing to take back. */
export function undoAnswer(state: DeckState): { state: DeckState; undone: Answer } | null {
  const undone = state.answers[state.answers.length - 1];
  if (!undone) return null;
  return {
    state: { index: Math.max(0, state.index - 1), answers: state.answers.slice(0, -1) },
    undone,
  };
}

/** The counter for "Enough, show my picks" is kept on the client. */
export function answeredCount(state: DeckState): number {
  return state.answers.length;
}

export function canShowEnough(state: DeckState): boolean {
  return answeredCount(state) >= MIN_ANSWERS;
}

export function isFinished(state: DeckState, total: number): boolean {
  return total > 0 && state.index >= total;
}

/** Keyboard shortcuts of the deck: → like, ← dislike, ↓ not seen. */
export function answerForKey(key: string): AnswerKind | null {
  switch (key) {
    case "ArrowRight":
      return "like";
    case "ArrowLeft":
      return "dislike";
    case "ArrowDown":
      return "not_seen";
    default:
      return null;
  }
}
