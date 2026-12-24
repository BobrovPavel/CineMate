import { AppLink } from "@/components/ui/AppLink";

import { CatalogFeed } from "@/components/catalog/CatalogFeed";
import { Breadcrumbs } from "@/components/links/Breadcrumbs";
import { itemListJsonLd, type CatalogPageData } from "@/lib/catalog";
import { translate } from "@/lib/i18n";
import {
  KEYWORD_LANG,
  keywordBreadcrumbJsonLd,
  keywordBreadcrumbs,
  keywordPath,
  keywordTexts,
  type CatalogKeyword,
} from "@/lib/keywords";
import { localePath } from "@/lib/langPath";
import { jsonLdScript } from "@/lib/publicMovie";

/** A keyword selection as the server renders it: heading, the intro with our numbers, the list
 *  with infinite scroll and structured data. English only (see `KEYWORD_LANG`). */
export function KeywordView({
  keyword,
  data,
  origin,
}: {
  keyword: CatalogKeyword;
  data: CatalogPageData;
  origin: string;
}) {
  const lang = KEYWORD_LANG;
  const t = translate(lang);
  const { heading, intro } = keywordTexts(keyword, data, lang);
  const crumbs = keywordBreadcrumbs(keyword, lang);
  const apiParams = new URLSearchParams({ lang, keyword: String(keyword.id) });
  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 pb-24 md:px-6 md:py-8 xl:px-8">
      {[keywordBreadcrumbJsonLd(keyword, origin), itemListJsonLd(data, lang, origin)].map(
        (ld, i) => (
          <script
            key={i}
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }}
          />
        ),
      )}
      <Breadcrumbs crumbs={crumbs} lang={lang} />
      <header className="mb-6 flex flex-col gap-3">
        <h1 className="font-display text-h1 font-semibold break-words text-ink">{heading}</h1>
        <p className="text-body-lg text-ink-2">{intro}</p>
      </header>
      {data.items.length > 0 ? (
        <CatalogFeed
          initial={data}
          apiParams={apiParams.toString()}
          path={keywordPath(keyword.id, keyword.name)}
          filterQuery={{}}
        />
      ) : (
        <p className="text-body text-ink-2">{t("catalog.empty")}</p>
      )}
      <AppLink
        href={localePath(lang, "/onboarding")}
        className="press mt-10 inline-flex h-13 w-fit items-center rounded-full bg-accent-strong px-6 text-body font-medium text-on-accent"
      >
        {t("catalog.cta")}
      </AppLink>
    </main>
  );
}
