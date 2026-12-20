import { cookies, headers } from "next/headers";

import { LANG_HEADER, PATH_HEADER } from "./langPath";
import { FALLBACK_LANG, LANG_COOKIE, isLang, type Lang } from "./locale";

/** Language of the current request on the server: only from the address (set by the middleware).
 *  Without it (files like the manifest, which the middleware skips) the explicit choice, else en. */
export async function getServerLanguage(): Promise<Lang> {
  const [headerStore, cookieStore] = await Promise.all([headers(), cookies()]);
  const fromAddress = headerStore.get(LANG_HEADER);
  if (isLang(fromAddress)) return fromAddress;
  const chosen = cookieStore.get(LANG_COOKIE)?.value;
  return isLang(chosen) ? chosen : FALLBACK_LANG;
}

/** The language-free path of the current page (`/movies/5`), `/` if unknown. */
export async function getServerPath(): Promise<string> {
  return (await headers()).get(PATH_HEADER) ?? "/";
}
