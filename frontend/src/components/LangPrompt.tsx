"use client";

import { useState } from "react";

import { PROMPT_COOKIE, PROMPT_DISMISSED } from "@/lib/langRouting";
import { LANG_COOKIE_MAX_AGE, setLanguage } from "@/lib/locale";

/** "There is a Russian version": on English pages for a Russian browser until the visitor
 *  chooses a language or closes it. Always Russian text; never redirects by itself. */
export function LangPrompt() {
  const [open, setOpen] = useState(true);
  if (!open) return null;

  function dismiss() {
    document.cookie = `${PROMPT_COOKIE}=${PROMPT_DISMISSED}; path=/; max-age=${LANG_COOKIE_MAX_AGE}; SameSite=Lax`;
    setOpen(false);
  }

  return (
    <div
      role="region"
      aria-label="Язык"
      lang="ru"
      className="relative z-10 flex items-center justify-center gap-3 border-b border-line bg-surface px-4 py-2 text-small text-ink-2"
    >
      <span>Есть русская версия</span>
      <button
        type="button"
        onClick={() => void setLanguage("ru")}
        className="inline-flex min-h-11 items-center font-medium text-accent underline"
      >
        Открыть
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Закрыть"
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full hover:bg-hover"
      >
        <span aria-hidden="true">✕</span>
      </button>
    </div>
  );
}
