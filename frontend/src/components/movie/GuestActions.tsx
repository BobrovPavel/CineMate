"use client";

import { Bookmark, ThumbsDown, ThumbsUp } from "lucide-react";
import { AppLink } from "@/components/ui/AppLink";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { openSession } from "@/lib/api";
import { noReaction, runCardReaction } from "@/lib/cardReaction";
import { useHref, useT } from "@/lib/LocaleProvider";
import { canWant, isWanted, reactionState, type MovieAction } from "@/lib/movieView";
import { useDeferredAction } from "@/lib/useDeferredAction";

/**
 * Reactions of a visitor without a profile, by the rules of the movie page (toast with "Undo",
 * another button changes the reaction, the bookmark again takes it off). The profile is created
 * when the reaction is sent (the pool follows the language of the page): "Undo" leaves none.
 * Must be used under a `ToastProvider`.
 */
export function GuestActions({ movieId, title }: { movieId: number; title: string }) {
  const t = useT();
  const toHref = useHref();
  const deferred = useDeferredAction();
  const [state, setState] = useState(noReaction(movieId));
  const [saved, setSaved] = useState(false);
  const hasSession = useRef(false);
  const sessionId = useRef("");

  function press(action: MovieAction) {
    sessionId.current ||= crypto.randomUUID();
    runCardReaction({
      deferred,
      t,
      state,
      action,
      title,
      sessionId: sessionId.current,
      setState: (update) => setState(update),
      beforeSend: async () => {
        if (hasSession.current) return;
        await openSession();
        hasSession.current = true;
      },
      onSent: () => setSaved(true),
    });
  }

  const { liked, disliked } = reactionState(state);
  const wanted = isWanted(state);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={liked ? "primary" : "secondary"}
          icon={ThumbsUp}
          aria-pressed={liked}
          onClick={() => press("like")}
        >
          {t("reaction.like")}
        </Button>
        <Button
          variant={disliked ? "primary" : "secondary"}
          icon={ThumbsDown}
          aria-pressed={disliked}
          onClick={() => press("dislike")}
        >
          {t("reaction.dislike")}
        </Button>
        {(canWant(state) || wanted) && (
          <Button
            variant={wanted ? "primary" : "secondary"}
            icon={Bookmark}
            aria-pressed={wanted}
            onClick={() => press("want")}
          >
            {t("want.label")}
          </Button>
        )}
      </div>
      {saved && (
        <p role="status" className="flex flex-wrap items-center gap-3 text-small text-ink-2">
          {t("movie.guestSaved")}
          <AppLink
            href={toHref("/onboarding")}
            className="press inline-flex h-9 items-center rounded-full bg-accent-strong px-4 text-on-accent"
          >
            {t("movie.guestContinue")}
          </AppLink>
        </p>
      )}
    </div>
  );
}
