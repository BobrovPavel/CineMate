import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HomeLanding } from "../components/home/HomeLanding";
import { ABOUT_KEYS, FAQ_COUNT, faqItems, faqJsonLd, homeJsonLd, homeMetadata } from "./homeSeo";
import { translate } from "./i18n";
import type { Lang } from "./locale";

const LANGS: Lang[] = ["en", "ru"];
const showcase = {
  posters: Array.from({ length: 12 }, (_, i) => ({ movie_id: i + 1, poster_path: `/p${i}.jpg` })),
  ratings_count: 5000,
  movies_count: 3000,
};
const html = (lang: Lang, data = showcase) =>
  renderToStaticMarkup(createElement(HomeLanding, { lang, showcase: data, origin: "https://site.test" }));

describe.each(LANGS)("home page (%s)", (lang) => {
  const t = translate(lang);

  it("has a title and description for the query", () => {
    const meta = homeMetadata(lang);
    expect(meta.title).toBe(`${t("meta.homeTitle")} | CineMate`);
    expect(meta.description).toBe(t("meta.homeDescription"));
    expect(String(meta.description).length).toBeLessThanOrEqual(160);
    expect(meta.alternates?.canonical).toBe(lang === "en" ? "/" : "/ru");
  });

  it("has an h1-worthy title with the query", () => {
    expect(t("home.title").toLowerCase()).toMatch(/what to watch|что посмотреть/);
  });

  it("has 1500-2500 characters of text", () => {
    const length = ABOUT_KEYS.map((key) => t(key)).join(" ").length;
    expect(length).toBeGreaterThanOrEqual(1500);
    expect(length).toBeLessThanOrEqual(2500);
  });

  it("has 4-6 questions", () => {
    expect(FAQ_COUNT).toBeGreaterThanOrEqual(4);
    expect(FAQ_COUNT).toBeLessThanOrEqual(6);
    for (const { question, answer } of faqItems(lang)) {
      expect(question).not.toBe("");
      expect(answer).not.toBe("");
    }
  });

  it("server HTML has the text, questions, movie links and the onboarding link", () => {
    const out = html(lang);
    for (const key of ABOUT_KEYS) expect(out).toContain(t(key).slice(0, 40));
    for (const { question } of faqItems(lang)) expect(out).toContain(question);
    expect(out).toContain(`href="${lang === "en" ? "" : "/ru"}/movies/1"`);
    expect(out).toContain(`href="${lang === "en" ? "" : "/ru"}/onboarding"`);
  });

  it("works without showcase data (no picks section, text stays)", () => {
    const out = html(lang, { posters: [], ratings_count: 0, movies_count: 0 });
    expect(out).not.toContain("/movies/");
    expect(out).toContain(t("home.faq.title"));
  });

  it("has WebSite, Organization and FAQPage markup", () => {
    const [site, org, faq] = homeJsonLd(lang, "https://site.test");
    expect(site).toMatchObject({ "@type": "WebSite", inLanguage: lang });
    expect(site.url).toBe(lang === "en" ? "https://site.test/" : "https://site.test/ru");
    expect(org).toMatchObject({ "@type": "Organization", name: "CineMate" });
    expect(faq).toEqual(faqJsonLd(lang));
    expect((faq.mainEntity as unknown[]).length).toBe(FAQ_COUNT);
    const out = html(lang);
    expect(out.match(/application\/ld\+json/g)).toHaveLength(3);
  });
});
