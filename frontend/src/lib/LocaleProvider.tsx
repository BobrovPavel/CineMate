"use client";

import { createContext, useContext, useMemo } from "react";

import { localePath } from "./langPath";
import { translate, type Translate } from "./i18n";
import type { Lang } from "./locale";

const LocaleContext = createContext<Lang>("en");

/** Gives client components the language chosen on the server. */
export function LocaleProvider({
  lang,
  children,
}: {
  lang: Lang;
  children: React.ReactNode;
}) {
  return (
    <LocaleContext.Provider value={lang}>{children}</LocaleContext.Provider>
  );
}

export function useLocale(): Lang {
  return useContext(LocaleContext);
}

export function useT(): Translate {
  const lang = useLocale();
  return useMemo(() => translate(lang), [lang]);
}

/** Turns a site path (`/movies/5`) into its address in the language of the current page. */
export function useHref(): (path: string) => string {
  const lang = useLocale();
  return useMemo(() => (path: string) => localePath(lang, path), [lang]);
}
