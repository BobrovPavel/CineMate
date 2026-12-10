"use client";

import { useEffect, useRef, useState } from "react";

import { isClamped } from "@/lib/clamp";
import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

/** Text clamped to 5 lines with a "More" button when it does not fit (movie page description). */
export function ClampedText({ text, className }: { text: string; className?: string }) {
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

  return (
    <div>
      <p
        ref={ref}
        className={cx("break-words whitespace-pre-line", !expanded && "line-clamp-5", className)}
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
