import type { Metadata } from "next";

import { HeroContent } from "@/components/home/HeroContent";
import { HowItWorks } from "@/components/home/HowItWorks";
import { PosterWall } from "@/components/home/PosterWall";
import { translate } from "@/lib/i18n";
import { fetchShowcaseOnServer } from "@/lib/serverApi";
import { isLang } from "@/lib/locale";
import { buildAlternates } from "@/lib/siteMetadata";
import { wallPosters } from "@/lib/showcase";

type Props = { params: Promise<{ lang: string }> };

/** The same HTML for every visitor of a language: rebuilt in the background at most this often. */
export const revalidate = 600; // = HOME_REVALIDATE_SECONDS (route config must be a literal)

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang: raw } = await params;
  const lang = isLang(raw) ? raw : "en";
  const t = translate(lang);
  // The page shares a segment with the layout, so the layout's title template does not apply here.
  return {
    title: `${t("meta.homeTitle")} | CineMate`,
    description: t("meta.description"),
    alternates: buildAlternates(lang, "/"),
  };
}

export default async function Home({ params }: Props) {
  const { lang: raw } = await params;
  const lang = isLang(raw) ? raw : "en";
  const showcase = await fetchShowcaseOnServer(lang);
  return (
    <main>
      <section className="relative isolate min-h-[calc(100svh-4rem)] overflow-hidden">
        {/* Dark island: in the light theme its tokens stay dark (DESIGN.md section 3). */}
        <div
          data-theme="dark"
          className="relative flex min-h-[calc(100svh-4rem)] items-center justify-center overflow-hidden bg-canvas py-16"
        >
          <PosterWall posters={wallPosters(showcase?.posters ?? [])} />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-canvas/30 via-canvas/50 to-canvas light:from-canvas/35 light:from-0% light:via-canvas/65 light:via-70% light:to-canvas/85 light:to-92%"
          />
          {/* Light theme only: keeps the lead and the note readable over bright posters. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 hidden light:block light:bg-[radial-gradient(ellipse_75%_55%_at_50%_55%,color-mix(in_srgb,var(--canvas)_80%,transparent),transparent)]"
          />
          <div aria-hidden="true" className="film-grain absolute inset-0" />
          <HeroContent />
        </div>
        {/* Outside the island, so --canvas here is the page background: fades the bottom into it. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden bg-gradient-to-b from-transparent from-92% to-canvas light:block"
        />
      </section>
      <HowItWorks lang={lang} showcase={showcase} />
    </main>
  );
}
