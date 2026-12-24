"use client";

import { AppLink } from "@/components/ui/AppLink";

import { Button } from "@/components/ui/Button";
import { useHref, useLocale, useT } from "@/lib/LocaleProvider";
import { plural } from "@/lib/i18n";
import type { SavePromptReason } from "@/lib/savePrompt";

/** The text of an offer; "{n} ratings" only for the 15-ratings reason. */
export function useSavePromptText(reason: SavePromptReason, rated: number): string {
  const t = useT();
  const locale = useLocale();
  return t(`savePrompt.${reason}`, { n: rated, ratings: plural(locale, "ratingOwn", rated) });
}

/**
 * An offer to save the profile: a card pinned under the header, never a modal window and
 * never in the way of the page (the reactions stay reachable).
 */
export function SavePromptCard({
  reason,
  rated,
  onSave,
  onLater,
}: {
  reason: SavePromptReason;
  rated: number;
  onSave: () => void;
  onLater: () => void;
}) {
  const t = useT();
  const toHref = useHref();
  const text = useSavePromptText(reason, rated);
  return (
    <aside
      role="region"
      aria-label={t("savePrompt.action")}
      className="glass fixed inset-x-4 top-20 z-10 mx-auto max-w-md rounded-2xl border p-4 shadow-lg"
    >
      <p className="text-body font-medium text-ink">{text}</p>
      <p className="mt-1 text-small text-ink-2">{t("savePrompt.hint")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <AppLink
          href={toHref("/profile#save")}
          onClick={onSave}
          className="press inline-flex h-9 items-center justify-center rounded-full bg-accent-strong px-4 text-small font-medium text-on-accent"
        >
          {t("savePrompt.action")}
        </AppLink>
        <Button variant="ghost" size="sm" onClick={onLater}>
          {t("savePrompt.later")}
        </Button>
      </div>
    </aside>
  );
}
