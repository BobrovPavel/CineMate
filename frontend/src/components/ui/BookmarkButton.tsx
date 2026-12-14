"use client";

import { Bookmark } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";
import { wantTooltip } from "@/lib/tooltip";

import { Tooltip } from "./Tooltip";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "aria-pressed"> & {
  /** Title of the movie: the label is "Буду смотреть: <title>". */
  title: string;
  /** The movie is on the list: the bookmark is filled. */
  pressed: boolean;
};

/**
 * The bookmark on a poster (DESIGN.md sections 9 and 11): a glass circle in the top right corner.
 * The touch target is 44 px; the visible circle is 32 px so it does not cover a small poster.
 */
export function BookmarkButton({ title, pressed, className, type = "button", ...rest }: Props) {
  const t = useT();
  const tip = wantTooltip(t, pressed);
  return (
    <Tooltip title={tip.title} text={tip.text}>
      {(trigger) => (
        <button
          type={type}
          aria-label={t("want.aria", { title })}
          aria-pressed={pressed}
          className={cx(
            "press group/bookmark absolute top-0 right-0 z-10 inline-flex size-11 items-center justify-center disabled:opacity-40",
            className,
          )}
          {...rest}
          {...trigger}
        >
          <span
            aria-hidden="true"
            className={cx(
              "inline-flex size-8 items-center justify-center rounded-full border border-line bg-surface/80 text-ink backdrop-blur-md",
              "[@media(hover:hover)]:group-hover/bookmark:bg-surface",
            )}
          >
            <Bookmark size={18} fill={pressed ? "currentColor" : "none"} />
          </span>
        </button>
      )}
    </Tooltip>
  );
}
