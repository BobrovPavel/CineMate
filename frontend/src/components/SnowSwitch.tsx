"use client";

import { Snowflake } from "lucide-react";

import { useNewYear } from "@/components/NewYearProvider";
import { useT } from "@/lib/LocaleProvider";

/** New-year-look button: turns the whole new-year look on and off. Shown only during the period. */
export function SnowSwitch() {
  const t = useT();
  const { available, enabled, toggle } = useNewYear();
  if (!available) return null;
  return (
    <button
      type="button"
      aria-pressed={enabled}
      aria-label={t("nav.snow")}
      title={t("nav.snow")}
      onClick={toggle}
      className={`inline-flex min-h-11 min-w-10 items-center sm:min-w-11 justify-center rounded-full transition-colors duration-150 hover:bg-hover ${
        enabled ? "text-accent" : "text-ink-2"
      }`}
    >
      <Snowflake aria-hidden="true" size={18} />
    </button>
  );
}
