import { cx } from "@/lib/cx";

/**
 * Placeholder of the size of the block being loaded; pass the sizes in `className`.
 * The shimmer is a faint gradient sweeping left to right and is off under reduced motion.
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cx("relative overflow-hidden rounded-md bg-surface-2", className)}
    >
      <div className="animate-shimmer absolute inset-0 bg-linear-to-r from-transparent via-hover to-transparent" />
    </div>
  );
}
