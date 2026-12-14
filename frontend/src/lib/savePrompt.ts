/**
 * When to offer "Save your profile" (docs/VISION.md, "When to offer saving"): at moments of
 * value, never blocking, at most one offer per visit, and a 14-day pause after two "Not now".
 * Pure rules; storage and requests are in `useSavePrompt`.
 */

export type SavePromptReason =
  | "first_like"
  | "ratings_15"
  | "second_visit"
  | "before_restart"
  | "import";

export const RATINGS_THRESHOLD = 15;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const PAUSE_MS = 14 * DAY_MS;
export const DISMISSALS_FOR_PAUSE = 2;

export type PromptState = {
  /** When the browser first opened the site (ms); `null` before the first visit. */
  firstVisitAt: number | null;
  /** "Not now" answers since the last pause. */
  dismissals: number;
  /** No offers until this moment (ms). */
  pausedUntil: number | null;
  /** Reasons already offered; "before_restart" is not remembered: it is tied to the action. */
  shown: SavePromptReason[];
};

export const INITIAL_STATE: PromptState = {
  firstVisitAt: null,
  dismissals: 0,
  pausedUntil: null,
  shown: [],
};

const REASONS: SavePromptReason[] = [
  "first_like",
  "ratings_15",
  "second_visit",
  "before_restart",
  "import",
];

export function isReason(value: unknown): value is SavePromptReason {
  return typeof value === "string" && (REASONS as string[]).includes(value);
}

/** The state from its stored JSON; anything unreadable gives the initial state. */
export function parseState(raw: string | null): PromptState {
  if (!raw) return INITIAL_STATE;
  try {
    const data = JSON.parse(raw) as Partial<PromptState> | null;
    if (!data || typeof data !== "object") return INITIAL_STATE;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
      firstVisitAt: num(data.firstVisitAt),
      dismissals: Math.max(0, num(data.dismissals) ?? 0),
      pausedUntil: num(data.pausedUntil),
      shown: Array.isArray(data.shown) ? data.shown.filter(isReason) : [],
    };
  } catch {
    return INITIAL_STATE;
  }
}

/** The first visit is remembered once. */
export function withVisit(state: PromptState, now: number): PromptState {
  return state.firstVisitAt === null ? { ...state, firstVisitAt: now } : state;
}

export function isPaused(state: PromptState, now: number): boolean {
  return state.pausedUntil !== null && now < state.pausedUntil;
}

/** "Not now": the second one in a row starts the pause and the count begins again. */
export function withDismissal(state: PromptState, now: number): PromptState {
  const dismissals = state.dismissals + 1;
  if (dismissals >= DISMISSALS_FOR_PAUSE) {
    return { ...state, dismissals: 0, pausedUntil: now + PAUSE_MS };
  }
  return { ...state, dismissals };
}

export function withShown(state: PromptState, reason: SavePromptReason): PromptState {
  if (reason === "before_restart" || state.shown.includes(reason)) return state;
  return { ...state, shown: [...state.shown, reason] };
}

/** The second visit: a new visit a day or more after the first one. */
export function isSecondVisit(state: PromptState, now: number): boolean {
  return state.firstVisitAt !== null && now - state.firstVisitAt >= DAY_MS;
}

export type Moment = {
  /** The profile already has a way in. */
  saved: boolean;
  /** An offer was already made during this visit. */
  visitShown: boolean;
  /** Onboarding is on screen: no offers. */
  onboarding?: boolean;
  /** Ratings of the person. */
  rated: number;
  /** A "Like" was just given in the feed. */
  justLiked?: boolean;
  /** The person is about to start over. */
  restarting?: boolean;
  /** Ratings were just imported. */
  imported?: boolean;
};

/** The reason to offer now, or `null` when the rules forbid an offer or nothing fits. */
export function chooseReason(
  state: PromptState,
  moment: Moment,
  now: number,
): SavePromptReason | null {
  if (moment.saved || moment.visitShown || moment.onboarding) return null;
  if (isPaused(state, now)) return null;
  const fresh = (reason: SavePromptReason) => !state.shown.includes(reason);
  if (moment.restarting) return "before_restart";
  if (moment.imported && fresh("import")) return "import";
  if (moment.justLiked && fresh("first_like")) return "first_like";
  if (moment.rated >= RATINGS_THRESHOLD && fresh("ratings_15")) return "ratings_15";
  if (isSecondVisit(state, now) && fresh("second_visit")) return "second_visit";
  return null;
}
