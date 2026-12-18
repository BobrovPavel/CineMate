/** New-year look "Метель" (issue #364): when it is on, and the user's own switch. */

export const NEWYEAR_KEY = "cinemate_newyear";

export type NewYearMode = "on" | "off" | "auto";

/** Only `on` and `off` force the look; anything else (or nothing) means `auto`. */
export function parseMode(value: string | null | undefined): NewYearMode {
  const v = value?.trim().toLowerCase();
  return v === "on" || v === "off" ? v : "auto";
}

/** Dec 15 .. Jan 15 inclusive, by the local calendar date of `now`. */
export function inNewYearPeriod(now: Date): boolean {
  const month = now.getMonth();
  const day = now.getDate();
  return (month === 11 && day >= 15) || (month === 0 && day <= 15);
}

/** Pure choice: is the new-year look available now? `on`/`off` override the date. */
export function newYearAvailable(now: Date, mode: NewYearMode = "auto"): boolean {
  if (mode === "on") return true;
  if (mode === "off") return false;
  return inNewYearPeriod(now);
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** The user's switch; on unless they turned it off. Storage errors read as "on". */
export function loadEnabled(storage: StorageLike | null): boolean {
  try {
    return storage?.getItem(NEWYEAR_KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveEnabled(storage: StorageLike | null, enabled: boolean): void {
  try {
    storage?.setItem(NEWYEAR_KEY, enabled ? "on" : "off");
  } catch {
    // Private mode or blocked storage: the choice just lasts until reload.
  }
}

/** Snowflake parameters from a seeded generator, so server and client markup match. */
export type Flake = {
  glyph: string;
  /** Percent of the width. */
  left: number;
  size: number;
  /** Fall time, seconds. */
  duration: number;
  /** Negative, so the field is already full at load. */
  delay: number;
  /** Sideways drift in px over the fall. */
  drift: number;
};

export const FLAKE_COUNT = 60;
export const FLAKE_GLYPHS = ["❄", "❅", "❆", "•", "·"];
/** Wind: the sideways drift is multiplied by this. */
export const WIND = 2;
/** Fall time of a flake across the screen, seconds: calm, 18..36. */
export const FALL_MIN = 18;
export const FALL_SPAN = 18;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeFlakes(count = FLAKE_COUNT, seed = 1224): Flake[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: count }, () => {
    const duration = FALL_MIN + rnd() * FALL_SPAN;
    return {
      glyph: FLAKE_GLYPHS[Math.floor(rnd() * FLAKE_GLYPHS.length)],
      left: rnd() * 100,
      size: 10 + rnd() * 12,
      duration,
      delay: -rnd() * duration,
      drift: (20 + rnd() * 50) * WIND,
    };
  });
}

/** Santa hat on the logo (issue #365). All sizes are fractions of the logo height, so the hat
 *  scales with `height`. It sits on the upper-left edge of the mark and sticks out a little. */
export const HAT = { width: 0.56, left: -0.02, top: -0.2, angle: -15 } as const;

export function hatStyle(height: number): {
  width: number;
  left: number;
  top: number;
  transform: string;
} {
  return {
    width: Math.round(height * HAT.width * 100) / 100,
    left: Math.round(height * HAT.left * 100) / 100,
    top: Math.round(height * HAT.top * 100) / 100,
    transform: `rotate(${HAT.angle}deg)`,
  };
}

/** `front`: snow over the content (home page); `back`: snow behind it (every other page). */
export type SnowLayerMode = "front" | "back";

export function snowLayerMode(pathname: string | null | undefined): SnowLayerMode {
  return pathname === "/" ? "front" : "back";
}
