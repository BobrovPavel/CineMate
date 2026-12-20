import { isLang, type Lang } from "./locale";

/** Set by the language switcher only: an explicit choice, never guessed. */
export const PROMPT_COOKIE = "cinemate_lang_prompt";
export const PROMPT_DISMISSED = "dismissed";
export const SESSION_COOKIE = "cinemate_session";

export type RootDecision = "stay" | "redirect-ru";

export type RootInput = {
  /** Value of the `cinemate_lang` cookie, if any. */
  cookieLang: string | null | undefined;
  /** Is there a `cinemate_session` cookie. */
  hasSession: boolean;
  /** Pool of the session's user; only asked when the cookie is absent and there is a session. */
  fetchPool: () => Promise<string | null>;
};

/**
 * The only redirect of the site, for the root `/` (never for `/ru/...`):
 * 1. a `cinemate_lang` cookie is an explicit choice: `ru` → `/ru`, `en` → stay;
 * 2. no cookie, but a session: the `ru` pool → `/ru`, `world` → stay;
 * 3. neither (a new visitor or a robot) → always stay (200).
 * The browser language never redirects: search engines punish that.
 */
export async function decideRoot({
  cookieLang,
  hasSession,
  fetchPool,
}: RootInput): Promise<RootDecision> {
  if (isLang(cookieLang)) return cookieLang === "ru" ? "redirect-ru" : "stay";
  if (!hasSession) return "stay";
  try {
    return (await fetchPool()) === "ru" ? "redirect-ru" : "stay";
  } catch {
    return "stay";
  }
}

/** Should the "there is a Russian version" banner show on an English page? */
export function shouldShowRussianPrompt(input: {
  pageLang: Lang;
  acceptLanguage: string | null | undefined;
  cookieLang: string | null | undefined;
  promptCookie: string | null | undefined;
}): boolean {
  if (input.pageLang !== "en") return false;
  if (isLang(input.cookieLang)) return false;
  if (input.promptCookie === PROMPT_DISMISSED) return false;
  return browserPrefersRussian(input.acceptLanguage);
}

/** Is Russian the most preferred language of an `Accept-Language` header. */
export function browserPrefersRussian(header: string | null | undefined): boolean {
  let best: string | null = null;
  let bestQ = 0;
  for (const part of (header ?? "").split(",")) {
    const [rawLang, ...params] = part.split(";").map((p) => p.trim());
    if (!rawLang) continue;
    let q = 1;
    for (const param of params) {
      const [key, value = ""] = param.split("=");
      if (key.trim().toLowerCase() === "q") {
        const parsed = Number(value);
        q = value.trim() !== "" && Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (q > bestQ) {
      best = rawLang.toLowerCase();
      bestQ = q;
    }
  }
  return best === "ru" || (best?.startsWith("ru-") ?? false);
}
