"use client";

import { Moon, Sun } from "lucide-react";
import { useState } from "react";

import { Tooltip } from "@/components/ui/Tooltip";
import { useT } from "@/lib/LocaleProvider";
import { setTheme, toggleTheme, type Theme } from "@/lib/theme";

/**
 * One-click light/dark switch. The theme comes from the server (cookie), so the switch matches the
 * rendered page. The 44 px hit area is the button; the visible pill is smaller.
 */
export function ThemeSwitcher({ initial }: { initial: Theme }) {
  const t = useT();
  const [theme, setCurrent] = useState<Theme>(initial);
  const light = theme === "light";
  return (
    <Tooltip title={t("nav.theme")}>
      {(trigger) => (
        <button
          type="button"
          role="switch"
          aria-checked={light}
          aria-label={t("nav.theme")}
          onClick={() => {
            const next = toggleTheme(theme);
            setTheme(next);
            setCurrent(next);
          }}
          ref={trigger.ref}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full"
        >
          <span
            aria-hidden="true"
            className="relative flex h-7 w-14 items-center justify-between rounded-full border border-line-strong bg-surface-2 px-1.5 text-ink-2"
          >
            <span
              className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-accent-strong transition-transform duration-200 ease-standard motion-reduce:transition-none ${
                light ? "translate-x-0" : "translate-x-7"
              }`}
            />
            <Sun
              size={14}
              className={`relative ${light ? "text-on-accent" : ""}`}
            />
            <Moon
              size={14}
              className={`relative ${light ? "" : "text-on-accent"}`}
            />
          </span>
        </button>
      )}
    </Tooltip>
  );
}
