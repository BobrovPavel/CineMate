import { WANT_LIST_HREF } from "./profile";
import type { Translate } from "./i18n";
import { planMovieAction, type Marked, type MovieAction } from "./movieView";
import { sendMovieRequest } from "./sendRequest";
import type { useDeferredAction } from "./useDeferredAction";

/** The state of a card or a guest's strip before the visitor has done anything. */
export function noReaction(id: number): Marked {
  return { id, user_value: null, user_mark: null };
}

/**
 * One reaction on a catalogue card or on the movie page of a visitor without a profile, by the
 * rules of the movie page (DESIGN.md 11 and 18.3): the state changes at once, the toast offers
 * "Undo" for 5 s, the request leaves when the toast closes. `beforeSend` runs only then (a
 * profile is created at that moment, not when the button is pressed), `onSent` after success.
 * Returns `false` when the press changes nothing.
 */
export function runCardReaction(options: {
  deferred: ReturnType<typeof useDeferredAction>;
  t: Translate;
  state: Marked;
  action: MovieAction;
  title: string;
  sessionId: string;
  setState: (update: (current: Marked) => Marked) => void;
  beforeSend: () => Promise<unknown>;
  onSent?: () => void;
}): boolean {
  const { deferred, t, state, action, title, sessionId, setState, beforeSend, onSent } = options;
  const plan = planMovieAction(state, action, sessionId);
  if (!plan) return false;
  deferred.run({
    message: t(plan.toast, { title }),
    link: plan.wantLink ? { text: t("feed.toastWantLink"), href: WANT_LIST_HREF } : undefined,
    errorMessage: t("movie.saveError"),
    apply: () => setState(() => plan.next),
    rollback: () => setState((current) => plan.back(current)),
    send: async (sendOptions) => {
      await beforeSend();
      await sendMovieRequest(plan.request, sendOptions);
      onSent?.();
    },
  });
  return true;
}
