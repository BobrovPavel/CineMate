import { AppLink } from "@/components/ui/AppLink";

import { CollectionLinks } from "@/components/links/CollectionLinks";
import { Poster } from "@/components/ui/Poster";
import { ABOUT_KEYS, faqItems, homeJsonLd } from "@/lib/homeSeo";
import type { CatalogFacets } from "@/lib/catalog";
import { popularCollections } from "@/lib/internalLinks";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { jsonLdScript } from "@/lib/publicMovie";
import type { Showcase } from "@/lib/showcase";

const PICKS_COUNT = 6;
const H2 = "font-display text-h2 font-semibold text-ink";

/** The text for people and search engines under the first screen: why, examples, questions,
 *  a second button into onboarding and the structured data. All server-rendered. */
export function HomeLanding({
  lang,
  showcase,
  origin,
  facets = null,
}: {
  lang: Lang;
  showcase: Showcase | null;
  origin: string;
  facets?: CatalogFacets | null;
}) {
  const t = translate(lang);
  const picks = (showcase?.posters ?? []).slice(0, PICKS_COUNT);
  return (
    <div className="mx-auto flex max-w-300 flex-col gap-12 px-4 pb-16 md:px-6 md:pb-20 xl:px-8">
      {homeJsonLd(lang, origin).map((data, index) => (
        <script
          key={index}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
        />
      ))}

      <section aria-labelledby="home-about" className="flex max-w-3xl flex-col gap-4">
        <h2 id="home-about" className={H2}>
          {t("home.about.title")}
        </h2>
        {ABOUT_KEYS.map((key) => (
          <p key={key} className="text-body text-ink-2">
            {t(key)}
          </p>
        ))}
      </section>

      {picks.length > 0 && (
        <section aria-labelledby="home-picks" className="flex flex-col gap-4">
          <h2 id="home-picks" className={H2}>
            {t("home.picks.title")}
          </h2>
          <p className="text-small text-ink-3">{t("home.picks.note")}</p>
          <ul className="grid grid-cols-3 gap-3 md:grid-cols-6">
            {picks.map((poster) => (
              <li key={poster.movie_id}>
                <AppLink prefetchOnHover
                  href={localePath(lang, `/movies/${poster.movie_id}`)}
                  aria-label={t("home.picks.open")}
                  className="block"
                >
                  <Poster
                    path={poster.poster_path}
                    title={t("home.picks.open")}
                    width={160}
                    decorative
                    loading="lazy"
                  />
                </AppLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {facets && (
        <CollectionLinks
          title={t("links.popular")}
          links={popularCollections(facets, lang)}
          allLink={t("links.allCollections")}
          lang={lang}
        />
      )}

      <section aria-labelledby="home-faq" className="flex max-w-3xl flex-col gap-4">
        <h2 id="home-faq" className={H2}>
          {t("home.faq.title")}
        </h2>
        <dl className="flex flex-col gap-4">
          {faqItems(lang).map(({ question, answer }) => (
            <div key={question} className="flex flex-col gap-1">
              <dt className="text-title font-semibold text-ink">{question}</dt>
              <dd className="text-body text-ink-2">{answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="home-cta" className="flex flex-col items-center gap-4 text-center">
        <h2 id="home-cta" className={H2}>
          {t("home.cta.title")}
        </h2>
        <AppLink
          href={localePath(lang, "/onboarding")}
          className="press relative inline-flex h-13 shrink-0 items-center justify-center rounded-full bg-accent-strong px-6 font-medium whitespace-nowrap text-on-accent"
        >
          {t("home.start")}
        </AppLink>
      </section>
    </div>
  );
}
