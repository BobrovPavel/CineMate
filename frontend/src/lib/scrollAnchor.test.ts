import { describe, expect, it } from "vitest";

import {
  ANCHOR_TTL_MS,
  clearAnchor,
  loadAnchor,
  pickAnchor,
  saveAnchor,
  scrollDelta,
} from "./scrollAnchor";

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("pickAnchor", () => {
  const boxes = [
    { id: "1", top: -500, bottom: -100 },
    { id: "2", top: -80, bottom: 320 },
    { id: "3", top: 340, bottom: 740 },
  ];
  it("takes the first card that is on the screen", () => {
    expect(pickAnchor(boxes, 800)?.id).toBe("2");
  });
  it("is null when nothing is visible", () => {
    expect(pickAnchor([{ id: "1", top: 900, bottom: 1200 }], 800)).toBeNull();
    expect(pickAnchor([], 800)).toBeNull();
  });
});

describe("scrollDelta", () => {
  it("is zero when the card is already in place", () => {
    expect(scrollDelta({ offset: 120 }, 120)).toBe(0);
  });
  it("scrolls down when the card is below its old place", () => {
    expect(scrollDelta({ offset: 120 }, 500)).toBe(380);
  });
  it("scrolls up when the card is above its old place", () => {
    expect(scrollDelta({ offset: 120 }, -40)).toBe(-160);
  });
  it("keeps a card that is partly above the screen", () => {
    expect(scrollDelta({ offset: -60 }, 300)).toBe(360);
  });
});

describe("saveAnchor / loadAnchor", () => {
  it("round-trips", () => {
    const s = memory();
    saveAnchor(s, "feed", { id: "42", top: 77 }, 1000);
    expect(loadAnchor(s, "feed", 2000)).toEqual({ id: "42", offset: 77, savedAt: 1000 });
  });
  it("keeps keys apart", () => {
    const s = memory();
    saveAnchor(s, "feed", { id: "1", top: 1 });
    expect(loadAnchor(s, "search")).toBeNull();
  });
  it("drops a stale anchor", () => {
    const s = memory();
    saveAnchor(s, "feed", { id: "1", top: 1 }, 0);
    expect(loadAnchor(s, "feed", ANCHOR_TTL_MS)).toBeNull();
  });
  it("ignores malformed data and storage errors", () => {
    const s = memory();
    s.setItem("cinemate.anchor.feed", "{oops");
    expect(loadAnchor(s, "feed")).toBeNull();
    s.setItem("cinemate.anchor.feed", JSON.stringify({ id: 1, offset: 2, savedAt: 3 }));
    expect(loadAnchor(s, "feed", 4)).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error("x");
      },
      setItem: () => {
        throw new Error("x");
      },
      removeItem: () => {
        throw new Error("x");
      },
    };
    expect(() => saveAnchor(broken, "feed", { id: "1", top: 1 })).not.toThrow();
    expect(loadAnchor(broken, "feed")).toBeNull();
    expect(() => clearAnchor(broken, "feed")).not.toThrow();
  });
  it("clears", () => {
    const s = memory();
    saveAnchor(s, "feed", { id: "1", top: 1 });
    clearAnchor(s, "feed");
    expect(loadAnchor(s, "feed")).toBeNull();
  });
});
