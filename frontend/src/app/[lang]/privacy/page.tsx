import type { Metadata } from "next";

import { PRIVACY } from "@/lib/privacy";
import { isLang } from "@/lib/locale";
import { buildAlternates } from "@/lib/siteMetadata";

type Props = { params: Promise<{ lang: string }> };

/** Static text: same HTML for every visitor of a language. */
export const revalidate = 3600;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang: raw } = await params;
  const lang = isLang(raw) ? raw : "en";
  return { title: PRIVACY[lang].title, alternates: buildAlternates(lang, "/privacy") };
}

export default async function PrivacyPage({ params }: Props) {
  const { lang: raw } = await params;
  const content = PRIVACY[isLang(raw) ? raw : "en"];
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="font-display text-h1 font-semibold text-ink">{content.title}</h1>
      <p className="mt-4 text-ink-2">{content.intro}</p>
      {content.sections.map((section) => (
        <section key={section.heading} className="mt-8">
          <h2 className="font-display text-title font-semibold text-ink">{section.heading}</h2>
          <p className="mt-2 text-ink-2">{section.text}</p>
        </section>
      ))}
    </main>
  );
}
