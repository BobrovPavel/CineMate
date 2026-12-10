export const REACTION_DELAY_MS = 5000;

export type SendOptions = { keepalive: boolean };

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

  constructor(
    private readonly send: (item: T, options: SendOptions) => void | Promise<unknown>,
    private readonly delayMs = REACTION_DELAY_MS,
    private readonly timers: Timers = BROWSER_TIMERS,
  ) {}

  get hasPending(): boolean {
    return this.pending !== null;
  }

  /** Sends the previous reaction right away and starts the timer for this one. */
  enqueue(item: T): void {
    this.flush();
    const handle = this.timers.set(() => this.flush(), this.delayMs);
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

  /** Sends the pending reaction now (`keepalive: true` when the page is going away). */
  flush(options: SendOptions = { keepalive: false }): void {
    const current = this.pending;
    if (!current) return;
    this.timers.clear(current.handle);
    this.pending = null;
    try {
      const result = this.send(current.item, options);
      if (result && typeof (result as Promise<unknown>).catch === "function") {
        (result as Promise<unknown>).catch(() => {});
      }
    } catch {
      // The sender reports its own errors (toast with "Retry"); the queue must keep working.
    }
  }

  /** Subscribes to `pagehide` so a pending reaction is not lost; returns the unsubscribe. */
  attachPageHide(target: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
    const onHide = () => this.flush({ keepalive: true });
    target.addEventListener("pagehide", onHide);
    return () => target.removeEventListener("pagehide", onHide);
  }
}
