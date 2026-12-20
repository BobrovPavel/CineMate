import { splitLangPath } from "./langPath";
import type { Lang } from "./locale";

/** Where Caddy serves the Umami tracker through our own domain (`TRACKER_SCRIPT_NAME`). */
export const ANALYTICS_SCRIPT_SRC = "/cm-a.js";
/** The goals (Umami events); every one carries the page language as the `lang` property. */
export const GOALS = {
  onboardingStart: "onboarding_start",
  onboardingFinish: "onboarding_finish",
  firstReaction: "first_reaction",
  searchMovieOpen: "search_movie_open",
} as const;
export type Goal = (typeof GOALS)[keyof typeof GOALS];

type Env = Record<string, string | undefined>;

/** The Umami website ID, or `undefined` when analytics is off (no ID = no script at all). */
export function analyticsWebsiteId(env: Env = process.env): string | undefined {
  return env.UMAMI_WEBSITE_ID?.trim() || undefined;
}

/** The component test-bench under /dev (any language) is never counted. */
export function isTrackedPath(pathname: string): boolean {
  const { path } = splitLangPath(pathname);
  return path !== "/dev" && !path.startsWith("/dev/");
}

/** Umami's `data-before-send` hook: a falsy result drops the event or page view. */
export function beforeSend(_type: string, payload: { url?: string }) {
  if (!payload.url) return payload;
  let pathname = payload.url;
  try {
    pathname = new URL(payload.url, "http://x").pathname;
  } catch {
    // keep the raw value
  }
  return isTrackedPath(pathname) ? payload : false;
}

type UmamiWindow = {
  umami?: {
    track: (name: string, data?: Record<string, string | number>) => void;
  };
};

/** Sends a goal; does nothing when the script is not on the page (no ID, blocked, still loading). */
export function trackGoal(
  goal: Goal,
  lang: Lang,
  target: UmamiWindow | undefined = undefinedWindow(),
) {
  try {
    target?.umami?.track(goal, { lang });
  } catch {
    // analytics must never break the page
  }
}

function undefinedWindow(): UmamiWindow | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window as unknown as UmamiWindow);
}

const ONCE_PREFIX = "cinemate:goal:";

/** Like `trackGoal`, but at most once per browser tab session (a repeat visit counts again). */
export function trackGoalOnce(
  goal: Goal,
  lang: Lang,
  storage: Pick<Storage, "getItem" | "setItem"> | undefined = sessionStore(),
  target?: UmamiWindow,
) {
  try {
    if (storage?.getItem(ONCE_PREFIX + goal)) return;
    storage?.setItem(ONCE_PREFIX + goal, "1");
  } catch {
    // storage blocked: the goal may repeat, which is better than losing it
  }
  trackGoal(goal, lang, target ?? undefinedWindow());
}

function sessionStore(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}
