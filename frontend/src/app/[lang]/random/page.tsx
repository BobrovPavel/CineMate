import type { Metadata } from "next";

import { RandomMovieBlock } from "@/components/search/RandomMovieBlock";
import { RandomOnboardingLink } from "@/components/search/RandomOnboardingLink";
import { AppLink } from "@/components/ui/AppLink";
import { ToastProvider } from "@/components/ui/Toast";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import { isLang, type Lang } from "@/lib/locale";
import { moviePath } from "@/lib/movieSlug";
import { randomMetadata, randomOptions } from "@/lib/publicRandom";
import { randomPageH1, randomPagePath, randomPageSpecs } from "@/lib/randomPages";
import { fetchCatalogFacets, fetchPublicRandom, fetchRandomPages } from "@/lib/serverApi";

type Props = { params: Promise<{ lang: string }> };

/** The same HTML for every visitor of a language, rebuilt in the background once an hour. */
export const revalidate = 3600; // = MOVIE_REVALIDATE_SECONDS (route config must be a literal)

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang: raw } = await params;
  return randomMetadata(isLang(raw) ? raw : "en");
}

/** The open random movie page: the movie is in the HTML, then `RandomMovieBlock` takes over. */
export default async function RandomPage({ params }: Props) {
  const { lang: raw } = await params;
  const lang: Lang = isLang(raw) ? raw : "en";
  const t = translate(lang);
  const [data, movies, series, pages] = await Promise.all([
    fetchPublicRandom(lang),
    fetchCatalogFacets("movie"),
    fetchCatalogFacets("tv"),
    fetchRandomPages(),
  ]);
  const kinds = pages ? randomPageSpecs(pages) : [];
  return (
    <main className="mx-auto w-full max-w-240 px-4 py-6 pb-24 md:px-6 md:py-8">
      <header className="mb-6 flex flex-col gap-3">
        <h1 className="font-display text-h1 font-semibold break-words text-ink">
          {t("random.h1")}
        </h1>
        {data && data.total > 0 && (
          <p className="text-body-lg text-ink-2">
            {t("random.sub", { n: data.total.toLocaleString(lang) })}
          </p>
        )}
      </header>

      <ToastProvider>
        <RandomMovieBlock
          page="random"
          options={randomOptions(movies, series)}
          initial={data?.movie ?? null}
        />
      </ToastProvider>

      <section aria-labelledby="random-how" className="mt-10 max-w-180">
        <h2 id="random-how" className="font-display text-h2 font-semibold text-ink">
          {t("random.how.title")}
        </h2>
        <p className="mt-2 text-body text-ink-2">{t("random.how.text")}</p>
      </section>

      {data && data.top.length > 0 && (
        <section aria-labelledby="random-top" className="mt-10">
          <h2 id="random-top" className="font-display text-h2 font-semibold text-ink">
            {t("random.top.title")}
          </h2>
          <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {data.top.map((item) => (
              <li key={item.id}>
                <AppLink
                  href={localePath(
                    lang,
                    moviePath(item.id, {
                      title: item.title_en,
                      original_title: item.original_title,
                    }),
                  )}
                  className="text-body text-link underline"
                >
                  {item.year ? `${item.title} (${item.year})` : item.title}
                </AppLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {kinds.length > 0 && (
        <nav aria-labelledby="random-more" className="mt-10">
          <h2 id="random-more" className="font-display text-h2 font-semibold text-ink">
            {t("random.page.more")}
          </h2>
          <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {kinds.map((kind) => (
              <li key={kind.slug}>
                <AppLink
                  href={localePath(lang, randomPagePath(kind.slug))}
                  className="text-body text-link underline"
                >
                  {randomPageH1(lang, kind)}
                </AppLink>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <section aria-labelledby="random-cta" className="mt-10 flex max-w-180 flex-col gap-3">
        <h2 id="random-cta" className="sr-only">
          {t("random.cta.link")}
        </h2>
        <p className="text-body text-ink">{t("random.cta.text")}</p>
        <div>
          <RandomOnboardingLink>{t("random.cta.link")}</RandomOnboardingLink>
        </div>
      </section>
    </main>
  );
}
