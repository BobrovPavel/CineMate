import type { Metadata } from "next";

import { localePath } from "./langPath";
import { LANGUAGES } from "./locale";

/** Personal pages (language-free paths): not for search results, closed in robots.txt and noindex. */
export const PRIVATE_PREFIXES = [
  "/recommendations",
  "/profile",
  "/search",
  "/login",
  "/onboarding",
  "/import",
  "/dev",
] as const;

export function isPrivatePath(path: string): boolean {
  return PRIVATE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Service parameters Yandex should drop from addresses (it has no wildcards, so a full list). */
export const CLEAN_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "utm_referrer",
  "yclid",
  "ysclid",
  "gclid",
  "fbclid",
  "_openstat",
] as const;

/** robots.txt: personal pages and the API closed in every language version, sitemap linked. */
export function buildRobotsTxt(origin: string): string {
  const closed = [
    "/api/",
    ...PRIVATE_PREFIXES.flatMap((prefix) => LANGUAGES.map(({ code }) => localePath(code, prefix))),
  ];
  return [
    "User-agent: *",
    "Allow: /",
    ...closed.map((path) => `Disallow: ${path}`),
    `Clean-param: ${CLEAN_PARAMS.join("&")} /`,
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

/** The `robots` meta tag: personal pages must stay out of the index even when linked from outside. */
export function robotsMeta(path: string): Metadata["robots"] | undefined {
  return isPrivatePath(path) ? { index: false, follow: false } : undefined;
}

type Env = Record<string, string | undefined>;

/** Site ownership codes for Google, Yandex and Bing; an empty variable gives no tag. */
export function verificationMeta(env: Env = process.env): Metadata["verification"] | undefined {
  const google = env.GOOGLE_SITE_VERIFICATION?.trim();
  const yandex = env.YANDEX_VERIFICATION?.trim();
  const bing = env.BING_VERIFICATION?.trim();
  if (!google && !yandex && !bing) return undefined;
  return {
    ...(google ? { google } : {}),
    ...(yandex ? { yandex } : {}),
    ...(bing ? { other: { "msvalidate.01": bing } } : {}),
  };
}

/** The IndexNow key file is served only for the configured key. */
export function indexNowKey(env: Env = process.env): string | null {
  const key = env.INDEXNOW_KEY?.trim();
  return key && /^[A-Za-z0-9-]{8,128}$/.test(key) ? key : null;
}
