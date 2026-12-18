"use client";

import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, Ref } from "react";

import { cx } from "@/lib/cx";

import { Tooltip } from "./Tooltip";

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  /** Required: the button has no visible text. */
  label: string;
  /** Short action name shown on hover and keyboard focus (DESIGN.md section 11). Required for a
   *  button without a visible caption, unless the caller wraps it in its own `Tooltip`. */
  tooltip?: string;
  icon: LucideIcon;
  /** 20 px in toolbars, 28 px for the onboarding reaction circles. */
  iconSize?: 20 | 24 | 28;
  variant?: "default" | "ghost";
  /** Active state: the icon is filled. */
  pressed?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

export function IconButton({
  label,
  tooltip,
  icon: Icon,
  iconSize = 20,
  variant = "default",
  pressed,
  className,
  type = "button",
  ref,
  ...rest
}: IconButtonProps) {
  const render = (trigger?: { ref: (node: HTMLElement | null) => void }) => (
    <button
      type={type}
      aria-label={label}
      aria-pressed={pressed}
      className={cx(
        "press inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-hover disabled:opacity-40",
        variant === "default" ? "bg-surface-3 text-ink" : "text-ink-2 hover:text-ink",
        pressed && "text-accent",
        className,
      )}
      {...rest}
      ref={(node) => {
        trigger?.ref(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
    >
      <Icon size={iconSize} aria-hidden="true" fill={pressed ? "currentColor" : "none"} />
    </button>
  );
  if (!tooltip) return render();
  return <Tooltip title={tooltip}>{(trigger) => render(trigger)}</Tooltip>;
}
