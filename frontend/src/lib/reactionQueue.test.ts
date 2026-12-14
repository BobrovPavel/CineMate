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

describe("ReactionQueue.flush promise", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("resolves true when nothing is pending", async () => {
    const queue = new ReactionQueue<string>(vi.fn());
    await expect(queue.flush()).resolves.toBe(true);
  });

  it("resolves only after the request has been answered", async () => {
    let answer: (value: unknown) => void = () => {};
    const send = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    const queue = new ReactionQueue<string>(send);
    queue.enqueue("a");
    let done = false;
    const flushed = queue.flush().then((ok) => {
      done = true;
      return ok;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    answer(undefined);
    await expect(flushed).resolves.toBe(true);
    expect(queue.hasPending).toBe(false);
  });

  it("waits for a request that already left on the timer", async () => {
    let answer: (value: unknown) => void = () => {};
    const queue = new ReactionQueue<string>(() => new Promise((resolve) => (answer = resolve)));
    queue.enqueue("a");
    vi.advanceTimersByTime(5000);
    let done = false;
    const flushed = queue.flush().then((ok) => (done = ok));
    await Promise.resolve();
    expect(done).toBe(false);
    answer(undefined);
    await flushed;
    expect(done).toBe(true);
  });

  it("resolves false on a rejected or false result and keeps working", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(false)
      .mockResolvedValue(undefined);
    const queue = new ReactionQueue<string>(send);
    queue.enqueue("a");
    await expect(queue.flush()).resolves.toBe(false);
    queue.enqueue("b");
    await expect(queue.flush()).resolves.toBe(false);
    queue.enqueue("c");
    await expect(queue.flush()).resolves.toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("resolves false when the sender throws, and the queue still works", async () => {
    const send = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error("boom");
      })
      .mockResolvedValue(undefined);
    const queue = new ReactionQueue<string>(send);
    queue.enqueue("a");
    await expect(queue.flush()).resolves.toBe(false);
    queue.enqueue("b");
    await expect(queue.flush()).resolves.toBe(true);
  });
});
