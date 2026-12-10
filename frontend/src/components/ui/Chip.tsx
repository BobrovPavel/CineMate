import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cx } from "@/lib/cx";

type ChipProps = {
  children: ReactNode;
  icon?: LucideIcon;
  selected?: boolean;
  /** With a handler the chip is a toggle button; without one it is a plain label. */
  onClick?: () => void;
  className?: string;
};

export function Chip({ children, icon: Icon, selected = false, onClick, className }: ChipProps) {
  const classes = cx(
    "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-small font-medium whitespace-nowrap",
    selected ? "bg-accent-soft text-accent" : "bg-surface-3 text-ink-2",
    className,
  );
  const content = (
    <>
      {Icon && <Icon size={16} aria-hidden="true" />}
      {children}
    </>
  );
  if (!onClick) return <span className={classes}>{content}</span>;
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cx(classes, "press hover:bg-hover")}
    >
      {content}
    </button>
  );
}
