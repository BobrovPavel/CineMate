"use client";

import { Bookmark, ThumbsDown, ThumbsUp } from "lucide-react";
import { useState } from "react";

import { openSession, postReactionRating, postWatchlist } from "@/lib/api";
import { useT } from "@/lib/LocaleProvider";

type Reaction = "like" | "dislike" | "want";

/** Reactions on a catalogue card. The first press of a visitor without a session creates one
 *  (the pool follows the language of the page), as on the movie page. */
export function CatalogReactions({
  movieId,
  onSaved,
}: {
  movieId: number;
  onSaved: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Reaction | null>(null);
  const [failed, setFailed] = useState(false);

  async function press(reaction: Reaction) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await openSession();
      const sessionId = crypto.randomUUID();
      if (reaction === "want") await postWatchlist(movieId, sessionId);
      else await postReactionRating(movieId, reaction === "like" ? 1 : -1, sessionId);
      setDone(reaction);
      onSaved();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const buttons: [Reaction, typeof ThumbsUp, string][] = [
    ["like", ThumbsUp, t("reaction.like")],
    ["dislike", ThumbsDown, t("reaction.dislike")],
    ["want", Bookmark, t("want.label")],
  ];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        {buttons.map(([reaction, Icon, label]) => (
          <button
            key={reaction}
            type="button"
            disabled={busy}
            aria-pressed={done === reaction}
            aria-label={label}
            title={label}
            onClick={() => press(reaction)}
            className={`press inline-flex h-9 w-9 items-center justify-center rounded-full ${
              done === reaction ? "bg-accent-strong text-on-accent" : "bg-surface-3 text-ink"
            }`}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
      {failed && (
        <p role="alert" className="text-caption text-danger">
          {t("movie.guestError")}
        </p>
      )}
    </div>
  );
}
