"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

import { Tooltip } from "@/components/ui/Tooltip";
import { useT } from "@/lib/LocaleProvider";
import { DEFAULT_THEME, pickTheme, setTheme, toggleTheme, type Theme } from "@/lib/theme";

const THEME_EVENT = "cinemate-theme";

function subscribe(onChange: () => void): () => void {
  window.addEventListener(THEME_EVENT, onChange);
  return () => window.removeEventListener(THEME_EVENT, onChange);
}

function currentTheme(): Theme {
  return pickTheme(document.documentElement.dataset.theme);
}

/**
 * One-click light/dark switch. The page HTML is the same for everyone (it is cached), so the theme
 * is read from <html>, where the inline script in <head> put it before the first paint. The 44 px hit area is the button; the visible pill is smaller.
 */
export function ThemeSwitcher() {
  const t = useT();
  const theme = useSyncExternalStore(subscribe, currentTheme, () => DEFAULT_THEME);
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
            window.dispatchEvent(new Event(THEME_EVENT));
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
