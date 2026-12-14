import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, Ref } from "react";

import { cx } from "@/lib/cx";

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  /** Required: the button has no visible text. */
  label: string;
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
  icon: Icon,
  iconSize = 20,
  variant = "default",
  pressed,
  className,
  type = "button",
  ...rest
}: IconButtonProps) {
  return (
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
    >
      <Icon size={iconSize} aria-hidden="true" fill={pressed ? "currentColor" : "none"} />
    </button>
  );
}
