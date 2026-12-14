export const REACTION_DELAY_MS = 5000;

export type SendOptions = { keepalive: boolean };

/** A sender reports a failure by rejecting or by resolving to `false`. */
export type SendResult = void | boolean | Promise<unknown>;

type Timers = {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const BROWSER_TIMERS: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Deferred sending of one reaction (DESIGN.md section 18.3), which makes "Undo" possible
 * without new endpoints: the request leaves after `delayMs`, when the next action arrives or
 * on `pagehide` (then with `keepalive`). `cancel()` drops the reaction without any request.
 * Only one reaction is pending at a time: a new one first flushes the previous one.
 */
export class ReactionQueue<T> {
  private pending: { item: T; handle: unknown } | null = null;
  /** Requests that left the queue and have not settled yet. */
  private readonly inFlight = new Set<Promise<boolean>>();

  constructor(
    private readonly send: (item: T, options: SendOptions) => SendResult,
    private readonly delayMs = REACTION_DELAY_MS,
    private readonly timers: Timers = BROWSER_TIMERS,
  ) {}

  get hasPending(): boolean {
    return this.pending !== null;
  }

  /** Sends the previous reaction right away and starts the timer for this one. */
  enqueue(item: T): void {
    this.flush();
    const handle = this.timers.set(() => void this.flush(), this.delayMs);
    this.pending = { item, handle };
  }

  /** Drops the pending reaction; returns it, or `null` if nothing was waiting. */
  cancel(): T | null {
    const current = this.pending;
    if (!current) return null;
    this.timers.clear(current.handle);
    this.pending = null;
    return current.item;
  }

  /**
   * Sends the pending reaction now (`keepalive: true` when the page is going away). The promise
   * settles when everything sent so far has been answered: `true` if all of it succeeded (or
   * there was nothing to send), `false` if a request failed. It never rejects.
   */
  flush(options: SendOptions = { keepalive: false }): Promise<boolean> {
    const current = this.pending;
    if (current) {
      this.timers.clear(current.handle);
      this.pending = null;
      this.start(current.item, options);
    }
    return this.settled();
  }

  private start(item: T, options: SendOptions): void {
    let request: Promise<boolean>;
    try {
      const result = this.send(item, options);
      request = Promise.resolve(result).then(
        (value) => value !== false,
        () => false,
      );
    } catch {
      // The sender reports its own errors (toast with "Retry"); the queue must keep working.
      request = Promise.resolve(false);
    }
    this.inFlight.add(request);
    void request.then(() => this.inFlight.delete(request));
  }

  private async settled(): Promise<boolean> {
    const results = await Promise.all([...this.inFlight]);
    return results.every(Boolean);
  }

  /** Subscribes to `pagehide` so a pending reaction is not lost; returns the unsubscribe. */
  attachPageHide(target: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
    const onHide = () => void this.flush({ keepalive: true });
    target.addEventListener("pagehide", onHide);
    return () => target.removeEventListener("pagehide", onHide);
  }
}
