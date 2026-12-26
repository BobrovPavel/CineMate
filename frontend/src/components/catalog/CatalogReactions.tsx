"use client";

import { Bookmark, ThumbsDown, ThumbsUp } from "lucide-react";
import { useRef } from "react";

import { useCatalogReactions } from "@/components/catalog/CatalogReactionsProvider";
import { noReaction, runCardReaction } from "@/lib/cardReaction";
import { useT } from "@/lib/LocaleProvider";
import { canWant, isWanted, reactionState, type MovieAction } from "@/lib/movieView";

type Reaction = "like" | "dislike" | "want";

/**
 * Reactions on a catalogue card, by the rules of the movie page: the card stays, a toast with
 * "Undo" appears for 5 s, another button changes the reaction, the same one again takes it off
 * (the bookmark). The profile of a new visitor is created when the reaction is sent.
 */
export function CatalogReactions({ movieId, title }: { movieId: number; title: string }) {
  const t = useT();
  const { marks, setMark, ensureSession, sent, deferred } = useCatalogReactions();
  const sessionId = useRef("");
  const state = marks[movieId] ?? noReaction(movieId);
  const { liked, disliked } = reactionState(state);

  function press(action: MovieAction) {
    sessionId.current ||= crypto.randomUUID();
    runCardReaction({
      deferred,
      t,
      state,
      action,
      title,
      sessionId: sessionId.current,
      setState: (update) => setMark(movieId, (current) => update(current ?? noReaction(movieId))),
      beforeSend: ensureSession,
      onSent: sent,
    });
  }

  const wantable = canWant(state);
  const buttons: [Reaction, typeof ThumbsUp, string, boolean][] = [
    ["like", ThumbsUp, t("reaction.like"), liked],
    ["dislike", ThumbsDown, t("reaction.dislike"), disliked],
    ["want", Bookmark, t("want.label"), isWanted(state)],
  ];
  return (
    <div className="flex gap-2">
      {buttons.map(([reaction, Icon, label, on]) => {
        // A rated movie has no bookmark; its place stays so the other buttons do not move.
        const hidden = reaction === "want" && !wantable && !on;
        return (
          <button
            key={reaction}
            type="button"
            aria-pressed={on}
            aria-label={label}
            title={label}
            aria-hidden={hidden || undefined}
            tabIndex={hidden ? -1 : undefined}
            onClick={() => press(reaction)}
            className={`press inline-flex h-9 w-9 items-center justify-center rounded-full ${
              on ? "bg-accent-strong text-on-accent" : "bg-surface-3 text-ink"
            } ${hidden ? "invisible" : ""}`}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
