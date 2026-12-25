"use client";

import { useEffect, useRef, useState } from "react";

import { isClamped } from "@/lib/clamp";
import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

/** Text length above which the "More" button is already reserved in the server HTML, so the page does not jump on hydration. */
const LIKELY_CLAMPED_CHARS = 200;

/**
 * Text clamped to 4 lines with a "More" button when it does not fit (movie page description).
 * The full text is always in the HTML; only CSS clamps it.
 */
export function ClampedText({
  text,
  className,
  lang,
}: {
  text: string;
  className?: string;
  lang?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(text.length > LIKELY_CLAMPED_CHARS);

  useEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const check = () => setClamped(isClamped(el.scrollHeight, el.clientHeight));
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <div>
      <p
        ref={ref}
        lang={lang}
        className={cx(
          "break-words whitespace-pre-line",
          !expanded && "line-clamp-4",
          className,
        )}
      >
        {text}
      </p>
      {(clamped || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="press mt-1 inline-flex min-h-11 items-center text-small font-semibold text-accent"
        >
          {t(expanded ? "movie.less" : "movie.more")}
        </button>
      )}
    </div>
  );
}
