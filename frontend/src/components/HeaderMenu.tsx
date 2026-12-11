"use client";

import { useEffect, useId, useReducer, useRef, type ReactNode } from "react";

import { chosenIndex, initialMenu, menuReducer } from "@/lib/listMenu";

export type HeaderMenuItem = { id: string; label: ReactNode; lang?: string; ariaLabel?: string };

/** A button with a listbox popup: keyboard, Esc, outside click and aria-* in one place. */
export function HeaderMenu({
  buttonLabel,
  listLabel,
  buttonClassName,
  buttonContent,
  items,
  currentIndex,
  onChoose,
  showChevron = false,
}: {
  buttonLabel: string;
  listLabel: string;
  buttonClassName: string;
  buttonContent: ReactNode;
  items: HeaderMenuItem[];
  currentIndex: number;
  onChoose: (index: number) => void;
  showChevron?: boolean;
}) {
  const [state, dispatch] = useReducer(menuReducer, undefined, initialMenu);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  useEffect(() => {
    if (state.open) listRef.current?.focus();
  }, [state.open]);

  useEffect(() => {
    if (!state.open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) dispatch({ type: "close" });
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [state.open]);

  function choose(index: number) {
    dispatch({ type: "close" });
    buttonRef.current?.focus();
    if (index !== currentIndex) onChoose(index);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const chosen = chosenIndex(state, event.key, currentIndex);
    if (state.open && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      if (chosen !== null) choose(chosen);
      else dispatch({ type: "close" });
      return;
    }
    // Enter/Space on the closed button are left to its native click.
    if (!state.open && (event.key === "Enter" || event.key === " ")) return;
    if (["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(event.key)) {
      event.preventDefault();
    }
    dispatch({ type: "key", key: event.key, current: currentIndex, count: items.length });
    if (event.key === "Escape" && state.open) buttonRef.current?.focus();
  }

  return (
    <div ref={rootRef} className="relative shrink-0" onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={state.open}
        aria-controls={state.open ? listId : undefined}
        aria-label={buttonLabel}
        onClick={() => dispatch({ type: "toggle", current: currentIndex })}
        className={buttonClassName}
      >
        {buttonContent}
        {showChevron && (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className={`transition-transform ${state.open ? "rotate-180" : ""}`}
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        )}
      </button>
      {state.open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={listLabel}
          aria-activedescendant={`${listId}-${items[state.active]?.id}`}
          tabIndex={-1}
          ref={listRef}
          className="absolute right-0 z-10 mt-1 max-w-[calc(100vw-2rem)] min-w-32 rounded-lg border border-line bg-surface-3 p-1 shadow-pop outline-none"
        >
          {items.map((item, index) => (
            <li
              key={item.id}
              id={`${listId}-${item.id}`}
              role="option"
              lang={item.lang}
              aria-selected={index === currentIndex}
              onClick={() => choose(index)}
              className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 text-small whitespace-nowrap ${
                index === currentIndex
                  ? `font-semibold text-accent ${
                      index === state.active
                        ? "bg-[color-mix(in_srgb,var(--accent)_22%,transparent)]"
                        : "bg-accent-soft"
                    }`
                  : `text-ink ${index === state.active ? "bg-hover" : ""}`
              }`}
            >
              {item.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
