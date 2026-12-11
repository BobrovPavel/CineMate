import { Explanation } from "@/components/ui/Explanation";
import { Poster } from "@/components/ui/Poster";
import { explainCollaborative } from "@/lib/explain";
import type { MessageKey } from "@/lib/i18n";
import { translate } from "@/lib/i18n";
import type { Lang } from "@/lib/locale";
import { formatCompact, showTrustNumbers, type Showcase } from "@/lib/showcase";

const STEPS: { title: MessageKey; text: MessageKey }[] = [
  { title: "home.step1.title", text: "home.step1.text" },
  { title: "home.step2.title", text: "home.step2.text" },
  { title: "home.step3.title", text: "home.step3.text" },
];

/** Three steps, an example of an explanation and the trust numbers (DESIGN.md section 12). */
export function HowItWorks({
  lang,
  showcase,
}: {
  lang: Lang;
  showcase: Showcase | null;
}) {
  const t = translate(lang);
  const example = showcase?.posters[0] ?? null;
  const trust = showcase && showTrustNumbers(showcase) ? showcase : null;
  const likedBy = explainCollaborative(lang, 12, []);
  return (
    <div className="mx-auto flex max-w-300 flex-col gap-12 px-4 py-12 md:px-6 md:py-16 xl:px-8">
      <section aria-labelledby="home-how" className="flex flex-col gap-6">
        <h2
          id="home-how"
          className="font-display text-h2 font-semibold text-ink"
        >
          {t("home.how")}
        </h2>
        <ol className="grid gap-3 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li
              key={step.title}
              className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4"
            >
              <span
                aria-hidden="true"
                className="font-display text-h2 font-semibold text-accent tabular-nums"
              >
                {index + 1}
              </span>
              <h3 className="text-title font-semibold text-ink">
                {t(step.title)}
              </h3>
              <p className="text-small text-ink-2">{t(step.text)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="home-example" className="flex flex-col gap-4">
        <h2
          id="home-example"
          className="font-display text-h2 font-semibold text-ink"
        >
          {t("home.exampleTitle")}
        </h2>
        <article
          aria-label={t("home.exampleMovie")}
          className="flex max-w-md gap-3 rounded-lg border border-line bg-surface p-3"
        >
          <div className="w-24 shrink-0">
            <Poster
              path={example?.poster_path ?? null}
              title={t("home.exampleMovie")}
              width={96}
              decorative
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
            <p className="text-title font-semibold text-ink">
              {t("home.exampleMovie")}
            </p>
            <Explanation lead={likedBy} accent="12" />
          </div>
        </article>
        <p className="text-small text-ink-3">{t("home.exampleNote")}</p>
      </section>

      {trust && (
        <p className="text-center font-display text-h2 font-semibold text-ink tabular-nums">
          {t("home.trust", {
            ratings: formatCompact(lang, trust.ratings_count),
            movies: formatCompact(lang, trust.movies_count),
          })}
        </p>
      )}
    </div>
  );
}
