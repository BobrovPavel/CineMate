"use client";

import { CircleCheck, EyeOff, Heart, ThumbsDown, type LucideIcon } from "lucide-react";

import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";
import type { MessageKey } from "@/lib/i18n";

export type ReactionState = { liked?: boolean; disliked?: boolean; watched?: boolean };

type ActionStripProps = {
  state?: ReactionState;
  onLike: () => void;
  onDislike: () => void;
  /** Without `onWatched` or `onHide` the cell is not shown (the profile sheet only changes the rating). */
  onWatched?: () => void;
  onHide?: () => void;
  disabled?: boolean;
  /** Accessible name of the group, e.g. the movie title. */
  label?: string;
  className?: string;
};

type Cell = {
  key: "like" | "dislike" | "watched" | "hide";
  Icon: LucideIcon;
  text: MessageKey;
  active?: boolean;
  activeClass: string;
  fillIcon: boolean;
  onClick: () => void;
  /** The hide action has no persistent state, so it is not a toggle. */
  toggle: boolean;
};

const noop = () => {};

/** The four reactions of a movie, equal cells with visible labels (DESIGN.md section 11). */
export function ActionStrip({
  state = {},
  onLike,
  onDislike,
  onWatched,
  onHide,
  disabled,
  label,
  className,
}: ActionStripProps) {
  const t = useT();
  const all: Cell[] = [
    {
      key: "like",
      Icon: Heart,
      text: "reaction.like",
      active: state.liked,
      activeClass: "bg-accent-soft text-accent",
      fillIcon: true,
      onClick: onLike,
      toggle: true,
    },
    {
      key: "dislike",
      Icon: ThumbsDown,
      text: "reaction.dislike",
      active: state.disliked,
      activeClass: "bg-rose-soft text-rose",
      fillIcon: true,
      onClick: onDislike,
      toggle: true,
    },
    {
      key: "watched",
      Icon: CircleCheck,
      text: "reaction.seenShort",
      active: state.watched,
      activeClass: "bg-surface-3 text-ink",
      fillIcon: false,
      onClick: onWatched ?? noop,
      toggle: true,
    },
    {
      key: "hide",
      Icon: EyeOff,
      text: "reaction.hide",
      activeClass: "",
      fillIcon: false,
      onClick: onHide ?? noop,
      toggle: false,
    },
  ];
  const cells = all.filter((cell) =>
    cell.key === "watched" ? onWatched : cell.key === "hide" ? onHide : true,
  );
  return (
    <div
      role="group"
      aria-label={label ?? t("ui.actions")}
      style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}
      className={cx("grid gap-0", className)}
    >
      {cells.map(({ key, Icon, text, active, activeClass, fillIcon, onClick, toggle }) => (
        <button
          key={key}
          type="button"
          aria-pressed={toggle ? Boolean(active) : undefined}
          disabled={disabled}
          onClick={onClick}
          className={cx(
            "press flex min-h-13 min-w-0 flex-col items-center justify-start gap-0.5 rounded-md px-0.5 py-2 hover:bg-hover disabled:opacity-40",
            active ? activeClass : "text-ink-2",
          )}
        >
          <Icon
            size={20}
            aria-hidden="true"
            fill={active && fillIcon ? "currentColor" : "none"}
            className={cx(active && key === "like" && "animate-reaction-pulse")}
          />
          <span className="max-w-full text-center text-caption leading-tight font-medium break-words">{t(text)}</span>
        </button>
      ))}
    </div>
  );
}
