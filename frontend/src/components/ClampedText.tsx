"use client";

import { useEffect, useRef, useState } from "react";

import { isClamped } from "@/lib/clamp";
import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

const CLAMP_CLASS = { 4: "line-clamp-4", 5: "line-clamp-5" } as const;

/**
 * Text clamped to `lines` lines (5 by default) with a "More" button when it does not fit (movie
 * page description). The full text is always in the HTML; only CSS clamps it.
 *
 * With `reserveToggle` the button's row is in the layout from the first paint (invisible and
 * inert while the text fits), so the content below does not move when the browser measures the
 * text after hydration.
 */
export function ClampedText({
  text,
  className,
  lang,
  lines = 5,
  reserveToggle = false,
}: {
  text: string;
  className?: string;
  lang?: string;
  lines?: keyof typeof CLAMP_CLASS;
  reserveToggle?: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const check = () => setClamped(isClamped(el.scrollHeight, el.clientHeight));
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  const active = clamped || expanded;
  return (
    <div>
      <p
        ref={ref}
        lang={lang}
        className={cx(
          "break-words whitespace-pre-line",
          !expanded && CLAMP_CLASS[lines],
          className,
        )}
      >
        {text}
      </p>
      {(active || reserveToggle) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-hidden={active ? undefined : true}
          tabIndex={active ? undefined : -1}
          disabled={!active}
          onClick={() => setExpanded((v) => !v)}
          className={cx(
            "press mt-1 inline-flex min-h-11 items-center text-small font-semibold text-accent",
            !active && "invisible",
          )}
        >
          {t(expanded ? "movie.less" : "movie.more")}
        </button>
      )}
    </div>
  );
}
