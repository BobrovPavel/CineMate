import { AppLink } from "@/components/ui/AppLink";

import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { moviePath } from "@/lib/movieSlug";
import { jsonLdScript } from "@/lib/publicMovie";
import {
  similarBreadcrumbJsonLd,
  similarHeading,
  similarItemListJsonLd,
  similarPath,
  type PublicSimilarItem,
  type PublicSimilarPage,
} from "@/lib/similarPage";
import { tmdbImage } from "@/lib/tmdbImage";

function ratingText(r: PublicSimilarItem["ratings"][number], lang: Lang): string {
  if (r.scale === "%") return `${r.label} ${Math.round(r.value)}%`;
  const value = r.value.toFixed(1);
  return `${r.label} ${lang === "ru" ? value.replace(".", ",") : value}`;
}

/** The «Movies like X» page as the server renders it: the same for every visitor of a language,
 *  with no session. Every entry links to the movie page and, where it exists, to that movie's own
 *  «similar» page. */
export function SimilarPageView({
  page,
  lang,
  origin,
}: {
  page: PublicSimilarPage;
  lang: Lang;
  origin: string;
}) {
  const t = translate(lang);
  const names = { title: page.title_en, original_title: page.original_title };
  const heading = similarHeading(page.title, lang);
  const jsonLd = [
    similarBreadcrumbJsonLd(page, lang, origin, {
      home: "CineMate",
      similar: t("similar.breadcrumb"),
    }),
    similarItemListJsonLd(page, lang, origin),
  ];
  return (
    <main className="mx-auto w-full max-w-300 px-4 py-6 pb-24 md:px-6 md:py-8 xl:px-8">
      {jsonLd.map((ld, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }}
        />
      ))}
      <header className="mb-6 flex flex-col gap-2">
        <h1 className="font-display text-h1 font-semibold break-words text-ink">{heading}</h1>
        <p className="text-body text-ink-2">
          {t("similar.intro", {
            liked: page.liked_by,
            title: page.title,
            n: page.items.length,
          })}
        </p>
        <AppLink prefetchOnHover
          href={localePath(lang, moviePath(page.id, names))}
          className="text-small font-medium text-accent-strong"
        >
          {page.title}
          {page.year ? ` (${page.year})` : ""}
        </AppLink>
      </header>

      <ol className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {page.items.map((item) => {
          const own = { title: item.title_en, original_title: item.original_title };
          return (
            <li key={item.id} className="flex flex-col gap-2">
              <AppLink prefetchOnHover href={localePath(lang, moviePath(item.id, own))} className="flex flex-col gap-2">
                {item.poster_path && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={tmdbImage(item.poster_path, "w342")}
                    alt={item.title}
                    loading="lazy"
                    width={160}
                    height={240}
                    className="aspect-[2/3] w-full rounded-lg bg-surface-3 object-cover"
                  />
                )}
                <span className="text-small font-medium break-words text-ink">
                  {item.title}
                  {item.year ? ` (${item.year})` : ""}
                </span>
              </AppLink>
              <p className="text-caption text-ink-2">
                {t("similar.percent", { percent: item.percent, title: page.title })}
              </p>
              {item.ratings.length > 0 && (
                <p className="text-caption text-ink-2">
                  {item.ratings.map((r) => ratingText(r, lang)).join(" · ")}
                </p>
              )}
              {item.similar_page && (
                <AppLink
                  href={localePath(lang, similarPath(item.id, own))}
                  className="text-caption font-medium text-accent-strong"
                >
                  {t("similar.itemLink")}
                </AppLink>
              )}
            </li>
          );
        })}
      </ol>

      <section className="mt-10 flex flex-col items-start gap-2">
        <h2 className="text-h2 font-semibold">{t("similar.ctaTitle")}</h2>
        <AppLink
          href={localePath(lang, "/onboarding")}
          className="press inline-flex h-13 w-fit items-center rounded-full bg-accent-strong px-6 text-body font-medium text-on-accent"
        >
          {t("similar.cta")}
        </AppLink>
        <p className="text-caption text-ink-2">{t("similar.ctaNote")}</p>
      </section>
    </main>
  );
}
