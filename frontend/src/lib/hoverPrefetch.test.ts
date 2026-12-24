import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createHoverPrefetch, HOVER_PREFETCH_DELAY_MS } from "./hoverPrefetch";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createHoverPrefetch", () => {
  it("fires once after the delay", () => {
    const ready = vi.fn();
    const h = createHoverPrefetch(ready);
    h.enter();
    vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS - 1);
    expect(ready).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("does not fire if the mouse leaves earlier", () => {
    const ready = vi.fn();
    const h = createHoverPrefetch(ready);
    h.enter();
    vi.advanceTimersByTime(50);
    h.leave();
    vi.advanceTimersByTime(500);
    expect(ready).not.toHaveBeenCalled();
  });

  it("repeated enters do not stack timers", () => {
    const ready = vi.fn();
    const h = createHoverPrefetch(ready);
    h.enter();
    h.enter();
    vi.advanceTimersByTime(500);
    expect(ready).toHaveBeenCalledTimes(1);
  });
});
