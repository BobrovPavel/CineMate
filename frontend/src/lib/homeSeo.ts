import type { Metadata } from "next";

import { localePath } from "./langPath";
import { translate, type MessageKey } from "./i18n";
import type { Lang } from "./locale";
import { buildAlternates } from "./siteMetadata";

export const FAQ_COUNT = 5;

/** Message keys of the long text under the first screen (one paragraph each). */
export const ABOUT_KEYS: MessageKey[] = ["home.about.p1", "home.about.p2", "home.about.p3", "home.about.p4"];

/** Question and answer pairs of the home page, in the page language. */
export function faqItems(lang: Lang): { question: string; answer: string }[] {
  const t = translate(lang);
  return Array.from({ length: FAQ_COUNT }, (_, index) => ({
    question: t(`home.faq.q${index + 1}` as MessageKey),
    answer: t(`home.faq.a${index + 1}` as MessageKey),
  }));
}

/** Head of the home page: a title and description for the "what to watch" query. */
export function homeMetadata(lang: Lang): Metadata {
  const t = translate(lang);
  // The page shares a segment with the layout, so the layout's title template does not apply here.
  return {
    title: `${t("meta.homeTitle")} | CineMate`,
    description: t("meta.homeDescription"),
    alternates: buildAlternates(lang, "/"),
  };
}

export function websiteJsonLd(lang: Lang, origin: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "CineMate",
    url: `${origin}${localePath(lang, "/")}`,
    inLanguage: lang,
    description: translate(lang)("meta.homeDescription"),
  };
}

export function organizationJsonLd(origin: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "CineMate",
    url: `${origin}/`,
    logo: `${origin}/apple-icon.png`,
  };
}

export function faqJsonLd(lang: Lang): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: lang,
    mainEntity: faqItems(lang).map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };
}

export function homeJsonLd(lang: Lang, origin: string): Record<string, unknown>[] {
  return [websiteJsonLd(lang, origin), organizationJsonLd(origin), faqJsonLd(lang)];
}
