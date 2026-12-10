import { LoaderCircle, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

import { cx } from "@/lib/cx";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent-strong text-on-accent",
  secondary: "bg-surface-3 text-ink",
  outline: "border border-line-strong text-ink",
  ghost: "text-ink-2 hover:text-ink",
  danger: "text-danger",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-4 text-small",
  md: "h-11 px-5 text-body",
  lg: "h-13 px-6 text-body",
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** 20 px icon on the left. */
  icon?: LucideIcon;
  /** Spinner instead of the icon (or over the label); the width does not change. */
  loading?: boolean;
};

export function Button({
  variant = "secondary",
  size = "md",
  icon: Icon,
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  const spinner = (
    <LoaderCircle size={20} aria-hidden="true" className="animate-spin-fast shrink-0" />
  );
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "press relative inline-flex shrink-0 items-center justify-center gap-2 overflow-hidden rounded-full font-medium whitespace-nowrap",
        "before:pointer-events-none before:absolute before:inset-0 before:bg-hover before:opacity-0 before:transition-opacity before:duration-150 hover:before:opacity-100",
        "disabled:opacity-40",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {loading && !Icon && (
        <span className="absolute inset-0 flex items-center justify-center">{spinner}</span>
      )}
      {Icon && (loading ? spinner : <Icon size={20} aria-hidden="true" className="shrink-0" />)}
      <span className={cx("relative", loading && !Icon && "invisible")}>{children}</span>
    </button>
  );
}
