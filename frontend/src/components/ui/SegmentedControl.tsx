"use client";

import { useRef, type KeyboardEvent } from "react";

import { cx } from "@/lib/cx";

export type Segment<V extends string> = { value: V; label: string };

type Props<V extends string> = {
  segments: readonly Segment<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Accessible name of the group. */
  label: string;
  className?: string;
};

/** A radio group: arrows move the selection, Tab leaves the group. */
export function SegmentedControl<V extends string>({
  segments,
  value,
  onChange,
  label,
  className,
}: Props<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + segments.length) % segments.length;
    onChange(segments[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        "flex h-10 max-w-full gap-1 overflow-x-auto rounded-full bg-surface-2 p-1 [scrollbar-width:none]",
        className,
      )}
    >
      {segments.map((segment, index) => {
        const active = segment.value === value;
        return (
          <button
            key={segment.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(segment.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cx(
              "press inline-flex min-w-fit flex-1 items-center justify-center rounded-full px-4 text-small font-medium whitespace-nowrap",
              active ? "bg-surface-3 text-ink" : "text-ink-2 hover:text-ink",
            )}
          >
            {segment.label}
          </button>
        );
      })}
    </div>
  );
}
