import { describe, expect, it } from "vitest";

import { translate } from "./i18n";
import {
  chooseReason,
  DAY_MS,
  INITIAL_STATE,
  isPaused,
  isSecondVisit,
  PAUSE_MS,
  parseState,
  withDismissal,
  withShown,
  withVisit,
  type Moment,
  type PromptState,
} from "./savePrompt";

const NOW = 1_800_000_000_000;
const moment = (over: Partial<Moment> = {}): Moment => ({
  saved: false,
  visitShown: false,
  rated: 0,
  ...over,
});
const state = (over: Partial<PromptState> = {}): PromptState => ({
  ...INITIAL_STATE,
  firstVisitAt: NOW,
  ...over,
});

describe("chooseReason", () => {
  it("nothing without a moment of value", () => {
    expect(chooseReason(state(), moment({ rated: 3 }), NOW)).toBeNull();
  });
  it("first like", () => {
    expect(chooseReason(state(), moment({ justLiked: true, rated: 1 }), NOW)).toBe("first_like");
  });
  it("first like is offered once", () => {
    const s = state({ shown: ["first_like"] });
    expect(chooseReason(s, moment({ justLiked: true, rated: 2 }), NOW)).toBeNull();
  });
  it("15 ratings", () => {
    expect(chooseReason(state(), moment({ rated: 14 }), NOW)).toBeNull();
    expect(chooseReason(state(), moment({ rated: 15 }), NOW)).toBe("ratings_15");
    expect(chooseReason(state({ shown: ["ratings_15"] }), moment({ rated: 40 }), NOW)).toBeNull();
  });
  it("second visit only a day later", () => {
    expect(chooseReason(state(), moment(), NOW + DAY_MS - 1)).toBeNull();
    expect(chooseReason(state(), moment(), NOW + DAY_MS)).toBe("second_visit");
    expect(isSecondVisit(INITIAL_STATE, NOW)).toBe(false);
  });
  it("before restart and import", () => {
    expect(chooseReason(state(), moment({ restarting: true }), NOW)).toBe("before_restart");
    expect(chooseReason(state(), moment({ imported: true }), NOW)).toBe("import");
  });
  it("before restart is offered every time", () => {
    const s = withShown(state(), "before_restart");
    expect(chooseReason(s, moment({ restarting: true }), NOW)).toBe("before_restart");
  });
  it("prefers the moment that just happened over the count", () => {
    const m = moment({ justLiked: true, rated: 20 });
    expect(chooseReason(state(), m, NOW)).toBe("first_like");
  });
  it("never when saved, during onboarding or after an offer in this visit", () => {
    const m = { justLiked: true, rated: 20, restarting: true };
    expect(chooseReason(state(), moment({ ...m, saved: true }), NOW)).toBeNull();
    expect(chooseReason(state(), moment({ ...m, onboarding: true }), NOW)).toBeNull();
    expect(chooseReason(state(), moment({ ...m, visitShown: true }), NOW)).toBeNull();
  });
  it("not during the pause, again after it", () => {
    const s = state({ pausedUntil: NOW + PAUSE_MS });
    const m = moment({ justLiked: true });
    expect(chooseReason(s, m, NOW + 1)).toBeNull();
    expect(chooseReason(s, m, NOW + PAUSE_MS)).toBe("first_like");
  });
});

describe("state", () => {
  it("two 'not now' start a 14-day pause and reset the count", () => {
    const once = withDismissal(INITIAL_STATE, NOW);
    expect(once).toMatchObject({ dismissals: 1, pausedUntil: null });
    const twice = withDismissal(once, NOW);
    expect(twice).toMatchObject({ dismissals: 0, pausedUntil: NOW + PAUSE_MS });
    expect(isPaused(twice, NOW + PAUSE_MS - 1)).toBe(true);
    expect(isPaused(twice, NOW + PAUSE_MS)).toBe(false);
  });
  it("remembers the first visit once and each reason once", () => {
    const first = withVisit(INITIAL_STATE, NOW);
    expect(withVisit(first, NOW + 5).firstVisitAt).toBe(NOW);
    const shown = withShown(withShown(first, "import"), "import");
    expect(shown.shown).toEqual(["import"]);
    expect(withShown(first, "before_restart").shown).toEqual([]);
  });
  it("reads broken storage as the initial state", () => {
    expect(parseState(null)).toEqual(INITIAL_STATE);
    expect(parseState("{oops")).toEqual(INITIAL_STATE);
    expect(parseState("5")).toEqual(INITIAL_STATE);
    const raw = JSON.stringify({ firstVisitAt: NOW, dismissals: 1, shown: ["import", "x"] });
    expect(parseState(raw)).toEqual({
      firstVisitAt: NOW,
      dismissals: 1,
      pausedUntil: null,
      shown: ["import"],
    });
  });
});

describe("texts", () => {
  it("every reason has a text in both languages", () => {
    for (const lang of ["ru", "en"] as const) {
      const t = translate(lang);
      for (const reason of ["first_like", "ratings_15", "second_visit", "before_restart", "import"] as const) {
        const text = t(`savePrompt.${reason}`, { n: 15, ratings: "x" });
        expect(text).not.toContain("savePrompt.");
        expect(text.length).toBeGreaterThan(10);
      }
    }
  });
});
