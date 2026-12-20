import { apiFetch } from "./api";
import { switchLangPath } from "./langPath";

/** The one list of interface languages. To add one: an entry here and translations in i18n.ts. */
export const LANGUAGES = [
  { code: "ru", label: "RU", name: "Русский", flag: "🇷🇺" },
  { code: "en", label: "EN", name: "English", flag: "🇬🇧" },
] as const;

export type Language = (typeof LANGUAGES)[number];
export type Lang = Language["code"];

export const FALLBACK_LANG: Lang = "en";

export function languageByCode(code: Lang): Language {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
}

export const LANG_COOKIE = "cinemate_lang";
export const LANG_COOKIE_MAX_AGE = 365 * 24 * 3600;

export function isLang(value: string | null | undefined): value is Lang {
  return LANGUAGES.some((l) => l.code === value);
}

/**
 * An explicit choice (the switcher or the banner): remember it in the cookie, tell the API (until
 * the onboarding is done it moves the recommendation pool too), then open the same page in the
 * other version. Written, never deleted: otherwise the "ru pool" rule would send the visitor back.
 */
export async function setLanguage(lang: Lang): Promise<void> {
  document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=${LANG_COOKIE_MAX_AGE}; SameSite=Lax`;
  try {
    await apiFetch("/api/session/language", {
      method: "POST",
      body: JSON.stringify({ lang }),
      keepalive: true,
    });
  } catch {
    // no session yet or the API is down: the language still changes
  }
  const { pathname, search, hash } = window.location;
  window.location.assign(`${switchLangPath(pathname, lang)}${search}${hash}`);
}

export type Pool = "ru" | "world";
