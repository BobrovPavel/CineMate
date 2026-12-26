import { ReactionQueue, type SendOptions } from "./reactionQueue";

/**
 * One action with a movie that can be undone from a toast (DESIGN.md 11 and 18.3). The interface
 * is changed at once (`apply`), the request is deferred (`send`) and `rollback` puts the
 * interface back when the user presses "Undo" or the request fails.
 */
export type DeferredSpec = {
  /** Shown at once; the feed does it by itself (its cards animate), so it is optional. */
  apply?: () => void;
  /** Puts the interface back; runs on "Undo" and after a failed request. */
  rollback?: () => void;
  /** The request. A rejection (or `false`) is a failure. */
  send: (options: SendOptions) => Promise<unknown> | unknown;
};

export type DeferredFailure = {
  spec: DeferredSpec;
  error: unknown;
  /** Applies the action again and sends it at once (the "Retry" of the toast). */
  retry: () => void;
};

/**
 * Framework-free core of `useDeferredAction`: one pending action at a time, sent when the toast
 * closes (5 s), at the next action or when the page goes away. A failed request rolls the
 * interface back and reports `onFailure` (nothing is reported after `keepalive`: nobody sees it).
 */
export class DeferredActions {
  private readonly queue = new ReactionQueue<DeferredSpec>((spec, options) =>
    this.deliver(spec, options),
  );

  constructor(private readonly onFailure: (failure: DeferredFailure) => void) {}

  get hasPending(): boolean {
    return this.queue.hasPending;
  }

  /** Shows the result at once and defers the request (the previous action leaves now). */
  run(spec: DeferredSpec): void {
    spec.apply?.();
    this.queue.enqueue(spec);
  }

  /** Defers the request only (the caller has already changed the interface). */
  enqueue(spec: DeferredSpec): void {
    this.queue.enqueue(spec);
  }

  /**
   * "Undo": drops the pending action without a request and rolls the interface back.
   * Returns `false` when it is too late (the request has already left).
   */
  undo(spec: DeferredSpec): boolean {
    const dropped = this.queue.cancel();
    if (dropped === null) return false;
    if (dropped !== spec) {
      // Not the action of this toast: leave it as it was.
      this.queue.enqueue(dropped);
      return false;
    }
    spec.rollback?.();
    return true;
  }

  /**
   * Drops the pending action `spec` with no request and no rollback: a newer action on the same
   * movie replaces it, so only the last one is sent. `false` when it was not pending.
   */
  supersede(spec: DeferredSpec): boolean {
    const dropped = this.queue.cancel();
    if (dropped === null) return false;
    if (dropped !== spec) {
      this.queue.enqueue(dropped);
      return false;
    }
    return true;
  }

  /** Sends the pending action now; resolves to `false` if a request failed. */
  flush(options: SendOptions = { keepalive: false }): Promise<boolean> {
    return this.queue.flush(options);
  }

  attachPageHide(target: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
    return this.queue.attachPageHide(target);
  }

  private async deliver(spec: DeferredSpec, options: SendOptions): Promise<boolean> {
    try {
      const result = await spec.send(options);
      if (result === false) throw new Error("request failed");
      return true;
    } catch (error) {
      if (!options.keepalive) {
        spec.rollback?.();
        this.onFailure({ spec, error, retry: () => this.retry(spec) });
      }
      return false;
    }
  }

  private retry(spec: DeferredSpec): void {
    spec.apply?.();
    void this.deliver(spec, { keepalive: false });
  }
}
