import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReactionQueue } from "./reactionQueue";

describe("ReactionQueue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends after 5 seconds, not before", () => {
    const send = vi.fn();
    const queue = new ReactionQueue<string>(send);
    queue.enqueue("a");
    vi.advanceTimersByTime(4999);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenCalledExactlyOnceWith("a", { keepalive: false });
    expect(queue.hasPending).toBe(false);
  });

  it("sends the previous reaction at the next action", () => {
    const send = vi.fn();
    const queue = new ReactionQueue<string>(send);
    queue.enqueue("a");
    queue.enqueue("b");
    expect(send).toHaveBeenCalledExactlyOnceWith("a", { keepalive: false });
    vi.advanceTimersByTime(5000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith("b", { keepalive: false });
  });

  it("cancel sends nothing and returns the dropped item", () => {
    const send = vi.fn();
    const queue = new ReactionQueue<string>(send);
    queue.enqueue("a");
    expect(queue.cancel()).toBe("a");
    vi.advanceTimersByTime(10000);
    queue.flush();
    expect(send).not.toHaveBeenCalled();
    expect(queue.cancel()).toBeNull();
  });

  it("flushes with keepalive on pagehide", () => {
    const send = vi.fn();
    const queue = new ReactionQueue<string>(send);
    const target = new EventTarget();
    const detach = queue.attachPageHide(target as unknown as Window);
    queue.enqueue("a");
    target.dispatchEvent(new Event("pagehide"));
    expect(send).toHaveBeenCalledExactlyOnceWith("a", { keepalive: true });
    vi.advanceTimersByTime(10000);
    expect(send).toHaveBeenCalledTimes(1);

    detach();
    queue.enqueue("b");
    target.dispatchEvent(new Event("pagehide"));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("survives a failing sender", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("net")).mockImplementation(() => {
      throw new Error("sync");
    });
    const queue = new ReactionQueue<string>(send);
    queue.enqueue("a");
    queue.enqueue("b");
    queue.flush();
    expect(send).toHaveBeenCalledTimes(2);
    expect(queue.hasPending).toBe(false);
  });
});
