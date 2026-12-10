"use client";

import { UsersRound, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

type ExplanationProps = {
  /** First line (`small`, 500). */
  lead: string;
  /** Part of `lead` highlighted with the accent colour, e.g. "12 people". */
  accent?: string;
  /** Second line, clamped to two lines; a tap expands it. */
  detail?: string | null;
  icon?: LucideIcon;
  className?: string;
};

function highlight(lead: string, accent?: string) {
  const at = accent ? lead.indexOf(accent) : -1;
  if (!accent || at < 0) return lead;
  return (
    <>
      {lead.slice(0, at)}
      <span className="font-semibold text-accent">{accent}</span>
      {lead.slice(at + accent.length)}
    </>
  );
}

/** "Why you": the explanation block of a card (DESIGN.md section 11). */
export function Explanation({
  lead,
  accent,
  detail,
  icon: Icon = UsersRound,
  className,
}: ExplanationProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={cx("flex gap-2 rounded-md bg-accent-soft px-3 py-2", className)}>
      <Icon size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="text-small font-medium text-ink">{highlight(lead, accent)}</p>
        {detail && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? undefined : `${detail} — ${t("ui.moreLines")}`}
            onClick={() => setExpanded((value) => !value)}
            className={cx(
              "block w-full text-left text-small text-ink-2",
              !expanded && "line-clamp-2",
            )}
          >
            {detail}
          </button>
        )}
      </div>
    </div>
  );
}
