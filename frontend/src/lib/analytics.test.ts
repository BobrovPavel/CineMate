import { describe, expect, it, vi } from "vitest";

import {
  ANALYTICS_SCRIPT_SRC,
  analyticsWebsiteId,
  beforeSend,
  GOALS,
  isTrackedPath,
  parseSiteConfig,
  trackGoal,
  trackGoalOnce,
  trackGoalSoon,
} from "./analytics";
import { PRIVACY } from "./privacy";

describe("analyticsWebsiteId", () => {
  it("is undefined (no script) without an ID", () => {
    expect(analyticsWebsiteId({})).toBeUndefined();
    expect(analyticsWebsiteId({ UMAMI_WEBSITE_ID: "" })).toBeUndefined();
    expect(analyticsWebsiteId({ UMAMI_WEBSITE_ID: "  " })).toBeUndefined();
  });

  it("returns the trimmed ID", () => {
    expect(analyticsWebsiteId({ UMAMI_WEBSITE_ID: " abc-123 " })).toBe("abc-123");
  });
});

describe("isTrackedPath", () => {
  it.each(["/", "/ru", "/movies/5", "/ru/movies/5", "/ru/onboarding", "/developers"])(
    "counts %s",
    (path) => expect(isTrackedPath(path)).toBe(true),
  );
  it.each(["/dev", "/dev/ui", "/ru/dev", "/ru/dev/ui"])("skips %s", (path) =>
    expect(isTrackedPath(path)).toBe(false),
  );
});

describe("beforeSend", () => {
  it("drops events and page views from /dev, keeps the rest", () => {
    expect(beforeSend("pageview", { url: "/dev/ui?x=1" })).toBe(false);
    expect(beforeSend("event", { url: "https://mycinemate.com/ru/dev/ui" })).toBe(false);
    const ok = { url: "/ru/movies/5" };
    expect(beforeSend("pageview", ok)).toBe(ok);
    expect(beforeSend("event", {})).toEqual({});
  });
});

describe("goals", () => {
  it("sends the goal with the language as a property", () => {
    const track = vi.fn();
    trackGoal(GOALS.onboardingStart, "ru", { umami: { track } });
    expect(track).toHaveBeenCalledWith("onboarding_start", { lang: "ru" });
  });

  it("sends the feed filter with its name and the language", () => {
    const track = vi.fn();
    trackGoal(GOALS.feedFilter, "en", { umami: { track } }, { filter: "short" });
    expect(track).toHaveBeenCalledWith("feed_filter", { filter: "short", lang: "en" });
  });

  it("sends the where-to-watch goal with the language", () => {
    const track = vi.fn();
    trackGoal(GOALS.watchOpen, "en", { umami: { track } });
    expect(track).toHaveBeenCalledWith("watch_open", { lang: "en" });
  });

  it("sends the random-movie goal with the language", () => {
    const track = vi.fn();
    trackGoal(GOALS.randomMovie, "ru", { umami: { track } });
    expect(track).toHaveBeenCalledWith("random_movie", { lang: "ru" });
  });

  it("does nothing without the script and never throws", () => {
    expect(() => trackGoal(GOALS.onboardingFinish, "en", {})).not.toThrow();
    const track = vi.fn(() => {
      throw new Error("boom");
    });
    expect(() => trackGoal(GOALS.onboardingFinish, "en", { umami: { track } })).not.toThrow();
  });

  it("sends a once-goal a single time per storage", () => {
    const track = vi.fn();
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    trackGoalOnce(GOALS.firstReaction, "en", storage, { umami: { track } });
    trackGoalOnce(GOALS.firstReaction, "en", storage, { umami: { track } });
    expect(track).toHaveBeenCalledTimes(1);
  });
});

describe("parseSiteConfig / once-goal", () => {
  it("reads the ID and treats anything else as off", () => {
    expect(parseSiteConfig({ umamiWebsiteId: " abc " })).toBe("abc");
    for (const bad of [null, {}, { umamiWebsiteId: null }, { umamiWebsiteId: "" }, "x", 5]) {
      expect(parseSiteConfig(bad)).toBeUndefined();
    }
  });

  it("does not use up the once-goal while the script is not loaded", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    trackGoalOnce(GOALS.firstReaction, "en", storage, {});
    expect(data.size).toBe(0);
    const track = vi.fn();
    trackGoalOnce(GOALS.firstReaction, "en", storage, { umami: { track } });
    expect(track).toHaveBeenCalledTimes(1);
  });
});

describe("trackGoalSoon", () => {
  it("retries until the tracker appears", () => {
    vi.useFakeTimers();
    const target: { umami?: { track: ReturnType<typeof vi.fn> } } = {};
    const track = vi.fn();
    trackGoalSoon(GOALS.onboardingStart, "ru", 10, 500, target);
    vi.advanceTimersByTime(1000);
    expect(track).not.toHaveBeenCalled();
    target.umami = { track };
    vi.advanceTimersByTime(500);
    expect(track).toHaveBeenCalledWith("onboarding_start", { lang: "ru" });
    vi.advanceTimersByTime(5000);
    expect(track).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe("static pieces", () => {
  it("serves the script from our own origin", () => {
    expect(ANALYTICS_SCRIPT_SRC.startsWith("/")).toBe(true);
  });

  it("has a privacy text in both languages that says no cookies", () => {
    expect(PRIVACY.en.sections.length).toBe(PRIVACY.ru.sections.length);
    expect(JSON.stringify(PRIVACY.en)).toContain("no cookies");
    expect(JSON.stringify(PRIVACY.ru)).toContain("не ставит cookie");
  });
});
