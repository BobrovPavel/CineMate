import { HeroContent } from "@/components/home/HeroContent";
import { HowItWorks } from "@/components/home/HowItWorks";
import { PosterWall } from "@/components/home/PosterWall";
import { fetchShowcaseOnServer } from "@/lib/serverApi";
import { getServerLanguage } from "@/lib/serverLocale";
import { wallPosters } from "@/lib/showcase";

export default async function Home() {
  const [lang, showcase] = await Promise.all([
    getServerLanguage(),
    fetchShowcaseOnServer(),
  ]);
  return (
    <main>
      <section className="relative isolate flex min-h-[calc(100svh-4rem)] items-center justify-center overflow-hidden py-16">
        <PosterWall posters={wallPosters(showcase?.posters ?? [])} />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-canvas/30 via-canvas/50 to-canvas"
        />
        <div aria-hidden="true" className="film-grain absolute inset-0" />
        <HeroContent />
      </section>
      <HowItWorks lang={lang} showcase={showcase} />
    </main>
  );
}
