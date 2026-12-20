"use client";

import { useEffect, useState } from "react";

import { LangPrompt } from "@/components/LangPrompt";
import { PROMPT_COOKIE, shouldShowRussianPrompt } from "@/lib/langRouting";
import { LANG_COOKIE } from "@/lib/locale";
import { useLocale } from "@/lib/LocaleProvider";

function readCookie(name: string): string | undefined {
  const prefix = `${name}=`;
  return document.cookie
    .split("; ")
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

/** Decides in the browser whether to offer the Russian version: the cached HTML is the same for
 *  everyone, so the cookies and the browser language cannot be read on the server. */
export function LangPromptGate() {
  const pageLang = useLocale();
  const [show, setShow] = useState(false);
  useEffect(() => {
    // Reads browser-only state (cookies, navigator) that the server cannot know.
    setShow(
      shouldShowRussianPrompt({
        pageLang,
        acceptLanguage: navigator.languages?.join(",") ?? navigator.language,
        cookieLang: readCookie(LANG_COOKIE),
        promptCookie: readCookie(PROMPT_COOKIE),
      }),
    );
  }, [pageLang]);
  return show ? <LangPrompt /> : null;
}
