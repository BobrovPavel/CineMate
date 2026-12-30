"use client";

import type { ReactNode } from "react";

import { AppLink } from "@/components/ui/AppLink";
import { GOALS, trackGoal } from "@/lib/analytics";
import { useHref, useLocale } from "@/lib/LocaleProvider";

/** "Pick by my taste" under the generator: the link is plain HTML, the click is counted as the
 *  goal `random_onboarding` (a move from the page into onboarding). */
export function RandomOnboardingLink({ children }: { children: ReactNode }) {
  const lang = useLocale();
  const toHref = useHref();
  return (
    <AppLink
      href={toHref("/onboarding")}
      onClick={() => trackGoal(GOALS.randomOnboarding, lang, undefined, { page: "random" })}
      className="press inline-flex h-11 items-center rounded-full bg-accent-strong px-5 text-body font-medium text-on-accent hover:opacity-90"
    >
      {children}
    </AppLink>
  );
}
