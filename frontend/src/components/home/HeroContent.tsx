"use client";

import { AppLink } from "@/components/ui/AppLink";

import { useHref, useT } from "@/lib/LocaleProvider";
import { isReturning, useRatedCount } from "@/lib/useRatedCount";

const LINK_CLASS =
  "press relative inline-flex h-13 shrink-0 items-center justify-center rounded-full bg-accent-strong px-6 font-medium whitespace-nowrap text-on-accent";

/** Title, lead and the main button; returning visitors (with ratings) go to their picks. */
export function HeroContent() {
  const t = useT();
  const toHref = useHref();
  const returning = isReturning(useRatedCount());
  return (
    <div className="relative mx-auto flex max-w-3xl flex-col items-center gap-6 px-4 text-center">
      <h1 className="font-display text-display font-bold text-balance text-ink">
        {t("home.title")}
      </h1>
      <p className="max-w-xl text-body-lg text-ink-2">{t("home.lead")}</p>
      <div className="flex flex-col items-center gap-3">
        <AppLink
          href={toHref(returning ? "/recommendations" : "/onboarding")}
          className={LINK_CLASS}
        >
          {returning ? t("home.toFeed") : t("home.start")}
        </AppLink>
        {!returning && (
          <p className="text-small text-ink-3">{t("home.note")}</p>
        )}
      </div>
    </div>
  );
}
