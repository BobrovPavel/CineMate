import {
  INITIAL_DECK,
  answerCard,
  isFinished,
  undoAnswer,
  type Answer,
  type AnswerKind,
  type DeckState,
} from "./deck";
import { ReactionQueue, REACTION_DELAY_MS, type SendOptions } from "./reactionQueue";

type Send = (answer: Answer, options: SendOptions) => Promise<unknown>;

/**
 * The deck plus its deferred sending (DESIGN.md section 18.3). The state changes synchronously,
 * so two quick events can never answer the same card twice; the request leaves later through
 * `ReactionQueue`; "Undo" drops the last answer that has not been sent yet.
 */
export class DeckSession {
  deck: DeckState = INITIAL_DECK;
  /** The last answer is still waiting in the queue, so "Undo" is possible. */
  canUndo = false;
  leaving = false;
  private readonly queue: ReactionQueue<Answer>;
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    private readonly movieIds: number[],
    send: Send,
    private readonly onChange: () => void = () => {},
    delayMs = REACTION_DELAY_MS,
  ) {
    this.queue = new ReactionQueue<Answer>(
      (answer, options) => {
        this.canUndo = false;
        const request = send(answer, options).catch(() => {});
        this.inflight.add(request);
        void request.finally(() => this.inflight.delete(request));
        return request;
      },
      delayMs,
    );
  }

  get finished(): boolean {
    return isFinished(this.deck, this.movieIds.length);
  }

  get currentId(): number | undefined {
    return this.movieIds[this.deck.index];
  }

  /** Answers the top card; returns its id, or `null` if the deck is finished or closed. */
  answer(kind: AnswerKind): number | null {
    const movieId = this.currentId;
    if (movieId === undefined || this.leaving) return null;
    this.queue.enqueue({ movieId, kind });
    this.canUndo = true;
    this.deck = answerCard(this.deck, movieId, kind);
    this.onChange();
    return movieId;
  }

  /** Takes back the last answer without any request; `false` if it was already sent. */
  undo(): boolean {
    if (this.leaving || !this.queue.hasPending) return false;
    const result = undoAnswer(this.deck);
    if (!result) return false;
    this.queue.cancel();
    this.deck = result.state;
    this.canUndo = false;
    this.onChange();
    return true;
  }

  /** The page goes away (`pagehide` or unmount): send what is pending with `keepalive`. */
  flushForExit(): void {
    this.queue.flush({ keepalive: true });
  }

  attachPageHide(target: Pick<Window, "addEventListener" | "removeEventListener">) {
    return this.queue.attachPageHide(target);
  }

  /** Sends the pending answer and waits for requests (at most `maxWaitMs`); closes the input. */
  async finish(maxWaitMs: number): Promise<void> {
    this.leaving = true;
    this.canUndo = false;
    this.onChange();
    this.queue.flush();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled([...this.inflight]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, maxWaitMs);
      }),
    ]);
    clearTimeout(timer);
  }
}
