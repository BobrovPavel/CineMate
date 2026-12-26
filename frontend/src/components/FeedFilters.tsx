"use client";

import { Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";

import { Sheet } from "@/components/ui/Sheet";
import { cx } from "@/lib/cx";
import {
  chosenGenreName,
  CHIP_ORDER,
  dependsOnOptions,
  filterCount,
  genreLabel,
  isChipActive,
  toggleChip,
  visibleChips,
  type FeedChip,
  type FeedFilterState,
  type FeedOptions,
} from "@/lib/feedFilters";
import { useLocale, useT } from "@/lib/LocaleProvider";

type Props = {
  state: FeedFilterState;
  /** What the API offered; `null` until the first answer (the row holds its place). */
  options: FeedOptions | null;
  /** The new filters and the chip that was just switched on (`null` when one was taken off). */
  onChange: (next: FeedFilterState, turnedOn: FeedChip | null) => void;
};

const STUB_WIDTH: Partial<Record<FeedChip, number>> = {
  genre: 72,
  movie: 88,
  tv: 104,
};
const NO_OPTIONS: FeedOptions = { genres: [], types: [] };

/**
 * The row of chips under "For you": horizontal scroll, every chip a toggle (`aria-pressed`)
 * with a 44 px touch area. "Genre" opens a `Sheet` with the genres the API returned; a second
 * touch takes the chosen genre off. "Reset" shows up while at least one chip is on.
 */
export function FeedFilters({ state, options, onChange }: Props) {
  const t = useT();
  const lang = useLocale();
  const [open, setOpen] = useState(false);
  const genreButton = useRef<HTMLButtonElement>(null);
  const known = options ?? NO_OPTIONS;
  // Before the answer the chips that need no options are already there; the rest are stubs.
  const chips = options === null ? CHIP_ORDER : visibleChips(known, state);
  const count = filterCount(state);

  function close() {
    setOpen(false);
    // Safari does not focus a button on click, so the sheet cannot hand the focus back itself.
    window.requestAnimationFrame(() => genreButton.current?.focus());
  }

  function touch(chip: FeedChip) {
    if (chip === "genre" && !isChipActive(state, "genre")) {
      setOpen(true);
      return;
    }
    onChange(toggleChip(state, chip), isChipActive(state, chip) ? null : chip);
  }

  function pickGenre(id: number) {
    onChange(toggleChip({ ...state, genre: undefined }, "genre", id), "genre");
    close();
  }

  const label = (chip: FeedChip): string =>
    chip === "genre"
      ? (chosenGenreName(state, known, lang) ?? t("feed.filter.genre"))
      : t(`feed.filter.${chip}`);

  return (
    // The row always keeps its height (44 px), so the cards below do not jump.
    <div className="mb-3 flex h-11 items-center gap-1">
      <div
        role="group"
        aria-label={t("feed.filters")}
        className="-mx-1 flex min-w-0 flex-1 items-center overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {chips.map((chip) => {
          if (options === null && dependsOnOptions(chip)) {
            return (
              <span
                key={chip}
                aria-hidden="true"
                className="inline-flex h-11 shrink-0 items-center px-1 first:pl-0"
              >
                <span
                  style={{ width: STUB_WIDTH[chip] }}
                  className="h-8 rounded-full bg-surface-3"
                />
              </span>
            );
          }
          const selected = isChipActive(state, chip);
          return (
            <button
              key={chip}
              ref={chip === "genre" ? genreButton : undefined}
              type="button"
              aria-pressed={selected}
              aria-haspopup={
                chip === "genre" && !selected ? "dialog" : undefined
              }
              onClick={() => touch(chip)}
              className="press inline-flex h-11 shrink-0 items-center px-1 first:pl-0"
            >
              <span
                className={cx(
                  "inline-flex h-8 items-center gap-1 rounded-full px-3 text-small font-medium whitespace-nowrap",
                  selected
                    ? "bg-accent-soft text-accent"
                    : "bg-surface-3 text-ink-2",
                )}
              >
                {label(chip)}
                {chip === "genre" && !selected && (
                  <ChevronDown size={14} aria-hidden="true" />
                )}
              </span>
            </button>
          );
        })}
      </div>
      {count > 0 && (
        <button
          type="button"
          onClick={() => onChange({}, null)}
          className="press inline-flex h-11 shrink-0 items-center px-2 text-small font-medium text-link"
        >
          {t("feed.filter.reset")}
        </button>
      )}
      <Sheet open={open} onClose={close} title={t("feed.filter.genre")}>
        <ul className="flex flex-col">
          {known.genres.map((genre) => (
            <li key={genre.id}>
              <button
                type="button"
                aria-pressed={state.genre === genre.id}
                onClick={() => pickGenre(genre.id)}
                className="press flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left text-body text-ink hover:bg-hover"
              >
                {genreLabel(genre, lang)}
                {state.genre === genre.id && (
                  <Check size={18} aria-hidden="true" />
                )}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  );
}
