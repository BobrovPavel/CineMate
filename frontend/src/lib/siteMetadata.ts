import type { Metadata } from "next";

import { siteUrl } from "./brand";
import { translate } from "./i18n";
import { DEFAULT_LANG, localePath } from "./langPath";
import { LANGUAGES, type Lang } from "./locale";
import { robotsMeta, verificationMeta } from "./seo";

/** The part of the head that depends only on the language, so the shared layout can stay cacheable. */
export function buildBaseMetadata(lang: Lang): Metadata {
  const t = translate(lang);
  return {
    metadataBase: siteUrl(),
    title: { default: t("meta.title"), template: "%s | CineMate" },
    description: t("meta.description"),
    verification: verificationMeta(),
  };
}

/** Both versions of a public page (`hreflang`) and its canonical address. */
export function buildAlternates(lang: Lang, path: string): Metadata["alternates"] {
  const languages: Record<string, string> = Object.fromEntries(
    LANGUAGES.map(({ code }) => [code, localePath(code, path)]),
  );
  languages["x-default"] = localePath(DEFAULT_LANG, path);
  return { canonical: localePath(lang, path), languages };
}

/** Head of every page: title template, both versions (`hreflang`), `noindex` on personal pages,
 *  search engine ownership codes. `path` is language-free (`/movies/5`). */
export function buildSiteMetadata(lang: Lang, path: string): Metadata {
  const t = translate(lang);
  const languages: Record<string, string> = Object.fromEntries(
    LANGUAGES.map(({ code }) => [code, localePath(code, path)]),
  );
  languages["x-default"] = localePath(DEFAULT_LANG, path);
  // Login links hold a secret in the path: it must not appear in the page head.
  const secret = path.startsWith("/login/");
  return {
    metadataBase: siteUrl(),
    title: { default: t("meta.title"), template: "%s | CineMate" },
    description: t("meta.description"),
    ...(secret ? {} : { alternates: { canonical: localePath(lang, path), languages } }),
    robots: robotsMeta(path),
    verification: verificationMeta(),
  };
}
