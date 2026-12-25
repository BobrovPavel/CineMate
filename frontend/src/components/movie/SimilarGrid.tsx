"use client";

import { type ReactNode, useId, useState } from "react";

import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

/** Similar movies shown before «Show all». */
export const SIMILAR_VISIBLE = 8;

/**
 * Grid of similar movies: the first 8 are visible, the rest open in place with «Show all N».
 * Every item is in the HTML (the hidden ones are `display: none`), so all links stay crawlable.
 */
export function SimilarGrid({ items }: { items: { id: number; node: ReactNode }[] }) {
  const t = useT();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const extra = items.length - SIMILAR_VISIBLE;
  return (
    <>
      <ul id={listId} className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((item, i) => (
          <li key={item.id} className={cx(!expanded && i >= SIMILAR_VISIBLE && "hidden")}>
            {item.node}
          </li>
        ))}
      </ul>
      {extra > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((v) => !v)}
          className="press inline-flex min-h-11 w-fit items-center text-small font-semibold text-accent"
        >
          {expanded ? t("movie.less") : t("movie.showAll", { count: items.length })}
        </button>
      )}
    </>
  );
}
