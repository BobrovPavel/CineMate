"use client";

import { Bookmark, ThumbsDown, ThumbsUp } from "lucide-react";
import { AppLink } from "@/components/ui/AppLink";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { openSession, postReactionRating, postWatchlist } from "@/lib/api";
import { useHref, useT } from "@/lib/LocaleProvider";

type Reaction = "like" | "dislike" | "want";
type Status = "idle" | "busy" | "saved" | "error";

/**
 * Reactions of a visitor without a session. The first press creates the session (the pool follows
 * the language of the page), then the reaction is saved and the onboarding is offered.
 */
export function GuestActions({ movieId }: { movieId: number }) {
  const t = useT();
  const toHref = useHref();
  const [status, setStatus] = useState<Status>("idle");
  const [done, setDone] = useState<Reaction | null>(null);
  const hasSession = useRef(false);

  async function press(reaction: Reaction) {
    if (status === "busy") return;
    setStatus("busy");
    try {
      if (!hasSession.current) {
        await openSession();
        hasSession.current = true;
      }
      const sessionId = crypto.randomUUID();
      if (reaction === "want") await postWatchlist(movieId, sessionId);
      else await postReactionRating(movieId, reaction === "like" ? 1 : -1, sessionId);
      setDone(reaction);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }

  const busy = status === "busy";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={done === "like" ? "primary" : "secondary"}
          icon={ThumbsUp}
          disabled={busy}
          aria-pressed={done === "like"}
          onClick={() => press("like")}
        >
          {t("reaction.like")}
        </Button>
        <Button
          variant={done === "dislike" ? "primary" : "secondary"}
          icon={ThumbsDown}
          disabled={busy}
          aria-pressed={done === "dislike"}
          onClick={() => press("dislike")}
        >
          {t("reaction.dislike")}
        </Button>
        <Button
          variant={done === "want" ? "primary" : "secondary"}
          icon={Bookmark}
          disabled={busy}
          aria-pressed={done === "want"}
          onClick={() => press("want")}
        >
          {t("want.label")}
        </Button>
      </div>
      {status === "saved" && (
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
      {status === "error" && (
        <p role="alert" className="text-small text-danger">
          {t("movie.guestError")}
        </p>
      )}
    </div>
  );
}
